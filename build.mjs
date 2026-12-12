import { build } from 'esbuild';
import { copyFile, mkdir, rm } from 'node:fs/promises';

await rm('dist', { recursive: true, force: true });
await mkdir('dist', { recursive: true });

const common = { bundle: true, sourcemap: true, logLevel: 'warning' };

await Promise.all([
  // Renderer: browser bundle (the SDK renderer entry + protobuf decoding).
  build({
    ...common,
    entryPoints: ['src/renderer/app.js'],
    outfile: 'dist/renderer.js',
    format: 'iife',
    platform: 'browser',
    target: 'chrome140',
  }),
  // Styles with locally bundled fonts and icons (the app works offline, CSP is 'self').
  build({
    ...common,
    entryPoints: ['src/renderer/styles.css'],
    outfile: 'dist/styles.css',
    loader: { '.woff2': 'file', '.woff': 'file', '.ttf': 'file', '.svg': 'file' },
    assetNames: 'assets/[name]-[hash]',
  }),
  // Preload: runs sandboxed, so it must be one CommonJS file that only requires `electron`.
  build({
    ...common,
    entryPoints: ['src/preload/preload.cjs'],
    outfile: 'dist/preload.cjs',
    format: 'cjs',
    platform: 'node',
    external: ['electron'],
    target: 'node22',
  }),
  copyFile('src/renderer/index.html', 'dist/index.html'),
]);
