import * as THREE from 'three';
import type { AssetNode } from '@opsorama/core';
import type { MaterialContext } from '@opsorama/three';
import { objectPalette } from './object-palette';
import { anchor, block, cylinder, merged, part, wheel } from './parts';
import { variantOf } from './kit';
import { steeredWheel, steerWheels } from './steering';
import { modelVisualState } from './visual-states';
import { PARKING_BAY } from './surfaces';

export type CarVariant = 'hatchback' | 'sedan' | 'suv';
export type ParkingBayVariant = 'standard' | 'accessible' | 'ev' | 'reserved';
export type BayLockVariant = 'raised' | 'lowered';
export type RapidChargerVariant = 'holstered' | 'plugged';

const metal = { metalness: .35, roughness: .35 } as const;
/** Natural tones that no palette role changes. */
const HEADLIGHT = '#f8eec8', TAIL_LIGHT = '#d6453d', DOWNLIGHT = '#fff3cf';

/** Flat painted geometry in the x/y plane, laid on the ground with its +y pointing to −z (read from the +z side). */
const onGround = (geometry: THREE.BufferGeometry, x: number, y: number, z: number) => geometry.rotateX(-Math.PI / 2).translate(x, y, z);
/** A flat bar from `a` to `b` in the x/y glyph plane, `width` thick. */
function bar(a: readonly [number, number], b: readonly [number, number], width: number): THREE.BufferGeometry {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  return new THREE.PlaneGeometry(width, length).rotateZ(Math.atan2(b[1] - a[1], b[0] - a[0]) - Math.PI / 2).translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 0);
}
/** Bold "P" in the x/y plane, `size` metres tall, centred on the origin. */
function glyphP(size: number): THREE.BufferGeometry[] {
  const s = size, stroke = s * .18;
  return [
    bar([-s * .22, -s / 2], [-s * .22, s / 2], stroke),
    new THREE.RingGeometry(s * .2 - stroke / 2, s * .2 + stroke / 2, 20, 1, -Math.PI / 2, Math.PI).translate(-s * .07, s * .27, 0),
    bar([-s * .22, s * .47], [-s * .07, s * .47], stroke * .98), bar([-s * .22, s * .07], [-s * .07, s * .07], stroke * .98),
  ];
}
/** Bold "R" in the x/y plane, `size` metres tall, centred on the origin. */
function glyphR(size: number): THREE.BufferGeometry[] {
  const s = size, stroke = s * .17;
  return [...glyphP(size), bar([-s * .02, s * .07], [s * .26, -s / 2], stroke)];
}
/** Wheelchair pictogram in the x/y plane, about `size` metres tall, centred on the origin. */
function glyphWheelchair(size: number): THREE.BufferGeometry[] {
  const s = size / 1.5, w = s * .11;
  return [
    new THREE.RingGeometry(s * .34, s * .45, 28).translate(-s * .05, -s * .2, 0),
    new THREE.CircleGeometry(s * .12, 16).translate(-s * .02, s * .62, 0),
    bar([-s * .08, s * .42], [-s * .08, -s * .02], w * 1.2), bar([-s * .08, -s * .02], [s * .34, -s * .02], w),
    bar([s * .34, -s * .02], [s * .5, -s * .45], w), bar([-s * .08, s * .26], [s * .22, s * .26], w * .9),
  ];
}
/** Lightning bolt in the x/y plane, `size` metres tall, centred on the origin. */
function glyphBolt(size: number): THREE.BufferGeometry[] {
  const points = [[.12, .55], [-.26, -.05], [.03, -.05], [-.13, -.55], [.28, .1], [-.01, .1], [.24, .55]] as const, scale = size / 1.1;
  return [new THREE.ShapeGeometry(new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x * scale, y * scale))))];
}

