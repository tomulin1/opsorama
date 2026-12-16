import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { createFrameClock, type RendererPluginContext } from '@opsorama/three';
import { airflowArrows, airflowPlugin } from '../apps/site/src/features/datacenter/airflow';
import { datacenterRooms, ROW_X, ROWS } from '../apps/site/examples/datacenter-facility';

describe('datacenter airflow schematic', () => {
  it('draws cold supply out of coolers and into rack fronts, with warm return on the back side', () => {
    const arrows = airflowArrows();
    expect(arrows).toHaveLength(4 * 4 * 5 * 2);
    for (const hall of datacenterRooms.filter(room => room.kind === 'hall')) {
      for (const row of ROWS) {
        const front = hall.center[1] + row.frontZ;
        const paths = arrows.filter(arrow => Math.abs(arrow.x - hall.center[0] - ROW_X) < 4
          && Math.abs(arrow.z - (front + row.facing * (arrow.cold ? .46 : -1.3))) < .1);
        expect(paths).toHaveLength(10);
        for (const arrow of paths) {
          const cooling = Math.abs(arrow.x - hall.center[0] - ROW_X) < .01;
          expect(arrow.direction).toBe(cooling ? row.facing : -row.facing);
          expect((arrow.z - front) * row.facing > 0).toBe(arrow.cold);
        }
      }
    }
  });

  it('uses one optional non-pickable batch, respects motion gates and releases it on disable and disposal', () => {
    const scene = new THREE.Scene(), clock = createFrameClock(error => { throw error; });
    let enabled = false;
    const stop = airflowPlugin(() => enabled).setup({ scene, onFrame: clock.add } as RendererPluginContext);
    const frame = (animated: boolean, paused = false) => clock.frame(.03, { speed: 1, hidden: false, animated, paused });
    frame(true);
    expect(scene.children).toHaveLength(0);
    enabled = true;
    frame(true);
    const batch = scene.children[0] as THREE.InstancedMesh<THREE.ShapeGeometry, THREE.MeshBasicMaterial>;
    expect(scene.children).toHaveLength(1);
    expect(batch.raycast).not.toBe(THREE.InstancedMesh.prototype.raycast);
    const matrices = () => Array.from(batch.instanceMatrix.array);
    const initial = matrices();
    frame(true, true);
    expect(matrices()).toEqual(initial);
    frame(true);
    expect(matrices()).not.toEqual(initial);
    frame(false);
    const still = matrices();
    frame(false);
    expect(matrices()).toEqual(still);
    const released = [batch, batch.geometry, batch.material].map(resource => vi.spyOn(resource, 'dispose'));
    enabled = false;
    frame(true);
    expect(scene.children).toHaveLength(0);
    enabled = true;
    frame(true);
    expect(scene.children).toHaveLength(1);
    stop?.();
    expect(clock.size).toBe(0);
    expect(scene.children).toHaveLength(0);
    for (const spy of released) expect(spy).toHaveBeenCalledOnce();
  });
});
