import * as THREE from 'three';
import type { AssetNode } from '@opsorama/core';
import { setAssetAnimator } from '@opsorama/three';
import { wheel } from './parts';

/** Steering geometry of a wheeled model with steered front wheels. */
export interface SteeringGeometry {
  /** Metres between the steered axle and the fixed axle; larger values steer more for the same curve. */
  wheelbase: number;
  /** Largest wheel angle in radians either way, e.g. 0.6 (about 34°). */
  maxAngle: number;
}

/** Seconds for the wheels to cover about 63% of the way to a new steering angle; hides frame-to-frame noise in the measured turn rate. */
const STEERING_RESPONSE = .12;
/** Below this forward speed in metres per second the curve radius is not measurable, so the wheels keep their angle. */
const STEERING_MIN_SPEED = .1;

/**
 * Adds a `wheel` on its own steering pivot: a group named `name` at the wheel centre that turns around +y. Pass the
 * returned pivots to `steerWheels`; the tire, hub and cap keep their names inside it.
 */
export function steeredWheel(group: THREE.Object3D, position: readonly [number, number, number], radius: number, width: number, name: string): THREE.Group {
  const pivot = new THREE.Group(); pivot.name = name; pivot.position.set(...position); group.add(pivot);
  wheel(pivot, [0, 0, 0], radius, width);
  return pivot;
}

/**
 * Turns the steering pivots of a vehicle along the curve it drives while a route or motion controller moves it.
 * The angle follows the bicycle model, `atan(wheelbase * turnRate / speed)` from `AssetFrame.locomotion`, limited to
 * `maxAngle`, and eases toward that value. The wheels keep their angle while the vehicle stands or crawls and return
 * straight when no route or controller owns the node. Without locomotion, or with `localMotion: false`, scene motion
 * off, pause or reduced motion, the wheels stay straight as built, so the model is unchanged for static scenes.
 * This is host-driven movement, not a built-in animation: the descriptor keeps `animation: 'none'`.
 */
export function steerWheels(object: THREE.Object3D, node: AssetNode, pivots: readonly THREE.Object3D[], geometry: SteeringGeometry): void {
  if (node.localMotion === false) return;
  let angle = 0;
  setAssetAnimator(object, ({ delta, locomotion }) => {
    let goal = angle;
    if (!locomotion) goal = 0;
    else if (locomotion.moving && Math.abs(locomotion.speed) >= STEERING_MIN_SPEED) goal = Math.atan(geometry.wheelbase * locomotion.turnRate / locomotion.speed);
    goal = Math.max(-geometry.maxAngle, Math.min(geometry.maxAngle, goal));
    const next = angle + (goal - angle) * (1 - Math.exp(-Math.max(0, delta) / STEERING_RESPONSE));
    if (next === angle) return;
    angle = Math.abs(next) < 1e-4 && goal === 0 ? 0 : next;
    for (const pivot of pivots) pivot.rotation.y = angle;
  }, pivots);
}
