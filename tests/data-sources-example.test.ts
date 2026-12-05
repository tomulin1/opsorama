import { describe, expect, it } from 'vitest';
import { createSceneStore, validateScene } from '@opsorama/core';
import { replaySource, validateRecording } from '@opsorama/core/data';
import { createFakeClock } from '@opsorama/core/data/testing';
import { assetValidator } from '@opsorama/three';
import { catalogAssets } from '@opsorama/objects';
import { bindDataSources, createDockApi, createPalletRecording, dockNodes, palletNodes, palletSummary, reducePallet, staticNodes, type Pallet, type PalletEvent } from '../apps/site/examples/data-sources-data';

const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

describe('data sources example data', () => {
  it('ships a valid recording that ends with fewer pallets than it moved', async () => {
    const recording = createPalletRecording();
    expect(validateRecording(recording)).toEqual([]);
    const clock = createFakeClock(), pallets = replaySource<ReadonlyMap<string, Pallet>>(recording, { clock, key: entity => (entity as Pallet).id, reduce: (current, event) => reducePallet(current as Pallet | undefined, event as PalletEvent) });
    pallets.subscribe(() => {});
    await flush();
    const last = recording.entries[recording.entries.length - 1].at;
    for (let at = 0; at <= last; at += 100) { clock.advance(100); await flush(); }
    expect([...pallets.getSnapshot().value!.keys()].sort()).toEqual(['P3', 'P4', 'P5', 'P6']);
    expect(palletSummary(pallets.getSnapshot().value)).toEqual(['rack: 4 pallets, 31 cartons']);
  });

  it('maps records to nodes the catalog accepts, with racks counting their pallets', () => {
    const pallets = new Map<string, Pallet>([['P1', { id: 'P1', place: 'rack:R1', cartons: 9 }], ['P2', { id: 'P2', place: 'stage:2', cartons: 30 }]]);
    const nodes = [...staticNodes, ...dockNodes([{ id: 'D1', truck: true, carrier: 'Parcelo', minutes: 25 }, { id: 'D2', truck: false, carrier: null, minutes: 0 }]), ...palletNodes(pallets)];
    expect(validateScene({ schemaVersion: 1, nodes }, { validateAsset: assetValidator(catalogAssets) }).filter(problem => problem.severity === 'error')).toEqual([]);
    expect(nodes.find(node => node.id === 'rack:R1')).toMatchObject({ count: 1, label: 'R1 · 9 cartons' });
    expect(nodes.find(node => node.id === 'pallet:P2')).toMatchObject({ count: 27 });
    expect(nodes.find(node => node.id === 'van:D1')).toMatchObject({ state: 'warning' });
  });

  it('polls a mock API that changes and fails on request', async () => {
    let failing = false;
    const load = createDockApi(() => failing), controller = new AbortController();
    const first = await load(controller.signal);
    expect(first).toHaveLength(4);
    failing = true;
    await expect(load(controller.signal)).rejects.toThrow(/simulated outage/);
  });

  it('binds both sources into one store', async () => {
    const store = createSceneStore({ schemaVersion: 1, nodes: [...staticNodes] });
    const docks = replaySource<{ id: string; truck: boolean; carrier: string | null; minutes: number }[]>({ format: 'opsorama-recording', version: 1, kind: 'values', entries: [{ at: 0, value: [{ id: 'D1', truck: true, carrier: 'Parcelo', minutes: 1 }] }] }, { clock: createFakeClock() });
    const pallets = replaySource<ReadonlyMap<string, Pallet>>(createPalletRecording(), { clock: createFakeClock(), key: entity => (entity as Pallet).id, reduce: (current, event) => reducePallet(current as Pallet | undefined, event as PalletEvent) });
    const unbind = bindDataSources(store, docks, pallets);
    await flush();
    const ids = store.getSnapshot().nodes.map(node => node.id);
    expect(ids).toContain('van:D1');
    expect(ids).toEqual(expect.arrayContaining(['rack:R1', 'rack:R2', 'rack:R3']));
    unbind();
  });
});