/** Car geometry per variant in metres: length, width, roof height, belt line, wheel radius, axle positions along z and the glass outline. */
export const CAR = Object.freeze({
  hatchback: Object.freeze({ length: 4.1, width: 1.78, height: 1.48, belt: .9, sill: .3, wheel: .33, front: 1.32, rear: -1.28, windshield: 1.2, roofFront: .2, roofRear: -1.3, glassRear: -1.92 }),
  sedan: Object.freeze({ length: 4.7, width: 1.82, height: 1.45, belt: .88, sill: .3, wheel: .34, front: 1.5, rear: -1.45, windshield: 1.4, roofFront: .2, roofRear: -.85, glassRear: -1.85 }),
  suv: Object.freeze({ length: 4.6, width: 1.9, height: 1.72, belt: 1.02, sill: .4, wheel: .38, front: 1.45, rear: -1.4, windshield: 1.4, roofFront: .3, roofRear: -1.6, glassRear: -2.12 }),
});
const CAR_TONES = { accent: '#5b7fb8', glass: '#22344d', trim: '#2f3a46', text: '#f7f9fb', screen: '#1f2a38' } as const;
/** Closed outline through `points` (z, y) with each corner rounded by up to `radii[i]` metres (a number rounds every corner). */
function roundedShape(points: readonly (readonly [number, number])[], radii: number | readonly number[]): THREE.Shape {
  const shape = new THREE.Shape(), n = points.length, at = (i: number) => new THREE.Vector2(...points[(i + n) % n]);
  for (let i = 0; i < n; i++) {
    const corner = at(i), before = at(i - 1).sub(corner), after = at(i + 1).sub(corner);
    const r = Math.min(typeof radii === 'number' ? radii : radii[i], before.length() / 2, after.length() / 2);
    const enter = corner.clone().add(before.normalize().multiplyScalar(r)), leave = corner.clone().add(after.normalize().multiplyScalar(r));
    if (i === 0) shape.moveTo(enter.x, enter.y); else shape.lineTo(enter.x, enter.y);
    shape.quadraticCurveTo(corner.x, corner.y, leave.x, leave.y);
  }
  shape.closePath();
  return shape;
}
/** The rounded outline extruded across the car (x), centred on x = 0; the bevel rounds the edges by `round` metres, so the part is `width` wide. */
function carSection(points: readonly (readonly [number, number])[], radii: number | readonly number[], width: number, round: number): THREE.BufferGeometry {
  const geometry = new THREE.ExtrudeGeometry(roundedShape(points, radii), { depth: width - 2 * round, curveSegments: 6, bevelEnabled: true, bevelSize: round * .7, bevelThickness: round, bevelSegments: 4 });
  return geometry.rotateY(-Math.PI / 2).translate(width / 2 - round, 0, 0);
}
/**
 * Passenger car facing +z with steered front wheels: a hatchback, a sedan with a short trunk or a taller SUV, in a
 * current rounded style. The lower body is a rounded side profile with soft edges, the glass cabin narrows toward
 * a rounded body-colored roof, and full-width light bars, flush handles, mirrors, bumpers and front and rear number
 * plates complete it. Color changes the paint. The rear plate is a surface-label area for a host-supplied
 * registration. Front wheels steer along driven curves (host-driven movement); the tires do not roll.
 */
