# @opsorama/scene-builder

The Opsorama scene builder: a visual editor for scene definitions (`SceneDefinition` JSON), shipped as an application.

- Add catalog models (with thumbnails) and primitives, drag them over the floor with grid or anchor snapping (nodes always stand on the floor), turn them with a ring handle, align, distribute, group and repeat them, reparent them in the outliner and edit fields, model options and node JSON in an inspector with a live 3D copy.
- Every change is a validated, undoable transaction of `@opsorama/editor`; a scene with errors opens so it can be fixed.
- Open and save scene files in the browser, or edit a file on disk together with a coding agent through `opsorama edit` from `@opsorama/cli`, which serves this package's built page.

It is an application, not a component: it uses React internally and mounts into any element, so hosts embed it with any framework or none. Hosts that build their own editing tools use `@opsorama/editor` and `@opsorama/editor/three` instead.

## Install

```sh
npm install @opsorama/scene-builder
```

## Mount

```ts
import '@opsorama/ui/styles.css';
import '@opsorama/scene-builder/styles.css';
import { mountSceneBuilder } from '@opsorama/scene-builder';

// The builder fills the element: give it a height, for example 100dvh.
const builder = mountSceneBuilder(container);
// When the page no longer needs it:
builder.dispose();
```

Without a bridge the builder starts from a starter scene, opens and saves scene files through the browser and keeps the last document in browser storage. `dispose()` unmounts it and releases its renderer and store.

## With opsorama edit

```sh
npm install --save-dev @opsorama/cli @opsorama/scene-builder
npx opsorama edit warehouse.json
```

`@opsorama/scene-builder` is an optional peer dependency of the command line: `opsorama edit` serves its built page (`dist/app`) on 127.0.0.1 and passes the session token in the address, so the page mounts the builder with `{ bridge: { token } }`. The builder then opens the bridge's scene file, applies coding agents' operations and changes on disk as undoable steps and reports every edit, so the file stays in sync. Agents' `opsorama editor` commands work without this package; only the page needs it.

## Exports

| Export | Purpose |
| --- | --- |
| `mountSceneBuilder(element, options?)` | Mounts the builder into `element` and returns `{ dispose }`. `options.bridge` connects it to `opsorama edit` (the page must be served by the bridge). |
| `bridgeToken()` | The session token from the address `opsorama edit` opens (`#token=...`), or null. |
| `@opsorama/scene-builder/styles.css` | The builder's look, scoped to its `.sb-*` and `.editor-*` classes. Load it with `@opsorama/ui/styles.css`. |
| `dist/app` (files) | The built page `opsorama edit` serves. |
