import type { SceneProblem, SceneRule } from '@opsorama/core';

/**
 * Rules of editing operations and transactions, with what each one requires. Scene rules (`SCENE_RULES` of
 * `@opsorama/core`) cover the content of the resulting scene; these cover the operations themselves.
 */
export const EDITOR_RULES = /* @__PURE__ */ Object.freeze({
  'transaction-object': 'A transaction is an object { operations: [...], label, origin } with at least one operation.',
  'operation-object': 'Every operation is an object whose op is add, update, remove, rename or settings, with the fields that op requires.',
  'unknown-node': 'update, remove and rename name a node that exists in the document.',
  'node-exists': 'add and rename use an ID that no other node has.',
  'immutable-field': 'update never changes id or kind: rename a node with the rename operation, or remove it and add a node of the new kind.',
  'json-value': 'Operation values are plain JSON data: objects, arrays, strings, numbers, booleans and null.',
  'stale-node': 'A transaction with a baseRevision changes no node that changed after that revision.',
  'invalid-settings': 'A settings operation results in valid scene settings (see SETTING_DEFINITIONS of @opsorama/core).',
  'new-error': 'A transaction adds no scene error that the document did not already have.',
} as const);

export type EditorRule = keyof typeof EDITOR_RULES;

/**
 * One problem of an editing transaction, a loaded document or the current document. It has the shape of a
 * `SceneProblem` from `@opsorama/core`, with editor rules added.
 */
export interface EditorProblem extends Omit<SceneProblem, 'rule'> {
  /**
   * JSON Pointer (RFC 6901). Problems of an operation point into the transaction (`/operations/2/set/position`); problems
   * of the scene point into the resulting scene definition (`/nodes/4/route/speed`).
   */
  path: string;
  /** Stable rule ID: a scene rule (`SCENE_RULES[rule]`) or an editor rule (`EDITOR_RULES[rule]`). */
  rule: SceneRule | EditorRule;
  /** Index of the operation the problem comes from, when it comes from one. */
  operation?: number;
}

/** Thrown by `createEditorSession` for a document it cannot open; `problems` lists every problem found. */
export class EditorError extends Error {
  readonly problems: readonly EditorProblem[];
  constructor(problems: readonly EditorProblem[]) {
    const first = problems.find(problem => problem.severity === 'error') ?? problems[0];
    super(first ? `${first.message} ${first.fix}` : 'Invalid editor document.');
    this.name = 'EditorError';
    this.problems = Object.freeze(problems.map(problem => Object.freeze({ ...problem })));
  }
}