export function createCar(node: AssetNode, context?: MaterialContext): THREE.Object3D {
  const variant = variantOf(node, ['hatchback', 'sedan', 'suv'] as const, 'car'), p = objectPalette(node, context, 'accent', CAR_TONES), c = CAR[variant];
  const car = new THREE.Group(); car.name = `car-${variant}`;
  const L = c.length / 2, W = c.width, H = c.height, belt = c.belt, edge = .1, inset = edge * .7;
  const paint = { roughness: .28, metalness: .3 } as const;
  // Side profile (z, y), inset by the bevel: a rounded nose, a hood sloping into the windshield and a rounded tail.
  const lower = c.sill + inset, top = belt - inset, nose = L - inset, tail = -L + inset;
  const profile: [number, number][] = [[tail, lower], [nose, lower], [nose, lower + .26], [L - .5, top - .1], [c.windshield + .05, top], [c.glassRear, top + .02], [tail + .04, top - .04], [tail, top - .32]];
  part(car, carSection(profile, [.12, .12, .25, .45, .5, .3, .2, .2], W, edge), p.accent, 'car-body', paint);
  // A raked glass cabin narrows (tumblehome) and rounds into a thin body-colored roof; the dark glass hides the pillars.
  const glassTop = H - .1;
  part(car, carSection([[c.windshield, belt - .04], [c.roofFront, glassTop], [c.roofRear, glassTop], [c.glassRear, belt - .04]], [.05, .5, .45, .05], W - .24, .05), p.glass, 'car-glass', { roughness: .1, metalness: .35 });
  const roofEdge = .03, roofTop = H - roofEdge * .7;
  part(car, carSection([[c.roofFront - .16, H - .09], [c.roofFront - .3, roofTop], [c.roofRear + .28, roofTop], [c.roofRear + .12, H - .09]], [.02, .12, .12, .02], W - .4, roofEdge), p.accent, 'car-roof', paint);
  const pillarZ = (c.roofFront + c.roofRear) / 2 + .1;
  for (const z of [L - .02, -L + .02]) block(car, [W - .04, .18, .12], [0, c.sill + .07, z], p.trim, 'car-bumper', { bevel: .06 });
  block(car, [W - .7, .07, .03], [0, c.sill + .16, L + .02], p.screen, 'car-grille', { bevel: .015 });
  // Full-width light bars front and rear.
  block(car, [W - .34, .045, .03], [0, c.sill + .36, L - .02], HEADLIGHT, 'car-headlight', { emissive: HEADLIGHT, roughness: .3, bevel: .015 });
  block(car, [W - .3, .06, .03], [0, belt - .18, -L + .015], TAIL_LIGHT, 'car-tail-light', { emissive: TAIL_LIGHT, roughness: .3, bevel: .015 });
  for (const side of [-1, 1]) {
    block(car, [.16, .09, .07], [side * (W / 2 + .03), belt + .08, c.windshield - .18], p.accent, 'car-mirror', { bevel: .035, ...paint });
    for (const dz of [.45, -.55]) block(car, [.015, .02, .18], [side * (W / 2 - .003), belt - .1, pillarZ + dz], p.trim, 'car-handle', { bevel: .008 });
    for (const z of [c.front, c.rear]) {
      const well = part(car, new THREE.CylinderGeometry(c.wheel + .07, c.wheel + .07, .02, 24, 1, false, 0, Math.PI), p.screen, 'car-wheel-well'); well.rotation.z = Math.PI / 2; well.position.set(side * (W / 2 - .005), c.wheel, z);
    }
  }
  const steered = [-1, 1].map(side => steeredWheel(car, [side * (W / 2 - .17), c.wheel, c.front], c.wheel, .22, 'car-steering-pivot'));
  for (const side of [-1, 1]) wheel(car, [side * (W / 2 - .17), c.wheel, c.rear], c.wheel, .22);
  for (const [z, name] of [[L + .03, 'car-plate-front'], [-L - .03, 'car-plate']] as const) block(car, [.52, .11, .012], [0, c.sill + .2, z], p.text, name, { roughness: .5 });
  block(car, [.36, .03, .004], [0, c.sill + .2, -L - .038], p.screen, 'car-plate-placeholder');
  // Mount for the rear plate's surface label, so the artwork follows each variant's length.
  const mount = new THREE.Group(); mount.name = 'car-plate-mount'; mount.position.set(0, c.sill + .2, -L - .037); mount.rotation.y = Math.PI; car.add(mount);
  anchor(car, 'driver', [W / 2 + .5, 0, pillarZ + .3]); anchor(car, 'charge-port', [-W / 2 - .005, belt - .14, L - .75]); anchor(car, 'plate', [0, c.sill + .2, -L - .04]); anchor(car, 'top', [0, H, 0]);
  steerWheels(car, node, steered, { wheelbase: c.front - c.rear, maxAngle: .6 });
  return car;
}

/** Bay surface geometry: the shared 2.5 × 5 m bay, the wheel stop's z, the guidance lamp post and the painted number area. */
export const PARKING_BAY_PARTS = Object.freeze({ width: PARKING_BAY.width, depth: PARKING_BAY.depth, stop: -1.85, lamp: [1.02, 1.2, -2.36] as const, number: [0, .008, 1.85] as const });
const BAY_ACCENT: Readonly<Record<ParkingBayVariant, string>> = { standard: '#e8edf2', accessible: '#2f6fd6', ev: '#2e9d84', reserved: '#7a5cc4' };
/**
 * One 2.5 × 5 m parking bay on the ground, open toward the aisle at +z: painted side and head lines, a dark bay
 * surface, a painted stripe at the mouth and, per variant, an accessible, EV or reserved symbol, a concrete wheel stop,
 * an in-ground sensor and a guidance lamp on a post at the head. The lamp shows the host state (normal free, busy
 * occupied, warning, critical, inactive off). The mouth area is a surface-label area for a painted bay number. Static.
 * Color changes the mouth stripe and the symbol.
 */
