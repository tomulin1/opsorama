import { resolveSceneSettings, SETTING_DEFINITIONS, type SceneNode, type SceneSettings, type SceneSettingsPatch } from '@opsorama/core';
import type { EditorProblem, EditorRule } from './problems';

/**
 * Field values that `update` writes onto a node, by field name. Values are plain JSON data. A value of `undefined`
 * removes the field, like `unset`. `id` and `kind` cannot change (rule `immutable-field`).
 */
export type NodeFieldChanges = { readonly [field: string]: unknown };

/** Adds a node. Its ID must be new. `index` (0 to the node count) places it in the node list; default: at the end. */
export interface AddOperation { op: 'add'; node: SceneNode; index?: number }
/** Writes and removes top-level fields of one node. Nested values such as `options` or `route` are replaced as a whole. */
export interface UpdateOperation { op: 'update'; id: string; set?: NodeFieldChanges; unset?: readonly string[] }
/** Removes a node with every node it contains (`parentId`) or carries (`attachment`), directly or indirectly, like `SceneStore.remove`. */
export interface RemoveOperation { op: 'remove'; id: string }
/** Changes a node's ID and rewrites every `parentId` and `attachment.nodeId` that names it. */
export interface RenameOperation { op: 'rename'; id: string; newId: string }
/**
 * Changes the document's settings patch: `set` merges into it field by field (a given `camera` or `palette` replaces the
 * previous one, as in `SceneStore.configure`), `unset` removes fields so that they return to their defaults.
 */
export interface SettingsOperation { op: 'settings'; set?: SceneSettingsPatch; unset?: readonly (keyof SceneSettings)[] }

/** One change to an editor document. Every operation is plain JSON, so it can be logged, sent and replayed. */
export type SceneOperation = AddOperation | UpdateOperation | RemoveOperation | RenameOperation | SettingsOperation;

/** Node IDs a change adds, changes and removes, each in document order. A renamed node is removed under its old ID and added under its new one. */
export interface NodeChanges { added: readonly string[]; changed: readonly string[]; removed: readonly string[] }

