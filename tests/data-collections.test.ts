import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { Ajv } from 'ajv';
import { keyedCollection, recordSource, replaySource, sceneClock, validateRecording, type CollectionHandlers, type EntityPatch, type EntitySnapshot, type Recording } from '@opsorama/core/data';
import { createFakeClock, manualSource } from '@opsorama/core/data/testing';
import { generateRecordingSchema, RECORDING_SCHEMA_OUTPUTS } from '../scripts/build-scene-schema.mjs';

const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

interface Pallet { id: string; place: string; cartons: number }
type PalletEvent = { type: 'moved'; to: string } | { type: 'picked'; cartons: number };
const pallets = (...entities: Pallet[]): EntitySnapshot<Pallet> => ({ entities, revision: '10' });
const patch = (eventId: string, entityId: string, revision: string, rest: Partial<EntityPatch<Pallet, PalletEvent>>): EntityPatch<Pallet, PalletEvent> => ({ eventId, entityId, revision, operation: 'upsert', ...rest });
const reduce = (current: Pallet | undefined, event: PalletEvent): Pallet | undefined => {
  if (!current) return undefined;
  if (event.type === 'moved') return { ...current, place: event.to };
  const cartons = current.cartons - event.cartons;
  return cartons > 0 ? { ...current, cartons } : undefined;
};

/** A collection whose stream the test drives through the returned handlers. */
function harness(options: { replay?: boolean; snapshot?: EntitySnapshot<Pallet>; compare?: boolean } = {}) {
  const clock = createFakeClock(), opened: (string | null)[] = [], closed = vi.fn();
  let handlers: CollectionHandlers<Pallet, PalletEvent> | undefined;
  const load = vi.fn(async () => options.snapshot ?? pallets({ id: 'P1', place: 'R01', cartons: 9 }, { id: 'P2', place: 'R02', cartons: 4 }));
  const collection = keyedCollection<Pallet, PalletEvent>({
    key: pallet => pallet.id, load, reduce, clock, replay: options.replay,
    ...(options.compare ? { compareRevision: (a: string, b: string) => Number(a) - Number(b) } : {}),
    subscribe: (next, afterRevision) => { handlers = next; opened.push(afterRevision); return closed; },
  });
  return { collection, clock, load, opened, closed, send: () => handlers! };
}