export function createParkingBay(node: AssetNode, context?: MaterialContext): THREE.Object3D {
  const variant = variantOf(node, ['standard', 'accessible', 'ev', 'reserved'] as const, 'parking bay');
  const p = objectPalette(node, context, 'accent', { surface: '#5f6873', text: '#f4f6f8', structure: '#c9ced4', screen: '#2a333f', trim: '#8d99a8', accent: BAY_ACCENT[variant] });
  const { width: Wb, depth: D, stop, lamp, number } = PARKING_BAY_PARTS, bay = new THREE.Group(); bay.name = `parking-bay-${variant}`;
  block(bay, [Wb - .1, .004, D], [0, .002, 0], p.surface, 'bay-surface', { roughness: .9 }).castShadow = false;
  const lines = merged(bay, [-1, 1].map(s => new THREE.BoxGeometry(.1, .004, D).translate(s * Wb / 2, .004, 0)).concat(new THREE.BoxGeometry(Wb, .004, .1).translate(0, .004, -D / 2 + .05)), p.text, 'bay-line', { roughness: .8 });
  lines.castShadow = false;
  const paint: THREE.BufferGeometry[] = [new THREE.BoxGeometry(Wb - .3, .004, .1).translate(0, .005, D / 2 - .12)];
  const glyph = variant === 'accessible' ? glyphWheelchair(1.3) : variant === 'ev' ? glyphBolt(1.3) : variant === 'reserved' ? glyphR(1.2) : [];
  paint.push(...glyph.map(geometry => onGround(geometry, 0, .006, .35)));
  merged(bay, paint, p.accent, 'bay-symbol', { roughness: .8 }).castShadow = false;
  block(bay, [1.7, .12, .16], [0, .06, stop], p.structure, 'bay-wheel-stop', { bevel: .03, roughness: .85 });
  merged(bay, [-.6, .6].map(x => new THREE.BoxGeometry(.3, .005, .165).translate(x, .1225, stop)), p.accent, 'bay-wheel-stop-band', { roughness: .7 });
  cylinder(bay, .08, .012, .006, p.screen, 'bay-sensor', { segments: 16 });
  cylinder(bay, .05, lamp[1] - .08, (lamp[1] - .08) / 2, p.trim, 'bay-lamp-post', { segments: 12, ...metal }).position.set(lamp[0], (lamp[1] - .08) / 2, lamp[2]);
  cylinder(bay, .1, .05, .025, p.trim, 'bay-lamp-foot', { segments: 14 }).position.set(lamp[0], .025, lamp[2]);
  const state = node.state === 'inactive' ? 'inactive' : modelVisualState(node), tone = p[state];
  const dome = part(bay, new THREE.SphereGeometry(.09, 16, 10), tone, 'bay-lamp', state === 'inactive' ? { roughness: .6 } : { emissive: tone, roughness: .3 }); dome.position.set(...lamp);
  const vehicle = anchor(bay, 'vehicle', [0, 0, .1]); vehicle.rotation.y = Math.PI;
  anchor(bay, 'lock', [0, 0, 1.45]); anchor(bay, 'entry', [0, 0, D / 2 + 2.5]); anchor(bay, 'lamp', [lamp[0], lamp[1] + .1, lamp[2]]); anchor(bay, 'number', [...number]);
  return bay;
}

const LOCK_TONES = { structure: '#3a4656', accent: '#f0b429', trim: '#f4f6f8' } as const;
/** Hinge of the lock's hoop along z from the base centre; the hoop folds toward +z. */
const LOCK_HINGE = -.2, LOCK_HOOP = .46;
/**
 * Fold-down bay lock that holds a reserved bay: a low steel housing with a hoop that stands up (`raised`) or lies flat
 * (`lowered`) so a car can park over it. The host switches the variant when a reservation arrives; the model has no
 * timer or remote. Static. Color changes the hoop.
 */
