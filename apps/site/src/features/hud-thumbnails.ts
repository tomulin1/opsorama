/** Catalog model keys used by the HUD. The capture script renders the same set to WebP. */
export const hudThumbnailModels = [
  'bar-counter', 'bay-lock', 'booth-seating', 'car', 'carton-flow-rack', 'chicken', 'chicken-coop', 'cow', 'crop-field',
  'desk-pod', 'dining-table', 'ev-charger', 'focus-pod', 'forklift', 'gate', 'grain-silo', 'heated-pass', 'horse', 'kitchen-station',
  'lap-pool', 'led-display', 'lifeguard-chair', 'loading-dock', 'map-pin', 'meeting-table',
  'mobile-robot', 'pallet', 'pallet-rack', 'parcel', 'parking-bay', 'parking-sign', 'pay-station', 'pickup-shelf', 'pig', 'pizza-oven',
  'rapid-charger', 'rack-server', 'reach-truck', 'roll-cage', 'serving-plates', 'sheep', 'shelf', 'starting-block',
  'tractor', 'trough', 'truck', 'wading-pool', 'whiteboard', 'worker',
] as const;

export const hudThumbnailVariants = {
  'dining-table-round': ['dining-table', 'round'],
  'kitchen-station-prep': ['kitchen-station', 'prep'],
  'loading-dock-open': ['loading-dock', 'open'],
} as const;

export type HudThumbnailModel = typeof hudThumbnailModels[number] | keyof typeof hudThumbnailVariants;
