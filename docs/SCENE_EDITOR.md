# Scene editor (proposal)

Status: **proposal, phases 1 to 3 implemented**. The editor core (`@opsorama/editor`, [README](../packages/editor/README.md)), the editor page `/editor` and the local bridge `opsorama edit` ([CLI README](../packages/cli/README.md)) exist (see [Phases](#phases)); the rest of this document is a proposal. It expands the "scene editor producing scene JSON" item of the [roadmap](ROADMAP.md#after-the-first-release) into a design for review. Names of packages, types and commands in the parts not yet implemented are proposed and may change.

## Summary

The scene editor is a visual tool for creating a whole scene or fine-tuning an existing one. A person places catalog objects, moves and rotates them with gizmos and snapping, edits their options in a generated inspector and sees every validation problem live. An AI model can edit the same scene in real time through the same operations, either with the person's own Anthropic API key or through a coding agent the person already uses under a subscription (for example Claude Code with a Claude Pro or Max plan).

The editor's only product is a scene definition (`SceneDefinition`, the JSON accepted by `validateScene`) plus optional scene settings. A scene made in the editor runs with the normal packages and needs no editor code at runtime.

## Goals

- Create a complete scene from an empty ground, or open an existing scene JSON and fine-tune it.
- Precise manual editing: move, rotate, duplicate, arrays, alignment, snapping to the grid and to declared anchors, exact numeric values.
- Live validation: every `validateScene` problem with its JSON Pointer, rule and fix, linked to the node and the field.
- AI editing in real time: proposed changes appear in the scene while the model works, and the person keeps, rejects or undoes them as one step.
- Two ways to use AI: **API key** (pay per use, in the browser) and **subscription** (the person's own coding agent drives the editor locally).
- One command layer: a drag, an AI tool call and a change to the scene file all become the same validated operations, with the same undo.

## Non-goals

- No new runtime format, editor-only node kinds or editor fields in the scene. Editor state (locks, hidden nodes, camera bookmarks) stays outside the scene definition.
- No business rules, data bindings or host commands. The editor composes visual nodes; the host still owns records, data sources and actions (see [Architecture boundaries](../AGENTS.md#architecture-boundaries)).
- No modelling of new geometry. New catalog models follow [CONTRIBUTING_OBJECTS.md](CONTRIBUTING_OBJECTS.md).
- No Opsorama-hosted AI service and no stored API keys on opsorama.dev.

## Principles

1. **Scene JSON is the source of truth.** The editor reads and writes `SceneDefinition` and `SceneSettings`; anything it cannot express in them is not part of the product.
2. **Every change is an operation.** Humans, AI models and file reloads produce `SceneOperation` values. A transaction of operations is validated as a whole with `validateScene(…, { validateAsset })` before it is committed; a refused transaction changes nothing and returns its problems.
3. **The AI uses the human tools.** The model gets the same operations, catalog search and validation as the user interface, so there is no second path that could produce scenes the editor cannot open.
4. **Descriptors drive the interface.** The catalog panel, the inspector, count ranges, anchors and snapping come from `ObjectDescriptor` and `catalog.json`, so a new catalog model appears in the editor without editor changes.
5. **Generic packages stay generic.** The editor core is framework-free and domain-free, like `@opsorama/core`.

## Architecture

| Part | Proposed location | Contents | Depends on |
| --- | --- | --- | --- |
| Editor core | `@opsorama/editor` | `EditorSession`: document (definition + settings), operations, transactions, undo/redo history, multi-selection, problems, revision counter. No DOM, no Three.js, no framework, no catalog imports. | `@opsorama/core` |
| Editor viewport | `@opsorama/editor/three` | Transform gizmos, grid and anchor snapping, placement under the pointer, ghost (proposed) nodes, footprint overlap hints, selection outline. Built on the renderer's `onPointer` world point and plugins. | `@opsorama/three` |
| AI tools | `@opsorama/editor/ai` | Provider-independent tool definitions over an `EditorSession`, the agent loop interface and the Anthropic API provider. | `@opsorama/editor` |
| Editor app (implemented) | `@opsorama/scene-builder` | The scene builder: the editor user interface as an application, composed from `@opsorama/ui`, mounted with `mountSceneBuilder(element)`, with its built page in `dist/app`. Shown at `opsorama.dev/editor` and served by `opsorama edit` for local use. | the above, `@opsorama/objects`, `@opsorama/react` |
| Local bridge | `@opsorama/cli` (`opsorama edit`, `opsorama editor …`) | Serves the editor on `127.0.0.1`, keeps a scene file in sync, and gives coding agents commands to read and change the open scene. | `@opsorama/editor` |

The catalog reaches the editor core as data (descriptors and an asset validator passed in by the app), so `@opsorama/editor` never imports `@opsorama/objects`, just as `@opsorama/three` does not.

The editor is one application, not a component. It uses React internally as an implementation detail; hosts do not embed it as React or Vue components, so the adapter parity rule does not apply to it. Hosts edit scenes with the editor app (on the website or through `opsorama edit`) and load the scene JSON it produces with any adapter. Hosts that build their own editing tools use the framework-free parts: `@opsorama/editor` and `@opsorama/editor/three`.

### Operations (implemented)

`@opsorama/editor` implements this layer. `createEditorSession({ definition, settings, validateAsset, historyLimit })` opens a document (a `SceneDefinition` and a `SceneSettingsPatch`), and every change goes through `apply`:

```ts
import { createEditorSession, type SceneOperation } from '@opsorama/editor';

const session = createEditorSession({ definition: { schemaVersion: 1, nodes: [{ id: 'floor', kind: 'ground', size: [20, 12] }] } });
const operations: SceneOperation[] = [
  { op: 'add', node: { id: 'rack-1', kind: 'asset', asset: 'rack', position: [2, 0, 0] } },
  { op: 'update', id: 'floor', set: { label: 'Hall' } },
  { op: 'rename', id: 'rack-1', newId: 'rack-a01' },  // rewrites parentId and attachment.nodeId references
  { op: 'settings', set: { theme: 'midnight' } },
];
const result = session.apply({ label: 'Lay out hall', origin: 'ai', group: 'turn-1', baseRevision: session.getSnapshot().revision, operations });
```

- A transaction commits all operations or none. It is refused with every problem when an operation is invalid (`EDITOR_RULES`), when it changes a node edited after `baseRevision` (`stale-node`), or when the result has a scene error the document did not already have (`new-error`, with the `validateScene` problems). Problems have the shape of core's `SceneProblem`: a JSON Pointer path, a stable rule, a message and a fix.
- A document may be opened or loaded with scene errors, so a broken file can be fixed; only structural problems and invalid settings refuse it.
- Consecutive transactions with the same `group` are one undo step. `preview(operations)` shows valid operations without committing them and lists the problems of the rest.
- The snapshot holds the document, resolved settings (`resolveSceneSettings` from `@opsorama/core`), current problems, selection, preview, revision and the undo and redo lists.

## Manual editing

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ File  Edit  View   ▸ Preview motion   Undo Redo        Problems 0 ⚠ 2   AI ◉   │
├───────────────┬──────────────────────────────────────────────┬───────────────┤
│ Outliner      │                                              │ Inspector     │
│  ▾ ground     │                3D viewport                   │  rack-a05     │
│  ▾ zone-A     │      gizmo · grid · snapping · ghosts        │  asset  rack  │
│    rack-a05 ● │                                              │  position x y z│
│    rack-a06   │                                              │  rotation  90°│
│ Catalog       │                                              │  options …    │
│  🔍 forklift  │                                              │  count 1–12   │
│  kits ▸       │                                              │  [JSON]       │
├───────────────┴──────────────────────────────────────────────┴───────────────┤
│ Problems · History · AI log                                                  │
└──────────────────────────────────────────────────────────────────────────────┘
```

- **Catalog panel:** search over `catalog.json` by name, kit and purpose, with the static gallery thumbnails of `/docs/objects`. Drag a model into the viewport; it lands under the pointer on the ground or on the surface below, with the descriptor's default configuration.
- **Viewport:** one shared renderer for the whole editor. Translate (`W`) and rotate (`E`) gizmos; rotation snaps to 15° by default and edits `rotation` in radians underneath. Scale is offered only for shapes and lines; for assets the inspector offers `count` and variants instead, because quantity is never encoded with scale ([QUANTITY_SCALING.md](QUANTITY_SCALING.md)).
- **Snapping:** grid steps of 0.1, 0.5 and 1 m; snapping to named anchors and interaction slots declared by descriptors; footprint overlap is shown as a warning, never blocked.
- **Layout tools:** duplicate, array (rows × columns with spacing, for racks, desks and shelves), align and distribute a selection, group and ungroup into `group` nodes, reparent by dragging in the outliner.
- **Inspector:** generated from the node kind and the descriptor's `customization` list: typed fields with documented ranges, defaults and units, palette colours from the scene palette, count limits from the descriptor. A raw JSON tab edits the node directly and is validated like any other operation.
- **Problems panel:** live `validateScene` output; clicking a problem selects the node and focuses the field named by its JSON Pointer; the fix text is shown next to it.
- **Preview:** motion is off while editing and the static appearance is what you place; **Preview motion** turns on routes, controllers and animation in a read-only mode. Scene settings (theme, lighting, camera, quality) have their own panel.
- **Editor state** such as locked and hidden nodes and camera bookmarks lives in the session and in an optional sidecar file (`<scene>.editor.json`), never in the scene.

## AI editing

### How a turn works

1. The person writes a request ("add a picking zone with two rows of six racks along the north wall") or selects nodes and asks about them ("make these face the aisle").
2. The editor sends the model a compact scene summary (node IDs, kinds, assets, positions, bounds, current selection and problems), the tool definitions and a cached system prompt with the scene contract and a catalog index.
3. The model calls tools. Proposed nodes stream into the viewport as ghosts while their input is still being generated; when a tool call ends, its operations are applied as one transaction or refused with problems the model sees and fixes.
4. All operations of one AI turn form one history entry. The person keeps them, rejects them, or undoes them later with one step. With **Review changes** on, nothing is committed until the person accepts the diff (added, changed, removed nodes).

### Tools

| Tool | Purpose |
| --- | --- |
| `scene_summary` | Current nodes (optionally a subtree or a region), selection, problems and revision. |
| `catalog_search`, `catalog_show` | Find models; options, count ranges, anchors and a valid example node, as `opsorama catalog` gives today. |
| `apply_operations` | Apply a transaction of `SceneOperation`; returns the new revision or the problems. |
| `layout_array` | Generate nodes in rows and columns from one template node, so large layouts cost few tokens. |
| `capture_view` | A PNG of the current view or a framed node, so the model can check the appearance (image input). |
| `read_docs` | One documentation page, as `opsorama docs <topic>`. |

The tools run in the browser against the `EditorSession`; nothing else on the page is reachable from them. Tool inputs are checked against their schemas before they run.

### Mode A: API key (pay per use)

- The person pastes an Anthropic API key in the AI settings. The editor calls the Messages API directly from the browser with the official TypeScript SDK (`@anthropic-ai/sdk` with `dangerouslyAllowBrowser: true`). Requests go from the person's browser to the API; opsorama.dev never receives the key, the prompts or the scene.
- The key is kept in memory for the session by default; **Remember on this device** stores it in the browser's storage with a clear warning, and **Forget key** removes it.
- Defaults: model `claude-opus-5-5` with adaptive thinking and streaming, `eager_input_streaming` on the editor tools for live ghost nodes, prompt caching on the system prompt, tools and catalog index. A model picker offers cheaper models (for example `claude-sonnet-5-5`, `claude-haiku-5-5`) for quick edits.
- The AI panel shows tokens used and an estimated cost for each turn and for the session, and an optional per-session limit stops the loop when it is reached.
- For organizations that do not want keys in browsers, the same provider interface accepts a host-supplied endpoint (`baseURL` of the host's own proxy); Opsorama does not run such a proxy.

### Mode B: subscription through a local coding agent

Third-party applications must not sign in with a person's Claude.ai account or reuse its subscription limits. The supported way to use a subscription is therefore to let the person's own coding agent (Claude Code with a Pro or Max plan, or any other agent that runs commands) drive the editor on their machine. This also follows the project's existing choice that agent tooling is a command, because coding agents run commands.

```
coding agent (subscription) ──runs──▶ opsorama editor … ──HTTP on 127.0.0.1──▶ opsorama edit (local bridge)
                                                                                     │ WebSocket
person ──────────────────────────────────────────────────────────────────▶ editor in the browser
                                                                                     │
                                                                          scene.json on disk
```

Implemented (phase 3) as described below; differences from the first proposal are noted.

- `opsorama edit scene.json` starts the local bridge on `127.0.0.1` with a random session token, opens the scene builder's page (`dist/app` of `@opsorama/scene-builder`, an optional peer dependency of the command line) and keeps `scene.json` in sync in both directions with atomic writes. Every change is written at once, so the editor has no unsaved edits and there is no conflict to resolve (the proposal's diff view is not needed). Settings are synced only with `--settings settings.json`. Requests must carry the token and name 127.0.0.1 or localhost as their host.
- While an editor page is connected it holds the document: the bridge forwards agent operations and file changes to it and writes what it reports. Without a page, the bridge applies operations itself with an `EditorSession` and the same rules. The bridge counts its own revision across all sources and checks `baseRevision` itself.
- **File channel:** any agent that edits `scene.json` directly is shown live; the editor validates the new file and loads it as one `origin: 'file'` transaction, or reports its problems and keeps the last valid scene.
- **Command channel** for finer control and visual feedback, all printing JSON:
  - `opsorama editor state [--selection] [--region=x,z,w,d]` — the scene, the revision, the person's current selection, so "this rack" means what the person selected, and the problems;
  - `opsorama editor apply ops.json` (or `-` for stdin) `[--label] [--base-revision] [--group]` — the same `apply_operations` transaction, with problems on failure (exit status 1);
  - `opsorama editor capture --out view.png [--node id]` — the current view as an image, optionally centred on a node (labels are not drawn);
  - `opsorama editor watch` — a stream of the person's edits and selections as JSON lines, so the agent sees manual changes.
- The commands find the bridge through `.opsorama/editor.json` in the directory where `opsorama edit` runs (or a parent of the agent's directory); it holds the token and belongs out of version control.
- The agent skill has an editor section, so an agent knows these commands without the repository.
- Works offline from opsorama.dev, uses no API key and spends only the person's agent plan.

### Shared rules for both modes

- Human edits win: a node the person is dragging is locked, and an AI transaction based on an older revision of a changed node is refused with `stale-node`; the model reads the summary again and retries.
- The AI cannot change scene settings that turn motion on against the scene or reduced-motion policy, the same rule catalog objects follow.
- The model only sees what the editor sends: the scene, the selection, catalog data, documentation and requested captures. Scene text and labels are passed as data and never as instructions.

## Files, import and export

- Open and save `.json` scene definitions (validated against the published schema), with settings in a separate optional file.
- Export: the scene JSON, and ready-to-copy usage for JavaScript, React and Vue built from the same definition.
- Autosave to the browser (IndexedDB) for the web editor; the file on disk is the copy in local mode.
- Share links carry the compressed scene in the URL fragment for small scenes, so no server stores them.

## Quality and evidence

- Unit tests for `EditorSession`: transactions are all-or-nothing, undo/redo restores identical snapshots, `rename` rewrites every reference, stale revisions are refused, preview never changes the committed document.
- Renderer tests for the viewport: gizmo mount, resize, update and dispose; no leaked textures or listeners after closing a scene (`getDiagnostics`).
- AI tools tested with recorded tool calls (no network): valid calls apply, invalid calls return problems, partial streamed input never commits.
- Bridge tests: file round trip, conflict detection, token required on every request, bound to `127.0.0.1` only.
- End-to-end: place, move, save and reload a scene; an exported scene renders the same through `opsorama render`.
- AI quality: a fixed task set (for example "a small warehouse with a dock and three aisles") added to the planned agent evaluations, reported per release for named models and dates. No quality, speed or cost claims without these measurements.

## Phases

1. **Editor core (implemented):** `@opsorama/editor` with operations, transactions, history, selection, previews and problems; tests in `tests/editor-session.test.ts`.
2. **Manual editor (implemented):** the scene builder (`packages/scene-builder/`), shown at `/editor`, a full-viewport scene with the HUD panels of the examples in a more translucent dark variant. A document bar docked to the top edge holds new, open, save and validity, and a tool bar docked to the bottom edge holds the tools and zoom; between them float a browser with the outliner (drag rows onto a group or asset to reparent in place) and the catalog with live thumbnails and primitives, an inspector that starts with a live 3D copy of the node (identity, transform, appearance, model options from the descriptor, node JSON) or shows scene settings, The tool bar has undo and redo, rotate, duplicate, remove, grid and anchor snapping, preview motion, zoom and the floating Arrange (align, distribute, group, ungroup, array), Problems, History and JSON panels. In the scene, the selection drags over the ground (`createEditorDragPlugin`, snapping to the grid or to declared anchors of other models), and the primary selection shows a ring that turns it (`createEditorRotateHandlePlugin`). Nodes always stand on the floor: every change goes through `placeOnFloor`, which sets the height of positions to 0 except for carried nodes, so the builder has no height handle and its inspector edits x and z; a node an opened file placed higher offers **Put on the floor**. Layout helpers live in `@opsorama/editor` (`reparentOperations`, `groupOperations`, `arrayOperations` and others). Not done: snapping to interaction slots, which the renderer does not expose as world poses yet. A standalone editor bundle belongs to phase 3, with the local bridge.
3. **Local bridge (implemented):** `opsorama edit` with file sync and the `opsorama editor` commands in `@opsorama/cli` (`startEditBridge`, `tests/cli-bridge.test.ts`), the protocol types in `@opsorama/editor` (`BridgeState`, `BridgeEvent` and others) and `createEditorCapturePlugin`, the scene builder package `@opsorama/scene-builder` (the editor application with `mountSceneBuilder` and its built page `dist/app` from `scripts/build-scene-builder-app.mjs`, which the website's `/editor` and `opsorama edit` both use) and the skill section. Not done: `--assets` for custom models in the editor page.
4. **AI with API key:** `@opsorama/editor/ai`, streaming ghost previews, review and cost display.

Phases 1–3 are useful without any AI provider; phase 3 already gives subscription users AI editing.

## Open questions

- Should the editor also expose the bridge as an MCP server for agents that prefer it, or stay with commands only?
- Are camera bookmarks worth adding to `SceneSettings`, or do they stay editor state?
- Which navigation graph and route editing (points, edges, lanes) belongs in the first manual editor, and which later?
- Should the web editor offer providers other than Anthropic through the same provider interface?