export function createBayLock(node: AssetNode, context?: MaterialContext): THREE.Object3D {
  const variant = variantOf(node, ['raised', 'lowered'] as const, 'bay lock'), p = objectPalette(node, context, 'accent', LOCK_TONES);
  const lock = new THREE.Group(); lock.name = `bay-lock-${variant}`;
  block(lock, [.62, .03, .56], [0, .015, 0], p.structure, 'lock-plate', { bevel: .01, ...metal });
  block(lock, [.24, .1, .2], [0, .08, LOCK_HINGE + .02], p.structure, 'lock-housing', { bevel: .03, ...metal });
  cylinder(lock, .018, .012, .136, p.trim, 'lock-keyhole', { segments: 10 }).position.set(0, .136, LOCK_HINGE + .05);
  const hoop = new THREE.Group(); hoop.name = 'lock-hoop'; hoop.position.set(0, .09, LOCK_HINGE); hoop.rotation.x = variant === 'lowered' ? Math.PI / 2 - .04 : 0; lock.add(hoop);
  const legs = [-.22, .22].map(x => new THREE.CylinderGeometry(.025, .025, LOCK_HOOP, 10).translate(x, LOCK_HOOP / 2, 0));
  merged(hoop, [...legs, new THREE.CylinderGeometry(.025, .025, .44, 10).rotateZ(Math.PI / 2).translate(0, LOCK_HOOP, 0), new THREE.CylinderGeometry(.03, .03, .5, 10).rotateZ(Math.PI / 2)], p.accent, 'lock-arm', { roughness: .45 });
  merged(hoop, [-.22, .22].map(x => new THREE.CylinderGeometry(.028, .028, .08, 10).translate(x, LOCK_HOOP - .12, 0)), p.trim, 'lock-reflector', { roughness: .3 });
  anchor(lock, 'top', [0, variant === 'raised' ? .09 + LOCK_HOOP : .12, 0]);
  return lock;
}

/** Pay station layout: plinth, body, the screen centre on the +z face and the status strip height. */
export const PAY_STATION = Object.freeze({ width: .62, depth: .42, height: 1.72, screen: [0, 1.28, .216] as const });
const PAY_TONES = { surface: '#e9edf2', accent: '#2563c9', structure: '#56657a', trim: '#c3cedc', screen: '#14263d', text: '#ffffff' } as const;
/**
 * Parking pay station facing +z: a kiosk with a blue "P" header, a screen, keypad, card reader, coin and ticket slots
 * and a status strip that shows the host state (normal in service, warning such as low receipt paper, critical out of
 * order, inactive off). The screen is a surface-label area for a host-supplied tariff or message. Static. Color
 * changes the header.
 */
