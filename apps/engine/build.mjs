import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('.', import.meta.url));
process.chdir(root);
import { build } from 'esbuild';
import { cpSync, mkdirSync } from 'node:fs';

const common = { absWorkingDir: root, bundle: true, sourcemap: true, logLevel: 'warning' };
const nodeCommon = { ...common, platform: 'node', format: 'cjs', target: 'node22', external: ['electron', 'ffmpeg-static', 'ffprobe-static', 'bufferutil', 'utf-8-validate'] };

mkdirSync('dist/audio-host', { recursive: true });
await Promise.all([
  build({ ...nodeCommon, entryPoints: { main: 'src/main/main.ts', 'server-only': 'src/main/server-only.ts', preload: 'src/main/preload.ts' }, outdir: 'dist', outExtension: { '.js': '.cjs' } }),
  build({ ...common, platform: 'browser', format: 'iife', target: 'chrome130', entryPoints: { host: 'src/audio-host/host.ts' }, outdir: 'dist/audio-host' }),
]);
cpSync('src/audio-host/index.html', 'dist/audio-host/index.html');
console.log('engine: zostavené');
