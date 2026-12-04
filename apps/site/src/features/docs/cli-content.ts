import type { DocArticle } from './content';

/** The opsorama command line from @opsorama/cli: checking, rendering and visually editing scene files. */
export const cliArticle: DocArticle = {
  slug: 'api/cli', title: 'Command line', category: 'API REFERENCE',
  description: 'Check scene files without a browser, render a scene to a PNG image in headless Chromium, edit a scene file in the visual editor together with a coding agent, search the object catalog, read the documentation and install the agent skill, so people, CI jobs and coding agents can build and verify scenes from a terminal.',
  sections: [
    { id: 'install', title: 'Install', paragraphs: [
      '@opsorama/cli provides the opsorama command for Node.js 22 or newer. It checks scene files (SceneDefinition JSON) against the scene rules and the object catalog, renders them with the same renderer and catalog your application uses, and gives coding agents the catalog, the documentation pages and the agent skill of the installed version, with no network access.',
      'Checking needs nothing else. Rendering runs headless Chromium through playwright-core, an optional peer dependency: install it and its browser once, or use an installed Chrome or Edge with --channel chrome or --channel msedge. The editor page of opsorama edit comes from @opsorama/scene-builder, another optional peer dependency.',
    ], code: `npm install --save-dev @opsorama/cli
# for opsorama render:
npm install --save-dev playwright-core
npx playwright install chromium
# for the editor page of opsorama edit:
npm install --save-dev @opsorama/scene-builder`, language: 'bash' },
    { id: 'check', title: 'Check scene files', paragraphs: [
      'opsorama check runs validateScene with assetValidator over the whole object catalog, so it reports the scene rules, unknown asset names (with the closest catalog name) and options a model does not accept. It accepts several files and prints every problem with its JSON Pointer path, rule, message and fix.',
      'Warnings (unknown-key, usually a typo) do not fail the check unless you pass --strict. A file that cannot be read or is not JSON is reported as an error.',
    ], code: `$ npx opsorama check scene.json
scene.json: 1 error, 1 warning
  error   /nodes/1  [asset-validator]  node lift
          Unknown asset: forklif. Did you mean forklift? Add its AssetFactory to the renderer's assets option, ...
          Fix: Change the node so its asset factory accepts it: ...
  warning /nodes/2/colour  [unknown-key]  node bar
          Unknown key "colour" on shape node bar; it is ignored.
          Fix: Did you mean "color"? Otherwise remove "colour".`, language: 'text' },
    { id: 'render', title: 'Render a scene to an image', paragraphs: [
      'opsorama render checks the scene first and stops on errors. Otherwise it renders the scene in headless Chromium with software WebGL and writes a PNG, by default next to the scene file (scene.json becomes scene.png). Relative image src values resolve against the scene file\'s directory.',
      'Settings such as theme, camera, zoom or labels come from a JSON file with --settings (SceneSettingsPatch). motion defaults to false, so models and routes hold still and repeated renders of the same scene match. Node labels get a default style; pass your application\'s stylesheet with --css to render them as your application does.',
      'Errors while rendering, such as a node whose model fails to build or an image that fails to load, are printed and fail the command, but the image is still written so you can see the rest of the scene.',
    ], code: `npx opsorama render scene.json -o images/scene.png --width 1280 --height 800 --scale 2
npx opsorama render scene.json --settings settings.json --css src/app.css`, language: 'bash' },
    { id: 'catalog', title: 'Find catalog models', paragraphs: [
      'opsorama catalog search <words> lists the models whose asset name, display name, kit, category or purpose contain every word, best match first, with the kit to import. --kit limits the search to one kit and --limit sets how many results to print (default 20); without words it lists every model.',
      'opsorama catalog show <asset> prints one model from its descriptor: the kit import, its size, the node fields and options it accepts with their types and defaults, anchors for attachments, interaction slots, palette roles, states, motion, documented limits and a minimal node that passes opsorama check. An unknown name gets the closest catalog name.',
    ], code: `$ npx opsorama catalog search pallet truck
pallet-jack  Pallet jack (Vehicles). A hand pallet truck for short moves inside a warehouse or store.  [vehiclesKit from @opsorama/objects/vehicles]

$ npx opsorama catalog show forklift
forklift: Forklift (Vehicles)
Import: import { vehiclesKit } from '@opsorama/objects/vehicles';  (or catalogAssets from '@opsorama/objects')
Size: 1.3 × 2.37 × 2.94 m (width × height × depth); pivot model-origin, forward +z, up +y
...`, language: 'text' },
    { id: 'docs', title: 'Documentation and the agent skill', paragraphs: [
      'The package carries this documentation as Markdown for its own version. opsorama docs lists the pages; opsorama docs <topic> prints one, by its path after /docs/ (camera, api/renderer, objects/forklift), by the last part of the path (cli) or by its title.',
      'opsorama skill installs the Opsorama agent skill into .claude/skills/opsorama/SKILL.md in the working directory, where Claude Code finds project skills; --dir chooses another skills directory and --print prints it, for example to copy into AGENTS.md. Run it again after updating the package: it replaces a copy that nobody edited (a .installed.json file next to it records what it wrote) and asks for --force before replacing an edited one.',
    ], code: `npx opsorama docs
npx opsorama docs camera
npx opsorama skill            # .claude/skills/opsorama/SKILL.md
npx opsorama skill --print > docs/opsorama-skill.md`, language: 'bash' },
    { id: 'edit', title: 'Edit a scene file visually, with an agent', paragraphs: [
      'opsorama edit scene.json opens the visual scene editor on a scene file and keeps the file in sync in both directions until you stop it with Ctrl+C. It starts a local bridge on 127.0.0.1 with a random session token, serves the page of the scene builder (@opsorama/scene-builder, an optional peer dependency) and opens it in your browser (--no-open prints the address instead). A missing file is created with an empty scene; a file with scene errors opens so you can fix it. Every change in the editor is written to the file at once, and a change another program makes to the file appears in the editor as one undoable step. Settings are saved only with --settings settings.json.',
      'Coding agents drive the open editor with opsorama editor commands from the same directory or below it (opsorama edit writes .opsorama/editor.json there, with the session token: keep .opsorama/ out of version control). They print JSON. editor state returns the scene, the revision, the person\'s selection, so "this rack" means what the person selected, and the problems; --selection and --region=x,z,width,depth narrow the nodes. editor apply takes a JSON file (or - for stdin) with an array of scene operations or { "operations": [...], "label": "..." } and applies them as one transaction with the editor\'s rules: all or nothing, no new scene errors, and with --base-revision no node the person changed since. Nodes stand on the floor: a position height other than 0 is set to 0 (except for nodes carried through an attachment) and the result lists those nodes in placedOnFloor. The change appears live in the editor and the person can undo it. editor capture saves the current view (--node centres one node) as a PNG, and editor watch prints one JSON line for each change and selection, so the agent sees the person\'s edits.',
      'This is how a Claude Pro or Max subscription, or any other coding agent plan, edits scenes with you: the agent runs on your machine and uses these commands; no API key is needed and nothing leaves your machine. Without an editor page open, editor apply still works on the file, with the same rules.',
    ], code: `npx opsorama edit warehouse.json
# in another terminal, or from your coding agent:
npx opsorama editor state --selection
echo '[{ "op": "update", "id": "rack-1", "set": { "position": [2, 0, -3] } }]' | npx opsorama editor apply - --label "Move rack-1" --base-revision 4
npx opsorama editor capture -o view.png
npx opsorama editor watch`, language: 'bash' },
    { id: 'options', title: 'Options', headers: ['Option', 'Command', 'Meaning'], rows: [
      ['--assets <module>', 'check, render', 'A JavaScript or TypeScript module whose default export or assets export is an object of your own asset factories; they are added to the catalog.'],
      ['--json', 'every command', 'Print the result as JSON: for check, ok and per file the problems; for render also out, errors and diagnostics; for catalog, docs and skill the same data as the text output.'],
      ['--kit <kit>, --limit <n>', 'catalog search', 'Search one kit only; most results to print (default 20).'],
      ['--dir <path>, --force, --print', 'skill', 'Skills directory (default .claude/skills); replace a changed SKILL.md; print the skill instead of writing it.'],
      ['--strict', 'check', 'Fail on warnings too.'],
      ['-o, --out <file.png>', 'render', 'Image path. Default: the scene path with .png.'],
      ['--settings <file.json>', 'render', 'Scene settings (SceneSettingsPatch). motion defaults to false.'],
      ['--css <file.css>', 'render', 'A stylesheet loaded after the default label style. Repeatable.'],
      ['--width, --height <px>', 'render', 'Image size in CSS pixels, 16 to 4096. Default 1280 × 800.'],
      ['--scale <ratio>', 'render', 'Device pixel ratio, greater than 0 and at most 4. Default 1.'],
      ['--channel <name>, --executable-path <path>', 'render', 'Use an installed Chrome or Edge, or another Chromium-based browser, instead of Playwright\'s Chromium.'],
      ['--timeout <ms>', 'render', 'Time to wait for the scene to load. Default 60000.'],
      ['--settings <file.json>', 'edit', 'A settings file to keep in sync too. Default: settings changes last for the session only.'],
      ['--port <n>, --no-open', 'edit', 'Port on 127.0.0.1 (default: a free port); print the editor address instead of opening a browser.'],
      ['--selection, --region=<x,z,w,d>', 'editor state', 'Only the selected nodes and the nodes holding them; only nodes positioned in this ground rectangle, in metres.'],
      ['--label <text>, --base-revision <n>, --group <name>', 'editor apply', 'Undo history label (default Agent edit); refuse the change if a node it touches changed after this revision; consecutive applies of one group undo as one step.'],
      ['-o, --out <file.png>, --node <id>', 'editor capture', 'Image path (default editor-view.png); centre this node in the image.'],
    ] },
    { id: 'assets', title: 'Your own models', paragraphs: [
      'A scene that uses your own asset factories passes their module with --assets. The module may import three, @opsorama/three and @opsorama/core; the command bundles it with its own copies of these packages, so the factories and the renderer share one three.js. Its names must not repeat catalog names.',
    ], code: `// assets.ts
import * as THREE from 'three';
import type { AssetNode } from '@opsorama/core';

const beacon = (node: AssetNode) => new THREE.Mesh(new THREE.ConeGeometry(0.4, 1.2, 16), new THREE.MeshStandardMaterial({ color: '#e0442f' }));
beacon.validate = (node: AssetNode) => { if (node.options) throw new Error('Asset beacon does not accept options.'); };
export default { beacon };

// npx opsorama check scene.json --assets assets.ts`, language: 'typescript' },
    { id: 'exit', title: 'Exit status and JSON output', paragraphs: [
      'The command exits with 0 when every file passed, 1 when a scene has errors, rendering reported errors or the editor refused operations, and 2 for a usage or tool error such as an unknown option, an unknown asset or topic, invalid settings, a browser that cannot start or no running editor. With --json, a render result also carries diagnostics from the renderer: objects, loaded, drawCalls, geometries, textures, instanceBatches and instances.',
    ], code: `{
  "ok": true,
  "file": "scene.json",
  "out": "/work/scene.png",
  "problems": [],
  "errors": [],
  "diagnostics": { "objects": 3, "loaded": true, "drawCalls": 10, "geometries": 7, "textures": 3, "instanceBatches": 0, "instances": 0 }
}`, language: 'json' },
    { id: 'api', title: 'From code', paragraphs: [
      'The same functions are exported for scripts and tests: checkScene(input, assets?) and checkSceneFile(file, assets?) return problems, formatReport prints a report, loadAssetModule(file) loads a module of your factories and sceneRegistry(custom?) merges them with the catalog. renderScene(options) returns problems, errors, diagnostics and the PNG bytes, startEditBridge(options) starts the editor bridge of opsorama edit, and run(args) runs the command in-process and returns its output and exit status.',
    ], code: `import { renderScene } from '@opsorama/cli';

const { problems, errors, png, diagnostics } = await renderScene({ scene, settings: { theme: 'midnight' }, out: 'scene.png' });`, language: 'typescript' },
    { id: 'agents', title: 'Working with coding agents', paragraphs: [
      'An agent that builds a scene can work from the terminal alone: find models with opsorama catalog search and show, read the page for each feature with opsorama docs, write the scene, run opsorama check after each change until it passes, then opsorama render and look at the image to confirm the layout, labels and colors. --json gives machine-readable output. Install the skill once with opsorama skill so the agent knows these steps. When the person wants to see and adjust the scene while the agent works, they run opsorama edit and the agent switches to the opsorama editor commands.',
    ] },
  ],
};
