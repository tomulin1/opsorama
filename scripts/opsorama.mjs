#!/usr/bin/env node
/**
 * Runs the `opsorama` command from source in this repository. Workspace packages export TypeScript sources, which Node
 * cannot import directly, so esbuild bundles packages/cli/src/bin.ts first. The bundle sits in packages/cli/.dev/ (git-ignored)
 * so the command resolves its packages and package.json from the CLI package, as the installed command does from dist/.
 * Usage: pnpm opsorama check scene.json   |   pnpm opsorama render scene.json -o scene.png   |   pnpm opsorama edit scene.json
 */
import * as esbuild from 'esbuild';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { writeAgentData } from './lib/agent-data.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outfile = path.join(root, 'packages/cli/.dev/bin.mjs');
await esbuild.build({
  entryPoints: [path.join(root, 'packages/cli/src/bin.ts')], bundle: true, format: 'esm', platform: 'node', target: 'node22', outfile, logLevel: 'error',
  // Kept external: esbuild and playwright-core load native or browser binaries, and opsorama edit finds the scene builder's
  // page through its package; the page bundle resolves the rest itself.
  external: ['esbuild', 'playwright-core', '@opsorama/scene-builder'],
});
// opsorama docs and opsorama skill read the documentation pages and the skill from agent/ next to the command.
if (['docs', 'skill'].includes(process.argv[2])) await writeAgentData(path.join(root, 'packages/cli/.dev/agent'));
// opsorama edit serves the page of @opsorama/scene-builder (dist/app); build it once (pnpm build:packages scene-builder rebuilds it).
if (process.argv[2] === 'edit' && !fs.existsSync(path.join(root, 'packages/scene-builder/dist/app/index.html'))) execFileSync(process.execPath, [path.join(root, 'scripts/build-scene-builder-app.mjs')], { stdio: 'inherit' });
await import(pathToFileURL(outfile).href);