export function createPayStation(node: AssetNode, context?: MaterialContext): THREE.Object3D {
  const p = objectPalette(node, context, 'accent', PAY_TONES), { width: Wp, depth: Dp, height: Hp, screen } = PAY_STATION, kiosk = new THREE.Group(); kiosk.name = 'pay-station';
  block(kiosk, [Wp + .1, .08, Dp + .1], [0, .04, 0], p.structure, 'pay-plinth', { bevel: .02 });
  block(kiosk, [Wp, Hp - .36, Dp], [0, .08 + (Hp - .36) / 2, 0], p.surface, 'pay-body', { bevel: .04, roughness: .45 });
  block(kiosk, [Wp + .04, .28, Dp + .04], [0, Hp - .14, 0], p.accent, 'pay-header', { bevel: .04, roughness: .5 });
  merged(kiosk, glyphP(.2).map(geometry => geometry.translate(0, Hp - .14, Dp / 2 + .023)), p.text, 'pay-header-mark');
  block(kiosk, [.34, .26, .012], [screen[0], screen[1], screen[2] - .006], p.screen, 'pay-screen', { roughness: .2 });
  merged(kiosk, [0, 1, 2].map(i => new THREE.BoxGeometry(.2 - i * .05, .022, .003).translate(-.04 + i * .025, screen[1] + .06 - i * .05, screen[2] + .002)), p.text, 'pay-placeholder');
  merged(kiosk, Array.from({ length: 12 }, (_, i) => new THREE.BoxGeometry(.04, .03, .012).translate(-.07 + (i % 3) * .05, 1.02 - Math.floor(i / 3) * .04, Dp / 2 + .006)), p.trim, 'pay-keypad');
  block(kiosk, [.11, .14, .05], [.19, .95, Dp / 2 + .02], p.structure, 'pay-card-reader', { bevel: .01 });
  block(kiosk, [.08, .012, .01], [.19, .99, Dp / 2 + .046], p.screen, 'pay-card-slot');
  block(kiosk, [.12, .03, .012], [-.16, .8, Dp / 2 + .006], p.screen, 'pay-ticket-slot');
  block(kiosk, [.05, .012, .012], [.12, .8, Dp / 2 + .006], p.screen, 'pay-coin-slot');
  block(kiosk, [.26, .12, .06], [0, .52, Dp / 2 + .02], p.structure, 'pay-tray', { bevel: .02 });
  const state = node.state === 'inactive' ? 'inactive' : modelVisualState(node), tone = p[state];
  block(kiosk, [.34, .03, .012], [0, 1.47, Dp / 2 + .006], tone, 'pay-status', state === 'inactive' ? { roughness: .6 } : { emissive: tone, roughness: .35 });
  anchor(kiosk, 'customer', [0, 0, .8]); anchor(kiosk, 'screen', [...screen]); anchor(kiosk, 'top', [0, Hp, 0]);
  return kiosk;
}

/**
 * DC rapid charger geometry in metres: column footprint and height, the screen centre on the front face, the bay anchor
 * distance and `port`, where the plugged cable ends: the front-right charge port of a `car` parked nose in at the bay anchor.
 */
export const RAPID_CHARGER = Object.freeze({ width: .72, depth: .5, height: 2.1, screen: [0, 1.42, .256] as const, bay: 2.9, port: [.9, .74, 1.4] as const });
const RAPID_TONES = { surface: '#f1f4f7', accent: '#16a37f', structure: '#3a4656', trim: '#c3cedc', screen: '#0f1d2c', text: '#ffffff' } as const;
/**
 * DC rapid charger facing +z: a tall rounded column with a colored crown and lightning mark, a large screen, two
 * holstered connectors on thick cables, one on each side, and light strips on both front edges that glow in the host
 * state (normal green available, busy blue charging, warning amber such as a finished car still plugged in,
 * critical red fault, inactive unlit off or reserved). Variant `plugged` takes the +x connector out of its holster and
 * runs its cable to `RAPID_CHARGER.port`, the charge port of a car parked nose in at the bay anchor. The screen is a
 * surface-label area for a host-supplied power, price or message. Static. Color changes the crown.
 */
