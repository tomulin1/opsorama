import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import type { AssetNode } from '@opsorama/core';
import { disposeObject } from '@opsorama/three';
import { CAR, CARPORT, PARKING_BAY, assetLabelSurfaces, catalogAssets, checkAssetDescriptor, parkingDescriptors } from '@opsorama/objects';
import { animateAsset } from '../packages/three/src/animation';

const build = (asset: string, options: Partial<AssetNode> = {}, context?: Parameters<typeof catalogAssets[string]>[1]) => catalogAssets[asset]({ id: asset, kind: 'asset', asset, ...options }, context);
const meshes = (object: THREE.Object3D) => { const list: THREE.Mesh[] = []; object.traverse(child => { if (child instanceof THREE.Mesh) list.push(child); }); return list; };
const hex = (mesh: THREE.Mesh) => (mesh.material as THREE.MeshStandardMaterial).color.getHexString();
const colored = (object: THREE.Object3D, value: string) => new Set(meshes(object).filter(mesh => hex(mesh) === value).map(mesh => mesh.name));
const named = (object: THREE.Object3D, name: string) => meshes(object).filter(mesh => mesh.name === name);
const worldAnchor = (object: THREE.Object3D, name: string) => { object.updateMatrixWorld(true); return object.getObjectByName(`anchor-${name}`)!; };
const forward = (object: THREE.Object3D) => new THREE.Vector3(0, 0, 1).applyQuaternion(object.getWorldQuaternion(new THREE.Quaternion()));

const VARIANTS: Readonly<Record<string, readonly (string | undefined)[]>> = {
  car: ['hatchback', 'sedan', 'suv'], 'parking-bay': ['standard', 'accessible', 'ev', 'reserved'], 'bay-lock': ['raised', 'lowered'], 'pay-station': [undefined], 'rapid-charger': ['holstered', 'plugged'], 'parking-sign': [undefined], carport: [undefined],
};
/** Parts that `color` changes; every other part keeps its palette role or a fixed natural tone. */
const COLOR_PARTS: Readonly<Record<string, readonly string[]>> = {
  car: ['car-body', 'car-roof', 'car-mirror'], 'parking-bay': ['bay-symbol', 'bay-wheel-stop-band'], 'bay-lock': ['lock-arm'], 'pay-station': ['pay-header'], 'rapid-charger': ['rapid-crown'], 'parking-sign': ['parking-sign-field'], carport: ['carport-module'],
};

