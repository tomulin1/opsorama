import * as THREE from 'three';
import type { RendererPlugin } from '@opsorama/three';
import { COOLER_INDEX, datacenterRooms, hallAisle, ROW_X, ROWS } from '../../../examples/datacenter-facility';

/** Schematic direction markers above the roof so the same diagram works with both rack detail levels. */
export function airflowArrows() {
  const arrows: { x: number; z: number; direction: number; cold: boolean }[] = [];
  for (const room of datacenterRooms) {
    if (room.kind !== 'hall') continue;
    for (const row of ROWS) {
      // Two representative supply/return paths on each side of the central cooling bay.
      for (let column = 0; column < hallAisle.bays.length; column += 2) {
        const x = room.center[0] + ROW_X + hallAisle.bays[column].x;
        const front = room.center[1] + row.frontZ, cooling = column === COOLER_INDEX;
        const direction = cooling ? row.facing : -row.facing;
        arrows.push({ x, z: front + row.facing * .46, direction, cold: true });
        arrows.push({ x, z: front - row.facing * (cooling ? 1.35 : 1.27), direction, cold: false });
      }
    }
  }
  return arrows;
}

/** One non-pickable batch, allocated only while the host requests the schematic. */
export function airflowPlugin(enabled: () => boolean): RendererPlugin {
  return {
    name: 'datacenter-airflow',
    setup({ scene, onFrame }) {
      const arrows = airflowArrows(), pose = new THREE.Object3D();
      let batch: THREE.InstancedMesh<THREE.ShapeGeometry, THREE.MeshBasicMaterial> | undefined;
      const release = () => {
        if (!batch) return;
        batch.removeFromParent();
        batch.dispose();
        batch.geometry.dispose();
        batch.material.dispose();
        batch = undefined;
      };
      const stop = onFrame(frame => {
        if (!enabled()) { release(); return; }
        if (!batch) {
          const shape = new THREE.Shape();
          shape.moveTo(-.08, -.5);
          for (const [x, y] of [[.08, -.5], [.08, 0], [.21, 0], [0, .5], [-.21, 0], [-.08, 0]]) shape.lineTo(x, y);
          const geometry = new THREE.ShapeGeometry(shape).rotateX(Math.PI / 2);
          const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, toneMapped: false, depthWrite: false, transparent: true });
          material.forceSinglePass = true;
          batch = new THREE.InstancedMesh(geometry, material, arrows.length);
          batch.frustumCulled = false;
          batch.raycast = () => {};
          batch.renderOrder = 5;
          const blue = new THREE.Color('#0086ef'), orange = new THREE.Color('#f36b14');
          for (const [index, arrow] of arrows.entries()) batch.setColorAt(index, arrow.cold ? blue : orange);
          scene.add(batch);
        }
        const travel = frame.animated ? (frame.time % 1 - .5) * .16 : 0;
        for (const [index, arrow] of arrows.entries()) {
          pose.position.set(arrow.x, .24 + hallAisle.roofY + .15, arrow.z + travel * arrow.direction);
          pose.rotation.y = arrow.direction > 0 ? 0 : Math.PI;
          pose.scale.z = arrow.cold ? .64 : .45;
          pose.updateMatrix();
          batch.setMatrixAt(index, pose.matrix);
        }
        batch.instanceMatrix.needsUpdate = true;
      });
      return () => { stop(); release(); };
    },
  };
}