export function createRapidCharger(node: AssetNode, context?: MaterialContext): THREE.Object3D {
  const variant = variantOf(node, ['holstered', 'plugged'] as const, 'rapid charger'), p = objectPalette(node, context, 'accent', RAPID_TONES), { width: Wc, depth: Dc, height: Hc, screen, bay, port } = RAPID_CHARGER;
  const charger = new THREE.Group(); charger.name = `rapid-charger-${variant}`;
  block(charger, [Wc + .16, .1, Dc + .16], [0, .05, 0], p.structure, 'rapid-plinth', { bevel: .03 });
  block(charger, [Wc, Hc - .4, Dc], [0, .1 + (Hc - .4) / 2, 0], p.surface, 'rapid-body', { bevel: .12, roughness: .4 });
  block(charger, [Wc + .02, .32, Dc + .02], [0, Hc - .16, 0], p.accent, 'rapid-crown', { bevel: .12, roughness: .4 });
  merged(charger, glyphBolt(.2).map(geometry => geometry.translate(0, Hc - .16, Dc / 2 + .012)), p.text, 'rapid-mark');
  block(charger, [.48, .56, .012], [screen[0], screen[1], screen[2] - .006], p.screen, 'rapid-screen', { roughness: .15 });
  merged(charger, [0, 1, 2].map(i => new THREE.BoxGeometry(.3 - i * .08, .035, .003).translate(-.06 + i * .04, screen[1] + .12 - i * .1, screen[2] + .002)), p.text, 'rapid-placeholder');
  const state = node.state === 'inactive' ? 'inactive' : modelVisualState(node), tone = p[state];
  for (const side of [-1, 1]) {
    block(charger, [.03, 1.2, .02], [side * (Wc / 2 - .06), 1.08, Dc / 2 - .002], tone, 'rapid-status', state === 'inactive' ? { roughness: .6 } : { emissive: tone, roughness: .35 });
    // Each side carries a holstered connector on a thick cable that loops down and back up.
    block(charger, [.1, .2, .16], [side * (Wc / 2 + .04), 1.05, .05], p.structure, 'rapid-holster', { bevel: .03 });
    if (variant === 'plugged' && side > 0) {
      // The cable leaves the column low on the +x side, sags to the ground and rises beside the car body to its charge port.
      const curve = new THREE.CatmullRomCurve3([[Wc / 2 + .02, .6, -.02], [Wc / 2 + .15, .2, .2], [port[0] + .16, .06, .75], [port[0] + .15, .32, port[2] - .2], [port[0] + .09, port[1] - .06, port[2]]].map(point => new THREE.Vector3(...point)));
      part(charger, new THREE.TubeGeometry(curve, 40, .04, 10, false), p.screen, 'rapid-cable', { roughness: .6 });
      block(charger, [.12, .12, .16], [port[0] + .04, port[1], port[2]], p.screen, 'rapid-connector', { bevel: .025 });
      continue;
    }
    block(charger, [.07, .16, .1], [side * (Wc / 2 + .05), 1.08, .12], p.screen, 'rapid-connector', { bevel: .025 });
    const cable = part(charger, new THREE.TorusGeometry(.26, .028, 8, 28, Math.PI), p.screen, 'rapid-cable', { roughness: .6 });
    cable.rotation.set(0, Math.PI / 2, Math.PI); cable.position.set(side * (Wc / 2 + .05), .78, -.02);
  }
  block(charger, [.2, .05, .012], [0, .55, Dc / 2 + .003], p.trim, 'rapid-vent');
  anchor(charger, 'plug', [Wc / 2 + .05, 1.08, .2]); anchor(charger, 'screen', [...screen]); anchor(charger, 'bay', [0, 0, bay]); anchor(charger, 'top', [0, Hc, 0]);
  return charger;
}

/** Guidance sign layout: post spacing, the panel centre height and size, and the display area on the +z face. */
export const PARKING_SIGN = Object.freeze({ posts: 1.05, panel: [2.5, 1.3, .16] as const, centre: 2.55, display: [.42, 2.55, .085] as const, displaySize: [1.5, 1.1] as const });
const SIGN_TONES = { structure: '#7f8fa6', trim: '#2f3a46', accent: '#2563c9', screen: '#0d1622', text: '#ffffff' } as const;
/**
 * Parking guidance sign facing +z: two posts carry a panel with a blue "P" field on the left and an LED display on the
 * right. The display is a multiline surface-label area for host-supplied free-space counts per zone or level; without
 * artwork it shows dim placeholder rows. Static; the counts are host data. Color changes the "P" field.
 */
export function createParkingSign(node: AssetNode, context?: MaterialContext): THREE.Object3D {
  const p = objectPalette(node, context, 'accent', SIGN_TONES), { posts, panel, centre, display, displaySize } = PARKING_SIGN, sign = new THREE.Group(); sign.name = 'parking-sign';
  const top = centre + panel[1] / 2;
  merged(sign, [-1, 1].map(s => new THREE.CylinderGeometry(.06, .06, top - .1, 14).translate(s * posts, (top - .1) / 2, 0)), p.structure, 'parking-sign-post', metal);
  merged(sign, [-1, 1].map(s => new THREE.CylinderGeometry(.16, .18, .06, 16).translate(s * posts, .03, 0)), p.structure, 'parking-sign-foot', metal);
  block(sign, [...panel], [0, centre, 0], p.trim, 'parking-sign-panel', { bevel: .03 });
  block(sign, [.84, .84, .012], [-.74, centre, panel[2] / 2], p.accent, 'parking-sign-field', { roughness: .5 });
  merged(sign, glyphP(.6).map(geometry => geometry.translate(-.74, centre, panel[2] / 2 + .007)), p.text, 'parking-sign-mark');
  block(sign, [displaySize[0], displaySize[1], .01], [display[0], display[1], display[2] - .004], p.screen, 'parking-sign-display', { roughness: .25 });
  merged(sign, [0, 1, 2].map(i => new THREE.BoxGeometry(1.1, .1, .003).translate(display[0], display[1] + .32 - i * .32, display[2] + .002)), '#5a4a1f', 'parking-sign-placeholder');
  anchor(sign, 'display', [...display]); anchor(sign, 'top', [0, top, 0]);
  return sign;
}

