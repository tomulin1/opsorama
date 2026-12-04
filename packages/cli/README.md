# @opsorama/cli

The `opsorama` command for Opsorama 3D scenes.

- `opsorama check` checks scene files (`SceneDefinition` JSON) against the scene rules and the whole object catalog, without a browser.
- `opsorama render` renders a scene to a PNG image in headless Chromium, with the same renderer and catalog your application uses.
- `opsorama edit` opens a scene file in the visual scene editor and keeps the file in sync; `opsorama editor` commands let a coding agent read and change the open scene while you watch, adjust and undo.
- `opsorama catalog`, `opsorama docs` and `opsorama skill` give coding agents the object catalog, the documentation and the agent skill of the installed version, without the repository or network access.

People, CI jobs and AI coding agents can build a scene and verify both its structure and its look from a terminal.

## Install

```sh
npm install --save-dev @opsorama/cli
# for opsorama render:
npm install --save-dev playwright-core
npx playwright install chromium
```

Node.js 22 or newer. `playwright-core` is an optional peer dependency that only `render` needs. Instead of Playwright's Chromium, `render` can use an installed Chrome or Edge with `--channel chrome` or `--channel msedge`.

## Check

```sh
npx opsorama check scene.json other-scene.json
```

Every problem is printed with its JSON Pointer path, its rule ID from `SCENE_RULES`, a message and a fix. An unknown asset name gets the closest catalog name, for example `Unknown asset: forklif. Did you mean forklift?`. Warnings (`unknown-key`, usually a typo) fail the check only with `--strict`.

## Render

```sh
npx opsorama render scene.json -o scene.png --width 1280 --height 800 --scale 2
npx opsorama render scene.json --settings settings.json --css src/app.css
```

The scene is checked first, and a scene with errors is not rendered. The image is written next to the scene file unless `-o` names a path, and relative image `src` values resolve against the scene file's directory. `--settings` takes a JSON file with scene settings (`SceneSettingsPatch`: theme, camera, zoom, labels and others). `motion` defaults to `false`, so models and routes hold still and repeated renders match. Node labels are HTML buttons (`.kit-node-label`): they get a default style, and `--css` loads your application's stylesheet after it.

Render errors are printed and fail the command, but the image is still written. Examples are a node whose model fails to build or an image that fails to load.

## Catalog, documentation and the agent skill

```sh
npx opsorama catalog search pallet truck     # models matching every word, with their kit import
npx opsorama catalog search --kit vehicles   # every model of one kit
npx opsorama catalog show forklift           # size, node fields and options, anchors, slots, palette roles, example node
npx opsorama docs                            # list the documentation pages
npx opsorama docs camera                     # print one page as Markdown (also api/cli, objects/forklift, ...)
npx opsorama skill                           # install the agent skill into .claude/skills/opsorama/SKILL.md
```

The documentation pages and the skill ship with the package, so they match the installed version. `opsorama skill --dir <path>` installs into another skills directory, and `--print` prints the skill, for example to add it to `AGENTS.md`. Run `opsorama skill` again after updating the package. It replaces a copy nobody edited and asks for `--force` before replacing local edits.

## Edit visually, with a coding agent

```sh
npx opsorama edit warehouse.json             # opens the editor; Ctrl+C stops
npx opsorama editor state --selection        # JSON: scene, revision, the person's selection, problems
npx opsorama editor apply ops.json --label "Add aisle B" --base-revision 4
npx opsorama editor capture -o view.png      # the editor's view as an image
npx opsorama editor watch                    # one JSON line per change or selection
```

`opsorama edit` starts a local bridge on 127.0.0.1 with a random session token and serves the page of the scene builder (`@opsorama/scene-builder`, an optional peer dependency: `npm install --save-dev @opsorama/scene-builder`), so it works offline. The `editor` commands do not need it. Every change in the editor is written to the file at once; a change another program makes to the file is loaded as one undoable step. `--settings settings.json` keeps a settings file in sync too, `--port` chooses the port and `--no-open` prints the address instead of opening a browser.

The `editor` commands find the bridge through `.opsorama/editor.json`, which `opsorama edit` writes in its working directory with the session token; run them from that directory or below it, and keep `.opsorama/` out of version control. `editor apply` takes an array of scene operations (see `@opsorama/editor`) or `{ "operations": [...], "label": "..." }` from a file or stdin (`-`). It applies them as one transaction with the editor's rules: all or nothing, no new scene errors, and with `--base-revision` no node the person changed since (`stale-node`). Nodes stand on the floor: a position height other than 0 becomes 0 (except for carried nodes) and the result lists those nodes in `placedOnFloor`. The change appears live and the person can undo it. Without an editor page open, it applies to the file directly.

This is how a coding agent that runs on your machine, such as Claude Code with a Pro or Max plan, edits scenes with you: it uses its own plan, and Opsorama needs no API key.

## Your own models

```ts
// assets.ts
import * as THREE from 'three';
import type { AssetNode } from '@opsorama/core';

const beacon = (node: AssetNode) => new THREE.Mesh(new THREE.ConeGeometry(0.4, 1.2, 16), new THREE.MeshStandardMaterial({ color: '#e0442f' }));
beacon.validate = (node: AssetNode) => { if (node.options) throw new Error('Asset beacon does not accept options.'); };
export default { beacon };
```

```sh
npx opsorama check scene.json --assets assets.ts
npx opsorama render scene.json --assets assets.ts
```

The module's default export, or its `assets` export, is an object of asset factories. They are added to the catalog, and their names must not repeat catalog names. The module may be JavaScript or TypeScript and may import `three`, `@opsorama/three` and `@opsorama/core`. The command bundles it with its own copies of these packages, so your factories and the renderer share one three.js.

## Output and exit status

`--json` prints machine-readable results with the same paths, rules and fixes as `validateScene`. For `render`, the output also includes `out`, `errors` and the renderer's `diagnostics` (`objects`, `loaded`, `drawCalls`, `geometries`, `textures`, `instanceBatches`, `instances`).

Exit status:

- `0`: everything passed.
- `1`: a scene has errors, rendering reported errors, or the editor refused operations.
- `2`: a usage or tool error, such as an unknown option, an unknown asset or documentation topic, invalid settings, a browser that cannot start or no running editor.

## From code

```ts
import { checkSceneFile, formatReport, renderScene } from '@opsorama/cli';

const report = checkSceneFile('scene.json');
console.log(formatReport(report));
const { problems, errors, diagnostics } = await renderScene({ scene: { schemaVersion: 1, nodes: [] }, out: 'scene.png' });
```

The package also exports `checkScene`, `reportPassed`, `loadAssetModule`, `sceneRegistry`, `startEditBridge` (the bridge of `opsorama edit`), `editorState`, `editorApply`, `editorCapture`, `editorWatch`, `findConnection` and `run`. `run` runs the command in-process and returns its output and exit status. The agent tools are exported as well: `searchCatalog`, `describeAsset`, `catalogEntries`, `docTopics`, `findDocTopic` and `installSkill`.
