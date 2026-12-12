import { build } from 'esbuild';
import { copyFile, mkdir } from 'node:fs/promises';

await mkdir('dist', { recursive: true });

await Promise.all([
  // Renderer: browser bundle (the SDK renderer entry + protobuf decoding).
  build({
    entryPoints: ['src/renderer/app.js'],
    outfile: 'dist/renderer.js',
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'chrome140',
    sourcemap: true,
    logLevel: 'warning',
  }),
  // Preload: runs sandboxed, so it must be one CommonJS file that only requires `electron`.
  build({
    entryPoints: ['src/preload/preload.cjs'],
    outfile: 'dist/preload.cjs',
    bundle: true,
    format: 'cjs',
    platform: 'node',
    external: ['electron'],
    target: 'node22',
    sourcemap: true,
    logLevel: 'warning',
  }),
  copyFile('src/renderer/index.html', 'dist/index.html'),
  copyFile('src/renderer/styles.css', 'dist/styles.css'),
]);
