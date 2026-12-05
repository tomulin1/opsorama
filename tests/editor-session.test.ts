import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, resolveSceneSettings, type SceneDefinition, type SceneNode } from '@opsorama/core';
import { createEditorSession, EDITOR_RULES, EditorError, type EditorResult } from '@opsorama/editor';

const scene = (): SceneDefinition => ({ schemaVersion: 1, nodes: [
  { id: 'floor', kind: 'ground', size: [20, 12] },
  { id: 'rack-1', kind: 'asset', asset: 'rack', position: [0, 0, 0] },
  { id: 'box-1', kind: 'shape', parentId: 'rack-1', shape: { type: 'box', size: [0.5, 0.5, 0.5] } },
  { id: 'tag-1', kind: 'shape', attachment: { nodeId: 'box-1' }, shape: { type: 'sphere', radius: 0.1 } },
  { id: 'cart', kind: 'asset', asset: 'cart', position: [4, 0, 2] },
] });
const ids = (nodes: readonly SceneNode[]) => nodes.map(node => node.id);
const nodeOf = (session: ReturnType<typeof createEditorSession>, id: string) => session.getSnapshot().document.definition.nodes.find(node => node.id === id);
const refused = (result: EditorResult) => { if (result.ok) throw new Error('expected a refusal'); return result.problems; };

