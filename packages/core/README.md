# @opsorama/core

Framework-free scene model for Opsorama 3D scenes and dashboards: typed nodes (ground, zone, path, asset, marker, and the primitive shape, line, text, image and group), scene validation with located problems and a JSON Schema, immutable snapshots, validated settings, selection and subscriptions, plus containment, movement graphs, routes, interaction slots, behaviors with carried items and a generic item policy hook. No DOM, Three.js, React or Vue imports, so it runs anywhere, including servers and tests.

## Install

```sh
npm install @opsorama/core
```

## Usage

```ts
import { createSceneStore } from '@opsorama/core';

const store = createSceneStore({ schemaVersion: 1, nodes: [
  { id: 'floor', kind: 'ground', size: [20, 12] },
  { id: 'order-1', entityId: '1', kind: 'asset', asset: 'parcel', label: '#1', position: [0, 0.08, 1] },
] });
const unsubscribe = store.subscribe(() => console.log(store.getSnapshot().selection));
store.select('order-1');
unsubscribe();
store.dispose();
```

Nodes are visual records only; your application keeps business data and links nodes to it through `entityId`. Model-specific settings go in an asset node's `options` (`AssetOptions`): core accepts any plain JSON-like object and freezes it, model packages such as `@opsorama/objects` type and validate their options, and `createSceneStore(definition, settings, { validateAsset })` can reject invalid asset nodes before the store accepts them. Render the store with `@opsorama/three` directly or through `@opsorama/react` / `@opsorama/vue`.

## Shapes, lines, text, images and groups

Content that no catalog model represents (chart bars, connections, simple markers of your own) uses primitive nodes, which need no asset registry. A `shape` node is a box, sphere or cylinder standing on its position; a `line` node is a polyline in local coordinates, 1 pixel wide or a tube with `width` in metres; a `group` node has no geometry and holds the nodes whose `parentId` names it, always open (`nodeView` is `'open'`). Assets, shapes and groups take `route`, `controller` and `transfer` (`MotionFields`), so a group with a route carries its contents. Only asset and group nodes can be parents.

```ts
import { createSceneStore, isMotionNode, type SceneNode } from '@opsorama/core';

const values = [42, 65, 30];
const nodes: SceneNode[] = [
  { id: 'chart', kind: 'group', label: 'Volume', entityId: 'chart:volume', route: { points: [[0, 0, 0], [4, 0, 0]], speed: 0.5 } },
  ...values.map((value, column): SceneNode => ({ id: `bar-${column}`, kind: 'shape', parentId: 'chart', position: [column * 1.2, 0, 0], shape: { type: 'box', size: [0.8, value / 20, 0.8] }, color: '#4f7fd8' })),
  { id: 'trend', kind: 'line', parentId: 'chart', width: 0.05, points: values.map((value, column): [number, number, number] => [column * 1.2, value / 20 + 0.1, 0]) },
];
const store = createSceneStore({ schemaVersion: 1, nodes });
console.log(store.getSnapshot().nodes.filter(isMotionNode).length); // 4: the group and its three bars
```

A shape without `color` takes the scene palette (the role of its `state` for busy, warning, critical and inactive, otherwise `accent`), and `opacity` below 1 makes it transparent. A click on a node that is not selectable selects its nearest selectable group. Groups do not change the indoor shadow policy: `isContained` counts only asset containers.

A `text` node draws up to 500 characters with `size` as the capital-letter height in metres (0.05–20, default 0.4), flat in the node's x-y plane or facing the camera with `billboard`, anchored by `align`. An `image` node shows `src` on a rectangle of `size` [width, height] metres; `src` must be a relative, `http:`, `https:`, `blob:` or `data:image/` URL (`IMAGE_SRC_PATTERN`), so `javascript:` and other schemes are rejected. Like lines, text and images take no route or controller: put them in a group to move them. Text drawn in the canvas is not accessible text, so state essential information in labels or host HTML too.

