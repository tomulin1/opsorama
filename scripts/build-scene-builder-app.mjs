#!/usr/bin/env node
/**
 * Builds the page of @opsorama/scene-builder that `opsorama edit` serves: packages/scene-builder/src/app.tsx bundled with
 * React, the renderer and the catalog into packages/scene-builder/dist/app (index.html, app.js, app.css). Run by
 * `pnpm build:packages scene-builder`.
 * Usage: node scripts/build-scene-builder-app.mjs [output-directory]
 */
import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const builder = path.join(root, 'packages/scene-builder');
const out = path.resolve(process.argv[2] ?? path.join(builder, 'dist/app'));

fs.rmSync(out, { recursive: true, force: true });
const result = await esbuild.build({
  entryPoints: { app: path.join(builder, 'src/app.tsx') },
  outdir: out, bundle: true, format: 'esm', platform: 'browser', target: 'es2022', minify: true, sourcemap: false, legalComments: 'none',
  jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' }, absWorkingDir: builder, logLevel: 'warning', metafile: true,
  // Kits import '../options' for its type augmentation only; dropping that import is intended.
  logOverride: { 'ignored-bare-import': 'silent' },
});
fs.writeFileSync(path.join(out, 'index.html'), `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>Scene builder · Opsorama</title>
<link rel="stylesheet" href="app.css">
<style>html, body, #root { height: 100%; margin: 0; } body { background: #e9eff8; }</style>
</head>
<body><div id="root"></div><script type="module" src="app.js"></script></body>
</html>
`);
const size = Object.values(result.metafile.outputs).reduce((total, output) => total + output.bytes, 0);
console.log(`built the scene builder page into ${path.relative(root, out)}: ${(size / 1024 / 1024).toFixed(2)} MB`);
