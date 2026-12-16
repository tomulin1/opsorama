# @opsorama/three

The Opsorama renderer: one Three.js scene renderer for every framework, with orthographic and perspective cameras, timed camera transitions, orbit, following a node, camera paths, framing, panning and wheel zoom, labels and markers, selection styles, motion playback, shadows, static merging, instancing and explicit disposal. It ships **no models**: you pass an asset registry, usually kits from `@opsorama/objects`.

## Install

```sh
npm install @opsorama/three @opsorama/core @opsorama/objects three
```

## Usage

```ts
import { createSceneStore } from '@opsorama/core';
import { createAssetRegistry, createSceneRenderer } from '@opsorama/three';
import { vehiclesKit } from '@opsorama/objects/vehicles';
import { workItemsKit } from '@opsorama/objects/work-items';

const store = createSceneStore({ schemaVersion: 1, nodes: [
  { id: 'floor', kind: 'ground', size: [20, 12] },
  { id: 'truck', kind: 'asset', asset: 'truck', position: [-3, 0, 0] },
  { id: 'pallet', kind: 'asset', asset: 'pallet', count: 12, position: [3, 0, 0] },
] });
const renderer = createSceneRenderer(container, store, { assets: createAssetRegistry(vehiclesKit, workItemsKit) });
// Later: renderer.dispose(); store.dispose();
```

- `assets` is required. `createAssetRegistry` merges registries and rejects a duplicate asset name, so your own factories never silently replace catalog models.
- An `AssetFactory` may carry `validate(node)`, which checks the node (for example its `options`) without building it; the renderer calls it before building. `createSceneStore(definition, settings, { validateAsset: assetValidator(assets) })` runs the same checks, plus unknown asset names, before the store accepts a node.
- Factories can set `userData.labelHeight`, `userData.labelText` and `userData.labelWrap` for the floating label, and `userData.containerBounds` for hover peeking; the renderer reads no model-specific node fields.
- Node labels are HTML buttons (`.kit-node-label`, `.kit-zone-label` for zones, `.kit-node-warning` and `.kit-node-selected` as states) in the label layer `.kit-scene-labels` over the canvas. The renderer places them itself: a zero-specificity rule positions each label absolutely at the layer's top-left corner and makes it clickable, and the frame loop moves it with a `transform`, so labels sit over their nodes without any host CSS. Their look (font, colors, padding, border) is left to the host; a host rule for `.kit-node-label` overrides the placement too, for example `top: -28px` to lift labels above their anchor.
- `disposeObject` releases a model; `addObjectRelease` registers extra cleanup (image requests, object URLs) for custom factories.
- glTF and GLB models: `gltfAsset(url, options)` from `@opsorama/three/gltf` is an asset factory that loads the file once, shares its geometry, materials and textures between nodes (repeated parts render instanced), shows a placeholder until the file arrives, plays an animation clip and releases the file with its last node. `preloadGltf(url)` loads ahead of the scene.
- Asynchronous factories: `requestAssetRebuild(placeholder)` asks the renderer to build a node again once its content has arrived, `trackAssetLoad(promise)` and `assetLoadsSettled()` wait for loads, and `shareAssetResource(geometry | material)` marks parts several models share, which disposal and static merging leave alone.
- Large scenes load in slices of `buildBudget` milliseconds (default 12) with a loading indicator over the scene until the first frame. `onLoad` reports progress, `renderer.loaded` resolves after the first frame, and `loadingIndicator: false` hides the built-in indicator.
- `three` is a peer dependency.

### Errors, load states and a lost graphics context

`onError` receives what the renderer reports instead of throwing. `createSceneRenderer` itself throws when WebGL is unavailable, the plugin list is invalid or a plugin setup fails; a renderer that fails to mount removes only the canvas, label layer and indicator it added, so fallback HTML in the container stays.