describe('editor session', () => {
  it('opens a scene as frozen plain data with resolved settings', () => {
    const session = createEditorSession({ definition: scene(), settings: { theme: 'midnight' } });
    const snapshot = session.getSnapshot();
    expect(snapshot.revision).toBe(0);
    expect(ids(snapshot.document.definition.nodes)).toEqual(['floor', 'rack-1', 'box-1', 'tag-1', 'cart']);
    expect(Object.isFrozen(snapshot.document.definition.nodes[1])).toBe(true);
    expect(Object.isFrozen((snapshot.document.definition.nodes[1] as { position: unknown }).position)).toBe(true);
    expect(snapshot.settings).toEqual(resolveSceneSettings({ theme: 'midnight' }));
    expect(snapshot.document.settings).toEqual({ theme: 'midnight' });
    expect(snapshot.problems).toEqual([]);
  });

  it('applies every kind of operation in one transaction and reports the changes', () => {
    const session = createEditorSession({ definition: scene() });
    const listener = vi.fn();
    session.subscribe(listener);
    const result = session.apply({ label: 'Edit', operations: [
      { op: 'add', node: { id: 'rack-2', kind: 'asset', asset: 'rack', position: [2, 0, 0] }, index: 2 },
      { op: 'update', id: 'cart', set: { position: [5, 0, 2], label: 'Cart' } },
      { op: 'remove', id: 'floor' },
      { op: 'settings', set: { grid: true } },
    ] });
    expect(result).toEqual({ ok: true, revision: 1, changes: { added: ['rack-2'], changed: ['cart'], removed: ['floor'] } });
    const snapshot = session.getSnapshot();
    expect(ids(snapshot.document.definition.nodes)).toEqual(['rack-1', 'rack-2', 'box-1', 'tag-1', 'cart']);
    expect(nodeOf(session, 'cart')).toMatchObject({ position: [5, 0, 2], label: 'Cart' });
    expect(snapshot.settings.grid).toBe(true);
    expect(snapshot.undo).toEqual([{ label: 'Edit', origin: 'user' }]);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('keeps unchanged nodes identical, so changes are found by identity', () => {
    const session = createEditorSession({ definition: scene() });
    const before = session.getSnapshot().document.definition.nodes;
    session.apply({ label: 'Move', operations: [{ op: 'update', id: 'cart', set: { position: [1, 0, 1] } }] });
    const after = session.getSnapshot().document.definition.nodes;
    expect(after[0]).toBe(before[0]);
    expect(after[4]).not.toBe(before[4]);
  });

  it('removes contained and carried nodes with their holder and drops them from the selection', () => {
    const session = createEditorSession({ definition: scene() });
    session.select(['tag-1', 'cart']);
    const result = session.apply({ label: 'Remove rack', operations: [{ op: 'remove', id: 'rack-1' }] });
    expect(result.ok && result.changes.removed).toEqual(['rack-1', 'box-1', 'tag-1']);
    expect(session.getSnapshot().selection).toEqual(['cart']);
  });

  it('renames a node with every reference and the selection', () => {
    const session = createEditorSession({ definition: scene() });
    session.select(['box-1']);
    expect(session.apply({ label: 'Rename', operations: [{ op: 'rename', id: 'box-1', newId: 'crate-1' }, { op: 'rename', id: 'rack-1', newId: 'rack-a' }] }).ok).toBe(true);
    expect(nodeOf(session, 'crate-1')).toMatchObject({ parentId: 'rack-a' });
    expect(nodeOf(session, 'tag-1')).toMatchObject({ attachment: { nodeId: 'crate-1' } });
    expect(session.getSnapshot().selection).toEqual(['crate-1']);
    expect(session.getSnapshot().problems).toEqual([]);
  });

  it('commits all operations or none and names each problem', () => {
    const session = createEditorSession({ definition: scene() });
    const problems = refused(session.apply({ label: 'Bad', operations: [
      { op: 'update', id: 'cart', set: { position: [9, 0, 9] } },
      { op: 'update', id: 'missing', set: { label: 'x' } },
      { op: 'add', node: { id: 'cart', kind: 'asset', asset: 'cart' } },
      { op: 'update', id: 'cart', set: { kind: 'shape' } },
      { op: 'update', id: 'cart', set: { label: new Date() } },
      { op: 'unknown' } as never,
    ] }));
    expect(problems.map(problem => [problem.rule, problem.path, problem.operation])).toEqual([
      ['unknown-node', '/operations/1/id', 1],
      ['node-exists', '/operations/2/node/id', 2],
      ['immutable-field', '/operations/3/set/kind', 3],
      ['json-value', '/operations/4/set/label', 4],
      ['operation-object', '/operations/5/op', 5],
    ]);
    for (const problem of problems) { expect(EDITOR_RULES).toHaveProperty(problem.rule); expect(problem.fix).not.toBe(''); }
    expect(nodeOf(session, 'cart')).toMatchObject({ position: [4, 0, 2] });
    expect(session.getSnapshot().revision).toBe(0);
    expect(session.getSnapshot().undo).toEqual([]);
  });

  it('refuses a transaction that adds a scene error and lists the scene problems', () => {
    const session = createEditorSession({ definition: scene() });
    const problems = refused(session.apply({ label: 'Bad position', operations: [{ op: 'update', id: 'cart', set: { position: [1, 'up', 0] } }] }));
    expect(problems.at(-1)?.rule).toBe('new-error');
    expect(problems.some(problem => problem.path.startsWith('/nodes/4/position') && problem.nodeId === 'cart')).toBe(true);
    expect(refused(session.apply({ label: 'State', operations: [{ op: 'update', id: 'cart', set: { state: 'exploding' } }] })).at(-1)?.rule).toBe('new-error');
  });

  it('opens a scene with errors and lets the author edit and fix it', () => {
    const broken: SceneDefinition = { schemaVersion: 1, nodes: [...scene().nodes, { id: 'bad', kind: 'asset', asset: 'cart', position: [0, 0] as never }] };
    const session = createEditorSession({ definition: broken });
    expect(session.getSnapshot().problems.some(problem => problem.nodeId === 'bad' && problem.severity === 'error')).toBe(true);
    // An error the document already had does not block other edits, even after the node list is reordered or renamed.
    expect(session.apply({ label: 'Reorder', operations: [{ op: 'remove', id: 'floor' }, { op: 'add', node: { id: 'floor', kind: 'ground', size: [20, 12] }, index: 5 }] }).ok).toBe(true);
    expect(session.apply({ label: 'Rename', operations: [{ op: 'rename', id: 'bad', newId: 'still-bad' }] }).ok).toBe(true);
    expect(session.apply({ label: 'Fix', operations: [{ op: 'update', id: 'still-bad', set: { position: [0, 0, 0] } }] }).ok).toBe(true);
    expect(session.getSnapshot().problems).toEqual([]);
  });

  it('refuses structural problems and invalid settings when opening or loading', () => {
    expect(() => createEditorSession({ definition: { schemaVersion: 1, nodes: [{ id: 'a', kind: 'ground', size: [1, 1] }, { id: 'a', kind: 'ground', size: [1, 1] }] } })).toThrow(EditorError);
    expect(() => createEditorSession({ settings: { speed: 9 } })).toThrow(/speed/);
    const session = createEditorSession();
    expect(refused(session.load({ definition: { schemaVersion: 2, nodes: [] } as never })).map(problem => problem.rule)).toEqual(['schema-version']);
    const settings = refused(session.load({ definition: scene(), settings: { zoom: 40 } }));
    expect(settings.map(problem => [problem.rule, problem.path])).toEqual([['invalid-settings', '/settings']]);
    expect(session.load({ definition: scene() }, { label: 'Open warehouse.json' })).toMatchObject({ ok: true, revision: 1 });
    expect(session.getSnapshot().undo).toEqual([{ label: 'Open warehouse.json', origin: 'file' }]);
  });

  it('validates settings operations and returns unset settings to their defaults', () => {
    const session = createEditorSession({ settings: { theme: 'midnight', zoom: 2 } });
    expect(refused(session.apply({ label: 'Zoom', operations: [{ op: 'settings', set: { zoom: 50 } }] })).map(problem => problem.rule)).toEqual(['invalid-settings']);
    expect(refused(session.apply({ label: 'Typo', operations: [{ op: 'settings', set: { them: 'light' } as never }] })).map(problem => problem.rule)).toEqual(['invalid-settings']);
    expect(session.apply({ label: 'Reset', operations: [{ op: 'settings', unset: ['zoom'], set: { lighting: 'dusk' } }] }).ok).toBe(true);
    expect(session.getSnapshot().document.settings).toEqual({ theme: 'midnight', lighting: 'dusk' });
    expect(session.getSnapshot().settings.zoom).toBe(DEFAULT_SETTINGS.zoom);
  });

  it('undoes and redoes to identical documents and clears redo on a new change', () => {
    const session = createEditorSession({ definition: scene() });
    const start = session.getSnapshot().document;
    session.apply({ label: 'A', operations: [{ op: 'update', id: 'cart', set: { label: 'A' } }] });
    const afterA = session.getSnapshot().document;
    session.apply({ label: 'B', operations: [{ op: 'remove', id: 'rack-1' }] });
    session.undo();
    expect(session.getSnapshot().document).toBe(afterA);
    session.undo();
    expect(session.getSnapshot().document).toBe(start);
    expect(session.getSnapshot().redo.map(entry => entry.label)).toEqual(['B', 'A']);
    session.redo();
    expect(session.getSnapshot().document).toBe(afterA);
    expect(session.getSnapshot().revision).toBe(5);
    session.apply({ label: 'C', operations: [{ op: 'update', id: 'cart', set: { label: 'C' } }] });
    expect(session.getSnapshot().redo).toEqual([]);
    session.undo(); session.undo(); session.undo();
    expect(session.getSnapshot().document).toBe(start);
  });

  it('merges consecutive transactions of one group into one undo step and keeps the history limit', () => {
    const session = createEditorSession({ definition: scene(), historyLimit: 2 });
    const start = session.getSnapshot().document;
    for (const x of [1, 2, 3]) session.apply({ label: 'AI: arrange', origin: 'ai', group: 'turn-1', operations: [{ op: 'update', id: 'cart', set: { position: [x, 0, 0] } }] });
    expect(session.getSnapshot().undo).toEqual([{ label: 'AI: arrange', origin: 'ai' }]);
    session.undo();
    expect(session.getSnapshot().document).toBe(start);
    session.redo();
    for (const label of ['x', 'y', 'z']) session.apply({ label, operations: [{ op: 'update', id: 'cart', set: { label } }] });
    expect(session.getSnapshot().undo.map(entry => entry.label)).toEqual(['y', 'z']);
    expect(() => createEditorSession({ historyLimit: 0 })).toThrow(/historyLimit/);
  });

  it('refuses changes to nodes that changed after the base revision', () => {
    const session = createEditorSession({ definition: scene() });
    const seen = session.getSnapshot().revision;
    session.apply({ label: 'Human drag', operations: [{ op: 'update', id: 'cart', set: { position: [7, 0, 7] } }] });
    const problems = refused(session.apply({ label: 'AI move', origin: 'ai', baseRevision: seen, operations: [{ op: 'update', id: 'cart', set: { position: [0, 0, 0] } }] }));
    expect(problems.map(problem => [problem.rule, problem.nodeId])).toEqual([['stale-node', 'cart']]);
    expect(session.apply({ label: 'AI label', origin: 'ai', baseRevision: seen, operations: [{ op: 'update', id: 'rack-1', set: { label: 'Rack' } }] }).ok).toBe(true);
  });

  it('previews valid operations without committing and clears the preview on commit', () => {
    const session = createEditorSession({ definition: scene() });
    session.preview([
      { op: 'add', node: { id: 'rack-2', kind: 'asset', asset: 'rack', position: [2, 0, 0] } },
      { op: 'update', id: 'ghost', set: {} },
      { op: 'add', node: { id: 'half', kind: 'asset' } },
    ]);
    const preview = session.getSnapshot().preview!;
    expect(preview.changes).toEqual({ added: ['rack-2', 'half'], changed: [], removed: [] });
    expect(preview.problems.map(problem => problem.rule)).toEqual(expect.arrayContaining(['unknown-node']));
    expect(preview.problems.some(problem => problem.nodeId === 'half')).toBe(true);
    expect(session.getSnapshot().revision).toBe(0);
    expect(ids(session.getSnapshot().document.definition.nodes)).not.toContain('rack-2');
    session.apply({ label: 'Keep', operations: [{ op: 'add', node: { id: 'rack-2', kind: 'asset', asset: 'rack' } }] });
    expect(session.getSnapshot().preview).toBeNull();
    expect(() => session.preview('nope' as never)).toThrow(/array/);
  });

  it('checks asset nodes with validateAsset', () => {
    const validateAsset = (node: { asset: string }) => { if (node.asset === 'teapot') throw new Error('Unknown asset teapot.'); };
    const session = createEditorSession({ definition: scene(), validateAsset });
    const problems = refused(session.apply({ label: 'Add', operations: [{ op: 'add', node: { id: 't', kind: 'asset', asset: 'teapot' } }] }));
    expect(problems.some(problem => problem.nodeId === 't' && /teapot/.test(problem.message))).toBe(true);
  });

  it('validates transactions and selections and stops after dispose', () => {
    const session = createEditorSession({ definition: scene() });
    expect(refused(session.apply({ label: '', operations: [] })).map(problem => problem.rule)).toEqual(['transaction-object']);
    expect(() => session.select(['nope'])).toThrow(/Unknown scene node: nope/);
    session.select(['cart', 'cart', 'floor']);
    expect(session.getSnapshot().selection).toEqual(['cart', 'floor']);
    expect(session.getSnapshot().revision).toBe(0);
    session.dispose();
    expect(() => session.undo()).toThrow(/disposed/);
    expect(() => session.subscribe(() => {})).toThrow(/disposed/);
  });
});

describe('resolveSceneSettings', () => {
  it('resolves a patch over the defaults or a base and names invalid settings', () => {
    expect(resolveSceneSettings()).toEqual(DEFAULT_SETTINGS);
    const base = resolveSceneSettings({ theme: 'midnight', camera: { projection: 'perspective' } });
    expect(base.camera.projection).toBe('perspective');
    expect(resolveSceneSettings({ grid: true }, base)).toMatchObject({ theme: 'midnight', grid: true });
    expect(Object.isFrozen(base)).toBe(true);
    expect(() => resolveSceneSettings({ speed: 0 })).toThrow(/speed must be between/);
    expect(() => resolveSceneSettings(null as never)).toThrow(/must be an object/);
  });
});
