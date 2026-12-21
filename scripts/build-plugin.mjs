import { build, context } from 'esbuild';
import { buildWorkbenchRuntime, packWorkbenchRuntime } from './build-workbench-runtime.mjs';

await buildWorkbenchRuntime();
const options = {
  entryPoints: ['src/main.ts'], bundle: true, external: ['obsidian'], platform: 'node',
  target: 'es2018', format: 'cjs', outfile: 'main.js', logLevel: 'info',
  define: { __WORKBENCH_RUNTIME__: JSON.stringify(packWorkbenchRuntime()) },
};
if (process.argv.includes('--watch')) {
  const watcher = await context(options);
  await watcher.watch();
} else {
  await build(options);
}