- **A node that fails to build** (its factory or `validate` throws, or its asset is not in the registry) is reported once, with a message naming the node and the original error as `cause`. The node stays as an empty placeholder: its children and attached nodes keep their place, the rest of the scene renders, and the initial load still finishes. It is built again when the node changes in more than its position or route, or when the theme or palette changes.
- **An attachment to an anchor the owner's model lacks** (`attachment.anchor`; the store cannot check model anchors) is reported once per owner build, and the node is placed at the owner's origin.
- **An image that fails to load** keeps its placeholder; the error's `name` is `IMAGE_LOAD_ERROR`.
- Listener, controller and plugin errors are reported, and the frame loop continues.

`onLoad` and `getLoadState()` report the initial load as `SceneLoadState`: `building` (with `built` of `total` visible nodes), `compiling`, then `loaded` after the first frame, when `renderer.loaded` resolves. If the browser loses the graphics context before the first frame, the load ends in the final phase `error`, `onError` receives the error and `renderer.loaded` rejects with it; a lost context later is reported to `onError` only. Either way the renderer stops drawing for good and ignores input; it does not resume when the browser restores the context. Dispose it and create a new one (in React and Vue, remount the `SceneCanvas`, for example by changing its `key`).

```ts
import { createSceneStore } from '@opsorama/core';
import { createAssetRegistry, createSceneRenderer } from '@opsorama/three';
import { vehiclesKit } from '@opsorama/objects/vehicles';

const store = createSceneStore({ schemaVersion: 1, nodes: [
  { id: 'floor', kind: 'ground', size: [20, 12] },
  { id: 'truck', kind: 'asset', asset: 'truck' },
  // The truck model has no `roof` anchor: reported once, and the pallet sits at the truck's origin.
  { id: 'pallet', kind: 'asset', asset: 'pallet', attachment: { nodeId: 'truck', anchor: 'roof' } },
] });
const status = document.createElement('p');
container.append(status); // stays when mounting fails
const renderer = createSceneRenderer(container, store, {
  assets: createAssetRegistry(vehiclesKit), // no `pallet` factory: that node is reported and stays empty
  onError: error => console.warn(error.message, error.cause),
  onLoad: state => { status.textContent = state.phase === 'error' ? 'Scene unavailable' : state.phase; },
});
try {
  await renderer.loaded;
} catch {
  renderer.dispose(); // the context was lost before the first frame; mount a new renderer to try again
}
```

### Work per change, frame drawing and diagnostics

The renderer does only the work a change needs:

