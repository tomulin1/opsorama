import type { AssetNode, Footprint, SceneSettingsPatch } from '@opsorama/core';
import { catalogAssets, withIndustrialFinishes } from '@opsorama/objects';
import { contactShadows, roomEnvironment } from '@opsorama/three';

// Keep mount-time objects stable across data updates in all three adapters.
export const exampleAssets = withIndustrialFinishes(catalogAssets);
export const daylight = { lighting: 'daylight', ambientOcclusion: true, shadows: true } as const satisfies SceneSettingsPatch;
export const studio = { lighting: 'studio', ambientOcclusion: true } as const satisfies SceneSettingsPatch;
/** Catalog slabs meet the example actors at y = 0. Ground underneath still frames the camera. */
export function concreteFloor(id: string, footprint: Footprint, interior = false, x = 0, z = 0): AssetNode {
  return { id, kind: 'asset', asset: 'floor', variant: 'concrete', footprint, position: [x, 0, z], interior, color: '#a29f99', selectable: false };
}
export const roomPlugins = [roomEnvironment(.18)];
export const warehousePlugins = [...roomPlugins, contactShadows({
  floorY: 0,
  footprints: {
    'pallet-rack': [2.78, 1.18], 'carton-flow-rack': [1.95, 1.22], shelf: [1.9, .8],
    'reach-truck': [1.1, 1.7], forklift: [1.12, 1.85], 'pallet-jack': [.6, 1.35],
    'stretch-wrapper': [1.7, 1.7], 'pallet-stack': [1.2, 1], 'ibc-tank': [1.2, 1],
    'drum-pallet': [1.2, 1], 'bulk-bag': [1, 1], worker: [.55, .44],
    'machine-tool': [2.3, 1.5], 'robot-arm': [.75, .75], 'mobile-robot': [.7, .7],
  },
})];
