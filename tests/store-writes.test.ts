import { describe, expect, it, vi } from 'vitest';
import { createSceneStore, SceneValidationError, type AssetNode, type SceneNode, type SceneStore } from '@opsorama/core';

/** A scene with a container, its child, an attached item and two free nodes. */
const scene = (): SceneNode[] => [
  { id: 'floor', kind: 'ground', size: [20, 12] },
  { id: 'rack', kind: 'asset', asset: 'shelf', position: [0, 0, 0], view: 'open' },
  { id: 'box', kind: 'asset', asset: 'parcel', parentId: 'rack', position: [0, 1, 0] },
  { id: 'cart', kind: 'asset', asset: 'shopping-cart', position: [2, 0, 0], route: { points: [[2, 0, 0], [4, 0, 0]], speed: 1 } },
  { id: 'tag', kind: 'asset', asset: 'parcel', attachment: { nodeId: 'cart' } },
];
/** Counts notifications and revisions of a store. */
function watch(store: SceneStore) {
  const calls = { count: 0 };
  store.subscribe(() => { calls.count++; });
  return { calls, revision: () => store.getSnapshot().revision };
}
const byId = (store: SceneStore, id: string) => store.getSnapshot().nodes.find(node => node.id === id);

describe('SceneStore.replace keeps unchanged nodes', () => {
  it('does not commit when every node has the same data, even as new objects with undefined fields', () => {
    const store = createSceneStore({ schemaVersion: 1, nodes: scene() }), { calls, revision } = watch(store);
    const before = store.getSnapshot();
    store.replace(scene().map(node => ({ ...node, entityId: undefined })));
    expect(calls.count).toBe(0);
    expect(revision()).toBe(before.revision);
    expect(store.getSnapshot()).toBe(before);
  });

  it('commits once and keeps the objects of the nodes that did not change', () => {
    const store = createSceneStore({ schemaVersion: 1, nodes: scene() }), { calls } = watch(store);
    const before = store.getSnapshot().nodes;
    store.replace(scene().map(node => node.id === 'cart' ? { ...node, position: [3, 0, 0] } as SceneNode : node));
    const after = store.getSnapshot().nodes;
    expect(calls.count).toBe(1);
    expect(after.filter((node, index) => node === before[index]).map(node => node.id)).toEqual(['floor', 'rack', 'box', 'tag']);
    expect(byId(store, 'cart')!.position).toEqual([3, 0, 0]);
    expect(Object.isFrozen(byId(store, 'cart'))).toBe(true);
  });

  it('compares nested data by value: a changed route point is a change, an equal one is not', () => {
    const store = createSceneStore({ schemaVersion: 1, nodes: scene() }), { calls } = watch(store);
    const cart = byId(store, 'cart');
    store.replace(scene());
    expect(byId(store, 'cart')).toBe(cart);
    store.replace(scene().map(node => node.id === 'cart' ? { ...node, route: { points: [[2, 0, 0], [5, 0, 0]], speed: 1 } } as SceneNode : node));
    expect(calls.count).toBe(1);
    expect(byId(store, 'cart')).not.toBe(cart);
  });

  it('commits a new order while keeping every node object', () => {
    const store = createSceneStore({ schemaVersion: 1, nodes: scene() }), { calls } = watch(store);
    const before = store.getSnapshot().nodes;
    store.replace([...scene()].reverse());
    expect(calls.count).toBe(1);
    expect(store.getSnapshot().nodes.map(node => node.id)).toEqual(['tag', 'cart', 'box', 'rack', 'floor']);
    expect(store.getSnapshot().nodes.every(node => before.includes(node))).toBe(true);
  });

  it('skips the own checks of unchanged nodes but still checks relations across nodes', () => {
    const validateAsset = vi.fn<(node: AssetNode) => void>();
    const store = createSceneStore({ schemaVersion: 1, nodes: scene() }, {}, { validateAsset });
    validateAsset.mockClear();
    store.replace(scene().map(node => node.id === 'cart' ? { ...node, position: [3, 0, 0] } as SceneNode : node));
    expect(validateAsset.mock.calls.map(([node]) => node.id)).toEqual(['cart']);
    // Turning the rack into a zone makes it an invalid parent of the unchanged box: relations are checked on the whole list.
    const before = store.getSnapshot();
    expect(() => store.replace(scene().map(node => node.id === 'rack' ? { id: 'rack', kind: 'zone', size: [2, 2] } as SceneNode : node))).toThrow(/must be an asset or group node/);
    expect(store.getSnapshot()).toBe(before);
  });

  it('keeps the selection object while its node is unchanged, refreshes it when the node changes, clears it when removed', () => {
    const store = createSceneStore({ schemaVersion: 1, nodes: scene() });
    store.select('cart', 'pointer');
    const selection = store.getSnapshot().selection;
    store.replace(scene().map(node => node.id === 'floor' ? { ...node, size: [30, 12] } as SceneNode : node));
    expect(store.getSnapshot().selection).toBe(selection);
    store.replace(scene().map(node => node.id === 'cart' ? { ...node, entityId: 'c-1' } as SceneNode : node));
    expect(store.getSnapshot().selection).toEqual({ nodeId: 'cart', entityId: 'c-1', origin: 'pointer' });
    store.replace(scene().filter(node => node.id !== 'cart' && node.id !== 'tag'));
    expect(store.getSnapshot().selection).toBeNull();
  });

  it('still throws after dispose, even for a write that changes nothing', () => {
    const store = createSceneStore({ schemaVersion: 1, nodes: scene() });
    store.dispose();
    expect(() => store.replace(scene())).toThrow(/disposed/);
    expect(() => store.upsert(scene()[0])).toThrow(/disposed/);
    expect(() => store.apply({})).toThrow(/disposed/);
  });
});