```ts
import { createSceneStore, validateScene, type SceneNode } from '@opsorama/core';

const nodes: SceneNode[] = [
  { id: 'bar', kind: 'shape', shape: { type: 'box', size: [0.8, 2.5, 0.8] } },
  { id: 'bar-value', kind: 'text', text: '42', position: [0, 2.85, 0], size: 0.26, billboard: true },
  { id: 'title', kind: 'text', text: 'Volume', position: [-1, 0.02, 1.5], rotation: [-Math.PI / 2, 0, 0], align: 'left' },
  { id: 'logo', kind: 'image', src: '/images/logo.png', size: [1.6, 1.6], position: [3, 0, 0], billboard: true },
];
const store = createSceneStore({ schemaVersion: 1, nodes });
console.log(validateScene({ schemaVersion: 1, nodes: [{ id: 'bad', kind: 'image', src: 'javascript:alert(1)', size: [1, 1] }] })[0].rule); // 'image-src'
console.log(store.getSnapshot().nodes.length); // 4
```

## Validate a scene

`validateScene(input, options?)` checks a scene definition, such as parsed JSON or a file an agent wrote, and returns every problem in one pass instead of throwing at the first. Each problem has a JSON Pointer `path`, a stable `rule` ID (listed with descriptions in `SCENE_RULES`), a `severity`, a `message`, an actionable `fix` and the `nodeId`. An empty array means the store accepts the scene; `unknown-key` warnings (usually typos) do not block it.

```ts
import { validateScene, type SceneDefinition } from '@opsorama/core';

const input: unknown = JSON.parse('{ "schemaVersion": 1, "nodes": [{ "id": "floor", "kind": "ground", "size": [20, 0] }] }');
const problems = validateScene(input);
// [{ path: '/nodes/0/size', rule: 'size', severity: 'error', message: 'Invalid size for floor.',
//    fix: 'Set size to [width, depth] in metres, both greater than 0 (received [20,0]).', nodeId: 'floor' }]
for (const problem of problems) console.warn(`${problem.severity} ${problem.path} [${problem.rule}] ${problem.message} Fix: ${problem.fix}`);
if (!problems.some(problem => problem.severity === 'error')) console.log((input as SceneDefinition).nodes.length);
```

Pass `{ validateAsset: assetValidator(registry) }` (from `@opsorama/three`) to also check asset names and model options. `createSceneStore`, `replace`, `upsert` and `validateNode` run the same checks and throw `SceneValidationError`, whose `message` is the first error and whose `problems` lists them all.

The JSON Schema of a scene definition ships as `@opsorama/core/scene-definition.schema.json` (draft-07, generated from these types, for editors and JSON Schema validators). It checks structure, types and ranges; rules across nodes (unique IDs, parents, attachments) and model options are checked by `validateScene` only.

## Live data

`@opsorama/core/data` connects host data to the scene and the panels. A source holds the latest value of any type and its connection status (`connecting`, `live`, `stale`, `offline`), with the same `getSnapshot`/`subscribe` shape as the store. It starts its work (timer, request, socket) when the first listener subscribes and stops one second after the last one leaves, so nothing runs during server rendering. After an error the last value stays and the source becomes `stale`.

- `staticSource(value)` for fixtures and snapshots; `pollingSource(load, { interval })` loads on a timer and aborts a pending load when it stops; `pushSource({ initial?, start? })` takes values the host publishes, for example from a WebSocket opened in `start`; `combineSources({ a, b })` joins sources into one value.
- Every source takes `initial` (a value to start with, such as data rendered on the server), `staleAfter` and `clock`.
- `bindScene(source, store, toNodes)` writes the nodes the host maps from each value with `SceneStore.apply`, throttled to one write per 100 ms; it removes only nodes it wrote.
- `freshnessOf(snapshot)` returns the `freshness` input of the panels in `@opsorama/ui`.
- `keyedCollection({ key, load, subscribe, reduce?, compareRevision? })` keeps entities by ID from a snapshot and a change stream (WebSocket, SSE, a message broker behind a gateway): it drops repeated event IDs, orders revisions per entity and folds domain events with `reduce`.
- `replaySource(recording, { speed?, loop? })` plays a recording (JSON, schema in `@opsorama/core/recording.schema.json`, checked by `validateRecording`) like a live source, `recordSource(source)` makes one from a live source, and `sceneClock(renderer)` lets a replay follow the scene's pause and speed.
- `@opsorama/core/data/testing` has `createFakeClock` and `manualSource` for tests.

