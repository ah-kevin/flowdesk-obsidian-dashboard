import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createStoragePreview } from '../storage-preview.mjs';

const observedAt = '2026-12-19T10:20:30.123Z';
const privateString = '/private/not-for-the-browser/secret-id';
const payload = {
  schema: 1, observedAt, complete: true, totalBytes: 120, eligibleBytes: 20, root: privateString,
  rows: [{
    id: 'operations', label: privateString, policy: privateString, bytes: 120, entries: 4, eligibleBytes: 20,
    eligible: 1, held: 1, complete: true, records: [privateString],
  }],
};

async function fixture(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'flowdesk-storage-preview-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const core = join(root, 'core');
  const vault = join(root, 'vault');
  const state = join(root, 'state');
  const calls = join(state, 'calls');
  await Promise.all([mkdir(join(core, 'bin'), { recursive: true }), mkdir(vault), mkdir(state)]);
  const command = join(core, 'bin', 'flowdesk-state-clean');
  const environment = {
    HOME: root, PATH: process.env.PATH, FLOWDESK_STATE_HOME: state,
    FLOWDESK_PLUGIN_ROOT: core, TASKNOTES_API_TOKEN: 'should-stay-in-workbench',
  };
  const write = source => writeFile(command, [
    '#!' + process.execPath,
    "const fs = require('node:fs');",
    "const path = require('node:path');",
    'if (process.argv.slice(2).join(",") !== "storage,--json" || process.env.TASKNOTES_API_TOKEN) process.exit(4);',
    'fs.appendFileSync(path.join(process.env.FLOWDESK_STATE_HOME, "calls"), "called\\n");',
    source,
  ].join('\n'), { mode: 0o700 });
  const output = data => 'process.stdout.write(' + JSON.stringify(JSON.stringify(data)) + ');';
  return { root, core, vault, calls, command, environment, write, output };
}

test('the browser gets fixed category labels and aggregate fields and concurrent previews share a subprocess', async t => {
  const { write, output, calls, environment } = await fixture(t);
  await write('setTimeout(() => { ' + output(payload) + ' }, 100);');
  const preview = createStoragePreview(environment);
  await assert.rejects(readFile(calls), { code: 'ENOENT' });
  const first = preview.read();
  const second = preview.read();
  assert.equal(first, second);
  const result = await first;
  assert.deepEqual(result, {
    status: 200, body: {
      schema: 1, observedAt, complete: true, totalBytes: 120, eligibleBytes: 20,
      rows: [{ id: 'operations', label: '操作与观测', policy: '30 天', bytes: 120, entries: 4,
        eligibleBytes: 20, eligible: 1, held: 1, complete: true }],
    },
  });
  assert.equal(await readFile(calls, 'utf8'), 'called\n');
  assert.equal((await preview.read()).status, 200);
  assert.equal(await readFile(calls, 'utf8'), 'called\ncalled\n');
});

test('missing root, unsupported Core, invalid aggregate shapes, symlinks, and oversized output fail privately', async t => {
  const { core, calls, command, write, output, environment } = await fixture(t);
  const noCore = createStoragePreview({ ...environment, FLOWDESK_WORKBENCH_CORE_ROOT: '' });
  assert.equal((await noCore.read()).status, 503);
  await assert.rejects(readFile(calls), { code: 'ENOENT' });

  const preview = createStoragePreview({ ...environment, FLOWDESK_WORKBENCH_CORE_ROOT: core, FLOWDESK_PLUGIN_ROOT: '/missing' });
  for (const source of [
    'process.stderr.write(' + JSON.stringify(privateString) + '); process.exitCode = 2;',
    'process.stdout.write("x".repeat(65537));',
    'process.stdout.write("{")',
    output({ ...payload, observedAt: '2026-02-30T10:20:30Z' }),
    output({ ...payload, eligibleBytes: 999 }),
    output({ ...payload, rows: [{ ...payload.rows[0], id: privateString }] }),
    output({ ...payload, rows: [payload.rows[0], payload.rows[0]] }),
  ]) {
    await write(source);
    const result = await preview.read();
    assert.equal(result.status, 503, source);
    assert.equal(result.body.code, 'unavailable');
    assert.doesNotMatch(JSON.stringify(result), /secret-id|private|repeat/u);
  }
  await rm(command);
  await symlink(process.execPath, command);
  assert.equal((await preview.read()).status, 503);
});

test('a blocked subprocess is stopped at the 12-second limit', { timeout: 16000 }, async t => {
  const { write, environment } = await fixture(t);
  await write('setInterval(() => {}, 250);');
  const preview = createStoragePreview(environment);
  t.after(() => preview.close());
  const result = await preview.read();
  assert.equal(result.status, 503);
  assert.equal(result.body.code, 'unavailable');
});

test('the workbench calls storage preview only on an explicit same-origin localhost GET', { timeout: 10000 }, async t => {
  const { root, calls, vault, write, output, environment } = await fixture(t);
  await write(output(payload));
  const service = spawn(process.execPath, [fileURLToPath(new URL('../server.mjs', import.meta.url))], {
    env: { ...environment,
      FLOWDESK_WORKBENCH_VAULT: vault, FLOWDESK_WORKBENCH_REVIEW_DATA: join(root, 'reviews'), FLOWDESK_WORKBENCH_PORT: '0',
      FLOWDESK_WORKBENCH_REQUIRE_PAIRING: '1', FLOWDESK_WORKBENCH_PAIRING_KEY: 'fixture-author-key',
      TASKNOTES_API_URL: 'http://127.0.0.1:1',
    },
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
  });
  let stderr = '';
  service.stderr.on('data', chunk => { stderr += chunk; });
  t.after(async () => {
    if (service.exitCode === null && service.signalCode === null) {
      const exit = once(service, 'exit');
      service.kill();
      await exit;
    }
  });
  const [message] = await once(service, 'message', { signal: AbortSignal.timeout(5000) });
  assert.equal(message.type, 'flowdesk-workbench-ready', stderr);
  assert.equal(message.lanHost, '');
  const origin = 'http://127.0.0.1:' + message.port;
  const api = '/api/storage-preview';
  assert.equal((await fetch(origin + api)).status, 401);
  const pair = await fetch(origin + '/api/author-pairing', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ key: 'fixture-author-key' }),
  });
  assert.equal(pair.status, 200);
  const headers = { Cookie: pair.headers.get('set-cookie').split(';', 1)[0] };
  for (const path of ['/', '/api/workbench?refresh=1', '/api/effectiveness', '/api/effectiveness?archives=1']) {
    assert.equal((await fetch(origin + path, { headers })).status, 200);
  }
  for (const method of ['POST', 'HEAD']) assert.equal((await fetch(origin + api, { method, headers })).status, 405);
  for (const untrusted of [{ Origin: 'http://localhost:2' }, { 'Sec-Fetch-Site': 'cross-site' }, { 'Sec-Fetch-Site': 'same-site' }]) {
    assert.equal((await fetch(origin + api, { headers: { ...headers, ...untrusted } })).status, 403);
  }
  assert.equal((await fetch(origin + api + '?path=' + encodeURIComponent(privateString), { headers })).status, 400);
  await assert.rejects(readFile(calls), { code: 'ENOENT' });
  const response = await fetch(origin + api, { headers });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal((await response.json()).rows[0].eligible, 1);
  assert.equal(await readFile(calls, 'utf8'), 'called\n');
});
