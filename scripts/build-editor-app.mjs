#!/usr/bin/env node
/**
 * Builds the editor page that `opsorama edit` serves: apps/site/src/features/editor/standalone.tsx bundled with React,
 * the renderer and the catalog into packages/cli/dist/editor-app (index.html, editor.js, editor.css). The page uses the
 * website's editor code and styles; next/image is replaced by a plain image and Tailwind by its base reset. Run by `pnpm build:packages cli`.
 * Usage: node scripts/build-editor-app.mjs [output-directory]
 */
import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const site = path.join(root, 'apps/site');
const out = path.resolve(process.argv[2] ?? path.join(root, 'packages/cli/dist/editor-app'));

const siteAliases = {
  name: 'site-aliases',
  setup(build) {
    build.onResolve({ filter: /^@\// }, args => build.resolve(`./${args.path.slice(2)}`, { kind: args.kind, resolveDir: path.join(site, 'src') }));
    build.onResolve({ filter: /^next\/image$/ }, () => ({ path: path.join(root, 'scripts/editor-app/next-image.tsx') }));
    // The website's Tailwind entry: the editor uses no utility classes, only Tailwind's base reset.
    build.onResolve({ filter: /^tailwindcss$/ }, args => args.kind === 'import-rule' ? build.resolve('tailwindcss/preflight.css', { kind: args.kind, resolveDir: site }) : undefined);
  },
};

fs.rmSync(out, { recursive: true, force: true });
const result = await esbuild.build({
  entryPoints: { editor: path.join(site, 'src/features/editor/standalone.tsx') },
  outdir: out, bundle: true, format: 'esm', platform: 'browser', target: 'es2022', minify: true, sourcemap: false, legalComments: 'none',
  jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' }, loader: { '.woff2': 'file', '.png': 'file', '.svg': 'file' },
  nodePaths: [path.join(site, 'node_modules')], absWorkingDir: site, plugins: [siteAliases], logLevel: 'warning', metafile: true,
  // Kits import '../options' for its type augmentation only; dropping that import is intended.
  logOverride: { 'ignored-bare-import': 'silent' },
});
fs.writeFileSync(path.join(out, 'index.html'), `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>Scene editor · Opsorama</title>
<link rel="stylesheet" href="editor.css">
</head>
<body><div id="root"></div><script type="module" src="editor.js"></script></body>
</html>
`);
const size = Object.entries(result.metafile.outputs).reduce((total, [, output]) => total + output.bytes, 0);
console.log(`built the editor page into ${path.relative(root, out)}: ${(size / 1024 / 1024).toFixed(2)} MB`);
