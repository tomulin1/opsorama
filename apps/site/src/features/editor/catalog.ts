import type { SceneDefinition, SceneNode, Vec3 } from '@opsorama/core';
import { assetDescriptors, CATALOG_KITS, catalogKitAssets, type CatalogKit } from '@opsorama/objects';

/** One model the editor can add, from the catalog descriptors. */
export interface EditorCatalogEntry { asset: string; name: string; purpose: string; kit: CatalogKit }

/** Every catalog model with a descriptor, in kit order. */
export const editorCatalog: readonly EditorCatalogEntry[] = CATALOG_KITS.flatMap(kit => catalogKitAssets[kit].flatMap(asset => {
  const descriptor = assetDescriptors[asset];
  return descriptor ? [{ asset, name: descriptor.name, purpose: descriptor.purpose, kit }] : [];
}));

/** Readable kit name: `work-items` becomes `Work items`. */
export const kitName = (kit: string) => `${kit.charAt(0).toUpperCase()}${kit.slice(1).replace(/-/g, ' ')}`;

/** Matches a search against the model's name, registry key, kit and purpose, ignoring case; every word must match. */
export function searchCatalog(query: string, kit: CatalogKit | 'all' = 'all'): EditorCatalogEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return editorCatalog.filter(entry => (kit === 'all' || entry.kit === kit) && words.every(word => `${entry.name} ${entry.asset} ${entry.kit} ${entry.purpose}`.toLowerCase().includes(word)));
}

/** A scene node without its ID, for any node kind. */
export type NodeTemplate = SceneNode extends infer N ? N extends SceneNode ? Omit<N, 'id'> : never : never;

/** Primitive nodes the editor can add without a catalog model; each template is a valid node without id and position. */
export const editorPrimitives = [
  { key: 'box', name: 'Box', node: { kind: 'shape', shape: { type: 'box', size: [1, 1, 1] } } },
  { key: 'sphere', name: 'Sphere', node: { kind: 'shape', shape: { type: 'sphere', radius: 0.5 } } },
  { key: 'cylinder', name: 'Cylinder', node: { kind: 'shape', shape: { type: 'cylinder', radiusTop: 0.5, radiusBottom: 0.5, height: 1 } } },
  { key: 'zone', name: 'Zone', node: { kind: 'zone', size: [4, 3], label: 'Zone' } },
  { key: 'text', name: 'Text', node: { kind: 'text', text: 'Text', billboard: true } },
  { key: 'group', name: 'Group', node: { kind: 'group' } },
  { key: 'ground', name: 'Ground', node: { kind: 'ground', size: [20, 12] } },
] as const satisfies readonly { key: string; name: string; node: NodeTemplate }[];

/** The first free ID of the form `<base>-<n>`, counting from 1. */
export function uniqueNodeId(base: string, taken: Iterable<string>): string {
  const used = new Set(taken), stem = base.replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'node';
  for (let index = 1; ; index += 1) if (!used.has(`${stem}-${index}`)) return `${stem}-${index}`;
}

/** Rounds a world position to the grid step in x and z (0 keeps it), standing on the ground. */
export const snapToGrid = ([x, , z]: Vec3, step: number): Vec3 => step > 0 ? [Number((Math.round(x / step) * step).toFixed(6)) || 0, 0, Number((Math.round(z / step) * step).toFixed(6)) || 0] : [x, 0, z];

/** The scene a new editor document starts with: a floor, a picking zone, two racks, a forklift and a worker. */
export const starterScene: SceneDefinition = { schemaVersion: 1, nodes: [
  { id: 'floor', kind: 'ground', size: [24, 16] },
  { id: 'picking', kind: 'zone', size: [8, 5], position: [-5, 0, -3], label: 'Picking' },
  { id: 'rack-1', kind: 'asset', asset: 'pallet-rack', position: [-7, 0, -3], label: 'A01' },
  { id: 'rack-2', kind: 'asset', asset: 'pallet-rack', position: [-3, 0, -3], label: 'A02' },
  { id: 'forklift-1', kind: 'asset', asset: 'forklift', position: [3, 0, 2], rotation: [0, -Math.PI / 2, 0] },
  { id: 'worker-1', kind: 'asset', asset: 'worker', position: [1, 0, -1] },
] };
