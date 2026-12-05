import type { DocArticle } from './content';

/** Data sources: @opsorama/core/data, its sources, the scene binding, panel freshness, entity streams, recordings and hooks. */
export const dataSourcesArticle: DocArticle = {
  slug: 'data-sources', title: 'Data sources', category: 'FOUNDATIONS',
  description: 'Connect host data to the scene and its panels: sources with a connection status, the scene binding, panel freshness, entity streams from WebSocket, SSE or a message broker, and recordings for demos and tests.',
  sections: [
    { id: 'sources', title: 'A source is a live value with a status', paragraphs: [
      '@opsorama/core/data holds the latest value of any type together with its connection: connecting until the first value, live, stale or offline. getSnapshot() returns { value, connection, updatedAt, sourceTime, error, revision } and subscribe(listener) works like the scene store, so React useSyncExternalStore and Vue refs read both the same way. Changes in one task produce one notification.',
      'A source starts its work (a timer, a request, a socket) when the first listener subscribes and stops one second after the last one leaves, so nothing runs during server rendering and a React StrictMode remount does not restart it. dispose() ends it for good. After an error the last value stays and the connection becomes stale. Every source takes initial (a value to start with, for example data rendered on the server, so panels do not flash during hydration), staleAfter (milliseconds without a value before live becomes stale) and clock.',
    ], headers: ['Source', 'Use'], rows: [
      ['staticSource(value)', 'Fixtures, snapshots and scenario switches; live at once.'],
      ['pollingSource(load, { interval, offlineAfter? })', 'Calls load(signal) at once and interval milliseconds after each load ends, so loads never overlap. A failure keeps the value and makes it stale; offlineAfter failures in a row (default 3) make it offline. Stopping aborts a pending load.'],
      ['pushSource({ initial?, start? })', 'Values the host publishes with publish(value, { sourceTime }) and setConnection(state, error). start({ publish, setConnection }) runs while the source has listeners, for example to open a WebSocket, and returns its stop function.'],
      ['keyedCollection({ key, load, subscribe?, reduce?, compareRevision? })', 'Entities by ID from a snapshot and a change stream; see Entity streams.'],
      ['combineSources({ a, b })', 'One value from several sources, defined once all have one; its connection is the worst of theirs and its times the oldest.'],
      ['replaySource(recording, { speed?, loop? })', 'Plays a recording with its timing; see Recordings.'],
    ], code: `import { pollingSource, pushSource } from '@opsorama/core/data';

const docks = pollingSource(
  signal => fetch('/api/docks', { signal }).then(response => response.json()),
  { interval: 5000, staleAfter: 15000 }
);

const alerts = pushSource<Alert[]>({
  start: ({ publish, setConnection }) => {
    const socket = new WebSocket('wss://example.com/alerts');
    socket.onopen = () => setConnection('live');
    socket.onmessage = event => publish(JSON.parse(event.data));
    socket.onclose = () => setConnection('stale', new Error('Alert stream closed'));
    return () => socket.close();
  },
});`, language: 'typescript' },
    { id: 'scene', title: 'Bind a source to the scene', paragraphs: [
      'bindScene(source, store, toNodes, { throttle?, onError? }) calls your pure toNodes(value) when the value changes and writes the result with store.apply. Nodes whose data did not change keep their objects, so only changed nodes reach the renderer. Writes are throttled to one per 100 ms by default, leading and trailing, so the latest value always arrives.',
      'The binding removes only node IDs it wrote: static nodes you add stay, a node with the same ID as a static one takes it over, and an ID that another binding of the same store writes is an error, reported to onError. Unbinding stops listening and leaves the nodes in place. Quantities such as carton counts are the bounded count and multiplier your mapper sets; exact totals stay in the value and the panels. Movement is business state turned into routes or controllers, never a stream of frames.',
    ], code: `import { bindScene } from '@opsorama/core/data';

const unbind = bindScene(docks, store, records => records.map(dock => ({
  id: \`dock-\${dock.id}\`, entityId: dock.id, kind: 'asset', asset: 'pallet-rack',
  position: [dock.x, 0, 0], count: Math.min(6, dock.pallets), label: \`\${dock.id} · \${dock.cartons} cartons\`,
})));`, language: 'typescript' },
    { id: 'panels', title: 'Panels and components', paragraphs: [
      'freshnessOf(snapshot, { labels?, formatTime? }) returns the freshness input of the panels: live becomes fresh, connecting unknown, stale and offline stay. Default labels name the time of the data, by sourceTime when the source reports it and by updatedAt otherwise.',
      'In components, useSource(create) creates a source once per mounted component and disposes it after unmount, and useDataset(source, select?, { throttle? }) returns the snapshot or the part select picks, updating only when it changes. React: @opsorama/react/data. Vue: @opsorama/vue/data, where useDataset returns a read-only shallow ref and subscribes when the component mounts. Both render the current value on the server without starting the source.',
    ], code: `import { freshnessOf, pollingSource } from '@opsorama/core/data';
import { useDataset, useSource } from '@opsorama/react/data';
import { DataPanel } from '@opsorama/react/ui';

function DockPanel() {
  const docks = useSource(() => pollingSource(loadDocks, { interval: 5000 }));
  const snapshot = useDataset(docks);
  return <DataPanel title="Docks" freshness={freshnessOf(snapshot)}>
    {snapshot.value?.length ?? 0} docks
  </DataPanel>;
}`, language: 'tsx' },
    { id: 'entities', title: 'Entity streams: WebSocket, SSE and message brokers', paragraphs: [
      'keyedCollection loads a snapshot { entities, revision } and opens the change stream after its revision. Patches carry an eventId, an entityId, a revision and an operation: upsert (a whole entity), remove, or event (a domain event that your reduce(current, event) folds into the entity; returning undefined removes it). Repeated event IDs are dropped, because brokers deliver at least once. compareRevision(a, b) orders revisions per entity, so a late event from another partition cannot overwrite newer state. A snapshot from the stream (onSnapshot) replaces everything, for example after a reconnect without replay. With replay: false the stream opens first and its patches wait until the snapshot has loaded.',
      'Browsers cannot speak the native protocols of Kafka or AMQP, so platforms connect over WebSocket or SSE: directly where the broker offers it (MQTT over WebSocket, NATS, RabbitMQ Web-MQTT and Web-STOMP, Azure Web PubSub, hosted services), otherwise through a thin gateway. The gateway authenticates viewers and filters topics; broker credentials never reach the browser. Reduce very high rates at the gateway; the binding and useDataset throttle what remains.',
    ], code: `import { keyedCollection } from '@opsorama/core/data';

const pallets = keyedCollection<Pallet, PalletEvent>({
  key: pallet => pallet.id,
  load: signal => fetch('/api/pallets', { signal }).then(response => response.json()),
  subscribe: (handlers, afterRevision) => {
    const events = new EventSource(\`/api/pallets/events?after=\${afterRevision}\`);
    events.onmessage = message => handlers.onPatch(JSON.parse(message.data));
    events.onopen = () => handlers.onConnection('live');
    events.onerror = () => handlers.onConnection('stale');
    return () => events.close();
  },
  reduce: (pallet, event) => event.type === 'moved' && pallet ? { ...pallet, place: event.to } : pallet,
  compareRevision: (a, b) => Number(a) - Number(b),
});`, language: 'typescript' },
    { id: 'recordings', title: 'Recordings for demos and tests', paragraphs: [
      'A recording is JSON: { format: "opsorama-recording", version: 1, kind, entries }, where kind is values (plain values) or patches (entity patches after an initial snapshot), and each entry has its offset in milliseconds and a value, a patch, a snapshot or a connection change. validateRecording(input) returns every problem with its JSON Pointer path, and the JSON Schema ships as @opsorama/core/recording.schema.json (served at /schema/recording.schema.json).',
      'replaySource(recording, { speed?, loop?, clock? }) plays a recording through the same path as a live source, including the keyed collection rules (pass key, reduce and compareRevision for patches) and recorded outages, so a demo behaves like the real stream. With clock: sceneClock(renderer) it follows the scene: it stops while the scene is paused and runs faster with its speed. recordSource(source, { maxEntries?, maxDuration? }) captures any live source, a keyed collection as its snapshot and patches; stop() returns the recording. Remove personal or confidential fields before sharing one. Random data generators stay in your code: a seeded generator advanced from onFrame can publish through a push source.',
    ], code: `import { recordSource, replaySource, sceneClock } from '@opsorama/core/data';

// Record five minutes of the real stream once…
const recorder = recordSource(pallets, { maxDuration: 5 * 60_000 });
// … later: const recording = recorder.stop(); save it as JSON.

// Play it back in step with the scene, in a loop.
const demo = replaySource(recording, {
  loop: true, clock: sceneClock(renderer),
  key: pallet => pallet.id, reduce: reducePallet,
});`, language: 'typescript' },
    { id: 'testing', title: 'Testing', paragraphs: [
      '@opsorama/core/data/testing has createFakeClock(start?), whose time moves only with advance(ms) and runs due timers in order, and manualSource(options?), a push source with fail(error, state?) and the running and starts properties for lifecycle checks. Pass the fake clock as clock to sources, bindScene, replaySource and recordSource. Notifications arrive in a microtask, so await a resolved promise before asserting on listeners.',
    ] },
    { id: 'example', title: 'Example', paragraphs: [
      '/examples/data-sources runs a yard fed by a polled mock API and a replayed recording of pallet events in native React, Vue and plain JavaScript, with a switch that simulates an outage of the API. The e-commerce example advances its simulation from the scene frame hook and publishes its nodes and records through push sources, and the datacenter example runs a simulated monitoring feed whose incidents open, escalate and close while its panels and alert pins follow.',
    ] },
  ],
};
