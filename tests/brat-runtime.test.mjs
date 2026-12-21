import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { copyFile, mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

async function freePort() {
  const server = createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function install(t) {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'dashboard-brat-')));
  const vault = join(home, 'vault');
  const dir = '.obsidian/plugins/flowdesk-dashboard';
  const plugin = join(vault, dir);
  const cache = join(home, '.flowdesk/workbench/runtime');
  const env = { ...process.env };
  for (const key of Object.keys(process.env)) delete process.env[key];
  Object.assign(process.env, { HOME: home, USERPROFILE: home, PATH: env.PATH, FLOWDESK_STATE_HOME: join(home, '.flowdesk') });
  t.after(async () => {
    for (const key of Object.keys(process.env)) delete process.env[key];
    Object.assign(process.env, env);
    await rm(home, { recursive: true, force: true });
  });
  assert.equal(homedir(), home);
  await mkdir(plugin, { recursive: true });
  await mkdir(join(vault, 'Notes/Projects'), { recursive: true });
  await writeFile(join(vault, 'Notes/Projects/Alpha.md'), '---\ntype: project\n---\n# Alpha');
  // Only the desktop host is simulated. Node resolves the service from the isolated HOME.
  await mkdir(join(home, 'node_modules/obsidian'), { recursive: true });
  await copyFile('tests/fixtures/obsidian-host.cjs', join(home, 'node_modules/obsidian/index.js'));
  for (const name of ['main.js', 'styles.css', 'manifest.json']) await copyFile(name, join(plugin, name));
  const require = createRequire(join(plugin, 'main.js'));
  const Dashboard = require('./main.js').default;
  const port = await freePort();
  function instance() {
    const dashboard = new Dashboard();
    dashboard.app = { vault: { adapter: { getBasePath: () => vault, read: name => readFile(join(vault, name), 'utf8') } } };
    dashboard.manifest = { ...require('./manifest.json'), dir };
    dashboard.settings = {
      coreMode: 'fixed', flowdeskRoot: join(home, 'no-core'), workingDirectory: vault,
      apiUrl: 'http://127.0.0.1:1', tasknotesEnv: '{}', workbench: { nodePath: process.execPath, port },
    };
    return dashboard;
  }
  return { plugin, cache, home, instance, origin: 'http://127.0.0.1:' + port };
}

async function start(service) {
  const before = performance.now();
  await service.start();
  assert.equal(service.status.kind, 'running', service.status.message);
  return Math.round(performance.now() - before);
}

test('BRAT three-file install serves the project and effectiveness views and reuses verified files', async t => {
  const { cache, instance, origin } = await install(t);
  const service = instance().workbench;
  try {
    await assert.rejects(stat(cache), { code: 'ENOENT' });
    const first = await start(service);
    const [id] = await readdir(cache);
    const entry = join(cache, id, 'flowdesk-workbench/server.mjs');
    const original = await stat(entry);
    assert.match(await (await fetch(origin)).text(), /effectiveness\.js/);
    assert.match(await (await fetch(origin + '/api/workbench')).text(), /Alpha/);
    assert.ok((await (await fetch(origin + '/app.js')).text()).includes('运行与效能'));
    for (const file of ['effectiveness.js', 'effectiveness.css', 'review/app.js']) {
      assert.equal((await fetch(origin + '/' + file)).status, 200, file);
    }
    const reports = await fetch(origin + '/api/effectiveness');
    assert.equal(reports.status, 200);
    assert.deepEqual((await reports.json()).reports, []);
    const storage = await fetch(origin + '/api/storage-preview');
    assert.equal(storage.status, 503);
    assert.equal((await storage.json()).code, 'unavailable');
    await service.stop();

    const repeat = await start(service);
    t.diagnostic('Time to IPC ready (ms): first ' + first + ', repeat ' + repeat);
    assert.equal((await stat(entry)).mtimeMs, original.mtimeMs);
    assert.equal((await fetch(origin + '/api/effectiveness')).status, 200);
  } finally {
    await service.dispose();
  }
});

test('upgrade ignores legacy files and a competing launcher cannot rotate the active pairing', async t => {
  const { plugin, instance, origin } = await install(t);
  const current = instance();
  const next = instance();
  const service = current.workbench;
  try {
    const legacy = join(plugin, 'workbench-runtime/flowdesk-workbench');
    await mkdir(legacy, { recursive: true });
    await writeFile(join(legacy, 'server.mjs'), 'throw Error("obsolete")');
    await writeFile(join(plugin, 'data.json'), '{"keep":true}');
    Object.assign(current.settings.workbench, { requirePairing: true, pairingKey: 'test-current' });
    await start(service);
    const login = await fetch(origin + '/api/author-pairing', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin },
      body: JSON.stringify({ key: 'test-current' }),
    });
    assert.equal(login.status, 200);
    const headers = { cookie: login.headers.get('set-cookie').split(';', 1)[0] };
    Object.assign(next.settings.workbench, { requirePairing: true, pairingKey: 'test-other' });
    await next.workbench.start();
    assert.equal(next.workbench.status.kind, 'error');
    assert.match(next.workbench.status.message, /旧版.*停止.*启动/);
    const checkAccess = async () => {
      const response = await fetch(origin + '/api/effectiveness', { headers });
      assert.equal(response.status, 200);
    };
    await checkAccess();
    await service.restart();
    await checkAccess();
    assert.equal(await readFile(join(legacy, 'server.mjs'), 'utf8'), 'throw Error("obsolete")');
    assert.equal(await readFile(join(plugin, 'data.json'), 'utf8'), '{"keep":true}');
  } finally {
    await next.workbench.dispose();
    await service.dispose();
  }
});

test('a pending Dashboard reload warns on open and launch without stopping the running service', async t => {
  const { plugin, instance, origin } = await install(t);
  const dashboard = instance();
  let notice;
  globalThis.__flowdeskTestNotice = message => { notice = message; };
  try {
    await start(dashboard.workbench);
    await writeFile(join(plugin, 'manifest.json'), JSON.stringify({ version: '99.0.0' }));
    await dashboard.openWorkbench();
    assert.match(notice, /已安装 99.0.0.*重新加载/);
    assert.equal((await fetch(origin)).status, 200);
    await dashboard.workbench.stop();
    await dashboard.workbench.start();
    assert.equal(dashboard.workbench.status.kind, 'error');
    assert.match(dashboard.workbench.status.message, /重新加载/);
  } finally {
    delete globalThis.__flowdeskTestNotice;
    await dashboard.workbench.dispose();
  }
});

test('interrupted stages are ignored, damaged files and linked cache directories fail closed', async t => {
  const { cache, home, instance } = await install(t);
  const service = instance().workbench;
  try {
    await mkdir(join(cache, '.stage-incomplete'), { recursive: true });
    await start(service);
    await service.stop();
    const id = (await readdir(cache)).find(name => /^[a-f0-9]{64}$/.test(name));
    const file = join(cache, id, 'flowdesk-workbench/public/app.js');
    const bytes = await readFile(file);
    await writeFile(file, Buffer.alloc(bytes.length));
    await service.start();
    assert.equal(service.status.kind, 'error');
    assert.match(service.status.message, /缓存损坏/);
    await rm(join(cache, id), { recursive: true });
    await start(service);
    await service.stop();
    assert.deepEqual(await readFile(file), bytes);
    const outside = join(home, 'other');
    await mkdir(outside);
    await rm(cache, { recursive: true });
    await symlink(outside, cache, 'dir');
    await service.start();
    assert.equal(service.status.kind, 'error');
    assert.deepEqual(await readdir(outside), []);
  } finally {
    await service.dispose();
  }
});
