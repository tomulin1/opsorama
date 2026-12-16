import { createSceneStore, type SceneStore } from '@opsorama/core';
import type { MetricAction, RingAction } from '@opsorama/react/ui';
import type { ReactNode } from 'react';
import { applyDatacenterState, makeDatacenterStore } from '../../../examples/datacenter-data';
import { createDatacenterLive } from '../../../examples/datacenter-live';
import { datacenterPlugins } from '../../../examples/datacenter-facility';
import type { HudMetric } from '../example-hud';
import { pushSource, type PushSource } from '@opsorama/core/data';
import type { AssetRegistry, RendererPlugin, SceneRenderer } from '@opsorama/three';
import { exampleAssets } from '../../../examples/appearance';
import { runFeed, type LoopFeed } from '../ecommerce/feed-sources';
import { followSnapshotLighting } from '../snapshot-lighting';
import { ecommerceHudMetrics } from '../ecommerce/components';
import type { EcommerceSnapshot } from '../ecommerce/model';
import { DEFAULT_ZOOM as SHOP_ZOOM, ecommerceAssets, ecommerceControllers, ecommercePlugins } from '../ecommerce/scene';
import { createEcommerceSimulation, createEcommerceStore } from '../ecommerce/simulation';
import { cutoffHudMetrics, type ShiftMetricsView } from '../cutoff/metrics';
import { createShiftGame, type ActorView } from '../cutoff/rules';
import { MACHINES, actorActions } from '../cutoff/ring';
import { lightingAt, playNodes } from '../cutoff/scene';
import { datacenterHudMetrics } from '../datacenter/metrics';
import { warehouseHudMetrics } from '../warehouse/components';
import { datacenterPeakRack } from '../datacenter/metrics';
import { SCENARIOS as WAREHOUSE } from '../warehouse/model';
import { DEFAULT_ZOOM as WAREHOUSE_ZOOM, createWarehouseStore, warehousePlugins } from '../warehouse/scene';
import { createAgentBuild, type AgentLog } from './agent-build';
import { datacenterSide, shopSide, warehouseSide, type SceneSide } from './side-panels';

/**
 * The scenes behind the home page carousel. Each one is a domain example's own scene and feed, created when its slide
 * is shown and disposed when another scene takes its place, so the home page never copies example code.
 */
export type LandingSceneId = 'shop' | 'warehouse' | 'datacenter' | 'cutoff' | 'office';

/**
 * The example's top panels over its scene, built by the example's own metric function from the scene's latest records.
 * A panel takes an action only where the example's opens the right-hand panel, which the home page shows too; the
 * others, which open the example's left panels, only show values, so a click never leaves the home page.
 */
export interface SceneMetrics {
  label: string;
  /** Panels in the dark variant, as the game shows them; the dashboards' panels stay light on the home page. */
  dark?: boolean;
  subscribe(listener: () => void): () => void;
  /** Bumped whenever the records change, for `useSyncExternalStore`. */
  version(): number;
  read(actions: Readonly<Record<string, MetricAction>>): readonly HudMetric[];
}

/** An action ring the scene shows open over one of its nodes, as its example does when that node is commanded. It only shows the commands. */
export interface SceneMenu {
  nodeId: string;
  subscribe(listener: () => void): () => void;
  version(): number;
  /** The ring's title, tone and actions now, or null while the node has no menu. */
  read(): { title: string; tone: 'warning' | 'success'; actions: RingAction<ReactNode>[] } | null;
}

export interface LandingScene {
  store: SceneStore;
  /** The example's default zoom, for the zoom controls' reset. */
  zoom: number;
  controllers?: typeof ecommerceControllers;
  assets?: AssetRegistry;
  plugins?: readonly RendererPlugin[];
  /** The coding agent's log, for the scene an agent builds before the visitor's eyes. */
  log?: AgentLog;
  metrics?: SceneMetrics;
  menu?: SceneMenu;
  /** The example's right-hand panel, opened by a selection or by the metric panels that open it in the example. */
  side?: SceneSide;
  /** Starts the scene's feed on its store from the renderer's frames; returns the stop function. */
  run?(renderer: Pick<SceneRenderer, 'onFrame'>): () => void;
  dispose(): void;
}