- **Store changes.** Nodes are built again only when their signature changes (the node beyond its position and route, its containment, and the theme and palette for kinds drawn with them). Signatures are computed once per node object, so after an `upsert` only the changed node is serialized; a theme or palette change rebuilds every themed node, in time linear in the scene size. A change of the selection, zoom or camera keeps the node list and does no per-node work: only the nodes that gain or lose the selection change their brackets, glow and labels. Hover is not a store change at all.
- **Pointer input.** Pointer moves are resolved once per animation frame with one shared raycast for hover, hover peeking, pick targets and `onPointer`. A resting mouse is cast again only when the camera moved; a press, release and click at the same position within a frame share one raycast.
- **Labels.** Label widths are measured once (again after the label's selection class changes, a resize, a font load or a theme change), placement order is kept between store changes, collisions are tested against nearby labels only, and the DOM is written only where a label moved or changed visibility. A frame in which no label, node pose, camera or viewport changed skips label layout.
- **Frame drawing.** The renderer draws every frame while the page is visible, also while its canvas is scrolled out of view, so the canvas can be read at any time (exports with `toDataURL` or `drawImage`, screenshots). A hidden document pauses the frame loop. A host that wants to save work while a scene is off-screen can unmount it, or set `SceneSettings.paused` to stop its motion.

`getDiagnostics().work` counts this work since mount (`RendererWork`): `syncs`, `nodeSyncs` (syncs that walked the node list), `nodeSignatures`, `nodeUpdates`, `nodeBuilds`, `sceneRaycasts`, `labelMeasures` (`offsetWidth` reads) and `labelLayouts`. Compare two readings to check what an interaction cost:

```ts
import { createSceneStore } from '@opsorama/core';
import { createSceneRenderer } from '@opsorama/three';

const store = createSceneStore({ schemaVersion: 1, nodes: [{ id: 'floor', kind: 'ground', size: [20, 12] }] });
const renderer = createSceneRenderer(container, store, { assets: {} });
await renderer.loaded;
const before = renderer.getDiagnostics().work;
store.configure({ zoom: 1.5 });
const after = renderer.getDiagnostics().work;
console.log(after.nodeSyncs - before.nodeSyncs, after.nodeUpdates - before.nodeUpdates); // 0 0
```

The counters describe the current implementation, not a stable cost model.

### Camera

The camera follows `SceneSettings.camera` (projection, controls, field of view, overview direction; see `@opsorama/core`) and `SceneSettings.zoom`. The renderer reads and moves it:

```ts
import { createSceneStore } from '@opsorama/core';
import { createAssetRegistry, createSceneRenderer } from '@opsorama/three';
import { vehiclesKit } from '@opsorama/objects/vehicles';

const store = createSceneStore({ schemaVersion: 1, nodes: [
  { id: 'floor', kind: 'ground', size: [20, 12] },
  { id: 'truck', kind: 'asset', asset: 'truck', position: [-3, 0, 0] },
] }, { camera: { projection: 'perspective' } });
const renderer = createSceneRenderer(container, store, { assets: createAssetRegistry(vehiclesKit) });
const stop = renderer.onCameraChange(view => console.log(view.target, view.yaw, view.pitch, view.zoom));
await renderer.loaded;
const result = await renderer.frame('truck', { fit: true, transition: { seconds: 1 } });
if (result === 'completed') await renderer.setCameraView({ yaw: Math.PI / 4 }, { seconds: 0.8, easing: 'linear' });
await renderer.overview({ transition: {} });

// Orbit with a right drag or Ctrl + drag, keep the camera behind the truck, then play a path (which ends the follow).
store.configure({ camera: { ...store.getSnapshot().settings.camera, controls: 'orbit' } });
const following = renderer.followNode('truck', { heading: 'behind', distance: 15 });
const tour = renderer.playCameraPath({ keyframes: [
  { frame: { nodeId: 'truck', fit: true }, view: { yaw: Math.PI / 2 }, seconds: 1.5, hold: 1 },
  { view: { target: [0, 0, 0], yaw: 0.49, zoom: 1 }, seconds: 1.5, easing: 'linear' },
] });
console.log(await following, await tour.finished); // 'interrupted', then 'completed' (or 'interrupted' after tour.stop())
stop();
```

- `getCameraView()` returns the drawn view (`target`, `yaw`, `pitch`, `zoom`); `setCameraView(view, transition?)` moves it (omitted fields stay; a cut without a transition) and writes a changed zoom to the store when the camera arrives.
- `frame(id, { fit?, transition? })` and `overview({ transition? })` move on the transition's timing when given one and behave as before without. Every move resolves `'completed'` or `'interrupted'`.
- Transitions run on real time. Reduced motion, `motion: false` and the initial load make them cuts; a drag, another move, clearing the selection or a zoom change from elsewhere interrupts them.
- `onCameraChange` calls its listener at most once per rendered frame while the view changes. Labels behind the perspective camera are hidden.
- With `controls: 'orbit'`, a right-button drag or a Ctrl + primary-button drag turns the view around its target (yaw, and pitch within 0.05–1.55); a primary drag still pans and the context menu is suppressed only while orbit is set. Pens behave like a mouse. The canvas takes no keyboard focus, so give keyboard users host controls that call `setCameraView`.
- Touch stays with the page by default (no `touch-action` on the canvas; a tap selects). The mount-time option `touchGestures: true` sets `touch-action: none` (restored on dispose): one finger pans, two fingers pinch-zoom `SceneSettings.zoom` around their midpoint (written at most once per animation frame, within `ZOOM_RANGE`), and with `controls: 'orbit'` a two-finger twist turns the yaw and a two-finger vertical drag the pitch. A touch that moves less than 5 px still selects; a gesture interrupts transitions and paths like a drag, a one-finger pan ends following, and a pinch while following zooms around the followed node.
- `followNode(id | null, { distance?, heading? })` keeps the target on a node every frame (routes, controllers and carriers included); `heading: 'behind'` also turns the yaw, smoothed, behind the node. A pan or another camera move ends it (`'interrupted'`), an orbit keeps it, removing or hiding the node ends it (`'removed'`), and `followNode(null)` ends it (`'stopped'`); the promise resolves with that reason. `getFollowedNode()` returns the followed ID.
- `playCameraPath(path)` plays `CameraKeyframe`s (a view and/or a framed node, travel `seconds`, `hold`, `easing`, `loop`) on real seconds and returns `{ stop(), finished }`. Reduced motion and `motion: false` cut to each keyframe at its time; a drag, `frame`, `overview`, `setCameraView`, `followNode`, an outside zoom change or a new path interrupts it.

```ts
import { createSceneStore } from '@opsorama/core';
import { createAssetRegistry, createSceneRenderer } from '@opsorama/three';
import { vehiclesKit } from '@opsorama/objects/vehicles';

const store = createSceneStore({ schemaVersion: 1, nodes: [{ id: 'floor', kind: 'ground', size: [20, 12] }] }, { camera: { controls: 'orbit' } });
// A full-viewport scene takes touch from the page; embedded scenes usually leave it off.
const renderer = createSceneRenderer(container, store, { assets: createAssetRegistry(vehiclesKit), touchGestures: true, wheelZoom: true });
```

### Engine hooks

Pointer events, a frame hook and plugins extend the renderer from host code:

```ts
import * as THREE from 'three';
import { createSceneStore, type AssetNode } from '@opsorama/core';
import { createAssetRegistry, createSceneRenderer, type RendererPlugin } from '@opsorama/three';
import { vehiclesKit } from '@opsorama/objects/vehicles';

const robot: AssetNode = { id: 'robot', kind: 'asset', asset: 'mobile-robot', position: [0, 0, 0] };
const store = createSceneStore({ schemaVersion: 1, nodes: [{ id: 'yard', kind: 'ground', size: [20, 12] }, robot] });
// A plugin owns what it adds: it removes and disposes it in its cleanup.
const ring: RendererPlugin = {
  name: 'destination-ring',
  setup(context) {
    const mesh = new THREE.Mesh(new THREE.RingGeometry(.55, .78, 48), new THREE.MeshBasicMaterial({ color: '#2f6fde' }));
    mesh.rotation.x = -Math.PI / 2; context.scene.add(mesh);
    const stop = context.onFrame(frame => mesh.scale.setScalar(1 + .1 * Math.sin(frame.time * 5)));
    return () => { stop(); mesh.removeFromParent(); mesh.geometry.dispose(); mesh.material.dispose(); };
  },
};
const renderer = createSceneRenderer(container, store, {
  assets: createAssetRegistry(vehiclesKit), plugins: [ring],
  onPointer: event => {
    if (event.type !== 'click' || event.nodeId !== 'yard' || !event.point) return;
    event.preventSelection(); // keep the selection and the camera
    store.upsert({ ...robot, route: { points: [robot.position!, event.point], speed: 2.4 } });
  },
});
const stop = renderer.onFrame(frame => console.log(frame.frame, frame.time), { step: 1 / 60 });
// Later: stop(); renderer.dispose(); // runs the plugin cleanup first
```

- `onPointer` receives `down`, `up`, `click`, `enter`, `leave` and `move` (at most once per animation frame) with the nearest node under the pointer, selectable or not (grounds included), its `parentId` `ancestors` nearest first, the world `point` (on a miss, the ground plane y = 0), `pointerType`, `button`, the modifier keys and `source` (`'canvas'` or `'label'`). In a `click`, `preventSelection()` skips the default selection and framing; without it selection is unchanged. Pick targets (`setPickTargets`) take their input first.
- `onFrame(listener, { step?, maxSteps? })` runs once per rendered frame after node motion (`delta` = frame seconds × speed, 0 while paused), or with `step` (1/240–1/10 s) on a fixed simulation step before node motion: never while paused or hidden, still with motion off, at most `maxSteps` (default 4) steps per frame with the rest reported in `frame.dropped`. Listener errors go to `onError`; unsubscribing inside a listener is safe.
- `plugins` (mount-time) are set up in order after the first scene sync and cleaned up in reverse order when the renderer is disposed. The context gives `scene`, `renderer`, `container`, `store`, `camera()`, `nodeObject(id)` (read only), `loaded`, `onFrame`, `onCameraChange` and `reportError`. Duplicate names throw; a throwing setup disposes the renderer and `createSceneRenderer` throws an error naming the plugin.

### Live graphics effects

Use the same scene store in JavaScript, React or Vue. Turning effects on or off does not remount the renderer or rebuild models. The shop and Cut-off show these controls under **Graphics** next to zoom.

```ts
import { createSceneStore } from '@opsorama/core';
import { createSceneRenderer, contactShadows, roomEnvironment } from '@opsorama/three';
import { catalogAssets } from '@opsorama/objects';

const store = createSceneStore({ schemaVersion: 1, nodes: [
  { id: 'floor', kind: 'asset', asset: 'floor', interior: true, footprint: [12, 8] },
  { id: 'lift', kind: 'asset', asset: 'forklift' },
] }, { ambientOcclusion: true, quality: 'balanced' });
const renderer = createSceneRenderer(container, store, {
  assets: catalogAssets,
  plugins: [roomEnvironment(.22), contactShadows({ floorY: 0, footprints: { forklift: [1.12, 1.85] } })],
});
store.configure({ roomReflections: false, contactShadows: false });
store.configure({ ambientOcclusion: false });
// Later: renderer.dispose(); store.dispose();
```

| Scene setting | Default | Effect |
| --- | --- | --- |
| `ambientOcclusion` | false | Dynamic screen-space ambient occlusion (SSAO) in the main scene, independent of shadows. No plugin required. |
| `roomReflections` | true | Allows the mounted `roomEnvironment` plugin to supply indirect light and reflections. |
| `shadows` | true | Enables directional shadows and allows contact shadows. |
| `contactShadows` | true | Allows the mounted `contactShadows` plugin to draw floor patches while shadows are on. |

SSAO uses current frame depth for both orthographic and perspective cameras. It adds two fullscreen draws and three GPU textures. High uses 18 samples at full resolution. Balanced uses 10 samples at half width and height. Both use a full-resolution HDR scene target. Above four million drawing-buffer pixels this target skips multisampling to limit memory use. Low temporarily disables SSAO and room reflections. Higher quality restores the selected effects. Disabling SSAO releases its targets and returns to direct drawing. Hardware without half-float render targets falls back to direct drawing and reports the limitation through `onError`.

The effect is local to visible depth. Offscreen surfaces and transparent parts that do not write depth cannot occlude nearby geometry. Transparent colors and highlights may look different because the renderer composites in linear color before tone mapping. HTML labels, panels and standalone node previews stay outside the effect.

### Room environment

`roomEnvironment(intensity)` provides indirect light and reflections from a fixed studio room. The optional intensity is a number from 0 to 1, default 0.35. Use 0 to disable it. The plugin keeps the visible background, dims the reflections at dusk, at night and in the midnight theme, and reduces the hemisphere light to compensate for the extra illumination. Moving objects reflect the fixed room. The map contains no live scene objects.

```ts
import { createSceneStore } from '@opsorama/core';
import { createSceneRenderer, roomEnvironment } from '@opsorama/three';
import { withIndustrialFinishes } from '@opsorama/objects';
import { vehiclesKit } from '@opsorama/objects/vehicles';

const store = createSceneStore({ schemaVersion: 1, nodes: [
  { id: 'van', kind: 'asset', asset: 'delivery-van' },
] }, { lighting: 'daylight' });
const renderer = createSceneRenderer(container, store, {
  assets: withIndustrialFinishes(vehiclesKit), plugins: [roomEnvironment(.22)],
});
// Later: renderer.dispose(); store.dispose();
```

For React and Vue pass the same stable `assets` and `plugins` to `SceneCanvas`. The plugin owns one prefiltered room map per active renderer. It releases the map on low quality and recreates it when quality returns to balanced or high. Disposal releases the map and subscription. A pre-existing environment or lack of half-float render targets leaves the preset unchanged. A generation failure goes to `onError` and the renderer continues with the preset.

### Indoor contact shadows

Use the optional `contactShadows` plugin for a soft patch under an upright asset on a horizontal floor. Supply the width and depth of each supporting base in local metres. Leave out overhangs such as forks. The renderer follows the asset's pivot, yaw and scale, even while the asset moves.

```ts
import { createSceneStore } from '@opsorama/core';
import { contactShadows, createAssetRegistry, createSceneRenderer } from '@opsorama/three';
import { surfacesKit } from '@opsorama/objects/surfaces';
import { vehiclesKit } from '@opsorama/objects/vehicles';

const store = createSceneStore({ schemaVersion: 1, nodes: [
  { id: 'hall', kind: 'asset', asset: 'floor', variant: 'concrete', footprint: [12, 8], interior: true },
  { id: 'lift', kind: 'asset', asset: 'forklift', position: [0, 0, 0] },
] });
const renderer = createSceneRenderer(container, store, {
  assets: createAssetRegistry(surfacesKit, vehiclesKit),
  plugins: [contactShadows({ floorY: 0, footprints: { forklift: [1.12, 1.85] } })],
});
// Later: renderer.dispose(); store.dispose();
```

In React and Vue pass the same stable plugin list to `SceneCanvas` through `plugins`. Configure it once at mount. Only listed top-level assets whose pivot lies in a declared interior area and within 1 cm of `floorY` receive a patch. Children and attachments are skipped. The patch can extend past a floor edge. It cannot shade shelves above the floor or follow a sloped surface. Setting `shadows: false` hides the patches along with directional shadows. Disposal releases the shared texture, geometry, material and instance buffer.

### Shapes, lines and groups

Shape, line and group nodes from `@opsorama/core` are drawn without an asset registry entry. Every box, every sphere and every cylinder with the same radius ratio shares one unit geometry scaled per node, so equal shapes of any size and color draw as one instanced batch (`getDiagnostics().instanceBatches`); transparent shapes (`opacity` below 1) are never instanced. A line with `width` 0 is a 1-pixel line the pointer passes through; a wider line is a lit tube that pointer events and selection hit; `dashed` works for both. A click on a node that is not selectable selects its nearest selectable group ancestor; `selectable: false` keeps a node with an `entityId` (such as a floor area) out of selection by click or label, and `isSelectableNode` and `selectionTarget` apply the same rules in host code, and pointer events still report the node that was hit with its groups in `ancestors`.

```ts
import { createSceneStore } from '@opsorama/core';
import { createSceneRenderer, selectionTarget } from '@opsorama/three';

const store = createSceneStore({ schemaVersion: 1, nodes: [
  { id: 'floor', kind: 'ground', size: [12, 8] },
  { id: 'series', kind: 'group', label: 'North', entityId: 'series:north' },
  { id: 'bar', kind: 'shape', parentId: 'series', shape: { type: 'box', size: [0.8, 3, 0.8] } },
  { id: 'link', kind: 'line', points: [[-4, 0.1, 2], [4, 0.1, 2]], width: 0.08, dashed: true },
] });
const renderer = createSceneRenderer(container, store, { assets: {}, onSelect: selection => console.log(selection?.entityId) });
const byId = new Map(store.getSnapshot().nodes.map(node => [node.id, node]));
console.log(selectionTarget('bar', id => byId.get(id))); // 'series': a click on the bar selects the group
// Later: renderer.dispose();
```

### Text and images

Text nodes are drawn into canvas textures with the system font stack of the labels (no font files), on a plane or, with `billboard`, on a sprite that faces the camera; equal text, color and alignment share one texture. Image nodes load `src` in the background with `crossOrigin = 'anonymous'` and show a neutral placeholder until it arrives; equal `src` values share one texture. A node removed or changed before its image arrives never receives it, and textures are released with the last node that uses them, so `getDiagnostics().textures` returns to its earlier count. An image that fails to load (unreachable, not an image, or from another origin without `Access-Control-Allow-Origin`) keeps its placeholder and reaches `onError` with `name` `IMAGE_LOAD_ERROR` and a message naming the node and the URL. Text and images are transparent: never instanced, no shadows, not covered by the glow selection style. Pointer events and selection hit them, billboards included. Canvas text is not accessible text.

```ts
import { createSceneStore } from '@opsorama/core';
import { createSceneRenderer, IMAGE_LOAD_ERROR } from '@opsorama/three';

const store = createSceneStore({ schemaVersion: 1, nodes: [
  { id: 'floor', kind: 'ground', size: [12, 8] },
  { id: 'sign', kind: 'text', text: 'Dock 4\nInbound', position: [0, 0, -2], size: 0.5 },
  { id: 'logo', kind: 'image', src: '/images/logo.png', size: [1.5, 1.5], position: [3, 0, 0], billboard: true, selectable: true },
] });
const renderer = createSceneRenderer(container, store, {
  assets: {},
  onError: error => { if (error.name === IMAGE_LOAD_ERROR) console.warn(error.message); },
});
// Later: renderer.dispose(); // releases every text and image texture
```

### Node preview

`createNodePreview` shows a live copy of one scene node in its own small canvas, for an inspector or detail panel:

```ts
import { createSceneStore } from '@opsorama/core';
import { createAssetRegistry, createNodePreview } from '@opsorama/three';
import { workItemsKit } from '@opsorama/objects/work-items';

const assets = createAssetRegistry(workItemsKit);
const store = createSceneStore({ schemaVersion: 1, nodes: [{ id: 'pallet', kind: 'asset', asset: 'pallet', count: 12 }] });
const preview = createNodePreview(container, store, { assets, nodeId: 'pallet' });
store.subscribe(() => preview.setNode(store.getSnapshot().selection?.nodeId ?? null));
// Later: preview.dispose();
```

- It reads the scene's store, so state, count, material, theme and palette changes rebuild the copy, and model animation follows the scene's motion, pause, speed and reduced-motion settings.
- The copy contains the node and its visible descendants: attached nodes, and the children of an open container such as a building (`previewNodes` lists them; at most `maxNodes`, default 240). Markers have no geometry and show nothing. Routes, controllers and transfers are left out, so nothing travels.
- The copy turns slowly (`spin`, default 0.4 rad/s, 0 to keep it still); dragging horizontally or the left and right arrow keys turn it by hand. It never selects or changes the store.
- The canvas is transparent and draws only while something moves. Each preview owns one WebGL context: use one per panel, not one per list row.

### glTF models

```ts
import { createSceneStore } from '@opsorama/core';
import { createAssetRegistry, createSceneRenderer } from '@opsorama/three';
import { gltfAsset } from '@opsorama/three/gltf';

const assets = createAssetRegistry({
  drone: gltfAsset('/models/drone.glb', { height: 0.7 }),
  'drone-flying': gltfAsset('/models/drone.glb', { height: 0.7, animation: 'rotors' }),
});
const store = createSceneStore({ schemaVersion: 1, nodes: [
  { id: 'drone-1', kind: 'asset', asset: 'drone', position: [0, 0, 0] },
  { id: 'drone-2', kind: 'asset', asset: 'drone-flying', position: [2, 1.5, 0] },
] });
const renderer = createSceneRenderer(container, store, { assets, onError: error => console.warn(error.message) });
```

- The file loads once per URL; every node shares its geometry, materials and textures, and repeated meshes render as instanced batches. Each node shows a placeholder box until the file has loaded, then it is built again with the model.
- `height` (or `scale`), `rotation` and the default `pivot: 'base-center'` normalize the model so it stands on its node position like catalog models; `animation` loops a clip while scene motion is on.
- A file that fails to load is reported through `onError` with the node and the URL. The file's resources are released with the last node that uses it.
- Compressed files need a loader with decoders: `gltfAsset(url, { loader: new GLTFLoader().setDRACOLoader(draco) })`.

## Links

- [Opsorama on GitHub](https://github.com/tomulin1/opsorama): documentation website source, object browser, starters and guides.
- [Architecture](https://github.com/tomulin1/opsorama/blob/main/docs/ARCHITECTURE.md) · [Roadmap](https://github.com/tomulin1/opsorama/blob/main/docs/ROADMAP.md)

Pre-release: the API can change before 1.0. ESM only, TypeScript declarations included. MIT License, copyright 2026 Tomas Jirsa.
