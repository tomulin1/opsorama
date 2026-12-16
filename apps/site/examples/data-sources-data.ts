import { concreteFloor, daylight } from './appearance';
import { createSceneStore, type AssetNode, type SceneNode, type SceneStore, type Vec3 } from '@opsorama/core';
import { bindScene, pollingSource, replaySource, type DataSource, type EntityPatch, type Recording } from '@opsorama/core/data';

/**
 * Shared data of the data-sources example: a mock dock API polled every two seconds, a recorded stream of pallet events
 * played back as a keyed collection, and the mappers from records to scene nodes. Every adapter mounts the same session.
 */

/** One dock door as the mock yard API reports it. */
export interface Dock { id: string; truck: boolean; carrier: string | null; minutes: number }
/** One pallet as the event stream describes it. */
export interface Pallet { id: string; place: string; cartons: number }
/** Domain events of the pallet stream, folded into pallets by `reducePallet`. */
export type PalletEvent = { type: 'moved'; to: string } | { type: 'picked'; cartons: number };

export const DOCK_IDS = ['D1', 'D2', 'D3', 'D4'] as const;
const CARRIERS = ['SwiftPost', 'Parcelo', 'NordFreight'];
const DOCK_X = (index: number) => -6 + index * 4;
/** The racks; pallets in a rack show as the rack's count rather than as nodes of their own. */
export const RACK_IDS = ['R1', 'R2', 'R3'] as const;
const RACK_Z = (index: number) => -3.5 + index * 3.5;
/** Where each place outside the racks stands, in metres; the camera looks from the front (+z). */
export const PLACES: Readonly<Record<string, Vec3>> = Object.freeze({
  ...Object.fromEntries(DOCK_IDS.map((id, index) => [`dock:${id}`, [DOCK_X(index), 0, -3.2] as Vec3])),
  ...Object.fromEntries([0, 1, 2, 3].map(index => [`stage:${index + 1}`, [DOCK_X(index), 0, -.4] as Vec3])),
  'dispatch': [-6, 0, 4.5] as Vec3,
});

/** Deterministic pseudo-random numbers, so the mock API and the recording repeat. */
const seeded = (seed: number) => () => { seed = seed + 0x6d2b79f5 >>> 0; let t = seed; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };

/**
 * A mock yard API: every call returns the docks after one more step of a seeded simulation, after 150 ms. While `failing()`
 * is true it rejects instead, as an unreachable server would.
 */
export function createDockApi(failing: () => boolean = () => false, seed = 3) {
  const random = seeded(seed);
  const docks: Dock[] = DOCK_IDS.map((id, index) => ({ id, truck: index % 2 === 0, carrier: index % 2 === 0 ? CARRIERS[index % CARRIERS.length] : null, minutes: index * 7 }));
  return async (signal: AbortSignal): Promise<Dock[]> => {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, 150);
      signal.addEventListener('abort', () => { clearTimeout(timer); reject(new DOMException('Aborted', 'AbortError')); }, { once: true });
    });
    if (failing()) throw new Error('Yard API unreachable (simulated outage)');
    for (const dock of docks) {
      if (random() < .3) { dock.truck = !dock.truck; dock.carrier = dock.truck ? CARRIERS[Math.floor(random() * CARRIERS.length)] : null; dock.minutes = 0; }
      else if (dock.truck) dock.minutes += 2;
    }
    return docks.map(dock => ({ ...dock }));
  };
}

/** Folds a pallet event into the pallet; picking its last cartons removes it. */
export function reducePallet(current: Pallet | undefined, event: PalletEvent): Pallet | undefined {
  if (!current) return undefined;
  if (event.type === 'moved') return { ...current, place: event.to };
  const cartons = current.cartons - event.cartons;
  return cartons > 0 ? { ...current, cartons } : undefined;
}

/**
 * The recorded pallet stream: pallets arrive at the docks, wait in the staging lane, go into the racks, lose cartons to
 * picking and leave from dispatch. It is generated here so the example needs no server; a host records a real stream
 * with `recordSource` and keeps the JSON. Includes one recorded outage of the stream.
 */
export function createPalletRecording(): Recording {
  const entries: Recording['entries'] = [];
  let at = 500, revision = 100, event = 0;
  const add = (pallet: string, patch: Omit<EntityPatch<Pallet, PalletEvent>, 'eventId' | 'entityId' | 'revision'>) => {
    revision++; event++;
    entries.push({ at, patch: { eventId: `e${event}`, entityId: pallet, revision: String(revision), ...patch } });
    at += 700;
  };
  const route = [['P4', 'dock:D2', 6], ['P5', 'dock:D3', 9], ['P6', 'dock:D1', 4]] as const;
  for (const [id, dock, cartons] of route) {
    add(id, { operation: 'upsert', value: { id, place: dock, cartons } });
    add(id, { operation: 'event', event: { type: 'moved', to: `stage:${Number(dock.slice(-1))}` } });
  }
  add('P1', { operation: 'event', event: { type: 'picked', cartons: 3 } });
  add('P4', { operation: 'event', event: { type: 'moved', to: 'rack:R1' } });
  entries.push({ at, connection: 'stale', error: 'Stream reconnecting (recorded outage)' }); at += 3000;
  entries.push({ at, connection: 'live' }); at += 500;
  add('P2', { operation: 'event', event: { type: 'moved', to: 'dispatch' } });
  add('P5', { operation: 'event', event: { type: 'moved', to: 'rack:R2' } });
  add('P1', { operation: 'event', event: { type: 'picked', cartons: 6 } });
  add('P2', { operation: 'remove' });
  add('P6', { operation: 'event', event: { type: 'moved', to: 'rack:R3' } });
  return {
    format: 'opsorama-recording', version: 1, kind: 'patches',
    initial: { revision: '100', entities: [{ id: 'P1', place: 'rack:R1', cartons: 9 }, { id: 'P2', place: 'rack:R2', cartons: 5 }, { id: 'P3', place: 'rack:R3', cartons: 12 }] },
    entries,
  };
}

