import type { ConnectionState, SourceSnapshot } from './source';

/** The panel `freshness` input of `@opsorama/ui` (DataPanel and the other panels). */
export interface PanelFreshness { label: string; state: 'fresh' | 'stale' | 'offline' | 'unknown' }
/** A label per connection state: text, or a function of the snapshot. */
export type FreshnessLabels = Partial<Record<ConnectionState, string | ((snapshot: SourceSnapshot<unknown>) => string)>>;
/** Options of `freshnessOf`. */
export interface FreshnessOptions {
  labels?: FreshnessLabels;
  /** Formats the time of the data for the default labels. Default: the locale time of day (`toLocaleTimeString`). */
  formatTime?: (time: number) => string;
}

const STATES: Readonly<Record<ConnectionState, PanelFreshness['state']>> = { live: 'fresh', connecting: 'unknown', stale: 'stale', offline: 'offline' };

/**
 * The panel `freshness` input for a source snapshot: `live` → `fresh`, `connecting` → `unknown`, `stale` and `offline`
 * as they are. Default labels name the time of the data, by `sourceTime` when the source reports it and by `updatedAt`
 * otherwise: "Live · 14:02:10", "Stale · last data 14:02:10", "Offline · last data 14:02:10", "Connecting…".
 */
export function freshnessOf(snapshot: SourceSnapshot<unknown>, options: FreshnessOptions = {}): PanelFreshness {
  if (!snapshot || typeof snapshot !== 'object' || !(snapshot.connection in STATES)) throw new Error('freshnessOf takes a source snapshot, for example source.getSnapshot().');
  const { labels = {}, formatTime = (time: number) => new Date(time).toLocaleTimeString() } = options;
  const time = snapshot.sourceTime ?? snapshot.updatedAt, at = time === null ? null : formatTime(time);
  const custom = labels[snapshot.connection];
  const label = typeof custom === 'function' ? custom(snapshot)
    : custom !== undefined ? custom
    : snapshot.connection === 'live' ? (at ? `Live · ${at}` : 'Live')
    : snapshot.connection === 'connecting' ? 'Connecting…'
    : `${snapshot.connection === 'stale' ? 'Stale' : 'Offline'}${at ? ` · last data ${at}` : ''}`;
  return { label, state: STATES[snapshot.connection] };
}