describe('parking objects', () => {
  for (const [asset, variants] of Object.entries(VARIANTS)) for (const variant of variants) it(`${asset}${variant ? ` (${variant})` : ''} is grounded, finite, static and owns its resources`, () => {
    const options = variant ? { variant } : {}, first = build(asset, options), second = build(asset, options);
    expect(new THREE.Box3().setFromObject(first).min.y, asset).toBeCloseTo(0, 2);
    expect(meshes(first).every(mesh => [...mesh.geometry.getAttribute('position').array].every(Number.isFinite))).toBe(true);
    // Without a route the car's steering keeps the wheels straight, so no configuration moves on its own.
    const pose = () => { const values: number[] = []; first.traverse(child => values.push(...child.position.toArray(), ...child.rotation.toArray().slice(0, 3) as number[])); return values; };
    const before = pose(); animateAsset(first, { time: 1.3, delta: 1 }); expect(pose(), asset).toEqual(before);
    const own = new Set(meshes(first).flatMap(mesh => [mesh.geometry, mesh.material as THREE.Material]));
    expect(meshes(second).some(mesh => own.has(mesh.geometry) || own.has(mesh.material as THREE.Material))).toBe(false);
    const release = [...own].map(resource => vi.spyOn(resource as THREE.Material, 'dispose'));
    disposeObject(first); release.forEach(spy => expect(spy).toHaveBeenCalledTimes(1)); disposeObject(second);
  });

  it('passes the common object contract for every definition', () => {
    expect(Object.keys(parkingDescriptors).sort()).toEqual(Object.keys(VARIANTS).sort());
    for (const [asset, descriptor] of Object.entries(parkingDescriptors)) {
      const report = checkAssetDescriptor(descriptor, catalogAssets[asset]);
      expect(report.checks.filter(check => !check.ok), asset).toEqual([]);
      expect(descriptor.category, asset).toBe(asset === 'car' ? 'Vehicles' : 'Parking');
    }
    expect(parkingDescriptors.car.motion.locomotion).toContain('car-steering-pivot');
  });

  it('rejects unknown variants', () => {
    for (const asset of ['car', 'parking-bay', 'bay-lock', 'rapid-charger']) expect(() => build(asset, { variant: 'unknown' }), asset).toThrow(/Unknown/);
  });

  it('applies color to the documented parts only and inherits scene palette roles elsewhere', () => {
    for (const [asset, names] of Object.entries(COLOR_PARTS)) {
      const model = build(asset, { color: '#123456' }); expect(colored(model, '123456'), asset).toEqual(new Set(names)); disposeObject(model);
    }
  });

  it('sizes each car variant to fit a 2.5 × 5 m bay', () => {
    for (const variant of ['hatchback', 'sedan', 'suv'] as const) {
      const car = build('car', { variant }), size = new THREE.Box3().setFromObject(car).getSize(new THREE.Vector3());
      expect(size.z, variant).toBeCloseTo(CAR[variant].length + .08, 1); expect(size.z).toBeLessThan(PARKING_BAY.depth);
      expect(size.x, variant).toBeLessThanOrEqual(PARKING_BAY.width - .3 + 1e-6); expect(size.y).toBeCloseTo(CAR[variant].height, 2);
      expect(car.getObjectsByProperty('name', 'car-steering-pivot')).toHaveLength(2);
      expect(worldAnchor(car, 'driver').position.x).toBeGreaterThan(CAR[variant].width / 2);
      disposeObject(car);
    }
  });

  it('steers the front wheels only while a route drives the car', () => {
    const car = build('car', { variant: 'sedan' }), pivots = car.getObjectsByProperty('name', 'car-steering-pivot');
    for (let i = 0; i < 30; i++) animateAsset(car, { time: i / 10, delta: .1, locomotion: { moving: true, speed: 3, turnRate: .6 } } as never);
    expect(pivots[0].rotation.y).toBeGreaterThan(.3); expect(pivots[0].rotation.y).toBe(pivots[1].rotation.y);
    for (let i = 0; i < 30; i++) animateAsset(car, { time: 3 + i / 10, delta: .1 } as never);
    expect(Math.abs(pivots[0].rotation.y)).toBeLessThan(.01); disposeObject(car);
    const still = build('car', { localMotion: false }); for (let i = 0; i < 10; i++) animateAsset(still, { time: i, delta: .1, locomotion: { moving: true, speed: 3, turnRate: .6 } } as never);
    expect(still.getObjectsByProperty('name', 'car-steering-pivot')[0].rotation.y).toBe(0); disposeObject(still);
  });

  it('lights the bay lamp in the state tone and keeps the paint unchanged', () => {
    const palette = { normal: '#00aa01', busy: '#0000a2', warning: '#a0a003', critical: '#a00004', inactive: '#505005' };
    const paint = (model: THREE.Object3D) => meshes(model).filter(mesh => mesh.name !== 'bay-lamp').map(hex);
    const normal = build('parking-bay', {}, { theme: 'light', palette });
    for (const [state, tone] of Object.entries(palette)) {
      const model = build('parking-bay', { state: state as never, variant: 'standard' }, { theme: 'light', palette });
      const lamp = named(model, 'bay-lamp')[0], material = lamp.material as THREE.MeshStandardMaterial;
      expect(hex(lamp), state).toBe(tone.slice(1)); expect(material.emissiveIntensity > 0 && material.emissive.getHexString() !== '000000', state).toBe(state !== 'inactive');
      expect(paint(model), state).toEqual(paint(normal)); disposeObject(model);
    }
    disposeObject(normal);
    const station = build('pay-station', { state: 'busy' }, { theme: 'light', palette });
    expect(hex(named(station, 'pay-status')[0])).toBe('00aa01'); disposeObject(station);
    for (const [state, tone] of Object.entries(palette)) {
      const charger = build('rapid-charger', { state: state as never }, { theme: 'light', palette }), strips = named(charger, 'rapid-status');
      expect(strips.map(hex), state).toEqual([tone.slice(1), tone.slice(1)]); disposeObject(charger);
    }
  });

  it('parks a car nose in at the bay and carport anchors, with the lock in the bay mouth', () => {
    const bay = build('parking-bay', { variant: 'reserved' }), vehicle = worldAnchor(bay, 'vehicle');
    expect(forward(vehicle).z).toBeCloseTo(-1); expect(vehicle.position.x).toBeCloseTo(0);
    expect(worldAnchor(bay, 'entry').position.z).toBeGreaterThan(PARKING_BAY.depth / 2);
    expect(Math.abs(worldAnchor(bay, 'lock').position.z)).toBeLessThan(PARKING_BAY.depth / 2);
    // The painted symbol stays inside the bay.
    const symbol = new THREE.Box3().setFromObject(named(bay, 'bay-symbol')[0]);
    expect(symbol.max.x).toBeLessThanOrEqual(PARKING_BAY.width / 2); expect(symbol.min.z).toBeGreaterThan(-PARKING_BAY.depth / 2); disposeObject(bay);
    const port = build('carport');
    const centres = [0, 1, 2, 3].map(i => worldAnchor(port, `bay-${i}`));
    expect(centres.map(point => point.position.x)).toEqual([-3.75, -1.25, 1.25, 3.75]);
    centres.forEach(point => expect(forward(point).z).toBeCloseTo(-1));
    const columns = new THREE.Box3().setFromObject(named(port, 'carport-column')[0]);
    expect(columns.max.z).toBeLessThan(-PARKING_BAY.depth / 2); expect(columns.max.y).toBeGreaterThan(CARPORT.low - .3); disposeObject(port);
    const raised = build('bay-lock'), lowered = build('bay-lock', { variant: 'lowered' });
    expect(new THREE.Box3().setFromObject(raised).max.y).toBeGreaterThan(.5); expect(new THREE.Box3().setFromObject(lowered).max.y).toBeLessThan(.16);
    disposeObject(raised); disposeObject(lowered);
  });

  it('runs the plugged rapid-charger cable to the charge port of a sedan parked nose in at the bay', () => {
    const charger = build('rapid-charger', { variant: 'plugged' }), bay = worldAnchor(charger, 'bay').position;
    // A parking-bay vehicle anchor sits 0.1 m toward the bay mouth and turns the car to face the charger.
    const car = build('car', { variant: 'sedan' }); car.position.set(bay.x, 0, bay.z + .1); car.rotation.y = Math.PI;
    const port = worldAnchor(car, 'charge-port').getWorldPosition(new THREE.Vector3());
    const plug = new THREE.Box3().setFromObject(named(charger, 'rapid-connector').find(mesh => mesh.position.z > 1)!).getCenter(new THREE.Vector3());
    expect(plug.distanceTo(port)).toBeLessThan(.15);
    expect(named(charger, 'rapid-cable')).toHaveLength(2); expect(named(build('rapid-charger'), 'rapid-connector')).toHaveLength(2);
    disposeObject(charger); disposeObject(car);
  });

  it('places label surfaces on their faces and hides the placeholders', () => {
    for (const [asset, face] of [['pay-station', 'pay-screen'], ['rapid-charger', 'rapid-screen'], ['parking-sign', 'parking-sign-display']] as const) {
      const model = build(asset), box = new THREE.Box3().setFromObject(named(model, face)[0]), surface = assetLabelSurfaces[asset], center = new THREE.Vector3(...surface.position);
      expect(center.y, asset).toBeGreaterThan(box.min.y); expect(center.y).toBeLessThan(box.max.y); expect(center.z, asset).toBeGreaterThanOrEqual(box.max.z - .001);
      expect(surface.size[0]).toBeLessThanOrEqual(box.max.x - box.min.x + .001); disposeObject(model);
    }
    // The car plate follows a mount on the rear plate of each variant.
    for (const variant of ['hatchback', 'sedan', 'suv']) {
      const car = build('car', { variant }); car.updateMatrixWorld(true);
      const mount = car.getObjectByName('car-plate-mount')!, plate = new THREE.Box3().setFromObject(named(car, 'car-plate')[0]);
      expect(mount.position.z, variant).toBeCloseTo(plate.min.z, 2); expect(forward(mount).z).toBeCloseTo(-1); disposeObject(car);
    }
    expect(assetLabelSurfaces.car.repeatOn).toBe('car-plate-mount');
    expect(assetLabelSurfaces['parking-bay'].rotation).toEqual([-Math.PI / 2, 0, 0]);
  });
});
