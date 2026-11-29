# @opsorama/editor

Framework-free editing sessions over Opsorama scene definitions, the core of the planned scene editor ([design](../../docs/SCENE_EDITOR.md)). Every change is a plain JSON operation (`add`, `update`, `remove`, `rename`, `settings`), committed in all-or-nothing transactions that are checked with `validateScene` from `@opsorama/core`. A session keeps undo and redo, a multi-selection and an uncommitted preview. People, AI models and file reloads use the same operations, so each one gets the same validation, history and problems. No DOM, Three.js, React or Vue imports.

## Install

```sh
npm install @opsorama/editor @opsorama/core
```

## Usage

```ts
import { createSceneStore } from '@opsorama/core';
import { createEditorSession } from '@opsorama/editor';

const session = createEditorSession({ definition: { schemaVersion: 1, nodes: [
  { id: 'floor', kind: 'ground', size: [20, 12] },
  { id: 'rack-1', kind: 'asset', asset: 'rack', position: [0, 0, 0] },
] } });

const result = session.apply({ label: 'Add a second rack', operations: [
  { op: 'add', node: { id: 'rack-2', kind: 'asset', asset: 'rack', position: [2, 0, 0] } },
  { op: 'update', id: 'rack-1', set: { label: 'A01' } },
] });
if (!result.ok) for (const problem of result.problems) console.log(problem.path, problem.message, problem.fix);

session.undo();
session.redo();

// The document is a normal scene: render it with any adapter, or save it as JSON.
const { definition, settings } = session.getSnapshot().document;
const store = createSceneStore(definition, settings);
store.dispose();
session.dispose();
```

## Transactions

- **All or nothing.** A transaction is refused with every problem when an operation is invalid (rules in `EDITOR_RULES`), or when the resulting scene has a scene error the document did not already have (rule `new-error`, followed by the scene problems with their JSON Pointer, rule and fix). A refused transaction changes nothing.
- **Open broken scenes.** `createEditorSession` and `load` accept a scene with scene errors, so it can be fixed; existing errors never block other edits. Only structural problems (not an object, unknown schema version, nodes not objects, missing or duplicate IDs) and invalid settings refuse a document.
- **Concurrent authors.** Pass `baseRevision` (the `revision` the author read) to refuse a transaction that changes a node edited after that revision (rule `stale-node`). Use it for AI edits, so they never overwrite a newer human edit.
- **One undo step for many transactions.** Consecutive transactions with the same `group` merge into one history entry, such as a gizmo drag or all tool calls of one AI turn.
- **Previews.** `preview(operations)` applies the valid operations to a copy and reports the problems of the others without committing; committing any change clears it. Use it to show streamed AI edits or a paste before it lands.
- **References follow renames.** `rename` rewrites every `parentId` and `attachment.nodeId` that names the node, and the selection; `remove` also removes the nodes the removed node contains or carries.

Asset options are checked only when the session has `validateAsset`; pass `assetValidator(registry)` from `@opsorama/three` to apply the catalog's rules.
