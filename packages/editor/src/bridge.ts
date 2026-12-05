import type { SceneDefinition, SceneProblem, SceneSettingsPatch } from '@opsorama/core';
import type { EditorProblem } from './problems';
import type { NodeChanges } from './operations';
import type { EditorOrigin } from './session';

/**
 * The local editor bridge protocol, shared by `opsorama edit` (the bridge, in Node), the editor page it serves and the
 * `opsorama editor` commands that coding agents run. Every message is plain JSON over HTTP on 127.0.0.1; the bridge sends
 * events to the page and to watchers as server-sent events. See docs/SCENE_EDITOR.md, "Mode B".
 */
export const EDITOR_BRIDGE_PROTOCOL = 1;

/** The edited document as the bridge keeps it: the scene file's definition and the settings patch. */
export interface BridgeDocument { definition: SceneDefinition; settings: SceneSettingsPatch }

/** Everything `opsorama editor state` reports. */
export interface BridgeState {
  protocol: typeof EDITOR_BRIDGE_PROTOCOL;
  /** Absolute path of the scene file the bridge keeps in sync. */
  file: string;
  /** Absolute path of the settings file, or null when settings are kept for the session only. */
  settingsFile: string | null;
  /**
   * Bridge revision: starts at 0 and grows by one with every document change from any source (the person, an agent, the
   * file on disk). Pass it as `baseRevision` when applying operations, so a node the person changed since is not overwritten.
   */
  revision: number;
  /** True while an editor page is connected; agent edits then appear there live and join its undo history. */
  editor: boolean;
  document: BridgeDocument;
  /** The person's selection in the editor page, in selection order (the last one is the primary selection). */
  selection: readonly string[];
  /** Problems of the document from `validateScene` with the catalog rules. */
  problems: readonly SceneProblem[];
}

/** A transaction an agent sends with `opsorama editor apply`. */
export interface BridgeApplyRequest {
  /** `SceneOperation` objects; see the editor README. */
  operations: readonly unknown[];
  /** History label, for example `Add three aisles`. Default `Agent edit`. */
  label?: string;
  /** The bridge revision the operations were written against (`BridgeState.revision`). Omit to skip the stale check. */
  baseRevision?: number;
  /** Transactions with the same group that follow each other form one undo step in the editor. */
  group?: string;
}

/** Result of an apply: the new bridge revision and what changed, or every problem with nothing changed. */
export type BridgeApplyResult =
  /** `placedOnFloor` lists nodes whose position height the builder set to 0 (see `placeOnFloor`); omitted when none. */
  | { ok: true; revision: number; changes: NodeChanges; placedOnFloor?: readonly string[] }
  | { ok: false; problems: readonly EditorProblem[] };

/** A request the bridge forwards to the connected editor page, which answers with `BridgeReply`. */
export type BridgeRequest =
  | { kind: 'apply'; operations: readonly unknown[]; label: string; group?: string }
  | { kind: 'load'; document: BridgeDocument; label: string }
  | { kind: 'capture'; node?: string };

/** The page's answer to a request. `document` and `selection` are the page's state after handling it. */
export type BridgeReply =
  | { ok: true; document: BridgeDocument; selection: readonly string[]; label: string; origin: EditorOrigin; image?: string }
  | { ok: false; problems: readonly EditorProblem[] };

/** An update the editor page posts after a change of its own: an edit, undo, redo, opened file or selection. */
export interface BridgeUpdate {
  /** The connection the page received in `hello`; updates of a replaced connection are refused. */
  connection: string;
  /** The page's document; omitted when only the selection changed. */
  document?: BridgeDocument;
  selection: readonly string[];
  label: string;
  origin: EditorOrigin;
}

/** Events the bridge streams to the editor page (`role=editor`) and to `opsorama editor watch` (`role=watch`). */
export type BridgeEvent =
  /** First event of every stream. */
  | { type: 'hello'; connection: string; state: BridgeState }
  /** The document changed; `changes` lists node IDs, `settings` tells whether the settings patch changed. */
  | { type: 'change'; revision: number; origin: EditorOrigin; label: string; changes: NodeChanges; settings: boolean }
  | { type: 'selection'; selection: readonly string[] }
  /** Editor page only: a request to handle and answer at `/api/editor/reply`. */
  | { type: 'request'; id: string; request: BridgeRequest }
  /** The file on disk changed but could not be loaded; the editor keeps the last valid document. */
  | { type: 'file-problem'; file: string; message: string; fix: string }
  /** Editor page only: another page connected and took over. */
  | { type: 'replaced' };

/**
 * Node IDs an operation list adds, changes, removes or renames, for the bridge's stale check. Operations that are not
 * objects with string IDs are skipped; the editor reports them when it applies the list.
 */
export function operationNodeIds(operations: readonly unknown[]): string[] {
  const ids = new Set<string>();
  for (const operation of operations) {
    if (!operation || typeof operation !== 'object') continue;
    const { id, newId, node } = operation as { id?: unknown; newId?: unknown; node?: { id?: unknown } };
    for (const value of [id, newId, node && typeof node === 'object' ? node.id : undefined]) if (typeof value === 'string') ids.add(value);
  }
  return [...ids];
}

/** True when the operation list contains a `settings` operation. */
export const changesSettings = (operations: readonly unknown[]) => operations.some(operation => !!operation && typeof operation === 'object' && (operation as { op?: unknown }).op === 'settings');
