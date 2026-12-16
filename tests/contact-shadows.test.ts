import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { createSceneStore, type AssetNode } from '@opsorama/core';
import { contactShadows, createFrameClock, type RendererPluginContext } from '@opsorama/three';

const floor: AssetNode = { id: 'floor', kind: 'asset', asset: 'floor', footprint: [10, 4], position: [0, .1, 0], interior: true };
const cart: AssetNode = { id: 'cart', kind: 'asset', asset: 'cart', position: [0, .1, 0] };
const plugin = contactShadows({ floorY: .1, footprints: { cart: [.6, 1] } });

function mount() {
  const scene = new THREE.Scene(), clock = createFrameClock(error => { throw error; });
  const store = createSceneStore({ schemaVersion: 1, nodes: [floor, cart] });
  const object = new THREE.Group();
  object.position.set(...cart.position!);
  const objects = new Map([['cart', object]]);
  const release = plugin.setup({
    scene, store, onFrame: clock.add, nodeObject: id => objects.get(id) ?? null,
  } as RendererPluginContext);
  const frame = () => {
    clock.frame(.016, { animated: false, paused: true, hidden: false, speed: 1 });
    return scene.children[0] as THREE.InstancedMesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  };
  return { scene, object, objects, clock, store, frame, dispose() { release?.(); store.dispose(); } };
}

describe('contact shadows', () => {
  it('follows the actual pose, checks the floor height and area, and honours live shadow settings while paused', () => {
    const { frame, store, object, dispose } = mount();
    const batch = frame(), matrix = new THREE.Matrix4();
    expect(batch.count).toBe(1);
    expect(batch.material.depthWrite).toBe(false);
    expect(batch.castShadow).toBe(false);
    object.position.x = 4;
    object.rotation.y = Math.PI / 2;
    object.scale.x = 2;
    frame().getMatrixAt(0, matrix);
    expect(matrix.elements[12]).toBe(4);
    expect(matrix.elements[13]).toBeCloseTo(.105);
    expect(matrix.elements[2]).toBeLessThan(-1.2);
    store.upsert({ ...floor, rotation: [0, Math.PI / 2, 0] });
    expect(frame().visible).toBe(false);
    object.position.set(0, .5, 0);
    expect(frame().visible).toBe(false);
    object.position.y = .1;
    expect(frame().visible).toBe(true);
    const release = vi.spyOn(batch.material.map!, 'dispose');
    store.configure({ contactShadows: false });
    expect(frame()).toBeUndefined();
    expect(release).toHaveBeenCalledOnce();
    expect(store.getSnapshot().settings.shadows).toBe(true);
    store.configure({ contactShadows: true });
    expect(frame().visible).toBe(true);
    store.configure({ shadows: false });
    expect(frame()).toBeUndefined();
    store.configure({ shadows: true });
    expect(frame().visible).toBe(true);
    store.remove('floor');
    expect(frame().visible).toBe(false);
    dispose();
  });

  it('grows a single batch, skips carried and missing models, and releases every owned resource', () => {
    const { scene, frame, objects, object, clock, store, dispose } = mount();
    const first = frame(), replaced = vi.spyOn(first, 'dispose');
    store.upsert({ ...cart, id: 'extra' });
    const batch = frame();
    expect(replaced).toHaveBeenCalledOnce();
    expect(batch.count).toBe(1);
    objects.set('extra', object.clone());
    expect(frame().count).toBe(2);
    expect(scene.children).toEqual([batch]);
    store.upsert({ ...cart, id: 'extra', attachment: { nodeId: 'cart', anchor: 'load' } });
    expect(frame().count).toBe(1);
    store.remove('extra');
    store.remove('cart');
    expect(frame().visible).toBe(false);
    const releases = [batch, batch.geometry, batch.material, batch.material.map!].map(resource => vi.spyOn(resource, 'dispose'));
    dispose();
    for (const release of releases) expect(release).toHaveBeenCalledOnce();
    expect(scene.children).toHaveLength(0);
    expect(clock.size).toBe(0);
  });

  it('names invalid dimensions before mounting', () => {
    expect(() => contactShadows({ floorY: NaN, footprints: {} })).toThrow(/floorY/);
    expect(() => contactShadows({ floorY: 0, footprints: { cart: [1, 0] } })).toThrow(/cart.*positive metres/);
  });
});