/** Records that change over time: a push source, read by the panels through `subscribe` and its revision. */
function liveRecords<T>(initial: T) {
  const source = pushSource<T>({ initial });
  return {
    source,
    get: () => source.getSnapshot().value as T,
    version: () => source.getSnapshot().revision,
    subscribe: source.subscribe,
    dispose: source.dispose,
  };
}
/** Panels from records that never change. */
const fixedMetrics = (label: string, read: SceneMetrics['read']): SceneMetrics => ({ label, read, version: () => 0, subscribe: () => () => {} });
/** The example's metric functions take an action per panel; the home page gives each panel its own action or none. */
const NO_ACTION: MetricAction = { label: '', onActivate: () => {} };
const noActions = <K extends string>(ids: readonly K[]) => Object.fromEntries(ids.map(id => [id, NO_ACTION])) as Record<K, MetricAction>;
const withActions = (metrics: readonly HudMetric[], actions: Readonly<Record<string, MetricAction>>): readonly HudMetric[] => metrics.map(metric => ({ ...metric, action: actions[metric.id] }));

/** The scene's feed runs from the renderer's frames, so pause and speed apply to it and to node motion alike. */
function feedStore<S>(renderer: Pick<SceneRenderer, 'onFrame'>, store: SceneStore, feed: LoopFeed<S>, records: PushSource<S>) {
  return runFeed(renderer, store, feed, records);
}

/** The shop and warehouse example at its Monday morning peak. */
function shopScene(): LandingScene {
  const simulation = createEcommerceSimulation('peak'), store = createEcommerceStore('peak', simulation);
  const records = liveRecords<EcommerceSnapshot>(simulation.snapshot());
  const metrics: SceneMetrics = { label: 'Operations metrics', subscribe: records.subscribe, version: records.version, read: actions => withActions(ecommerceHudMetrics(records.get(), noActions(['orders', 'cutoff', 'stock', 'shoppers'])), actions) };
  const stopLighting = followSnapshotLighting(store, records.source);
  return { store, zoom: SHOP_ZOOM, assets: ecommerceAssets, controllers: ecommerceControllers, plugins: ecommercePlugins, metrics, side: shopSide(records.get), run: renderer => feedStore(renderer, store, simulation, records.source), dispose: () => { stopLighting(); records.dispose(); store.dispose(); simulation.dispose(); } };
}

/** The rack bay A05-07-L, whose inspector the distribution centre opens with. */
const WAREHOUSE_INSPECTED = 'rack:A05:6:L';

/** The distribution centre example's dispatch snapshot, opened with one rack bay selected, so its inspector shows on the right. */
function warehouseScene(): LandingScene {
  const store = createWarehouseStore('dispatch');
  // The bay is selected for its highlight and inspector; the camera keeps the whole centre in view instead of framing it.
  store.configure({ camera: { ...store.getSnapshot().settings.camera, frameOnSelect: false } });
  store.select(WAREHOUSE_INSPECTED, 'api');
  const metrics = fixedMetrics('Distribution centre metrics', actions => withActions(warehouseHudMetrics(WAREHOUSE.dispatch, noActions(['docks', 'putaway', 'loads', 'storage'])), actions));
  return { store, zoom: WAREHOUSE_ZOOM, assets: exampleAssets, plugins: warehousePlugins, metrics, side: warehouseSide(WAREHOUSE.dispatch), dispose: () => store.dispose() };
}

/** The datacenter example's live monitoring feed: readings drift and its incidents open, escalate and close. */
function datacenterScene(): LandingScene {
  const store = makeDatacenterStore(), feed = createDatacenterLive(), records = liveRecords(feed.snapshot());
  applyDatacenterState(store, records.get());
  const metrics: SceneMetrics = { label: 'Facility metrics', subscribe: records.subscribe, version: records.version, read: actions => withActions(datacenterHudMetrics(records.get(), noActions(['cpu', 'load', 'inlet', 'alerts'])), actions) };
  // The feed advances with the renderer's frames and publishes about once a second; each value updates racks and alert pins.
  const run = (renderer: Pick<SceneRenderer, 'onFrame'>) => {
    let seen = feed.revision, publishedAt = 0;
    const unfollow = records.subscribe(() => applyDatacenterState(store, records.get()));
    const stop = renderer.onFrame(frame => {
      feed.advance(frame.delta);
      const now = performance.now() / 1000;
      if (feed.revision !== seen && now - publishedAt >= 1) { seen = feed.revision; publishedAt = now; records.source.publish(feed.snapshot()); }
    });
    return () => { stop(); unfollow(); };
  };
  return { store, zoom: store.getSnapshot().settings.zoom, assets: exampleAssets, plugins: datacenterPlugins, metrics, side: datacenterSide(records.get, datacenterPeakRack(records.get()).rack.id), run, dispose: () => { records.dispose(); store.dispose(); } };
}

