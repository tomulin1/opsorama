import type { AssetRegistry } from '@opsorama/three';
import { catalogEntries } from '../catalog-entry';
// Brings the catalog's typed AssetOptions (module augmentation of @opsorama/core) to every consumer of this kit.
import '../options';
import { createBayLock, createCarport, createParkingBay, createParkingSign, createPayStation, createRapidCharger } from '../parking';

/**
 * Parking kit of the object catalog: `parking-bay`, `bay-lock`, `pay-station`, `rapid-charger`, `parking-sign`, `carport`.
 * The passenger `car` is in the vehicles kit. Import it from `@opsorama/objects/parking` and pass it to the renderer
 * alone or merged with other kits and custom factories through `createAssetRegistry`.
 */
export const parkingKit: AssetRegistry = catalogEntries({
  'parking-bay': createParkingBay,
  'bay-lock': createBayLock,
  'pay-station': createPayStation,
  'rapid-charger': createRapidCharger,
  'parking-sign': createParkingSign,
  carport: createCarport,
});