```ts
import { createSceneStore, type SceneNode } from '@opsorama/core';
import { bindScene, freshnessOf, pollingSource } from '@opsorama/core/data';

interface Dock { id: string; x: number; trucks: number }
const store = createSceneStore();
const docks = pollingSource(async signal => (await fetch('/api/docks', { signal })).json() as Promise<Dock[]>, { interval: 5000 });
const toNodes = (records: Dock[]): SceneNode[] => records.map(dock => ({
  id: `dock-${dock.id}`, entityId: dock.id, kind: 'asset', asset: 'truck', label: dock.id, position: [dock.x, 0, 0],
}));
const unbind = bindScene(docks, store, toNodes);
docks.subscribe(() => console.log(freshnessOf(docks.getSnapshot())));
// Later: unbind(); docks.dispose();
```

## Graphics settings

Each scene owns its rendering choices. Pass them to `createSceneStore` or change them with `store.configure` at any time. The same settings work in JavaScript, React and Vue.

```ts
import { createSceneStore } from '@opsorama/core';

const store = createSceneStore(undefined, { ambientOcclusion: true, quality: 'balanced' });
store.configure({ roomReflections: false, contactShadows: false });
store.configure({ ambientOcclusion: false });
store.dispose();
```

`ambientOcclusion` starts off. `roomReflections` and `contactShadows` default to true and only apply with their corresponding renderer plugins. Low quality temporarily suspends ambient occlusion and reflections. Turning off `shadows` also suspends contact shadows. These overrides preserve the individual choices. See [live graphics effects](../three/README.md#live-graphics-effects) for rendering costs and limitations.

## Camera settings

`SceneSettings.camera` (`CameraSettings`) configures the camera: `projection` (`'orthographic'`, the default, or `'perspective'`), `controls` (`'pan'`, `'orbit'` or `'none'`), `fov` (degrees 20–75, perspective only), `yaw` and `pitch` (overview direction in radians), `overview` (`'ground'` or `'bounds'`) and `frameOnSelect`. The defaults reproduce the classic orthographic overview from the offset [16, 22, 30]. Replacing `camera` resets omitted fields to `DEFAULT_CAMERA_SETTINGS`, like `palette`; spread the current value to change one field. `SceneSettings.zoom` stays the single zoom for both projections.

```ts
import { createSceneStore } from '@opsorama/core';

const store = createSceneStore(undefined, { camera: { projection: 'perspective', fov: 40 } });
store.configure({ camera: { ...store.getSnapshot().settings.camera, yaw: Math.PI / 2 } });
```

`CameraView` and `CameraTransition` describe what the renderer's camera API in `@opsorama/three` reads and sets; `validateCameraView` and `validateCameraTransition` check them with actionable errors. `CameraFollowOptions` (`distance` in metres, `heading` `'fixed'` or `'behind'`) configure `renderer.followNode`, checked by `validateCameraFollow`.

A `CameraPath` is a list of 1–64 `CameraKeyframe`s for `renderer.playCameraPath`: each gives a `view`, a node to `frame` or both, the travel time in `seconds` (0–60, 0 is a cut), an optional `hold` and `easing`, and the path may `loop`. Paths are host data for the renderer, not part of a scene definition. `validateCameraPath` throws an error that names the JSON Pointer of the offending value and the fix:

```ts
import { validateCameraPath, type CameraPath } from '@opsorama/core';

const tour: CameraPath = { keyframes: [
  { frame: { nodeId: 'dock', fit: true }, view: { yaw: -0.6 }, seconds: 1.5, hold: 0.5 },
  { view: { target: [0, 0, 0], zoom: 1 }, seconds: 1.5, easing: 'linear' },
], loop: true };
validateCameraPath(tour);
try { validateCameraPath({ keyframes: [{ view: { yaw: 0 }, seconds: 90 }] }); }
catch (error) { console.log((error as Error).message); } // Camera path /keyframes/0/seconds: set the travel time in seconds from 0 to 60; 0 is a cut.
```

## Links

- [Opsorama on GitHub](https://github.com/tomulin1/opsorama): documentation website source, object browser, starters and guides.
- [Architecture](https://github.com/tomulin1/opsorama/blob/main/docs/ARCHITECTURE.md) · [Roadmap](https://github.com/tomulin1/opsorama/blob/main/docs/ROADMAP.md)

Pre-release: the API can change before 1.0. ESM only, TypeScript declarations included. MIT License, copyright 2026 Tomas Jirsa.
