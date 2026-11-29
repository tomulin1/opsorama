/**
 * `@opsorama/core/data/testing`: a fake clock and a manually driven source for tests of code that uses sources, without
 * real time, timers or network.
 */
import { pushSource, type PushSource } from './sources';
import type { ConnectionState, DataClock, SourceOptions } from './source';

/** A clock whose time moves only when `advance` is called. */
export interface FakeClock extends DataClock {
  /** Moves time forward by `ms` and runs the timers that become due, in order, including timers they set. */
  advance(ms: number): void;
  /** Timers waiting to run. */
  readonly pending: number;
}

/** Creates a fake clock starting at `start` milliseconds (default 0). */
export function createFakeClock(start = 0): FakeClock {
  if (!Number.isFinite(start)) throw new Error(`createFakeClock: start must be a finite number of milliseconds; got ${String(start)}.`);
  let now = start, next = 1;
  const timers = new Map<number, { at: number; order: number; callback: () => void }>();
  return {
    now: () => now,
    setTimeout(callback, ms) {
      if (typeof callback !== 'function') throw new Error('setTimeout needs a callback.');
      const id = next++; timers.set(id, { at: now + Math.max(0, Number(ms) || 0), order: id, callback }); return id;
    },
    clearTimeout(handle) { timers.delete(handle as number); },
    advance(ms) {
      if (!Number.isFinite(ms) || ms < 0) throw new Error(`advance takes a non-negative number of milliseconds; got ${String(ms)}.`);
      const end = now + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, timer]) => timer.at <= end).sort(([, a], [, b]) => a.at - b.at || a.order - b.order)[0];
        if (!due) break;
        timers.delete(due[0]); now = Math.max(now, due[1].at); due[1].callback();
      }
      now = end;
    },
    get pending() { return timers.size; },
  };
}

/** A source driven by the test: publish values, fail, set the connection, and see whether it runs. */
export interface ManualSource<T> extends PushSource<T> {
  /** Records an error and makes the source `stale` (or the given state), keeping its value. */
  fail(error: Error | string, state?: Exclude<ConnectionState, 'live'>): void;
  /** Whether the source's work runs: true from its first listener until the grace period after its last one. */
  readonly running: boolean;
  /** How many times the source started. */
  readonly starts: number;
}

/** Creates a manually driven source with the lifecycle of every source. */
export function manualSource<T>(options: SourceOptions<T> = {}): ManualSource<T> {
  let running = false, starts = 0;
  const source = pushSource<T>({ ...options, start: () => { running = true; starts++; return () => { running = false; }; } });
  const fail = (error: Error | string, state: Exclude<ConnectionState, 'live'> = 'stale') => { source.setConnection(state, error instanceof Error ? error : new Error(error)); };
  // defineProperties keeps the getters live; Object.assign would copy their current values.
  return Object.defineProperties(source, {
    fail: { value: fail, enumerable: true },
    running: { get: () => running, enumerable: true },
    starts: { get: () => starts, enumerable: true },
  }) as ManualSource<T>;
}