/** The actor whose open menu the game scene shows. */
const MENU_ACTOR = 'forklift';
const noop = () => {};

/**
 * Cut-off's Peak shift with every actor's assist switched on, so the crew, the forklift among them, works by itself,
 * the light follows the shift clock and the forklift's command ring stands open over it, as in the game.
 */
function cutoffScene(): LandingScene {
  const game = createShiftGame({ scenario: 'peak', seed: 1 });
  game.actors().forEach(actor => game.assist(actor.id, true));
  const store = createSceneStore({ schemaVersion: 1, nodes: playNodes(game, []) }, { zoom: SHOP_ZOOM, ambientOcclusion: true, lighting: lightingAt(game.clock) });
  type View = ShiftMetricsView & { actor: ActorView | undefined; departing: boolean };
  const view = (): View => ({ snapshot: game.snapshot(), score: game.score(), channels: game.channels(), carriers: game.carriers(), bike: game.bike(), actor: game.actors().find(actor => actor.id === MENU_ACTOR), departing: game.departing });
  const records = liveRecords(view());
  const feed: LoopFeed<View> = {
    get sceneRevision() { return game.sceneRevision; }, get recordsRevision() { return game.recordsRevision; },
    advance: seconds => game.advance(seconds), nodes: () => playNodes(game, []), snapshot: view,
  };
  // The light follows the shift clock whenever the records change.
  const followLight = () => {
    const lighting = lightingAt(game.clock);
    if (store.getSnapshot().settings.lighting !== lighting) store.configure({ lighting });
  };
  const metrics: SceneMetrics = { label: 'Shift metrics', dark: true, subscribe: records.subscribe, version: records.version, read: actions => withActions(cutoffHudMetrics(records.get()), actions) };
  const menu: SceneMenu = {
    nodeId: MENU_ACTOR, subscribe: records.subscribe, version: records.version,
    read() {
      const { actor, ...ring } = records.get();
      return actor ? { title: actor.label, tone: MACHINES.has(actor.id) ? 'warning' : 'success', actions: actorActions(actor, ring, game, noop, { picking: false, available: true, toggle: noop }) } : null;
    },
  };
  return { store, zoom: SHOP_ZOOM, assets: ecommerceAssets, controllers: ecommerceControllers, plugins: ecommercePlugins, metrics, menu, run: renderer => { const stopLight = records.subscribe(followLight), stop = feedStore(renderer, store, feed, records.source); return () => { stop(); stopLight(); }; }, dispose: () => { records.dispose(); store.dispose(); game.dispose(); } };
}

const FACTORIES: Readonly<Record<LandingSceneId, () => LandingScene>> = { shop: shopScene, warehouse: warehouseScene, datacenter: datacenterScene, cutoff: cutoffScene, office: createAgentBuild };
/** How much closer than its example each scene starts: two zoom-button steps, so people and objects read on the first screen. */
const ZOOM_BOOST = .4;
export function createLandingScene(id: LandingSceneId): LandingScene {
  const scene = FACTORIES[id](), zoom = Math.round((scene.zoom + ZOOM_BOOST) * 100) / 100;
  scene.store.configure({ zoom });
  return { ...scene, zoom };
}
/**
 * The image behind each scene while it is built: the scene as the home page frames it, without the carousel or the panels.
 * `scripts/capture-landing-scenes.mjs` takes them again when a scene, its zoom or its example changes.
 */
export const LANDING_SCENE_IMAGES: Readonly<Record<LandingSceneId, string>> = { shop: '/landing-scenes/shop.webp', warehouse: '/landing-scenes/warehouse.webp', datacenter: '/landing-scenes/datacenter.webp', cutoff: '/landing-scenes/cutoff.webp', office: '/landing-scenes/office.webp' };
