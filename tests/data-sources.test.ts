import { describe, expect, it, vi } from 'vitest';
import { createSceneStore, type SceneNode } from '@opsorama/core';
import { bindScene, combineSources, freshnessOf, pollingSource, pushSource, SOURCE_GRACE_MS, staticSource, type SourceSnapshot } from '@opsorama/core/data';
import { createFakeClock, manualSource } from '@opsorama/core/data/testing';

/** Lets pending promise callbacks and queued notifications run. */
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
/** A promise the test settles. */
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

describe('pushSource and the shared source lifecycle', () => {
  it('starts connecting, becomes live with the first value and keeps the source time', () => {
    const clock = createFakeClock(1000), source = pushSource<number>({ clock });
    expect(source.getSnapshot()).toMatchObject({ value: undefined, connection: 'connecting', updatedAt: null, sourceTime: null, error: null, revision: 0 });
    clock.advance(500);
    source.publish(7, { sourceTime: 900 });
    expect(source.getSnapshot()).toMatchObject({ value: 7, connection: 'live', updatedAt: 1500, sourceTime: 900, revision: 1 });
    expect(Object.isFrozen(source.getSnapshot())).toBe(true);
  });

  it('starts live with an initial value, for hydration', () => {
    const clock = createFakeClock(42), source = pushSource({ initial: { orders: 3 }, clock });
    expect(source.getSnapshot()).toMatchObject({ value: { orders: 3 }, connection: 'live', updatedAt: 42 });
  });

  it('coalesces changes in one task into one notification', async () => {
    const source = pushSource<number>(), listener = vi.fn();
    source.subscribe(listener);
    source.publish(1); source.publish(2); source.setConnection('stale');
    expect(listener).not.toHaveBeenCalled();
    await flush();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(source.getSnapshot()).toMatchObject({ value: 2, connection: 'stale', revision: 3 });
  });

  it('keeps the last value after an error and clears the error with the next value', () => {
    const source = manualSource<string>();
    source.publish('a');
    source.fail('socket closed');
    expect(source.getSnapshot()).toMatchObject({ value: 'a', connection: 'stale', error: new Error('socket closed') });
    source.fail(new Error('gone'), 'offline');
    expect(source.getSnapshot().connection).toBe('offline');
    source.publish('b');
    expect(source.getSnapshot()).toMatchObject({ value: 'b', connection: 'live', error: null });
  });

  it('starts its work with the first listener and stops it a grace period after the last one leaves', () => {
    const clock = createFakeClock(), source = manualSource<number>({ clock });
    expect(source.running).toBe(false);
    const first = source.subscribe(() => {}), second = source.subscribe(() => {});
    expect([source.running, source.starts]).toEqual([true, 1]);
    first(); second();
    clock.advance(SOURCE_GRACE_MS - 1);
    expect(source.running).toBe(true);
    clock.advance(1);
    expect(source.running).toBe(false);
  });

  it('survives an unsubscribe and resubscribe in the same moment, as in a React StrictMode double mount', () => {
    const clock = createFakeClock(), source = manualSource<number>({ clock });
    source.subscribe(() => {})();
    source.subscribe(() => {});
    clock.advance(SOURCE_GRACE_MS * 3);
    expect([source.running, source.starts]).toEqual([true, 1]);
  });

  it('runs nothing without a listener, as during server rendering', () => {
    const load = vi.fn(async () => 1);
    pollingSource(load, { interval: 1000, clock: createFakeClock() });
    expect(load).not.toHaveBeenCalled();
  });

  it('marks a live source stale after staleAfter without a value', () => {
    const clock = createFakeClock(), source = pushSource<number>({ staleAfter: 5000, clock });
    source.subscribe(() => {});
    source.publish(1);
    clock.advance(4999);
    expect(source.getSnapshot().connection).toBe('live');
    clock.advance(1);
    expect(source.getSnapshot().connection).toBe('stale');
    source.publish(2);
    clock.advance(4000);
    expect(source.getSnapshot().connection).toBe('live');
  });

  it('runs push work while listened to, such as a socket that publishes each message', () => {
    const clock = createFakeClock(), close = vi.fn();
    let send: ((value: number) => void) | undefined;
    const source = pushSource<number>({ clock, start: ({ publish, setConnection }) => { setConnection('connecting'); send = publish; return close; } });
    const stop = source.subscribe(() => {});
    send!(5);
    expect(source.getSnapshot().value).toBe(5);
    stop(); clock.advance(SOURCE_GRACE_MS);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('stops for good on dispose and keeps its last snapshot', () => {
    const source = manualSource<number>();
    source.subscribe(() => {});
    source.publish(3);
    source.dispose();
    expect(source.running).toBe(false);
    expect(source.getSnapshot().value).toBe(3);
    expect(() => source.subscribe(() => {})).toThrow(/disposed/);
  });

  it('rejects invalid input with actionable errors', () => {
    expect(() => pushSource({ staleAfter: -1 })).toThrow(/staleAfter must be a positive number/);
    expect(() => pushSource({ clock: {} as never })).toThrow(/clock must have now/);
    expect(() => pushSource<number>().publish(undefined as never)).toThrow(/publish a value/);
    expect(() => pushSource<number>().setConnection('down' as never)).toThrow(/Unknown connection state: down/);
    expect(() => pushSource<number>().publish(1, { sourceTime: Number.NaN })).toThrow(/sourceTime must be a finite number/);
    expect(() => staticSource(undefined)).toThrow(/needs a value/);
  });
});

describe('staticSource', () => {
  it('is live with its value and has no controls', () => {
    const source = staticSource([1, 2, 3]);
    expect(source.getSnapshot()).toMatchObject({ value: [1, 2, 3], connection: 'live' });
    expect('publish' in source).toBe(false);
  });
});

describe('pollingSource', () => {
  it('loads at once when started, then interval milliseconds after each load ends', async () => {
    const clock = createFakeClock(), load = vi.fn(async () => load.mock.calls.length);
    const source = pollingSource(load, { interval: 1000, clock });
    source.subscribe(() => {});
    await flush();
    expect(load).toHaveBeenCalledTimes(1);
    expect(source.getSnapshot()).toMatchObject({ value: 1, connection: 'live' });
    clock.advance(999); await flush();
    expect(load).toHaveBeenCalledTimes(1);
    clock.advance(1); await flush();
    expect(source.getSnapshot().value).toBe(2);
  });

  it('never overlaps loads: the next one waits until the slow one ends', async () => {
    const clock = createFakeClock(), slow = deferred<number>(), load = vi.fn(() => slow.promise);
    const source = pollingSource(load, { interval: 100, clock });
    source.subscribe(() => {});
    clock.advance(1000); await flush();
    expect(load).toHaveBeenCalledTimes(1);
    slow.resolve(1); await flush();
    expect(source.getSnapshot().value).toBe(1);
  });

  it('keeps the last value when a load fails, goes stale, then offline after offlineAfter failures, and recovers', async () => {
    const clock = createFakeClock();
    let fail = false;
    const source = pollingSource(async () => { if (fail) throw new Error('HTTP 503'); return 'ok'; }, { interval: 1000, offlineAfter: 2, clock });
    source.subscribe(() => {});
    await flush();
    fail = true;
    clock.advance(1000); await flush();
    expect(source.getSnapshot()).toMatchObject({ value: 'ok', connection: 'stale', error: new Error('HTTP 503') });
    clock.advance(1000); await flush();
    expect(source.getSnapshot().connection).toBe('offline');
    fail = false;
    clock.advance(1000); await flush();
    expect(source.getSnapshot()).toMatchObject({ value: 'ok', connection: 'live', error: null });
  });

  it('stays connecting while a load fails before the first value', async () => {
    const source = pollingSource(async () => { throw new Error('refused'); }, { interval: 1000, clock: createFakeClock() });
    source.subscribe(() => {});
    await flush();
    expect(source.getSnapshot()).toMatchObject({ connection: 'connecting', error: new Error('refused') });
  });

  it('aborts a pending load when it stops, ignores its result, and loads at once when a listener returns', async () => {
    const clock = createFakeClock(), signals: AbortSignal[] = [], pending = deferred<number>();
    let calls = 0;
    const source = pollingSource(signal => { signals.push(signal); calls++; return calls === 1 ? pending.promise : Promise.resolve(calls); }, { interval: 60_000, clock });
    source.subscribe(() => {})();
    clock.advance(SOURCE_GRACE_MS);
    expect(signals[0].aborted).toBe(true);
    pending.resolve(99); await flush();
    expect(source.getSnapshot().value).toBeUndefined();
    source.subscribe(() => {});
    await flush();
    expect(source.getSnapshot().value).toBe(2);
  });

  it('reads the source time from the value', async () => {
    const source = pollingSource(async () => ({ at: 1234 }), { interval: 1000, sourceTime: value => value.at, clock: createFakeClock() });
    source.subscribe(() => {});
    await flush();
    expect(source.getSnapshot().sourceTime).toBe(1234);
  });

  it('rejects invalid options', () => {
    expect(() => pollingSource(async () => 1, { interval: 0 })).toThrow(/interval must be a positive number/);
    expect(() => pollingSource(async () => 1, { interval: 10, offlineAfter: 0 })).toThrow(/offlineAfter must be a positive integer/);
    expect(() => pollingSource(null as never, { interval: 10 })).toThrow(/needs a load/);
  });
});

describe('combineSources', () => {
  it('has a value once every member has one, the worst connection and the oldest times', async () => {
    const clock = createFakeClock(100), orders = pushSource<number>({ clock }), docks = pushSource<string>({ clock });
    const combined = combineSources({ orders, docks });
    const listener = vi.fn(); combined.subscribe(listener);
    orders.publish(4, { sourceTime: 50 });
    await flush();
    expect(combined.getSnapshot()).toMatchObject({ value: undefined, connection: 'connecting' });
    clock.advance(100);
    docks.publish('D1', { sourceTime: 80 });
    await flush();
    expect(combined.getSnapshot()).toMatchObject({ value: { orders: 4, docks: 'D1' }, connection: 'live', updatedAt: 100, sourceTime: 50 });
    docks.setConnection('offline', new Error('down'));
    await flush();
    expect(combined.getSnapshot()).toMatchObject({ value: { orders: 4, docks: 'D1' }, connection: 'offline', error: new Error('down') });
  });

  it('listens to its members only while it has listeners, and does not dispose them', () => {
    const clock = createFakeClock(), member = manualSource<number>({ clock });
    const combined = combineSources({ member }, { clock });
    expect(member.running).toBe(false);
    const stop = combined.subscribe(() => {});
    expect(member.running).toBe(true);
    stop(); clock.advance(SOURCE_GRACE_MS * 2);
    expect(member.running).toBe(false);
    combined.dispose();
    expect(() => member.subscribe(() => {})).not.toThrow();
  });
});

describe('freshnessOf', () => {
  const snapshot = (patch: Partial<SourceSnapshot<unknown>>): SourceSnapshot<unknown> => ({ value: 1, connection: 'live', updatedAt: 2000, sourceTime: null, error: null, revision: 1, ...patch });
  const formatTime = (time: number) => `t${time}`;
  it('maps connections to panel states and names the time of the data', () => {
    expect(freshnessOf(snapshot({}), { formatTime })).toEqual({ state: 'fresh', label: 'Live · t2000' });
    expect(freshnessOf(snapshot({ sourceTime: 1500 }), { formatTime })).toEqual({ state: 'fresh', label: 'Live · t1500' });
    expect(freshnessOf(snapshot({ connection: 'stale' }), { formatTime })).toEqual({ state: 'stale', label: 'Stale · last data t2000' });
    expect(freshnessOf(snapshot({ connection: 'offline', updatedAt: null }), { formatTime })).toEqual({ state: 'offline', label: 'Offline' });
    expect(freshnessOf(snapshot({ connection: 'connecting', updatedAt: null }))).toEqual({ state: 'unknown', label: 'Connecting…' });
  });
  it('takes labels per state, as text or a function', () => {
    expect(freshnessOf(snapshot({}), { labels: { live: 'Simulated feed' } })).toEqual({ state: 'fresh', label: 'Simulated feed' });
    expect(freshnessOf(snapshot({ connection: 'stale' }), { labels: { stale: s => `behind since ${s.updatedAt}` } }).label).toBe('behind since 2000');
    expect(() => freshnessOf(null as never)).toThrow(/source snapshot/);
  });
});

describe('bindScene', () => {
  const ground: SceneNode = { id: 'floor', kind: 'ground', size: [20, 12] };
  const parcels = (count: number, x = 0): SceneNode[] => Array.from({ length: count }, (_, i) => ({ id: `parcel-${i}`, kind: 'asset', asset: 'parcel', position: [x + i, 0, 0] }));

  it('writes the mapped nodes at once and keeps static nodes', () => {
    const store = createSceneStore({ schemaVersion: 1, nodes: [ground] }), source = pushSource<number>({ initial: 2 });
    bindScene(source, store, count => parcels(count), { clock: createFakeClock() });
    expect(store.getSnapshot().nodes.map(node => node.id)).toEqual(['floor', 'parcel-0', 'parcel-1']);
  });

  it('throttles writes leading and trailing, so the latest value always arrives', async () => {
    const clock = createFakeClock(), store = createSceneStore({ schemaVersion: 1, nodes: [ground] }), source = pushSource<number>({ clock });
    const commits = vi.fn(); store.subscribe(commits);
    bindScene(source, store, count => parcels(count), { throttle: 100, clock });
    source.publish(1); await flush();
    expect(commits).toHaveBeenCalledTimes(1);
    clock.advance(30); source.publish(2); await flush();
    clock.advance(30); source.publish(3); await flush();
    expect(commits).toHaveBeenCalledTimes(1);
    clock.advance(40);
    expect(commits).toHaveBeenCalledTimes(2);
    expect(store.getSnapshot().nodes.filter(node => node.id.startsWith('parcel'))).toHaveLength(3);
  });

  it('removes only the nodes it wrote, and keeps unchanged node objects', async () => {
    const store = createSceneStore({ schemaVersion: 1, nodes: [ground] }), source = pushSource<number>({ initial: 3 });
    bindScene(source, store, count => parcels(count), { throttle: 0 });
    const first = store.getSnapshot().nodes.find(node => node.id === 'parcel-0');
    source.publish(1); await flush();
    expect(store.getSnapshot().nodes.map(node => node.id)).toEqual(['floor', 'parcel-0']);
    expect(store.getSnapshot().nodes[1]).toBe(first);
  });

  it('takes over a static node with the same ID, and rejects an ID another binding writes', async () => {
    const store = createSceneStore({ schemaVersion: 1, nodes: [ground, ...parcels(1, 9)] }), errors: Error[] = [];
    bindScene(pushSource<number>({ initial: 1 }), store, count => parcels(count), { throttle: 0 });
    expect(store.getSnapshot().nodes.find(node => node.id === 'parcel-0')!.position).toEqual([0, 0, 0]);
    bindScene(pushSource<number>({ initial: 1 }), store, count => parcels(count, 5), { throttle: 0, onError: error => errors.push(error) });
    expect(errors[0].message).toMatch(/parcel-0 is written by another binding/);
  });

  it('reports mapper and store errors to onError', async () => {
    const store = createSceneStore(), source = pushSource<number>({ initial: 1 }), errors: Error[] = [];
    bindScene(source, store, () => { throw new Error('bad record'); }, { throttle: 0, onError: error => errors.push(error) });
    source.publish(2); await flush();
    bindScene(staticSource(1), store, () => [{ id: 'x', kind: 'asset', asset: 'parcel', position: [0, Number.NaN, 0] }], { onError: error => errors.push(error) });
    expect(errors.map(error => error.message)).toEqual(['bad record', 'bad record', 'Invalid transform for x.']);
  });

  it('unbinds without removing nodes, stops listening and frees its IDs', async () => {
    const store = createSceneStore(), source = manualSource<number>({ initial: 1 }), clock = createFakeClock();
    const unbind = bindScene(source, store, count => parcels(count), { throttle: 0, clock });
    expect(source.running).toBe(true);
    unbind();
    source.publish(3); await flush();
    expect(store.getSnapshot().nodes).toHaveLength(1);
    expect(() => bindScene(staticSource(1), store, count => parcels(count))).not.toThrow();
  });

  it('rejects invalid arguments', () => {
    const store = createSceneStore();
    expect(() => bindScene({} as never, store, () => [])).toThrow(/must be a source/);
    expect(() => bindScene(staticSource(1), {} as never, () => [])).toThrow(/scene store/);
    expect(() => bindScene(staticSource(1), store, () => [], { throttle: -1 })).toThrow(/throttle must be/);
  });
});

describe('createFakeClock', () => {
  it('runs due timers in order, including timers they set', () => {
    const clock = createFakeClock(), order: string[] = [];
    clock.setTimeout(() => { order.push('a'); clock.setTimeout(() => order.push('c'), 5); }, 10);
    clock.setTimeout(() => order.push('b'), 12);
    const cancelled = clock.setTimeout(() => order.push('x'), 1); clock.clearTimeout(cancelled);
    clock.advance(20);
    expect(order).toEqual(['a', 'b', 'c']);
    expect([clock.now(), clock.pending]).toEqual([20, 0]);
  });
});
