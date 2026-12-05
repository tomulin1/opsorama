import { resolveSceneSettings, validateScene, type AssetNode, type SceneDefinition, type SceneNode, type SceneProblem, type SceneSettings, type SceneSettingsPatch } from '@opsorama/core';
import { applyOperations, diffNodes, pointerToken, type Draft, type NodeChanges, type SceneOperation } from './operations';
import { EditorError, type EditorProblem } from './problems';

/** What the editor edits: a scene definition and the settings patch that goes with it. Both are frozen. */
export interface EditorDocument {
  /** The scene file, as `validateScene` and `createSceneStore` read it. */
  definition: SceneDefinition;
  /** Only the settings the author chose; pass it to `createSceneStore(definition, settings)`. Omitted fields use their defaults. */
  settings: SceneSettingsPatch;
}

/** Who made a change; history lists it, and hosts can undo or review an AI turn as a whole. */
export type EditorOrigin = 'user' | 'ai' | 'file';

/** A set of operations committed all together or not at all. */
export interface EditorTransaction {
  operations: readonly SceneOperation[];
  /** Short description for the history list, such as `Move rack-a05`. */
  label: string;
  /** Default `user`. */
  origin?: EditorOrigin;
  /**
   * Revision the author read before writing the operations. When given, the transaction is refused (rule `stale-node`) if
   * it changes a node that changed after that revision, so an AI edit never overwrites a newer human edit. Omit it to apply
   * the operations to whatever the document holds.
   */
  baseRevision?: number;
  /**
   * Transactions with the same group that follow each other form one history entry, undone with one step: the drag of a
   * gizmo, or every tool call of one AI turn. Default: each transaction is its own entry.
   */
  group?: string;
}

/** Result of `apply` and `load`. A refused change leaves the document, selection and history unchanged. */
export type EditorResult =
  | { ok: true; revision: number; changes: NodeChanges }
  | { ok: false; problems: readonly EditorProblem[] };

/** One undo or redo step, as shown in a history list. */
export interface EditorHistoryEntry { label: string; origin: EditorOrigin }

/** Operations shown without committing them, for streamed AI edits or a paste preview. */
export interface EditorPreview {
  /** The operations as given. */
  operations: readonly unknown[];
  /** The scene nodes with every valid operation applied; operations with problems are skipped. */
  nodes: readonly SceneNode[];
  /** What the preview adds, changes and removes compared with the document. */
  changes: NodeChanges;
  /** Problems of the operations and scene errors the preview would add. */
  problems: readonly EditorProblem[];
}

export interface EditorSnapshot {
  document: EditorDocument;
  /** The document's settings resolved over `DEFAULT_SETTINGS`. */
  settings: Readonly<SceneSettings>;
  /** Every problem of the current document from `validateScene`, errors and warnings. An opened document may have errors. */
  problems: readonly SceneProblem[];
  /** Selected node IDs in selection order; the last one is the primary selection. Removed nodes leave the selection. */
  selection: readonly string[];
  /** The current preview, or null. Committing any change clears it. */
  preview: EditorPreview | null;
  /** Starts at 0 and grows by one with every committed document change (apply, load, undo, redo); selection does not change it. */
  revision: number;
  /** Undo steps, oldest first; the last one is undone next. */
  undo: readonly EditorHistoryEntry[];
  /** Redo steps, oldest first; the last one is redone next. Any new change clears them. */
  redo: readonly EditorHistoryEntry[];
}

export interface EditorSessionOptions {
  /** The scene to edit. Default: an empty scene. It may have scene errors; it may not have structural ones (see `load`). */
  definition?: SceneDefinition;
  /** Settings patch of the scene. Default: `{}`. */
  settings?: SceneSettingsPatch;
  /**
   * Checks asset nodes as the store does (`SceneStoreOptions.validateAsset`); pass `assetValidator(registry)` from
   * `@opsorama/three` to apply the catalog's rules. Default: none.
   */
  validateAsset?: (node: AssetNode) => void;
  /** Most undo steps kept; older ones are dropped. Integer of at least 1. Default 100. */
  historyLimit?: number;
}

