import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { catalogAssets, withIndustrialFinishes } from '@opsorama/objects';
import { disposeObject, mergeStaticParts } from '@opsorama/three';

const assets = withIndustrialFinishes(catalogAssets);
const part = (object: THREE.Object3D, name: string) => object.getObjectByName(name) as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;

describe('industrial finishes', () => {
  it('shares asphalt between roads and yards, releases it at the last user and leaves tiles alone', () => {
    const road = assets.road({ kind: 'asset', id: 'road', asset: 'road' });
    const yard = assets.terrain({ kind: 'asset', id: 'yard', asset: 'terrain', variant: 'asphalt' });
    const tiles = assets.floor({ kind: 'asset', id: 'shop', asset: 'floor', variant: 'tiles' });
    const concrete = assets.floor({ kind: 'asset', id: 'hall', asset: 'floor', variant: 'concrete' });
    const texture = part(road, 'road-surface').material.map!;
    const release = vi.spyOn(texture, 'dispose');
    expect(part(yard, 'terrain-surface').material.map).toBe(texture);
    expect(part(tiles, 'floor-surface').material.map).toBeNull();
    expect(part(concrete, 'floor-surface').material.map).toBeInstanceOf(THREE.DataTexture);
    disposeObject(road);
    expect(release).not.toHaveBeenCalled();
    disposeObject(yard);
    expect(release).toHaveBeenCalledOnce();
    disposeObject(tiles);
    disposeObject(concrete);
  });

  it('preserves kit membership, validation, custom colors and the original registry', () => {
    expect(Object.keys(assets)).toEqual(Object.keys(catalogAssets));
    expect(assets.worker).toBe(catalogAssets.worker);
    expect(assets.pallet.validate).toBe(catalogAssets.pallet.validate);
    const node = { kind: 'asset' as const, id: 'bay', asset: 'pallet-rack', materials: { accent: '#a43130' } };
    const original = catalogAssets[node.asset](node), finished = assets[node.asset](node);
    const upright = part(finished, 'rack-upright').material;
    expect(upright.color.getHexString()).toBe('a43130');
    expect(upright.metalness).toBeGreaterThan(part(original, 'rack-upright').material.metalness);
    expect(new THREE.Box3().setFromObject(finished)).toEqual(new THREE.Box3().setFromObject(original));
    disposeObject(original);
    disposeObject(finished);
  });

  it('shades the recessed end of a shelf and the bottom of a carton and still merges repeated parts', () => {
    for (const [asset, name, axis] of [['store-shelving', 'shelving-shelf', 'z'], ['pallet', 'parcel-body', 'y']] as const) {
      const object = assets[asset]({ kind: 'asset', id: asset, asset, count: 4 });
      const mesh = part(object, name), position = mesh.geometry.getAttribute('position'), color = mesh.geometry.getAttribute('color');
      expect(mesh.material.vertexColors).toBe(true);
      const box = mesh.geometry.boundingBox!;
      for (let i = 0; i < color.count; i++) {
        const coordinate = axis === 'y' ? position.getY(i) : position.getZ(i);
        if (coordinate === box.min[axis]) expect(color.getX(i)).toBeLessThan(.7);
        if (coordinate === box.max[axis]) expect(color.getX(i)).toBeCloseTo(1);
      }
      mergeStaticParts(object);
      expect(object.getObjectByName(name)).toBeUndefined();
      disposeObject(object);
    }
  });
});
