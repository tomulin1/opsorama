import { describe, expect, it } from 'vitest';
import { bindScene } from '@opsorama/core/data';
import type { SceneFrame } from '@opsorama/three';
import { createFeedSources, feedFrameListener, publishFeed } from '../apps/site/src/features/ecommerce/feed-sources';
import { createEcommerceSimulation, createEcommerceStore } from '../apps/site/src/features/ecommerce/simulation';

const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
const frame = (delta: number, index: number): SceneFrame => ({ delta, time: delta * index, frame: index, paused: delta === 0, animated: true, dropped: 0 });

describe('e-commerce feed sources', () => {
  it('advance the simulation from scene frames and keep the bound store in step, throttled to real time', async () => {
    const simulation = { current: createEcommerceSimulation('peak') }, store = createEcommerceStore('peak', simulation.current);
    const sources = createFeedSources(simulation.current), unbind = bindScene(sources.scene, store, nodes => nodes, { throttle: 0 });
    let now = 0;
    const listener = feedFrameListener(() => simulation.current, sources, () => now);
    const startRevision = store.getSnapshot().revision, startRecords = sources.records.getSnapshot().revision, startMinutes = sources.records.getSnapshot().value!.time;
    // Two simulated minutes (15 scene seconds each) at 60 frames per second of real time.
    for (let i = 1; i <= 60 * 31; i++) { now += 1000 / 60; listener(frame(1 / 60, i)); }
    await flush();
    const publishes = sources.scene.getSnapshot().revision;
    expect(publishes).toBeGreaterThan(5);
    // At most one scene publish per 0.1 s of real time: 31 s allow about 310.
    expect(publishes).toBeLessThanOrEqual(311);
    expect(store.getSnapshot().revision).toBeGreaterThan(startRevision);
    expect(store.getSnapshot().nodes.map(node => node.id).sort()).toEqual(simulation.current.nodes().map(node => node.id).sort());
    expect(sources.records.getSnapshot().revision).toBeGreaterThan(startRecords);
    expect(sources.records.getSnapshot().value!.time).not.toBe(startMinutes);
    unbind(); simulation.current.dispose(); store.dispose();
  });

  it('do not advance while the scene is paused', () => {
    const simulation = { current: createEcommerceSimulation('peak') }, sources = createFeedSources(simulation.current);
    let now = 0;
    const listener = feedFrameListener(() => simulation.current, sources, () => now), before = simulation.current.recordsRevision;
    for (let i = 1; i <= 120; i++) { now += 16; listener(frame(0, i)); }
    expect(simulation.current.recordsRevision).toBe(before);
    expect(sources.scene.getSnapshot().revision).toBe(0);
    simulation.current.dispose();
  });

  it('publish a new scenario at once and count its revisions from there', async () => {
    const simulation = { current: createEcommerceSimulation('peak') }, store = createEcommerceStore('peak', simulation.current);
    const sources = createFeedSources(simulation.current), unbind = bindScene(sources.scene, store, nodes => nodes, { throttle: 0 });
    simulation.current.dispose(); simulation.current = createEcommerceSimulation('night');
    publishFeed(simulation.current, sources);
    await flush();
    expect(sources.records.getSnapshot().value!.shopOpen).toBe(false);
    expect(store.getSnapshot().nodes.map(node => node.id).sort()).toEqual(simulation.current.nodes().map(node => node.id).sort());
    unbind(); simulation.current.dispose(); store.dispose();
  });
});