export interface EditorSession {
  getSnapshot(): EditorSnapshot;
  /** Called after every snapshot change. Returns the unsubscribe function. */
  subscribe(listener: () => void): () => void;
  /**
   * Applies a transaction all or nothing. It is refused, with every problem, when an operation has a problem, when it
   * changes a node that changed after `baseRevision`, or when the resulting scene has an error the document did not
   * already have (rule `new-error`, listing the scene problems). Errors the document already had do not block edits.
   */
  apply(transaction: EditorTransaction): EditorResult;
  /**
   * Replaces the whole document as one undo step (default label `Load scene`, origin `file`). Scene errors are allowed and
   * reported in `problems`, so a broken file can be opened and fixed; structural problems (not an object, unknown schema
   * version, nodes not an array of objects, missing or duplicate IDs) and invalid settings refuse it.
   */
  load(document: { definition: SceneDefinition; settings?: SceneSettingsPatch }, entry?: Partial<EditorHistoryEntry>): EditorResult;
  /** Shows operations without committing them, or clears the preview with null. Never throws for invalid operations. */
  preview(operations: readonly unknown[] | null): void;
  /** Steps back one history entry; does nothing when there is none. */
  undo(): void;
  /** Steps forward one history entry; does nothing when there is none. */
  redo(): void;
  /** Replaces the selection. Throws an `Error` naming an unknown ID; duplicates are dropped. */
  select(ids: readonly string[]): void;
  /** Ends the session: listeners are removed, and later calls other than `getSnapshot` throw. */
  dispose(): void;
}

/** Rules a document must pass to be edited at all: the editor needs objects with unique IDs. */
const STRUCTURAL_RULES = new Set(['scene-object', 'schema-version', 'nodes-array', 'node-object', 'node-id', 'duplicate-id']);

interface HistoryItem extends EditorHistoryEntry { group?: string; before: EditorDocument; after: EditorDocument }

/**
 * A key for a problem that survives reordering: `/nodes/<index>` becomes the node ID, so the same error on the same node
 * has the same key before and after an edit.
 */
function problemKey(problem: SceneProblem, nodes: readonly SceneNode[]): string {
  const path = problem.path.replace(/^\/nodes\/(\d+)/, (match, index: string) => { const node = nodes[Number(index)]; return node ? `/nodes/#${pointerToken(node.id)}` : match; });
  return `${problem.rule}|${path}`;
}

/**
 * Creates an editing session over one scene definition and its settings. Throws `EditorError` when the document cannot be
 * opened (see `EditorSession.load`).
 */
