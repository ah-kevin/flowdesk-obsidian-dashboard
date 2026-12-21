import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

const repositoryRoot = fileURLToPath(new URL('../', import.meta.url));
export const workbenchRuntimeDir = 'workbench-runtime';
const services = ['flowdesk-workbench', 'flowdesk-review'];

function writeNotices(root, stage, inputs) {
  const packages = new Set(['node_modules/js-sha256']);
  for (const input of Object.keys(inputs)) {
    const match = input.match(/^(.+\/)?node_modules\/(?:@[^/]+\/)?[^/]+/);
    if (match) packages.add(match[0]);
  }
  const notices = [...packages].sort().map(name => {
    const dir = path.join(root, name);
    const licenses = readdirSync(dir).filter(file => /^licen[sc]e/i.test(file)).sort();
    if (!licenses.length) throw new Error('Missing dependency license: ' + name);
    return [name, ...licenses.map(file => readFileSync(path.join(dir, file), 'utf8'))].join('\n');
  });
  writeFileSync(path.join(stage, 'THIRD-PARTY-NOTICES.txt'), notices.join('\n\n'));
}

export async function buildWorkbenchRuntime(root = repositoryRoot) {
  const source = path.join(root, 'web-workbench');
  const stage = mkdtempSync(path.join(root, '.workbench-runtime-'));
  const target = path.join(root, workbenchRuntimeDir);
  try {
    // Keep local ESM paths intact: both servers, dispatch and the CLI reader use import.meta.url.
    const result = await build({
      absWorkingDir: root,
      entryPoints: services.flatMap(service => readdirSync(path.join(source, service)).sort()
        .filter(file => file.endsWith('.mjs')).map(file => path.join(source, service, file))),
      outbase: source, outdir: stage, outExtension: { '.js': '.mjs' },
      bundle: true, splitting: true, platform: 'node', target: 'node22', format: 'esm', metafile: true,
      banner: { js: 'import { createRequire as createNodeRequire } from "node:module"; const require = createNodeRequire(import.meta.url);' },
      plugins: [{
        name: 'keep-service-imports',
        setup(builder) {
          builder.onResolve({ filter: /^\.\.?\// }, args => {
            if (args.importer.startsWith(source + path.sep)) return { path: args.path, external: true };
          });
        },
      }],
    });
    for (const service of services) {
      cpSync(path.join(source, service, 'public'), path.join(stage, service, 'public'), { recursive: true });
    }
    // Gallery pages resolve these browser scripts dynamically, outside the static import graph.
    for (const file of ['package.json', 'build/sha256.min.js', 'build/sha256.min.mjs']) {
      const name = path.join('node_modules/js-sha256', file);
      cpSync(path.join(root, name), path.join(stage, name));
    }
    writeNotices(root, stage, result.metafile.inputs);
    rmSync(target, { recursive: true, force: true });
    renameSync(stage, target);
    return target;
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

export function packWorkbenchRuntime(root = repositoryRoot) {
  const directory = path.join(root, workbenchRuntimeDir);
  const files = [];
  const contents = [];
  function collect(prefix) {
    const entries = readdirSync(path.join(directory, prefix), { withFileTypes: true });
    entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    for (const item of entries) {
      const name = path.posix.join(prefix, item.name);
      if (item.isDirectory()) collect(name);
      else if (item.isFile()) {
        const bytes = readFileSync(path.join(directory, name));
        contents.push(bytes);
        files.push({ name, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
      } else throw new Error('Invalid runtime file: ' + name);
    }
  }
  collect('');
  const id = createHash('sha256').update(JSON.stringify(files)).digest('hex');
  return { id, files, payload: gzipSync(Buffer.concat(contents), { level: 9 }).toString('base64') };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log('Built ' + path.relative(repositoryRoot, await buildWorkbenchRuntime()));
}
