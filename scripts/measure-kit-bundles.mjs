#!/usr/bin/env node
/**
 * Measures how much toolkit code a scene bundles for a given import: the engine alone, the full catalog, every kit, and the
 * handling rules entry (which must bundle no models) and the data layer entry (which must bundle only @opsorama/core/data).
 * Each entry is bundled with esbuild (ESM, minified, browser platform) with `three` external, so the numbers cover Opsorama code
 * (@opsorama/core, @opsorama/three, @opsorama/objects) only. Prints minified and gzip sizes and the number of catalog modules included.
 *
 * Usage:
 *   pnpm measure:bundles   Print the measurements.
 *   pnpm check:bundles     Also report each entry over its minified budget in BUDGETS_KIB as a warning, and fail (exit 1)
 *                          only when the handling rules entry bundles a model or the renderer.
 *
 * Budgets are a contribution signal, not a gate: an entry over its budget prints a warning (on GitHub Actions also a
 * `::warning` annotation on the pull request) and the check still passes. A contributor who sees it either finds the import
 * that grew the bundle (the metafile lists every input) or, when the growth is the expected cost of the change, raises the
 * budget in BUDGETS_KIB with a note below that explains it. The handling rules boundary stays an error: it is an
 * architecture rule, not a size.
 */
import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/**
 * Minified size budgets in KiB, about 10% above the November 5, 2026 measurements with `sideEffects: false` declared
 * (engine 59.6, catalog 308.1, largest single kit 116.1 for vehicles); the handling budget is about 10% above its first measurement
 * on November 22, 2026 (26.7, core included). On November 22, 2026 core scene validation (problem collectors with located
 * messages and actionable fixes, used by the store, the route follower, controllers and catalog factories) grew the engine from
 * 61.5 to 66.9 and the largest kit (vehicles) from 126.8 to 133.0, so the engine budget was raised from 66 to 74 and the kit
 * budget from 130 to 146, about 10% above the new measurements. On November 22, 2026 the camera API (camera settings and view
 * checks in core, the camera rig, perspective projection, timed transitions and change events in the renderer) grew the engine
 * from 66.9 to 74.6 (gzip 25.3 to 27.8), the catalog from 324.6 to 332.4 and the largest kit (vehicles) from 133.0 to 140.7, so
 * the engine budget was raised from 74 to 82, about 10% above the new measurement. Every kit and catalog entry bundles the
 * renderer (`createSceneRenderer`) as well, so renderer growth adds the same amount to each of them. On November 22, 2026 touch
 * gestures (one-finger pan, pinch zoom, two-finger orbit; `gestures.ts` replaced the mouse-only pan module, 2.2 → 6.0 KiB
 * minified on its own) grew every renderer entry by 3.9 KiB (gzip 1.4): the engine from 79.8 to 83.7, the catalog from 337.6
 * to 341.6 and the largest kit (vehicles) from 145.9 to 149.8, so the engine, catalog and kit budgets were each raised by 6,
 * the measured growth plus a margin of about 2. On November 22, 2026 the engine hooks (pointer events with node and world
 * point, the frame hook with fixed simulation steps and renderer plugins, with their validation messages; the new modules are
 * frame-clock.ts 2.0, plugins.ts 1.3 and pointer.ts 1.1 KiB minified) grew every renderer entry by 6.8 KiB (gzip 2.5): the
 * engine from 83.7 to 90.5, the catalog from 341.6 to 348.4 and the largest kit (vehicles) from 149.8 to 156.6, so the engine,
 * catalog and kit budgets were each raised by 9, the measured growth plus a margin of about 2. Later on November 22, 2026
 * the shape, line and group nodes (their validation rules and messages in core, and nodes.ts with the unit shape geometry,
 * the line tube and the shared node builder in the renderer) grew every renderer entry by 5.0 KiB (gzip 1.7): the engine
 * from 90.5 to 95.5, the catalog from 348.4 to 353.4 and the largest kit (vehicles) from 156.6 to 161.6, so the engine,
 * catalog and kit budgets were each raised by 7, the measured growth plus a margin of about 2. On November 23, 2026 the
 * renderer lifecycle fixes (a failing node reported per node with an empty stand-in, missing attachment anchors, a lost
 * context ending the load, a single teardown, gestures kept across a resize, the pixel ratio following the display, group
 * brackets following their contents, with their error messages; scene-build.ts 0.9 and pixel-ratio.ts 0.3 KiB minified)
 * grew every renderer entry by 2.7 KiB (gzip 1.0): the engine from 100.6 to 103.3, the catalog from 358.5 to 361.1 and the
 * largest kit (vehicles) from 166.7 to 169.4, so the engine, catalog and kit budgets were each raised by 4, the measured
 * growth plus a margin of about 1. Later on November 23, 2026 the renderer performance work (node signatures cached per node
 * object, a node loop skipped for selection, hover, zoom and camera changes, linear node cleanup, one shared pointer raycast
 * per frame, label layout with cached widths and a collision grid, off-screen frames that skip drawing, and the work counters
 * of `getDiagnostics().work`; the new modules are labels.ts 1.1, pointer-frame.ts 0.7, node-signature.ts 0.5 and
 * visibility.ts 0.3 KiB minified) grew every renderer entry by 5.2 KiB (gzip 2.2): the engine from 103.3 to 108.5, the
 * catalog from 361.1 to 366.3 and the largest kit (vehicles) from 169.4 to 174.5, so the engine, catalog and kit budgets
 * were each raised by 7, the measured growth plus a margin of about 2. On November 24, 2026 HTML over nodes
 * (`SceneRenderer.attachHtml`: node-html.ts with its option checks and actionable errors, the per-frame projection and the
 * pointer guard in the renderer) grew every renderer entry by 3.3 KiB (gzip 1.3): the engine from 112.4 to 115.7, the
 * catalog from 370.4 to 373.8 and the largest kit (vehicles) from 178.5 to 181.8, so the engine budget was raised from 115
 * to 118, the catalog budget from 373 to 376 and the kit budget from 179 to 184, each about 2 above the new measurement.
 * On November 25, 2026 the `goods` object (goods.ts: six real-size goods items, `goodsPart` and the `options.goods`
 * validation, used by the store shelving, shopping cart, hand basket, put wall and tote) and the shared warehouse carton
 * (`casePart` in shelves, flow racks and cages) grew the catalog to 378.0 KiB (gzip 130.3) and the largest kit entry, work
 * items with furniture, to 183.9; the catalog budget was raised from 376 to 380 and the kit budget from 184 to 187, each
 * about 2 above the new measurement. Later on November 25, 2026 tints and ghost targets (highlights.ts: `setHighlights`
 * with its shells per node; pick-targets.ts: ghost copies of a node or a built model at a node anchor or a world position,
 * with their checks and messages, and the glow halo shader) grew every renderer entry by about 6 KiB: the engine to 121.7,
 * the catalog from 378.0 to 384.0 and the largest kit entry, work items with furniture, from 183.9 to 189.9, so the engine
 * budget was raised from 118 to 123, the catalog budget from 380 to 385 and the kit budget from 187 to 191, each about 1 above
 * the new measurement.
 * On November 29, 2026 the data layer entry (@opsorama/core/data: sources, freshnessOf and bindScene) measured 8.5; its
 * budget is 9.5, about 10% above. Later that day keyedCollection, recordings (validateRecording, replaySource, recordSource) and
 * sceneClock brought the whole subpath to 18.7; its budget is 20.5, about 10% above.
 * On December 1, 2026 steered front wheels (steering.ts with `steeredWheel` and `steerWheels` in the
 * truck, delivery van and tractor, and the speed and turn rate that the renderer measures for `AssetFrame.locomotion`) grew
 * the engine from 121.7 to 122.1, the catalog from 384.3 to 385.4 (gzip 132.3 to 132.7) and the vehicles kit from 188.7 to
 * 189.8, so the catalog budget was raised from 385 to 387, about 2 above the new measurement.
 * December 15, 2026: dynamic ambient occlusion, its shaders and the live effect settings added about 4.9 KiB
 * minified (2 KiB gzip) to shared renderer entries. Allow 6 KiB more for the engine, catalog and kits.
 * December 16, 2026: the configurable aisle geometry and bay validation raised the full catalog from 392.1
 * to 394.8 KiB minified (135.4 to 136.3 KiB gzip). Allow 3 KiB for the new model and keep the kit limits.
 * On December 6, 2026 the car (vehicles kit) and the parking kit (parking bay, bay lock, pay station, parking sign and
 * carport, with their descriptors and label surfaces) grew the catalog from 385.4 to 398.8 (gzip 137.0), the vehicles kit
 * from 189.8 to 194.6 and work items with furniture, which carry every label surface, to 192.5, so the catalog budget was
 * raised from 387 to 400 and the kit budget from 191 to 196, about 1.5 above the new measurements. Later that day the
 * rounded car body and the rapid charger grew the catalog to 400.8 (gzip 137.7) and the vehicles kit to 195.2, so the
 * catalog budget was raised from 400 to 402.
 * December 16, 2026: merging the car park branch (car, parking kit, rapid charger) into the ambient occlusion and
 * aisle changes measured 409.0 KiB for the full catalog (140.9 gzip), 201.3 for the vehicles kit, 197.2 for the
 * restaurant kit and 198.9 for work items with furniture, so the catalog budget is 411 and the kit budget 203.
 * Raise a budget only with a note that explains the growth.
 */