describe('keyedCollection', () => {
  it('loads the snapshot, then opens the stream after its revision', async () => {
    const { collection, opened, load } = harness();
    collection.subscribe(() => {});
    await flush();
    expect(load).toHaveBeenCalledTimes(1);
    expect(opened).toEqual(['10']);
    expect([...collection.getSnapshot().value!.keys()]).toEqual(['P1', 'P2']);
    expect(collection.getSnapshot().connection).toBe('live');
  });

  it('applies upserts, removals and domain events folded by reduce', async () => {
    const { collection, send } = harness();
    collection.subscribe(() => {});
    await flush();
    send().onPatch(patch('e1', 'P1', '11', { operation: 'event', event: { type: 'moved', to: 'F1' } }));
    send().onPatch(patch('e2', 'P2', '12', { operation: 'event', event: { type: 'picked', cartons: 4 } }));
    send().onPatch(patch('e3', 'P3', '13', { value: { id: 'P3', place: 'D1', cartons: 6 } }));
    send().onPatch(patch('e4', 'P3', '14', { operation: 'remove' }));
    await flush();
    expect(Object.fromEntries(collection.getSnapshot().value!)).toEqual({ P1: { id: 'P1', place: 'F1', cartons: 9 } });
  });

  it('produces one new map for patches in one task and keeps unchanged entities', async () => {
    const { collection, send } = harness(), listener = vi.fn();
    collection.subscribe(listener);
    await flush();
    const before = collection.getSnapshot(), p2 = before.value!.get('P2');
    listener.mockClear();
    send().onPatch(patch('e1', 'P1', '11', { value: { id: 'P1', place: 'R05', cartons: 9 } }));
    send().onPatch(patch('e2', 'P1', '12', { value: { id: 'P1', place: 'R06', cartons: 9 } }));
    await flush();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(collection.getSnapshot().revision).toBe(before.revision + 1);
    expect(collection.getSnapshot().value!.get('P2')).toBe(p2);
  });

  it('drops repeated event IDs, as at-least-once delivery repeats them', async () => {
    const { collection, send } = harness();
    collection.subscribe(() => {});
    await flush();
    const picked = patch('e1', 'P1', '11', { operation: 'event', event: { type: 'picked', cartons: 2 } });
    send().onPatch(picked); send().onPatch(picked);
    await flush();
    expect(collection.getSnapshot().value!.get('P1')!.cartons).toBe(7);
  });

  it('orders revisions per entity with compareRevision, so a late event from another partition is dropped', async () => {
    const { collection, send } = harness({ compare: true });
    collection.subscribe(() => {});
    await flush();
    send().onPatch(patch('e2', 'P1', '15', { value: { id: 'P1', place: 'D3', cartons: 9 } }));
    send().onPatch(patch('e1', 'P1', '12', { value: { id: 'P1', place: 'R09', cartons: 9 } }));
    // Another entity's older revision is still newer for that entity.
    send().onPatch(patch('e3', 'P2', '11', { value: { id: 'P2', place: 'F2', cartons: 4 } }));
    await flush();
    expect(collection.getSnapshot().value!.get('P1')!.place).toBe('D3');
    expect(collection.getSnapshot().value!.get('P2')!.place).toBe('F2');
  });

  it('replaces everything on a resynchronizing snapshot', async () => {
    const { collection, send } = harness();
    collection.subscribe(() => {});
    await flush();
    const p1 = collection.getSnapshot().value!.get('P1');
    send().onSnapshot(pallets({ id: 'P1', place: 'R01', cartons: 9 }, { id: 'P7', place: 'R07', cartons: 1 }));
    await flush();
    expect([...collection.getSnapshot().value!.keys()]).toEqual(['P1', 'P7']);
    expect(collection.getSnapshot().value!.get('P1')).toBe(p1);
  });

  it('without replay opens the stream first, buffers its patches during the load and applies them after it', async () => {
    let resolve!: (snapshot: EntitySnapshot<Pallet>) => void;
    const opened: (string | null)[] = [];
    let handlers!: CollectionHandlers<Pallet>;
    const collection = keyedCollection<Pallet>({
      key: pallet => pallet.id, replay: false, clock: createFakeClock(),
      load: () => new Promise(done => { resolve = done; }),
      subscribe: (next, after) => { handlers = next; opened.push(after); return () => {}; },
    });
    collection.subscribe(() => {});
    expect(opened).toEqual([null]);
    handlers.onPatch(patch('e1', 'P1', '11', { value: { id: 'P1', place: 'D2', cartons: 9 } }));
    await flush();
    expect(collection.getSnapshot().value).toBeUndefined();
    resolve(pallets({ id: 'P1', place: 'R01', cartons: 9 }));
    await flush();
    expect(collection.getSnapshot().value!.get('P1')!.place).toBe('D2');
  });

  it('reports stream connection and errors, keeps entities, and retries a failed load', async () => {
    const clock = createFakeClock();
    let fail = true;
    const collection = keyedCollection<Pallet>({ key: pallet => pallet.id, clock, retry: 1000, load: async () => { if (fail) throw new Error('HTTP 502'); return pallets({ id: 'P1', place: 'R01', cartons: 9 }); } });
    collection.subscribe(() => {});
    await flush();
    expect(collection.getSnapshot()).toMatchObject({ connection: 'connecting', error: new Error('HTTP 502') });
    fail = false;
    clock.advance(1000); await flush();
    expect(collection.getSnapshot()).toMatchObject({ connection: 'live', error: null });
    expect(collection.getSnapshot().value!.size).toBe(1);
  });

  it('closes the stream when it stops and loads the snapshot again when it starts again', async () => {
    const { collection, clock, closed, load } = harness();
    collection.subscribe(() => {})();
    await flush();
    clock.advance(1000);
    expect(closed).toHaveBeenCalledTimes(1);
    collection.subscribe(() => {});
    await flush();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('rejects an event without reduce and invalid options', async () => {
    const errors: string[] = [];
    let handlers!: CollectionHandlers<Pallet>;
    const collection = keyedCollection<Pallet>({ key: pallet => pallet.id, clock: createFakeClock(), load: async () => pallets(), subscribe: next => { handlers = next; return () => {}; } });
    collection.subscribe(() => { const error = collection.getSnapshot().error; if (error) errors.push(error.message); });
    await flush();
    handlers.onPatch(patch('e1', 'P1', '11', { operation: 'event', event: {} as never }));
    await flush();
    expect(errors[0]).toMatch(/needs a reduce option/);
    expect(() => keyedCollection({ key: 'id' as never, load: async () => pallets() })).toThrow(/key must be a function/);
    expect(() => keyedCollection<Pallet>({ key: pallet => pallet.id, load: async () => pallets(), dedupeWindow: 0 })).toThrow(/dedupeWindow/);
  });
});

const valuesRecording: Recording = {
  format: 'opsorama-recording', version: 1, kind: 'values',
  entries: [{ at: 0, value: 1 }, { at: 1000, value: 2, sourceTime: 5000 }, { at: 1500, connection: 'stale', error: 'socket closed' }, { at: 2000, value: 3 }],
};

describe('validateRecording and the recording schema', () => {
  it('accepts a valid recording and names each problem with its path', () => {
    expect(validateRecording(valuesRecording)).toEqual([]);
    const problems = validateRecording({ format: 'x', version: 2, kind: 'patches', entries: [{ at: 5, value: 1 }, { at: 1, patch: { eventId: 'e' } }, { at: 2, connection: 'down' }] });
    expect(problems.map(problem => problem.path)).toEqual(['/format', '/version', '/initial', '/entries/0/value', '/entries/1/at', '/entries/1/patch', '/entries/2/at', '/entries/2/connection']);
    expect(validateRecording(null)[0].message).toMatch(/must be an object/);
  });

  it('ships a JSON Schema generated from the types that accepts valid recordings', () => {
    const generated = generateRecordingSchema();
    for (const output of RECORDING_SCHEMA_OUTPUTS) expect(readFileSync(output, 'utf8').replace(/\r\n/g, '\n') === generated, `${output} is out of date: run pnpm schema:generate`).toBe(true);
    const validate = new Ajv({ strict: false }).compile(JSON.parse(generated));
    expect(validate(valuesRecording)).toBe(true);
    expect(validate({ ...valuesRecording, kind: 'other' })).toBe(false);
  });
});

describe('replaySource', () => {
  it('plays values with their timing and recorded outages, and only while listened to', async () => {
    const clock = createFakeClock(), source = replaySource<number>(valuesRecording, { clock });
    expect(source.getSnapshot().value).toBeUndefined();
    source.subscribe(() => {});
    expect(source.getSnapshot().value).toBe(1);
    clock.advance(1000);
    expect(source.getSnapshot()).toMatchObject({ value: 2, sourceTime: 5000, connection: 'live' });
    clock.advance(500);
    expect(source.getSnapshot()).toMatchObject({ value: 2, connection: 'stale', error: new Error('socket closed') });
    clock.advance(500);
    expect(source.getSnapshot()).toMatchObject({ value: 3, connection: 'live', error: null });
  });

  it('plays faster with speed and starts over with loop', () => {
    const clock = createFakeClock(), source = replaySource<number>(valuesRecording, { clock, speed: 2, loop: true });
    source.subscribe(() => {});
    clock.advance(1000);
    expect(source.getSnapshot().value).toBe(3);
    clock.advance(1);
    expect(source.getSnapshot().value).toBe(1);
  });

  it('plays a patches recording through the keyed collection rules, and resynchronizes when it loops', async () => {
    const recording: Recording = {
      format: 'opsorama-recording', version: 1, kind: 'patches', initial: pallets({ id: 'P1', place: 'R01', cartons: 9 }),
      entries: [
        { at: 100, patch: patch('e1', 'P1', '11', { operation: 'event', event: { type: 'moved', to: 'F1' } }) },
        { at: 200, patch: patch('e1', 'P1', '11', { operation: 'event', event: { type: 'moved', to: 'X' } }) },
        { at: 300, patch: patch('e2', 'P2', '12', { value: { id: 'P2', place: 'D1', cartons: 3 } }) },
      ],
    };
    const clock = createFakeClock();
    const source = replaySource<ReadonlyMap<string, Pallet>>(recording, { clock, loop: true, key: entity => (entity as Pallet).id, reduce: (current, event) => reduce(current as Pallet, event as PalletEvent) });
    source.subscribe(() => {});
    await flush();
    clock.advance(300); await flush();
    expect(Object.fromEntries(source.getSnapshot().value!)).toEqual({ P1: { id: 'P1', place: 'F1', cartons: 9 }, P2: { id: 'P2', place: 'D1', cartons: 3 } });
    clock.advance(100); await flush();
    expect([...source.getSnapshot().value!.keys()]).toEqual(['P1']);
    expect(() => replaySource(recording)).toThrow(/needs a key option/);
  });

  it('rejects invalid recordings and options', () => {
    expect(() => replaySource({ ...valuesRecording, entries: [{ at: -1, value: 1 }] })).toThrow(/invalid recording at \/entries\/0\/at/);
    expect(() => replaySource(valuesRecording, { speed: 0 })).toThrow(/speed must be a positive number/);
  });

  it('follows the scene clock: paused frames stop playback, speed speeds it up', () => {
    let listener: ((frame: { delta: number }) => void) | undefined;
    const clock = sceneClock({ onFrame: next => { listener = next; return () => { listener = undefined; }; } });
    const source = replaySource<number>(valuesRecording, { clock });
    source.subscribe(() => {});
    listener!({ delta: .5 }); listener!({ delta: 0 }); listener!({ delta: 0 });
    expect(source.getSnapshot().value).toBe(1);
    listener!({ delta: .5 });
    expect(source.getSnapshot().value).toBe(2);
    clock.dispose();
    expect(listener).toBeUndefined();
  });
});

describe('recordSource', () => {
  it('records values with their timing and connection changes, and a replay reproduces them', async () => {
    const clock = createFakeClock(), source = manualSource<{ orders: number }>({ clock });
    const recorder = recordSource(source, { clock });
    source.publish({ orders: 1 }, { sourceTime: 900 }); await flush();
    clock.advance(250); source.fail('timeout'); await flush();
    clock.advance(250); source.publish({ orders: 2 }); await flush();
    const recording = recorder.stop();
    expect(recording).toMatchObject({ kind: 'values', entries: [
      { at: 0, connection: 'connecting' }, { at: 0, value: { orders: 1 }, sourceTime: 900 }, { at: 0, connection: 'live' }, { at: 250, connection: 'stale', error: 'timeout' }, { at: 500, value: { orders: 2 } }, { at: 500, connection: 'live' },
    ] });
    expect(validateRecording(recording)).toEqual([]);
    expect(source.running).toBe(true);
    clock.advance(1000);
    expect(source.running).toBe(false);
    const replayClock = createFakeClock(), replay = replaySource<{ orders: number }>(recording, { clock: replayClock });
    replay.subscribe(() => {});
    replayClock.advance(250);
    expect(replay.getSnapshot()).toMatchObject({ value: { orders: 1 }, connection: 'stale' });
  });

  it('records a keyed collection as its first snapshot and its patches', async () => {
    const { collection, send, clock } = harness();
    const recorder = recordSource(collection, { clock });
    await flush();
    clock.advance(40);
    send().onPatch(patch('e1', 'P1', '11', { operation: 'event', event: { type: 'moved', to: 'F1' }, sourceTime: 7 }));
    await flush();
    const recording = recorder.stop();
    expect(recording.kind).toBe('patches');
    expect(recording.initial!.entities).toHaveLength(2);
    expect(recording.entries.find(entry => entry.patch)).toMatchObject({ at: 40, patch: { eventId: 'e1' }, sourceTime: 7 });
    expect(validateRecording(recording)).toEqual([]);
  });

  it('stops collecting at maxEntries', async () => {
    const clock = createFakeClock(), source = manualSource<number>({ clock }), recorder = recordSource(source, { clock, maxEntries: 2 });
    for (let i = 0; i < 5; i++) { source.publish(i); await flush(); }
    expect(recorder.stop().entries).toHaveLength(2);
    expect(() => recordSource(source, { maxEntries: 0 })).toThrow(/maxEntries/);
  });
});
