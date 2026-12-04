import { describe, expect, it } from 'vitest';
import type { SceneDefinition, SceneNode } from '@opsorama/core';
import { alignOperations, arrayOperations, createEditorSession, distributeOperations, groupOperations, reparentOperations, ungroupOperations, uniqueNodeId, worldPose, placeOnFloor } from '@opsorama/editor';

const QUARTER = Math.PI / 2;
const scene = (): SceneDefinition => ({ schemaVersion: 1, nodes: [
  { id: 'floor', kind: 'ground', size: [30, 30] },
  { id: 'hall', kind: 'group', position: [10, 0, 0], rotation: [0, QUARTER, 0] },
  { id: 'crate', kind: 'shape', parentId: 'hall', position: [2, 0, 0], shape: { type: 'box', size: [1, 1, 1] } },
  { id: 'a', kind: 'shape', position: [0, 0, 0], shape: { type: 'box', size: [1, 1, 1] } },
  { id: 'b', kind: 'shape', position: [4, 1, 2], shape: { type: 'box', size: [1, 1, 1] } },
  { id: 'c', kind: 'shape', position: [10, 0, 6], shape: { type: 'box', size: [1, 1, 1] } },
  { id: 'tag', kind: 'shape', attachment: { nodeId: 'a' }, shape: { type: 'sphere', radius: 0.1 } },
] });
const run = (operations: ReturnType<typeof reparentOperations>, definition = scene()) => {
  const session = createEditorSession({ definition });
  const result = session.apply({ label: 'Arrange', operations });
  if (!result.ok) throw new Error(JSON.stringify(result.problems));
  return session.getSnapshot().document.definition.nodes;
};
const node = (nodes: readonly SceneNode[], id: string) => nodes.find(item => item.id === id)!;
const close = (actual: readonly number[] | undefined, expected: readonly number[]) => expected.forEach((value, index) => expect(actual?.[index]).toBeCloseTo(value, 5));