type Add = (path: string, rule: EditorRule, message: string, fix: string, nodeId?: string) => void;
const INVALID = Symbol('invalid');
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isId = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';
const shown = (value: unknown) => { try { return JSON.stringify(value) ?? String(value); } catch { return String(value); } };
/** Escapes one JSON Pointer reference token (RFC 6901). */
export const pointerToken = (token: string | number) => String(token).replace(/~/g, '~0').replace(/\//g, '~1');

/**
 * Copies plain JSON data and freezes the copy. `undefined` object fields are dropped; anything else that JSON cannot hold
 * (functions, symbols, big integers, class instances, `undefined` in arrays) is reported once and returns INVALID.
 */
function frozenJson(value: unknown, path: string, add: Add, nodeId?: string): unknown {
  if (value === null || typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number') return value;
  if (Array.isArray(value)) {
    const items = value.map((item, index) => item === undefined ? INVALID : frozenJson(item, `${path}/${index}`, add, nodeId));
    const bad = items.indexOf(INVALID);
    if (bad >= 0) { if (value[bad] === undefined) add(`${path}/${bad}`, 'json-value', 'Arrays cannot hold undefined.', 'Remove the entry or use null.', nodeId); return INVALID; }
    return Object.freeze(items);
  }
  if (isRecord(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    const entries: [string, unknown][] = [];
    for (const [key, item] of Object.entries(value)) {
      if (item === undefined) continue;
      const copy = frozenJson(item, `${path}/${pointerToken(key)}`, add, nodeId);
      if (copy === INVALID) return INVALID;
      entries.push([key, copy]);
    }
    return Object.freeze(Object.fromEntries(entries));
  }
  add(path, 'json-value', `Value ${typeof value === 'object' ? (value as object).constructor?.name ?? 'object' : typeof value} is not plain JSON data.`, 'Use objects, arrays, strings, numbers, booleans and null only; convert class instances and dates to plain values first.', nodeId);
  return INVALID;
}

/** The working copy that operations change. */
export interface Draft {
  nodes: SceneNode[];
  settings: SceneSettingsPatch;
  /** Every node ID the operations added, changed, removed or renamed (old and new IDs). */
  touched: Set<string>;
  /** Old ID to new ID for each rename, applied in order. */
  renames: [string, string][];
}

const SETTING_KEYS = Object.keys(SETTING_DEFINITIONS);

/**
 * Applies operations to a draft one by one. An operation with a problem is reported and skipped; the others still apply,
 * so a preview shows what is valid so far. `apply` refuses a transaction with any reported problem.
 */
export function applyOperations(draft: Draft, operations: readonly unknown[], report: (problem: EditorProblem) => void): void {
  operations.forEach((operation, index) => {
    const base = `/operations/${index}`;
    let failed = false;
    const add: Add = (path, rule, message, fix, nodeId) => { failed = true; report({ path, rule, severity: 'error', message, fix, operation: index, ...(nodeId ? { nodeId } : {}) }); };
    const find = (id: unknown, field = 'id') => {
      if (!isId(id)) { add(`${base}/${field}`, 'operation-object', `Operation ${index} needs a nonempty string ${field}; received ${shown(id)}.`, `Set ${field} to the ID of an existing node.`); return -1; }
      const at = draft.nodes.findIndex(node => node.id === id);
      if (at < 0) add(`${base}/${field}`, 'unknown-node', `No node ${id} exists.`, 'Use the ID of an existing node; the scene summary lists them.', id);
      return at;
    };
    if (!isRecord(operation) || !['add', 'update', 'remove', 'rename', 'settings'].includes(operation.op as string)) {
      add(isRecord(operation) ? `${base}/op` : base, 'operation-object', `Operation ${index} has no known op; received ${shown(isRecord(operation) ? operation.op : operation)}.`, "Set op to 'add', 'update', 'remove', 'rename' or 'settings'.");
      return;
    }
    switch (operation.op) {
      case 'add': {
        const node = operation.node;
        if (!isRecord(node) || !isId(node.id)) { add(`${base}/node${isRecord(node) ? '/id' : ''}`, 'operation-object', `Operation ${index} needs a node object with a nonempty string id.`, "Set node to a scene node such as { id: 'rack-1', kind: 'asset', asset: 'rack' }."); return; }
        if (draft.nodes.some(item => item.id === node.id)) { add(`${base}/node/id`, 'node-exists', `A node ${node.id} already exists.`, 'Choose an unused ID, or use update to change the existing node.', node.id); return; }
        const position = operation.index ?? draft.nodes.length;
        if (!Number.isInteger(position) || (position as number) < 0 || (position as number) > draft.nodes.length) { add(`${base}/index`, 'operation-object', `Index ${shown(operation.index)} is outside the node list.`, `Use an integer from 0 to ${draft.nodes.length}, or omit index to add at the end.`, node.id); return; }
        const copy = frozenJson(node, `${base}/node`, add, node.id);
        if (copy === INVALID) return;
        draft.nodes.splice(position as number, 0, copy as SceneNode);
        draft.touched.add(node.id);
        return;
      }
      case 'update': {
        const at = find(operation.id);
        if (at < 0) return;
        const id = operation.id as string, set = operation.set ?? {}, unset = operation.unset ?? [];
        if (!isRecord(set)) { add(`${base}/set`, 'operation-object', 'set must be an object of field values.', "Set set to an object such as { position: [2, 0, 4] }, or omit it.", id); return; }
        if (!Array.isArray(unset) || !unset.every(key => typeof key === 'string')) { add(`${base}/unset`, 'operation-object', 'unset must be an array of field names.', "Set unset to an array such as ['label'], or omit it.", id); return; }
        const current = draft.nodes[at] as unknown as Record<string, unknown>;
        for (const key of ['id', 'kind']) {
          if ((key in set && set[key] !== current[key]) || unset.includes(key)) add(`${base}/${key in set ? `set/${key}` : 'unset'}`, 'immutable-field', `update cannot change ${key} of node ${id}.`, key === 'id' ? `Use { op: 'rename', id: '${id}', newId: '<new id>' }.` : 'Remove the node and add a node of the new kind with the same ID in one transaction.', id);
        }
        if (failed) return;
        const next: Record<string, unknown> = { ...current };
        for (const key of unset) delete next[key];
        for (const [key, value] of Object.entries(set)) {
          if (value === undefined) { delete next[key]; continue; }
          const copy = frozenJson(value, `${base}/set/${pointerToken(key)}`, add, id);
          if (copy === INVALID) return;
          next[key] = copy;
        }
        draft.nodes[at] = Object.freeze(next) as unknown as SceneNode;
        draft.touched.add(id);
        return;
      }
      case 'remove': {
        const at = find(operation.id);
        if (at < 0) return;
        const removed = new Set([operation.id as string]);
        for (let grown = true; grown;) {
          grown = false;
          for (const node of draft.nodes) {
            const holder = node.parentId ?? node.attachment?.nodeId;
            if (holder !== undefined && removed.has(holder) && !removed.has(node.id)) { removed.add(node.id); grown = true; }
          }
        }
        draft.nodes = draft.nodes.filter(node => !removed.has(node.id));
        removed.forEach(id => draft.touched.add(id));
        return;
      }
      case 'rename': {
        const at = find(operation.id);
        if (at < 0) return;
        const id = operation.id as string, newId = operation.newId;
        if (!isId(newId)) { add(`${base}/newId`, 'operation-object', `Operation ${index} needs a nonempty string newId; received ${shown(newId)}.`, 'Set newId to the new, unused node ID.', id); return; }
        if (newId === id) return;
        if (draft.nodes.some(node => node.id === newId)) { add(`${base}/newId`, 'node-exists', `A node ${newId} already exists.`, 'Choose an unused ID.', id); return; }
        draft.nodes = draft.nodes.map(node => {
          if (node.id === id) return Object.freeze({ ...node, id: newId });
          if (node.parentId === id) { draft.touched.add(node.id); return Object.freeze({ ...node, parentId: newId }); }
          if (node.attachment?.nodeId === id) { draft.touched.add(node.id); return Object.freeze({ ...node, attachment: Object.freeze({ ...node.attachment, nodeId: newId }) }); }
          return node;
        });
        draft.touched.add(id).add(newId);
        draft.renames.push([id, newId]);
        return;
      }
      case 'settings': {
        const set = operation.set ?? {}, unset = operation.unset ?? [];
        if (!isRecord(set)) { add(`${base}/set`, 'operation-object', 'set must be an object of settings.', "Set set to an object such as { theme: 'midnight' }, or omit it.", undefined); return; }
        if (!Array.isArray(unset) || !unset.every(key => SETTING_KEYS.includes(key as string))) { add(`${base}/unset`, 'operation-object', `unset must list setting names; received ${shown(unset)}.`, `Use names from ${SETTING_KEYS.join(', ')}.`); return; }
        const unknown = Object.keys(set).filter(key => !SETTING_KEYS.includes(key));
        if (unknown.length) { add(`${base}/set/${pointerToken(unknown[0])}`, 'invalid-settings', `Unknown setting ${unknown[0]}.`, `Use names from ${SETTING_KEYS.join(', ')}.`); return; }
        const copy = frozenJson(set, `${base}/set`, add);
        if (copy === INVALID) return;
        const next: Record<string, unknown> = { ...draft.settings, ...(copy as object) };
        for (const key of unset) delete next[key];
        try { resolveSceneSettings(next as SceneSettingsPatch); }
        catch (error) { add(`${base}/set`, 'invalid-settings', (error as Error).message, 'Use a value within the range SETTING_DEFINITIONS gives for that setting.'); return; }
        draft.settings = Object.freeze(next) as SceneSettingsPatch;
        return;
      }
    }
  });
}

/** Compares two node lists by ID and identity: nodes are frozen and only replaced when they change. */
export function diffNodes(before: readonly SceneNode[], after: readonly SceneNode[]): NodeChanges {
  const old = new Map(before.map(node => [node.id, node])), next = new Set(after.map(node => node.id));
  return Object.freeze({
    added: Object.freeze(after.filter(node => !old.has(node.id)).map(node => node.id)),
    changed: Object.freeze(after.filter(node => old.has(node.id) && old.get(node.id) !== node).map(node => node.id)),
    removed: Object.freeze(before.filter(node => !next.has(node.id)).map(node => node.id)),
  });
}
