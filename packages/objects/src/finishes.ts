import * as THREE from 'three';
import { addObjectRelease, disposeObject, type AssetFactory, type AssetRegistry } from '@opsorama/three';

/** Surface response in linear light. Painted parts retain a dielectric coating over the metal. */
const finishes = new Map<string, { roughness: number; metalness: number }>();
function finish(parts: string[], roughness: number, metalness: number) {
  for (const name of parts) finishes.set(name, { roughness, metalness });
}
finish(['truck-glass', 'van-glass', 'car-glass', 'wall-glass'], .12, 0);
finish(['truck-body', 'truck-cab', 'truck-band', 'van-body', 'car-body', 'car-roof', 'car-mirror', 'forklift-body', 'reach-body'], .29, .08);
finish(['truck-door-bar', 'truck-tank', 'truck-side-guard', 'forklift-fork', 'flow-bed'], .34, .55);
finish(['rack-beam', 'rack-upright', 'rack-bracing', 'flow-upright', 'flow-beam', 'forklift-cage', 'forklift-mast'], .37, .16);

/** Bake a local visibility gradient into a rigid part. Keep the palette tint on the material for the renderer to merge. */
function gradient(mesh: THREE.Mesh, material: THREE.MeshStandardMaterial, axis: 'y' | 'z', dark: number) {
  const geometry = mesh.geometry, position = geometry.getAttribute('position');
  geometry.computeBoundingBox();
  const bounds = geometry.boundingBox!, span = bounds.max[axis] - bounds.min[axis];
  if (!span) return;
  const rgb = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) {
    const coordinate = axis === 'y' ? position.getY(i) : position.getZ(i);
    // Wall panels around an opening share one vertical ramp, including the lintel.
    const amount = mesh.name === 'wall-panel' ? (coordinate + mesh.position.y) / 2.6 : (coordinate - bounds.min[axis]) / span;
    rgb.fill(dark + (1 - dark) * amount, 3 * i, 3 * i + 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
  material.vertexColors = true;
}

function shadePart(part: THREE.Object3D) {
  if (!(part instanceof THREE.Mesh) || !(part.material instanceof THREE.MeshStandardMaterial)) return;
  const material = part.material, surface = finishes.get(part.name);
  if (surface) Object.assign(material, surface);
  // Only permanent contacts: the back of a shelf, a carton resting on its base, and the foot of a wall.
  // A removed load must never leave a dark outline behind.
  switch (part.name) {
    case 'shelving-back': material.color.multiplyScalar(.52); break;
    case 'shelving-shelf': gradient(part, material, 'z', .38); break;
    case 'parcel-body': case 'parcel-tape': gradient(part, material, 'y', .52); break;
    case 'wall-panel': gradient(part, material, 'y', .56); break;
    case 'wall-glass': material.opacity = .84; material.color.multiplyScalar(.24); break;
    case 'truck-glass': case 'van-glass': case 'car-glass':
      // Vertical panes mainly reflect the dark ground from above. Keep the sky tint even on low quality.
      material.color.lerp(new THREE.Color('#a6cee2'), .28);
      gradient(part, material, 'y', .14);
      break;
    case 'pallet-block': material.color.multiplyScalar(.66); break;
    case 'truck-body': case 'car-body': gradient(part, material, 'y', .74); break;
  }
}

/** A repeatable six-metre patch of aggregate. Mipmaps filter the grain down to a smooth tone in overview. */
function aggregate(asphalt: boolean) {
  const size = asphalt ? 256 : 128, pixels = new Uint8Array(size * size * 4);
  let seed = 1347;
  for (let i = 0; i < pixels.length; i += 4) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    const value = 255 - Math.floor((seed / 2 ** 32) * (asphalt ? 128 : 64));
    pixels[i] = pixels[i + 1] = pixels[i + 2] = value;
    pixels[i + 3] = 255;
  }
  const texture = new THREE.DataTexture(pixels, size, size);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/** Repeated road tiles retain byte-identical geometry and share the same texture for instancing. */
function surfaceGrain(asphalt: boolean) {
  let texture: THREE.DataTexture | undefined, references = 0;
  return (object: THREE.Object3D, name: string) => {
    const slab = object.getObjectByName(name);
    if (!(slab instanceof THREE.Mesh) || !(slab.material instanceof THREE.MeshStandardMaterial)) return;
    const position = slab.geometry.getAttribute('position'), uv = slab.geometry.getAttribute('uv');
    for (let i = 0; i < position.count; i++) uv.setXY(i, position.getX(i) / 6, position.getZ(i) / 6);
    texture ??= aggregate(asphalt);
    slab.material.map = texture;
    references++;
    addObjectRelease(object, () => {
      if (--references === 0) { texture?.dispose(); texture = undefined; }
    });
  };
}

const models = new Set(['road', 'terrain', 'floor', 'truck', 'delivery-van', 'car', 'pallet-rack', 'carton-flow-rack', 'store-shelving', 'wall-segment', 'forklift', 'reach-truck', 'pallet', 'parcel']);

/**
 * Decorate a catalog registry or individual kits once, before mounting. Returns a frozen registry with the same keys
 * and validation. Adds concrete and asphalt grain, painted steel, glass and vehicle finishes plus baked shading on shelves, cartons, pallets and
 * walls. Other catalog models pass through unchanged. Use only with Opsorama factories, which own their part materials
 * and geometry. Apply once, before adding any custom factories. Disposal follows the normal asset lifecycle.
 */
export function withIndustrialFinishes(assets: AssetRegistry): AssetRegistry {
  const result = { ...assets }, asphalt = surfaceGrain(true), concrete = surfaceGrain(false);
  for (const key of models) {
    const factory = assets[key];
    if (!factory) continue;
    const decorate: AssetFactory = (node, context) => {
      const object = factory(node, context);
      try {
        if (key === 'road') asphalt(object, 'road-surface');
        else if (object.name === 'terrain-asphalt' || object.name === 'terrain-parking') asphalt(object, 'terrain-surface');
        else if (object.name === 'floor-concrete') concrete(object, 'floor-surface');
        else object.traverse(shadePart);
        return object;
      }
      catch (error) { disposeObject(object); throw error; }
    };
    decorate.validate = factory.validate;
    result[key] = decorate;
  }
  return Object.freeze(result);
}