describe('arrange helpers', () => {
  it('composes world poses through turned containers', () => {
    const pose = worldPose(scene().nodes, 'crate');
    close(pose.position, [10, 0, -2]);
    expect(pose.yaw).toBeCloseTo(QUARTER);
  });

  it('reparents while keeping the world pose, both ways', () => {
    const out = run(reparentOperations(scene().nodes, ['crate'], null));
    expect(node(out, 'crate').parentId).toBeUndefined();
    close(node(out, 'crate').position, [10, 0, -2]);
    close(node(out, 'crate').rotation, [0, QUARTER, 0]);
    const back = run(reparentOperations(out, ['crate'], 'hall'), { schemaVersion: 1, nodes: out });
    close(node(back, 'crate').position, [2, 0, 0]);
    close(node(back, 'crate').rotation, [0, 0, 0]);
    expect(() => reparentOperations(scene().nodes, ['hall'], 'crate')).toThrow(/only groups and assets/);
    expect(() => reparentOperations(scene().nodes, ['tag'], null)).toThrow(/attached/);
    expect(() => reparentOperations([...scene().nodes, { id: 'inner', kind: 'group', parentId: 'hall' }], ['hall'], 'inner')).toThrow(/inside hall/);
  });

  it('groups nodes at their centre and ungroups them in place', () => {
    const grouped = run(groupOperations(scene().nodes, ['a', 'b'], 'pair'));
    expect(grouped.findIndex(item => item.id === 'pair')).toBeLessThan(grouped.findIndex(item => item.id === 'a'));
    close(node(grouped, 'pair').position, [2, 0, 1]);
    close(node(grouped, 'b').position, [2, 1, 1]);
    expect(node(grouped, 'b').parentId).toBe('pair');
    const ungrouped = run(ungroupOperations(grouped, 'pair'), { schemaVersion: 1, nodes: grouped });
    expect(ungrouped.some(item => item.id === 'pair')).toBe(false);
    close(node(ungrouped, 'b').position, [4, 1, 2]);
    expect(() => groupOperations(scene().nodes, ['a', 'crate'], 'g')).toThrow(/same parent/);
    expect(() => groupOperations(scene().nodes, ['a'], 'b')).toThrow(/already exists/);
  });

  it('repeats a node along its own axes with unique IDs', () => {
    const turned = { schemaVersion: 1 as const, nodes: [...scene().nodes, { id: 'rack-1', kind: 'shape' as const, position: [0, 0, 0] as const, rotation: [0, QUARTER, 0] as const, shape: { type: 'box' as const, size: [1, 1, 1] as const } }] };
    const operations = arrayOperations(turned.nodes, 'rack-1', { columns: 3, rows: 2, spacing: [2, 5] });
    expect(operations).toHaveLength(5);
    const out = run(operations, turned);
    expect(out.filter(item => item.id.startsWith('rack-')).map(item => item.id)).toEqual(['rack-1', 'rack-2', 'rack-3', 'rack-4', 'rack-5', 'rack-6']);
    close(node(out, 'rack-2').position, [0, 0, -2]);
    close(node(out, 'rack-4').position, [5, 0, 0]);
    expect(() => arrayOperations(turned.nodes, 'rack-1', { columns: 30, rows: 30, spacing: [1, 1] })).toThrow(/at most 400/);
    expect(() => arrayOperations(turned.nodes, 'rack-1', { columns: 0, rows: 1, spacing: [1, 1] })).toThrow(/at least 1/);
  });

  it('aligns and distributes origins in a shared parent', () => {
    const aligned = run(alignOperations(scene().nodes, ['a', 'b', 'c'], 'z', 'max'));
    expect(['a', 'b', 'c'].map(id => node(aligned, id).position?.[2])).toEqual([6, 6, 6]);
    const centred = run(alignOperations(scene().nodes, ['a', 'c'], 'x', 'center'));
    expect(node(centred, 'a').position?.[0]).toBe(5);
    const spread = run(distributeOperations(scene().nodes, ['c', 'a', 'b'], 'x'));
    expect(['a', 'b', 'c'].map(id => node(spread, id).position?.[0])).toEqual([0, 5, 10]);
    expect(() => distributeOperations(scene().nodes, ['a', 'b'], 'x')).toThrow(/at least three/);
    expect(() => alignOperations(scene().nodes, ['a', 'crate'], 'x', 'min')).toThrow(/same parent/);
  });

  it('finds free IDs', () => {
    expect(uniqueNodeId('Pallet rack', ['Pallet-rack-1'])).toBe('Pallet-rack-2');
    expect(uniqueNodeId('***', [])).toBe('node-1');
  });
});

describe('placeOnFloor', () => {
  const nodes: SceneNode[] = [
    { id: 'lift', kind: 'asset', asset: 'forklift', position: [0, 0, 0] },
    { id: 'pallet', kind: 'shape', shape: { type: 'box', size: [1, 0.2, 1] }, attachment: { nodeId: 'lift', anchor: 'forks' }, position: [0, 0.3, 0] },
  ];
  it('sets the height of added and moved nodes to 0, except carried ones', () => {
    const operations = [
      { op: 'add', node: { id: 'crate', kind: 'shape', shape: { type: 'box', size: [1, 1, 1] }, position: [2, 1.5, 3] } },
      { op: 'update', id: 'lift', set: { position: [1, 2, 1] } },
      { op: 'update', id: 'pallet', set: { position: [0, 0.5, 0] } },
      { op: 'update', id: 'lift', set: { label: 'L1' } },
      { op: 'add', node: { id: 'box', kind: 'shape', shape: { type: 'box', size: [1, 1, 1] }, attachment: { nodeId: 'lift', anchor: 'forks' }, position: [0, 0.4, 0] } },
      'not an operation',
    ];
    const result = placeOnFloor(operations, nodes);
    expect(result.placed).toEqual(['crate', 'lift']);
    expect(result.operations[0]).toMatchObject({ node: { position: [2, 0, 3] } });
    expect(result.operations[1]).toMatchObject({ set: { position: [1, 0, 1] } });
    expect(result.operations.slice(2)).toEqual(operations.slice(2));
    expect(operations[0]).toMatchObject({ node: { position: [2, 1.5, 3] } });
  });
  it('treats a node as standing once an update removes its attachment', () => {
    const result = placeOnFloor([{ op: 'update', id: 'pallet', set: { attachment: undefined, position: [3, 0.3, 0] } }], nodes);
    expect(result.placed).toEqual(['pallet']);
  });
});