/** The yard floor and the dock doors, which do not depend on data. */
export const staticNodes: readonly SceneNode[] = [
  { id: 'yard', kind: 'ground', size: [28, 18], position: [2, 0, 0], selectable: false },
  concreteFloor('sorting-floor', [28, 14], false, 2, 2),
  { id: 'arrival-lane', kind: 'asset', asset: 'terrain', variant: 'asphalt', color: '#545a65', position: [2, .01, -7], footprint: [28, 4], selectable: false },
  ...DOCK_IDS.map((id, index): AssetNode => ({ id: `door:${id}`, kind: 'asset', asset: 'loading-dock', position: [DOCK_X(index), 0, -5], selectable: false })),
];
/** A van at each occupied dock, backed up to its door. */
export const dockNodes = (docks: readonly Dock[]): SceneNode[] => docks.flatMap((dock, index): SceneNode[] => dock.truck ? [{
  id: `van:${dock.id}`, entityId: dock.id, kind: 'asset', asset: 'delivery-van', position: [DOCK_X(index), 0, -8.2], label: `${dock.id} · ${dock.carrier}`, state: dock.minutes > 20 ? 'warning' : 'normal',
}] : []);
/**
 * Pallets outside the racks as pallet nodes with their cartons as the bounded count, and each rack with the number of
 * pallets it holds as its count: the same records drive single objects and an aggregate.
 */
export const palletNodes = (pallets: ReadonlyMap<string, Pallet>): SceneNode[] => {
  const inRack = (rack: string) => [...pallets.values()].filter(pallet => pallet.place === `rack:${rack}`);
  return [
    ...RACK_IDS.map((rack, index): SceneNode => ({ id: `rack:${rack}`, entityId: rack, kind: 'asset', asset: 'pallet-rack', position: [10, 0, RACK_Z(index)], rotation: [0, -Math.PI / 2, 0], count: Math.min(6, inRack(rack).length), label: `${rack} · ${inRack(rack).reduce((sum, pallet) => sum + pallet.cartons, 0)} cartons` })),
    ...[...pallets.values()].filter(pallet => !pallet.place.startsWith('rack:')).map((pallet): SceneNode => ({
      id: `pallet:${pallet.id}`, entityId: pallet.id, kind: 'asset', asset: 'pallet', position: PLACES[pallet.place] ?? PLACES.dispatch, count: Math.min(27, pallet.cartons), label: pallet.id,
    })),
  ];
};

/** The polled dock source. `failing()` simulates an outage of the dock API. */
export const createDockSource = (failing: () => boolean): DataSource<Dock[]> => pollingSource(createDockApi(failing), { interval: 2000, offlineAfter: 3 });
/** The pallet stream: the recording played in a loop through the keyed collection rules. */
export const createPalletReplay = (): DataSource<ReadonlyMap<string, Pallet>> => replaySource<ReadonlyMap<string, Pallet>>(createPalletRecording(), {
  loop: true, key: entity => (entity as Pallet).id, reduce: (current, event) => reducePallet(current as Pallet | undefined, event as PalletEvent),
  compareRevision: (a, b) => Number(a) - Number(b),
});
/** The store with the static yard. */
export const createDataSourcesStore = (): SceneStore => createSceneStore({ schemaVersion: 1, nodes: [...staticNodes] }, { ...daylight, zoom: 1 });
/** Binds both sources to the store; returns the unbind function. */
export function bindDataSources(store: SceneStore, docks: DataSource<Dock[]>, pallets: DataSource<ReadonlyMap<string, Pallet>>): () => void {
  const unbind = [bindScene(docks, store, dockNodes), bindScene(pallets, store, palletNodes)];
  return () => unbind.forEach(fn => fn());
}

/** The sources, the store and the bindings of one mounted example. */
export interface DataSourcesSession {
  store: SceneStore;
  docks: DataSource<Dock[]>;
  pallets: DataSource<ReadonlyMap<string, Pallet>>;
  dispose(): void;
}
/** Creates the store, both sources and their bindings, for hosts without a component lifecycle. */
export function createDataSourcesSession(failing: () => boolean): DataSourcesSession {
  const store = createDataSourcesStore(), docks = createDockSource(failing), pallets = createPalletReplay(), unbind = bindDataSources(store, docks, pallets);
  return { store, docks, pallets, dispose() { unbind(); docks.dispose(); pallets.dispose(); store.dispose(); } };
}

/** Panel text of the docks: occupied doors with their carrier and wait. */
export const dockSummary = (docks: readonly Dock[] | undefined) => docks ? docks.map(dock => dock.truck ? `${dock.id}: ${dock.carrier}, ${dock.minutes} min` : `${dock.id}: free`) : [];
/** Panel text of the pallets: pallets and cartons per area. */
export function palletSummary(pallets: ReadonlyMap<string, Pallet> | undefined): string[] {
  if (!pallets) return [];
  const areas = new Map<string, { pallets: number; cartons: number }>();
  for (const pallet of pallets.values()) {
    const area = pallet.place.split(':')[0], total = areas.get(area) ?? { pallets: 0, cartons: 0 };
    areas.set(area, { pallets: total.pallets + 1, cartons: total.cartons + pallet.cartons });
  }
  return ['dock', 'stage', 'rack', 'dispatch'].filter(area => areas.has(area)).map(area => `${area}: ${areas.get(area)!.pallets} pallets, ${areas.get(area)!.cartons} cartons`);
}