const BUDGETS_KIB = { engine: 129, catalog: 411, kit: 203, handling: 30, data: 9.5, dataAll: 20.5 };
const camel = name => name.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase()) + 'Kit';
// Kits are the subpaths whose source is in src/kits/; the root and other entries such as ./handling are not kits.
const kits = Object.entries(JSON.parse(fs.readFileSync(path.join(root, 'packages/objects/package.json'), 'utf8')).exports).filter(([, source]) => source.startsWith('./src/kits/')).map(([key]) => key.slice(2));
const entries = [
  // `rulesOnly`: the entry must bundle no model and no renderer code, only @opsorama/core and the handling modules.
  { name: 'handling rules (no models)', budget: BUDGETS_KIB.handling, rulesOnly: true, contents: `import { createHandlingState, handlingItemPolicy, bindMoveMode } from '@opsorama/objects/handling'; globalThis.x = [createHandlingState, handlingItemPolicy, bindMoveMode];` },
  // `dataOnly`: the data layer must bundle only its own modules, not the scene store, the renderer or the catalog.
  { name: 'core data (sources, bindScene)', budget: BUDGETS_KIB.data, dataOnly: true, contents: `import { staticSource, pollingSource, pushSource, combineSources, freshnessOf, bindScene } from '@opsorama/core/data'; globalThis.x = [staticSource, pollingSource, pushSource, combineSources, freshnessOf, bindScene];` },
  { name: 'core data (whole subpath)', budget: BUDGETS_KIB.dataAll, dataOnly: true, contents: `import { staticSource, pollingSource, pushSource, combineSources, freshnessOf, bindScene, keyedCollection, replaySource, recordSource, sceneClock, validateRecording } from '@opsorama/core/data'; globalThis.x = [staticSource, pollingSource, pushSource, combineSources, freshnessOf, bindScene, keyedCollection, replaySource, recordSource, sceneClock, validateRecording];` },
  { name: 'engine only (createSceneRenderer)', budget: BUDGETS_KIB.engine, contents: `import { createSceneRenderer } from '@opsorama/three'; globalThis.x = createSceneRenderer;` },
  { name: 'full catalog (catalogAssets)', budget: BUDGETS_KIB.catalog, contents: `import { createSceneRenderer } from '@opsorama/three'; import { catalogAssets } from '@opsorama/objects'; globalThis.x = [createSceneRenderer, catalogAssets];` },
  ...kits.map(kit => ({ name: `kit ${kit}`, budget: BUDGETS_KIB.kit, contents: `import { createSceneRenderer } from '@opsorama/three'; import { ${camel(kit)} } from '@opsorama/objects/${kit}'; globalThis.x = [createSceneRenderer, ${camel(kit)}];` })),
  { name: 'two kits (work-items + furniture)', budget: BUDGETS_KIB.kit, contents: `import { createSceneRenderer, createAssetRegistry } from '@opsorama/three'; import { workItemsKit } from '@opsorama/objects/work-items'; import { furnitureKit } from '@opsorama/objects/furniture'; globalThis.x = [createSceneRenderer, createAssetRegistry(workItemsKit, furnitureKit)];` },
];
const check = process.argv.includes('--check');
/** Over-budget entries: warnings. Boundary violations: errors. */
const warnings = [], errors = [];
for (const { name, budget, contents, rulesOnly, dataOnly } of entries) {
  const result = await esbuild.build({ stdin: { contents, resolveDir: root, loader: 'ts' }, bundle: true, minify: true, format: 'esm', platform: 'browser', external: ['three', 'three/*'], write: false, metafile: true, logLevel: 'silent' });
  const code = result.outputFiles[0].contents, size = code.length / 1024;
  if (rulesOnly) {
    const extra = Object.keys(result.metafile.inputs).filter(file => file.includes('packages/three/src/') || file.includes('packages/objects/src/') && !file.includes('packages/objects/src/handling/'));
    const three = Object.values(result.metafile.outputs).some(output => output.imports.some(item => item.path === 'three' || item.path.startsWith('three/')));
    if (extra.length || three) errors.push(`${name}: must bundle only @opsorama/core and the handling modules, but includes ${[...extra, ...(three ? ['three'] : [])].join(', ')}.`);
  }
  if (dataOnly) {
    const extra = Object.keys(result.metafile.inputs).filter(file => file.includes('packages/') && !file.includes('packages/core/src/data/'));
    if (extra.length) errors.push(`${name}: must bundle only the modules of @opsorama/core/data, but includes ${extra.join(', ')}.`);
  }
  const modules = Object.keys(result.metafile.inputs).filter(file => file.includes('packages/objects/src/')).length;
  console.log(`${name.padEnd(36)} ${size.toFixed(1).padStart(7)} KiB min  ${(zlib.gzipSync(code).length / 1024).toFixed(1).padStart(6)} KiB gzip  catalog modules: ${String(modules).padStart(2)}  budget ${budget} KiB`);
  if (size > budget) warnings.push(`${name}: ${size.toFixed(1)} KiB exceeds the ${budget} KiB budget. Find the new import with the metafile, or, if the growth is the expected cost of the change, raise BUDGETS_KIB in scripts/measure-kit-bundles.mjs with a note that explains it.`);
}
if (check) {
  // GitHub Actions turns these lines into annotations on the pull request.
  const annotate = (level, message) => console.log(process.env.GITHUB_ACTIONS ? `::${level} title=Bundle budget::${message}` : `${level}: ${message}`);
  warnings.forEach(message => annotate('warning', message));
  errors.forEach(message => annotate('error', message));
  if (errors.length) process.exit(1);
  console.log(warnings.length ? `${warnings.length} bundle budget warning(s); the check passes. Explain the growth in the pull request or raise the budget with a note.` : 'All bundle budgets met.');
}
