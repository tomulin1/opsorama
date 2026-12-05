#!/usr/bin/env node
/**
 * Measures what one scene write costs outside the browser: `SceneStore.replace` itself, and the node signatures the renderer
 * computes afterwards for every new node object (`createNodeSignatureCache`, as the renderer's sync does). Two loads:
 *
 * - e-commerce: the dashboard's simulation advanced in 0.1 s steps, writing its nodes after each scene change, as the feed
 *   loop does ten times a second;
 * - mega: the Mega performance load written again unchanged, the cost of a write that changes nothing.
 *
 * Usage: `pnpm measure:store`. Prints node counts, median and mean milliseconds per write, and how many node objects were
 * new per write. Timings are from Node on the machine that runs it, not a browser; compare runs on one machine.
 */
import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const entry = `
import { createSceneStore } from '@opsorama/core';
import { createNodeSignatureCache } from './packages/three/src/node-signature';
import { createEcommerceSimulation } from './apps/site/src/features/ecommerce/simulation';
import { performanceNodes } from './apps/site/src/features/performance/model';
export { createSceneStore, createNodeSignatureCache, createEcommerceSimulation, performanceNodes };
`;
// Inside the workspace, so the bundle resolves the external Three.js from node_modules.
const dir = fs.mkdtempSync(path.join(root, 'apps/site/node_modules/.measure-store-writes-'));
const outfile = path.join(dir, 'bundle.mjs');
try {
  await esbuild.build({
    stdin: { contents: entry, resolveDir: root, loader: 'ts', sourcefile: 'measure-store-writes-entry.ts' },
    bundle: true, platform: 'node', format: 'esm', outfile, logLevel: 'error',
    // The simulation and its catalog imports load Three.js; keep it external like the package builds do.
    external: ['three', 'three/*'],
    nodePaths: [path.join(root, 'node_modules'), path.join(root, 'apps/site/node_modules')],
  });
  const { createSceneStore, createNodeSignatureCache, createEcommerceSimulation, performanceNodes } = await import(pathToFileURL(outfile).href);

  const stats = values => {
    const sorted = [...values].sort((a, b) => a - b);
    return { median: sorted[Math.floor(sorted.length / 2)], mean: values.reduce((sum, value) => sum + value, 0) / values.length };
  };
  const format = value => value.toFixed(3);

  /** Writes `next()` into a store `writes` times and measures replace and the renderer's signature work per write. */
  function measure(label, initial, next, writes) {
    const store = createSceneStore({ schemaVersion: 1, nodes: initial });
    const signatures = createNodeSignatureCache(); signatures.present('light', undefined);
    for (const node of store.getSnapshot().nodes) signatures.get(node);
    const replaceMs = [], signatureMs = [], fresh = [];
    let nodes = 0, revisions = 0;
    for (let i = 0; i < writes; i++) {
      const input = next(i);
      const before = store.getSnapshot().revision, computed = signatures.computed;
      const t0 = performance.now();
      store.replace(input);
      const t1 = performance.now();
      for (const node of store.getSnapshot().nodes) signatures.get(node);
      const t2 = performance.now();
      replaceMs.push(t1 - t0); signatureMs.push(t2 - t1); fresh.push(signatures.computed - computed);
      revisions += store.getSnapshot().revision - before; nodes = input.length;
    }
    const replace = stats(replaceMs), signature = stats(signatureMs), created = stats(fresh);
    console.log(`${label}: ${nodes} nodes, ${writes} writes, ${revisions} commits`);
    console.log(`  replace     median ${format(replace.median)} ms, mean ${format(replace.mean)} ms`);
    console.log(`  signatures  median ${format(signature.median)} ms, mean ${format(signature.mean)} ms`);
    console.log(`  new node objects per write: median ${created.median}, mean ${created.mean.toFixed(1)}`);
  }

  // E-commerce: warm the simulation up, then write after every scene change, as the feed loop does.
  const simulation = createEcommerceSimulation('peak');
  for (let i = 0; i < 300; i++) simulation.advance(.1);
  let seen = simulation.sceneRevision;
  measure('e-commerce (peak, 0.1 s steps)', simulation.nodes(), () => {
    for (let guard = 0; guard < 50 && simulation.sceneRevision === seen; guard++) simulation.advance(.1);
    seen = simulation.sceneRevision;
    return simulation.nodes();
  }, 400);
  simulation.dispose();

  // Mega: the same nodes written again, as a host that re-sends an unchanged snapshot does.
  const mega = performanceNodes('mega');
  measure('mega (unchanged rewrite)', mega, () => performanceNodes('mega'), 40);
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
