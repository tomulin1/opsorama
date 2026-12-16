import * as THREE from 'three';
import { interiorAreas, isWithinInteriorArea, type Footprint, type InteriorArea, type SceneNode } from '@opsorama/core';
import type { RendererPlugin } from './plugins';

/** Mount-time settings for soft shadows on one horizontal indoor floor. */
export interface ContactShadowOptions {
  /** Finished floor height in world metres. Use the same height as the resting asset pivots. */
  floorY: number;
  /** Asset key to positive [width, depth] in local metres, centred on the pivot. Omitted keys cast nothing. */
  footprints: Readonly<Record<string, Footprint>>;
}

/** A rounded core fading to zero on all four edges. Shared by every instance on this renderer. */
function shadowTexture() {
  const size = 64, pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = Math.abs(2 * x / (size - 1) - 1), v = Math.abs(2 * y / (size - 1) - 1);
    const radius = Math.pow(u ** 4 + v ** 4, .25);
    const fade = 1 - THREE.MathUtils.smoothstep(radius, .28, 1);
    pixels[4 * (y * size + x) + 3] = Math.round(255 * fade);
  }
  const texture = new THREE.DataTexture(pixels, size, size);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Optional renderer plugin for top-level upright assets on declared interior areas. Follows the drawn position, yaw
 * and scale every frame. Skips attachments, children and pivots over 1 cm from floorY. The shared soft patches are
 * approximate, do not clip at floor edges and never affect picking or the sun shadow map. SceneSettings.shadows
 * and SceneSettings.contactShadows must both be on. Pass once in plugins. Each mount owns and releases its batch and texture.
 */
export function contactShadows({ floorY, footprints }: ContactShadowOptions): RendererPlugin {
  if (!Number.isFinite(floorY)) throw new Error('contactShadows needs a finite floorY in metres.');
  if (!footprints || typeof footprints !== 'object' || Array.isArray(footprints)) {
    throw new Error('contactShadows needs footprints keyed by asset name, such as { pallet: [1.2, .8] }.');
  }
  const sizes = new Map<string, Footprint>();
  for (const [key, size] of Object.entries(footprints)) {
    if (!Array.isArray(size) || size.length !== 2 || !Number.isFinite(size[0]) || !Number.isFinite(size[1]) || size[0] <= 0 || size[1] <= 0) {
      throw new Error(`contactShadows footprint for "${key}" must be [width, depth] in positive metres.`);
    }
    sizes.set(key, [size[0], size[1]]);
  }
  return {
    name: 'contact-shadows',
    setup({ scene, store, nodeObject, onFrame }) {
      const pose = new THREE.Object3D(), point: [number, number, number] = [0, floorY, 0];
      let batch: THREE.InstancedMesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> | undefined;
      let previous: readonly SceneNode[] | undefined, areas: InteriorArea[] = [];
      const candidates: { id: string; size: Footprint }[] = [];
      function release() {
        if (!batch) return;
        batch.removeFromParent();
        batch.dispose();
        batch.geometry.dispose();
        batch.material.map?.dispose();
        batch.material.dispose();
        batch = undefined;
      }
      const stop = onFrame(() => {
        const { nodes, settings } = store.getSnapshot();
        if (!settings.shadows || !settings.contactShadows) { release(); return; }
        if (batch) batch.visible = false;
        if (nodes !== previous) {
          previous = nodes;
          areas = interiorAreas(nodes);
          candidates.length = 0;
          for (const node of nodes) {
            if (node.kind !== 'asset' || node.attachment || node.parentId || node.interior) continue;
            const size = sizes.get(node.asset);
            if (size) candidates.push({ id: node.id, size });
          }
        }
        if (!areas.length || !candidates.length) return;
        if (!batch || batch.instanceMatrix.count < candidates.length) {
          const geometry = batch?.geometry ?? new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
          const material = batch?.material ?? new THREE.MeshBasicMaterial({ map: shadowTexture(), transparent: true, opacity: .29, depthWrite: false, toneMapped: false });
          batch?.removeFromParent();
          batch?.dispose();
          batch = new THREE.InstancedMesh(geometry, material, THREE.MathUtils.ceilPowerOfTwo(candidates.length));
          batch.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
          batch.frustumCulled = false;
          batch.raycast = () => {};
          scene.add(batch);
        }
        let count = 0;
        for (const { id, size } of candidates) {
          const object = nodeObject(id);
          if (!object?.visible || Math.abs(object.position.y - floorY) > .01) continue;
          point[0] = object.position.x;
          point[2] = object.position.z;
          if (!isWithinInteriorArea(point, areas)) continue;
          // Lift above floor joints. A small penumbra also keeps narrow footprints legible in overview.
          pose.position.set(point[0], floorY + .005, point[2]);
          pose.rotation.y = object.rotation.y;
          pose.scale.set(size[0] * object.scale.x * 1.45 + .32, 1, size[1] * object.scale.z * 1.45 + .32);
          pose.updateMatrix();
          batch.setMatrixAt(count++, pose.matrix);
        }
        batch.visible = count > 0;
        batch.count = count;
        if (count) batch.instanceMatrix.needsUpdate = true;
      });
      return () => { stop(); release(); };
    },
  };
}