/** Carport layout: four 2.5 m bays wide, columns behind the bay heads at −z, a canopy tilted up toward the aisle (+z). */
export const CARPORT = Object.freeze({ bays: 4, width: 10, depth: 5.8, columnZ: -2.65, low: 2.55, high: 3.05 });
const CARPORT_TONES = { structure: '#c9d2db', trim: '#7f8fa6', accent: '#1f3f6d' } as const;
/**
 * Solar carport over four 2.5 m bays: three columns behind the bay heads carry cantilever beams and a canopy of PV
 * modules that rises from 2.55 m at the back to 3.05 m over the aisle. Downlights under the beams are decorative.
 * `bay-0`…`bay-3` mark the bay centres on the ground, oriented like the parking-bay `vehicle` anchor. The modules do
 * not encode power output. Static. Color changes the modules.
 */
export function createCarport(node: AssetNode, context?: MaterialContext): THREE.Object3D {
  const p = objectPalette(node, context, 'accent', CARPORT_TONES), { bays, width: Wc, depth: Dc, columnZ, low, high } = CARPORT, port = new THREE.Group(); port.name = 'carport';
  const columns = [-Wc / 2 + .35, 0, Wc / 2 - .35], tilt = Math.atan2(high - low, Dc), heightAt = (z: number) => low + (z + Dc / 2) / Dc * (high - low);
  merged(port, columns.map(x => new THREE.BoxGeometry(.2, heightAt(columnZ) - .12, .2).translate(x, (heightAt(columnZ) - .12) / 2, columnZ)), p.structure, 'carport-column', metal);
  merged(port, columns.map(x => new THREE.BoxGeometry(.5, .06, .5).translate(x, .03, columnZ)), p.trim, 'carport-footing');
  const frame = new THREE.Group(); frame.name = 'carport-canopy'; frame.position.set(0, (low + high) / 2, 0); frame.rotation.x = -tilt; port.add(frame);
  const run = Math.hypot(Dc, high - low);
  merged(frame, columns.map(x => new THREE.BoxGeometry(.14, .22, run).translate(x, -.2, 0)), p.structure, 'carport-beam', metal);
  merged(frame, [-run / 2 + .3, 0, run / 2 - .3].map(z => new THREE.BoxGeometry(Wc, .08, .08).translate(0, -.05, z)), p.trim, 'carport-purlin', metal);
  const modules: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 9; i++) for (let k = 0; k < 3; k++) modules.push(new THREE.BoxGeometry(1.06, .04, 1.82).translate(-Wc / 2 + .56 + i * 1.11, .02, -run / 2 + .95 + k * 1.95));
  merged(frame, modules, p.accent, 'carport-module', { roughness: .25, metalness: .3 });
  block(frame, [Wc + .04, .1, .06], [0, 0, run / 2 + .03], p.trim, 'carport-fascia');
  merged(frame, columns.flatMap(x => [-1.2, .9].map(z => new THREE.CylinderGeometry(.09, .09, .03, 12).translate(x, -.325, z))), DOWNLIGHT, 'carport-downlight', { emissive: DOWNLIGHT });
  for (let i = 0; i < bays; i++) { const point = anchor(port, `bay-${i}`, [(i + .5 - bays / 2) * PARKING_BAY.width, 0, .1]); point.rotation.y = Math.PI; }
  anchor(port, 'top', [0, high + .1, 0]);
  return port;
}