export function createEditorSession(options: EditorSessionOptions = {}): EditorSession {
  const { validateAsset } = options, historyLimit = options.historyLimit ?? 100;
  if (!Number.isInteger(historyLimit) || historyLimit < 1) throw new Error(`historyLimit must be an integer of at least 1; received ${historyLimit}. Omit it for 100 steps.`);
  const check = (definition: SceneDefinition) => validateScene(definition, validateAsset ? { validateAsset } : {});

  /** Checks and freezes a document for `load` and the initial definition; returns its problems on refusal. */
  function open(definition: unknown, settings: unknown): { document: EditorDocument; problems: readonly SceneProblem[] } | { refused: EditorProblem[] } {
    const problems = validateScene(definition, validateAsset ? { validateAsset } : {});
    const structural = problems.filter(problem => STRUCTURAL_RULES.has(problem.rule));
    if (structural.length) return { refused: structural };
    const draft: Draft = { nodes: [], settings: {}, touched: new Set(), renames: [] };
    const refused: EditorProblem[] = [];
    const scene = definition as SceneDefinition;
    // Opening copies the document through the same operations an edit uses, so it is frozen plain data afterwards.
    applyOperations(draft, [...scene.nodes.map(node => ({ op: 'add', node })), { op: 'settings', set: settings ?? {} }], problem => refused.push({
      ...problem,
      path: problem.operation! < scene.nodes.length ? problem.path.replace(/^\/operations\/(\d+)\/node/, '/nodes/$1') : problem.path.replace(/^\/operations\/\d+\/set/, '/settings'),
      operation: undefined,
    }));
    if (refused.length) return { refused };
    return { document: Object.freeze({ definition: Object.freeze({ schemaVersion: 1, nodes: Object.freeze(draft.nodes) }), settings: draft.settings }), problems };
  }

  const initial = open(options.definition ?? { schemaVersion: 1, nodes: [] }, options.settings ?? {});
  if ('refused' in initial) throw new EditorError(initial.refused);

  const listeners = new Set<() => void>();
  let disposed = false;
  let undoItems: HistoryItem[] = [], redoItems: HistoryItem[] = [];
  /** Revision at which each node ID last changed; IDs that never changed are absent. */
  const nodeRevisions = new Map<string, number>();
  const entries = (items: readonly HistoryItem[]) => Object.freeze(items.map(({ label, origin }) => Object.freeze({ label, origin })));
  let snapshot: EditorSnapshot = Object.freeze({
    document: initial.document, settings: resolveSceneSettings(initial.document.settings), problems: Object.freeze(initial.problems),
    selection: Object.freeze([]), preview: null, revision: 0, undo: entries([]), redo: entries([]),
  });

  const alive = () => { if (disposed) throw new Error('Editor session has been disposed.'); };
  const publish = (patch: Partial<EditorSnapshot>) => { snapshot = Object.freeze({ ...snapshot, ...patch }); listeners.forEach(listener => listener()); };

  /** Makes `document` current and records what changed; history lists are set by the caller. */
  function commit(document: EditorDocument, problems: readonly SceneProblem[], renames: readonly [string, string][] = []): EditorResult {
    const before = snapshot.document.definition.nodes, after = document.definition.nodes;
    const changes = diffNodes(before, after), revision = snapshot.revision + 1;
    for (const id of [...changes.added, ...changes.changed, ...changes.removed]) nodeRevisions.set(id, revision);
    const present = new Set(after.map(node => node.id));
    const selection = [...new Set(snapshot.selection.map(id => renames.reduce((current, [from, to]) => current === from ? to : current, id)))].filter(id => present.has(id));
    publish({
      document, settings: document.settings === snapshot.document.settings ? snapshot.settings : resolveSceneSettings(document.settings), problems: Object.freeze(problems),
      selection: Object.freeze(selection), preview: null, revision, undo: entries(undoItems), redo: entries(redoItems),
    });
    return { ok: true, revision, changes };
  }

  /** Runs operations on a copy of the current document and collects problems; nothing changes. */
  function run(operations: readonly unknown[]) {
    const draft: Draft = { nodes: [...snapshot.document.definition.nodes], settings: snapshot.document.settings, touched: new Set(), renames: [] };
    const problems: EditorProblem[] = [];
    applyOperations(draft, operations, problem => problems.push(problem));
    const definition: SceneDefinition = Object.freeze({ schemaVersion: 1, nodes: Object.freeze(draft.nodes) });
    const sceneProblems = check(definition);
    // Errors the document already had, keyed so that they match after reordering and renames.
    const known = new Set(snapshot.problems.filter(problem => problem.severity === 'error').map(problem => {
      const key = problemKey(problem, snapshot.document.definition.nodes);
      return draft.renames.reduce((current, [from, to]) => current.replace(`/nodes/#${pointerToken(from)}`, `/nodes/#${pointerToken(to)}`), key);
    }));
    const added = sceneProblems.filter(problem => problem.severity === 'error' && !known.has(problemKey(problem, draft.nodes)));
    return { draft, definition, sceneProblems, problems, added };
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) { alive(); listeners.add(listener); return () => { listeners.delete(listener); }; },

    apply(transaction) {
      alive();
      if (typeof transaction !== 'object' || transaction === null || !Array.isArray(transaction.operations) || !transaction.operations.length || typeof transaction.label !== 'string' || !transaction.label.trim()) {
        return { ok: false, problems: Object.freeze([{ path: '', rule: 'transaction-object', severity: 'error', message: 'A transaction needs a nonempty operations array and a nonempty label.', fix: "Pass { operations: [{ op: 'update', id: 'rack-1', set: { position: [2, 0, 4] } }], label: 'Move rack-1' }." }]) };
      }
      const origin = transaction.origin ?? 'user';
      if (!['user', 'ai', 'file'].includes(origin)) return { ok: false, problems: Object.freeze([{ path: '/origin', rule: 'transaction-object', severity: 'error', message: `Unknown origin ${String(origin)}.`, fix: "Use 'user', 'ai' or 'file', or omit origin for 'user'." }]) };
      const { draft, definition, sceneProblems, problems, added } = run(transaction.operations);
      if (transaction.baseRevision !== undefined) {
        const stale = [...draft.touched].filter(id => (nodeRevisions.get(id) ?? 0) > transaction.baseRevision!);
        for (const id of stale) problems.push({ path: '/baseRevision', rule: 'stale-node', severity: 'error', message: `Node ${id} changed after revision ${transaction.baseRevision} (now ${nodeRevisions.get(id)}).`, fix: 'Read the document again and write the operations against the current revision.', nodeId: id });
      }
      if (!problems.length && added.length) problems.push(...added.map(problem => ({ ...problem })), { path: '', rule: 'new-error', severity: 'error', message: `The change would add ${added.length} scene error${added.length === 1 ? '' : 's'}.`, fix: 'Correct the operations by the scene problems listed with this one, then apply them again.' });
      if (problems.length) return { ok: false, problems: Object.freeze(problems.map(problem => Object.freeze(problem))) };
      const document: EditorDocument = Object.freeze({ definition, settings: draft.settings });
      const top = undoItems[undoItems.length - 1];
      if (transaction.group !== undefined && top && top.group === transaction.group && !redoItems.length) undoItems = [...undoItems.slice(0, -1), { ...top, after: document }];
      else undoItems = [...undoItems, { label: transaction.label, origin, group: transaction.group, before: snapshot.document, after: document }].slice(-historyLimit);
      redoItems = [];
      return commit(document, sceneProblems, draft.renames);
    },

    load(input, entry = {}) {
      alive();
      const opened = open(input?.definition, input?.settings ?? {});
      if ('refused' in opened) return { ok: false, problems: Object.freeze(opened.refused.map(problem => Object.freeze(problem))) };
      undoItems = [...undoItems, { label: entry.label ?? 'Load scene', origin: entry.origin ?? 'file', before: snapshot.document, after: opened.document }].slice(-historyLimit);
      redoItems = [];
      return commit(opened.document, opened.problems);
    },

    preview(operations) {
      alive();
      if (operations === null) { if (snapshot.preview) publish({ preview: null }); return; }
      if (!Array.isArray(operations)) throw new Error('preview takes an array of operations, or null to clear the preview.');
      const { draft, problems, added } = run(operations);
      publish({ preview: Object.freeze({ operations: Object.freeze([...operations]), nodes: Object.freeze(draft.nodes), changes: diffNodes(snapshot.document.definition.nodes, draft.nodes), problems: Object.freeze([...problems, ...added].map(problem => Object.freeze(problem))) }) });
    },

    undo() {
      alive();
      const item = undoItems[undoItems.length - 1];
      if (!item) return;
      undoItems = undoItems.slice(0, -1); redoItems = [...redoItems, item];
      commit(item.before, check(item.before.definition));
    },

    redo() {
      alive();
      const item = redoItems[redoItems.length - 1];
      if (!item) return;
      redoItems = redoItems.slice(0, -1); undoItems = [...undoItems, item];
      commit(item.after, check(item.after.definition));
    },

    select(ids) {
      alive();
      if (!Array.isArray(ids)) throw new Error("select takes an array of node IDs, such as ['rack-1']; pass [] to clear the selection.");
      const present = new Set(snapshot.document.definition.nodes.map(node => node.id));
      const unknown = ids.find(id => !present.has(id));
      if (unknown !== undefined) throw new Error(`Unknown scene node: ${String(unknown)}. Select IDs from getSnapshot().document.definition.nodes.`);
      publish({ selection: Object.freeze([...new Set(ids)]) });
    },

    dispose() { disposed = true; listeners.clear(); },
  };
}
