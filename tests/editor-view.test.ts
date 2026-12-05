import { describe, expect, it } from 'vitest';
import { createSceneStore, type SceneDefinition, type Vec3 } from '@opsorama/core';
import { createEditorSession, dragMoves, editorViewNodes, type DragItem } from '@opsorama/editor';
import { createEditorDragPlugin, DRAG_THRESHOLD_PX } from '@opsorama/editor/three';

const scene = (): SceneDefinition => ({ schemaVersion: 1, nodes: [
  { id: 'floor', kind: 'ground', size: [20, 12] },
  { id: 'rack', kind: 'asset', asset: 'rack', position: [0, 0, 0], selectable: false },
  { id: 'box', kind: 'shape', parentId: 'rack', shape: { type: 'box', size: [1, 1, 1] } },
  { id: 'bad', kind: 'shape', shape: { type: 'sphere', radius: -1 } },
  { id: 'on-bad', kind: 'shape', parentId: 'bad', shape: { type: 'box', size: [1, 1, 1] } },
] });

describe('editor view nodes', () => {
  it('draws the document without nodes that have errors, with everything but grounds selectable', () => {
    const session = createEditorSession({ definition: scene() });
    const nodes = editorViewNodes(session.getSnapshot());
    expect(nodes.map(node => [node.id, node.selectable])).toEqual([['floor', false], ['rack', true], ['box', true]]);
    // The document keeps its own values; the view is only for drawing, and a store accepts it.
    expect(session.getSnapshot().document.definition.nodes[1]).toMatchObject({ selectable: false });
    expect(() => createSceneStore({ schemaVersion: 1, nodes })).not.toThrow();
  });

  it('draws the preview while there is one', () => {
    const session = createEditorSession({ definition: scene() });
    session.preview([{ op: 'update', id: 'rack', set: { position: [3, 0, 0] } }, { op: 'add', node: { id: 'ghost', kind: 'shape', shape: { type: 'cylinder', radius: 0 } } }]);
    const nodes = editorViewNodes(session.getSnapshot());
    expect(nodes.find(node => node.id === 'rack')).toMatchObject({ position: [3, 0, 0] });
    expect(nodes.some(node => node.id === 'ghost')).toBe(false);
  });
});

const flat = (id: string, start: Vec3): DragItem => ({ id, start, toLocal: delta => delta, toWorld: delta => delta });
/** A parent turned a quarter turn about y: world +x is local -z. */
const turned = (id: string, start: Vec3): DragItem => ({ id, start, toLocal: ([x, y, z]) => [-z, y, x], toWorld: ([x, y, z]) => [z, y, -x] });

describe('drag moves', () => {
  it('moves in x and z only and keeps the arrangement of the selection', () => {
    expect(dragMoves([flat('a', [1, 0.5, 1]), flat('b', [3, 0, 2])], 'a', [0.26, 4, -0.3], 0)).toEqual([
      { id: 'a', position: [1.26, 0.5, 0.7] }, { id: 'b', position: [3.26, 0, 1.7] },
    ]);
  });

  it('snaps the primary node to the grid and moves the others by the same distance', () => {
    expect(dragMoves([flat('a', [1.1, 0, 0]), flat('b', [3.05, 0, 2])], 'a', [0.62, 0, 0.24], 0.5)).toEqual([
      { id: 'a', position: [1.5, 0, 0] }, { id: 'b', position: [3.45, 0, 2] },
    ]);
  });

  it('converts the displacement into the parent space of contained nodes', () => {
    expect(dragMoves([turned('child', [0, 0, 0]), flat('top', [5, 0, 5])], 'child', [1.2, 0, 0], 1)).toEqual([
      { id: 'child', position: [0, 0, 1] }, { id: 'top', position: [6, 0, 5] },
    ]);
  });

  it('names a missing primary node and an invalid grid step', () => {
    expect(() => dragMoves([flat('a', [0, 0, 0])], 'z', [1, 0, 0], 0)).toThrow(/primary node z/);
    expect(() => dragMoves([flat('a', [0, 0, 0])], 'a', [1, 0, 0], -1)).toThrow(/gridStep/);
  });
});

describe('editor drag plugin', () => {
  it('is a named renderer plugin with a click threshold', () => {
    const plugin = createEditorDragPlugin({ draggable: () => [], node: () => undefined, gridStep: () => 0, onDrag: () => {} });
    expect(plugin.name).toBe('opsorama-editor-drag');
    expect(typeof plugin.setup).toBe('function');
    expect(DRAG_THRESHOLD_PX).toBeGreaterThan(0);
  });
});