describe('SceneStore.upsert of an equal node', () => {
  it('does not commit and keeps the stored object', () => {
    const store = createSceneStore({ schemaVersion: 1, nodes: scene() }), { calls } = watch(store);
    const rack = byId(store, 'rack');
    store.upsert({ id: 'rack', kind: 'asset', asset: 'shelf', position: [0, 0, 0], view: 'open', entityId: undefined });
    expect(calls.count).toBe(0);
    expect(byId(store, 'rack')).toBe(rack);
    store.upsert({ id: 'rack', kind: 'asset', asset: 'shelf', position: [1, 0, 0], view: 'open' });
    expect(calls.count).toBe(1);
  });
});

describe('SceneStore.apply', () => {
  it('writes upserts and removals in one commit with one notification', () => {
    const store = createSceneStore({ schemaVersion: 1, nodes: scene() }), { calls, revision } = watch(store);
    const start = revision(), floor = byId(store, 'floor');
    store.apply({
      upsert: [{ id: 'rack', kind: 'asset', asset: 'shelf', position: [1, 0, 0], view: 'open' }, { id: 'pallet', kind: 'asset', asset: 'pallet', position: [6, 0, 0] }],
      remove: ['floor'],
    });
    expect(calls.count).toBe(1);
    expect(revision()).toBe(start + 1);
    expect(store.getSnapshot().nodes.map(node => node.id)).toEqual(['rack', 'box', 'cart', 'tag', 'pallet']);
    expect(byId(store, 'rack')!.position).toEqual([1, 0, 0]);
    expect(store.getSnapshot().nodes).not.toContain(floor);
  });

  it('removes contained and attached nodes with their parent, and ignores unknown IDs', () => {
    const store = createSceneStore({ schemaVersion: 1, nodes: scene() });
    store.apply({ remove: ['rack', 'cart', 'missing'] });
    expect(store.getSnapshot().nodes.map(node => node.id)).toEqual(['floor']);
  });

  it('behaves like remove then upsert: a child of a removed parent can move to another parent in the same batch', () => {
    const store = createSceneStore({ schemaVersion: 1, nodes: [...scene(), { id: 'rack-2', kind: 'asset', asset: 'shelf', position: [8, 0, 0] }] });
    store.apply({ remove: ['rack'], upsert: [{ id: 'box', kind: 'asset', asset: 'parcel', parentId: 'rack-2', position: [0, 1, 0] }] });
    expect(byId(store, 'rack')).toBeUndefined();
    expect(byId(store, 'box')!.parentId).toBe('rack-2');
  });

  it('does not commit a batch that changes nothing', () => {
    const store = createSceneStore({ schemaVersion: 1, nodes: scene() }), { calls } = watch(store);
    const before = store.getSnapshot();
    store.apply({});
    store.apply({ upsert: scene(), remove: ['missing'] });
    expect(calls.count).toBe(0);
    expect(store.getSnapshot()).toBe(before);
  });

  it('keeps the selection object while its node is unchanged and clears it when the node is removed', () => {
    const store = createSceneStore({ schemaVersion: 1, nodes: scene() });
    store.select('box', 'keyboard');
    const selection = store.getSnapshot().selection;
    store.apply({ upsert: [{ id: 'pallet', kind: 'asset', asset: 'pallet' }] });
    expect(store.getSnapshot().selection).toBe(selection);
    store.apply({ remove: ['rack'] });
    expect(store.getSnapshot().selection).toBeNull();
  });

  it('rejects an ID in both lists or twice in upsert without changing the store', () => {
    const store = createSceneStore({ schemaVersion: 1, nodes: scene() });
    const before = store.getSnapshot(), cart = scene()[3];
    expect(() => store.apply({ upsert: [cart], remove: ['cart'] })).toThrow(/both upserted and removed/);
    expect(() => store.apply({ upsert: [cart, cart] })).toThrow(/twice in upsert/);
    expect(() => store.apply({ upsert: cart as unknown as SceneNode[] })).toThrow(/upsert must be an array/);
    expect(() => store.apply({ remove: [1] as unknown as string[] })).toThrow(/remove must be an array/);
    expect(store.getSnapshot()).toBe(before);
  });

  it('reports an invalid node at its place in upsert and leaves the store unchanged', () => {
    const store = createSceneStore({ schemaVersion: 1, nodes: scene() });
    const before = store.getSnapshot();
    let error: unknown;
    try { store.apply({ upsert: [{ id: 'ok', kind: 'asset', asset: 'pallet' }, { id: 'bad', kind: 'asset', asset: 'pallet', position: [0, Number.NaN, 0] }] }); } catch (caught) { error = caught; }
    expect(error).toBeInstanceOf(SceneValidationError);
    expect((error as SceneValidationError).problems.some(problem => problem.path.startsWith('/upsert/1'))).toBe(true);
    expect(store.getSnapshot()).toBe(before);
  });

  it('checks relations across the resulting nodes', () => {
    const store = createSceneStore({ schemaVersion: 1, nodes: scene() });
    const before = store.getSnapshot();
    expect(() => store.apply({ upsert: [{ id: 'box-2', kind: 'asset', asset: 'parcel', parentId: 'floor' }] })).toThrow(/must be an asset or group node/);
    expect(() => store.apply({ upsert: [{ id: 'rack', kind: 'zone', size: [2, 2] }] })).toThrow(/must be an asset or group node/);
    expect(store.getSnapshot()).toBe(before);
  });
});
