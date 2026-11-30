import type { SceneNode, SceneStore } from '@opsorama/core';
import { bindScene, pushSource, type PushSource } from '@opsorama/core/data';
import type { SceneFrame, SceneRenderer } from '@opsorama/three';
import type { EcommerceSnapshot } from './model';

/** Seconds of real time between scene publishes and between record publishes; the feed itself advances every frame. */
export const SCENE_INTERVAL = .1, RECORDS_INTERVAL = .25;

/** A simulation the examples run from the scene's frames: the e-commerce simulation, or a game built on it. */
export interface LoopFeed<S = EcommerceSnapshot> {
  /** Changes whenever `nodes()` would return something new. */
  readonly sceneRevision: number;
  /** Changes whenever `snapshot()` would return something new. */
  readonly recordsRevision: number;
  advance(seconds: number): void;
  nodes(): SceneNode[];
  snapshot(): S;
}

/** The feed as two sources: the scene nodes for `bindScene` and the records for the panels. */
export interface FeedSources<S = EcommerceSnapshot> {
  scene: PushSource<SceneNode[]>;
  records: PushSource<S>;
}

/** Creates the sources of a feed, starting with its current nodes and records. */
export function createFeedSources<S = EcommerceSnapshot>(feed: LoopFeed<S>): FeedSources<S> {
  return { scene: pushSource({ initial: feed.nodes() }), records: pushSource({ initial: feed.snapshot() }) };
}

/** Publishes the feed's nodes and records at once, for example after switching to another scenario. */
export function publishFeed<S>(feed: LoopFeed<S>, sources: FeedSources<S>): void {
  sources.scene.publish(feed.nodes());
  sources.records.publish(feed.snapshot());
}

/**
 * A listener for `SceneRenderer.onFrame` (or `useSceneFrame`) that advances the current feed by the frame's scene seconds,
 * so the scene's pause and speed apply to the feed and to node motion alike, and nothing runs while the page is hidden.
 * It publishes the nodes at most every 0.1 s and the records at most every 0.25 s of real time, and only after they changed.
 */
export function feedFrameListener<S>(feed: () => LoopFeed<S>, sources: FeedSources<S>, now: () => number = () => performance.now()): (frame: SceneFrame) => void {
  let current: LoopFeed<S> | null = null, sceneSeen = -1, recordsSeen = -1, sceneAt = -Infinity, recordsAt = -Infinity;
  return frame => {
    const active = feed();
    // A new feed (another scenario) was published when it was created; start counting its revisions from there.
    if (active !== current) { current = active; sceneSeen = active.sceneRevision; recordsSeen = active.recordsRevision; }
    if (frame.delta > 0) active.advance(frame.delta);
    const seconds = now() / 1000;
    if (active.sceneRevision !== sceneSeen && seconds - sceneAt >= SCENE_INTERVAL) { sceneSeen = active.sceneRevision; sceneAt = seconds; sources.scene.publish(active.nodes()); }
    if (active.recordsRevision !== recordsSeen && seconds - recordsAt >= RECORDS_INTERVAL) { recordsSeen = active.recordsRevision; recordsAt = seconds; sources.records.publish(active.snapshot()); }
  };
}

/**
 * Runs a feed on a mounted renderer outside React: binds its scene source to the store and advances it from the renderer's
 * frames. Returns the stop function, which unbinds and disposes the scene source (the records source stays the caller's).
 */
export function runFeed<S>(renderer: Pick<SceneRenderer, 'onFrame'>, store: SceneStore, feed: LoopFeed<S>, records: PushSource<S> = pushSource({ initial: feed.snapshot() })): () => void {
  const sources: FeedSources<S> = { scene: pushSource({ initial: feed.nodes() }), records };
  const unbind = bindScene(sources.scene, store, nodes => nodes, { throttle: 0 });
  const stop = renderer.onFrame(feedFrameListener(() => feed, sources));
  return () => { stop(); unbind(); sources.scene.dispose(); };
}
