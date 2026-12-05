/**
 * `@opsorama/core/data`: sources (a live value with a connection status), panel freshness and the scene binding. The
 * core root stays scene-only; this subpath holds everything with timers, requests and sockets.
 */
export { CONNECTION_STATES, SOURCE_GRACE_MS, systemClock, type ConnectionState, type DataClock, type DataSource, type SourceOptions, type SourceSnapshot } from './source';
export { combineSources, pollingSource, pushSource, staticSource, type CombinedValue, type PollingOptions, type PushOptions, type PushSource } from './sources';
export { freshnessOf, type FreshnessLabels, type FreshnessOptions, type PanelFreshness } from './freshness';
export { bindScene, type BindSceneOptions } from './bind-scene';
export { keyedCollection, type CollectionChange, type CollectionHandlers, type CollectionOptions, type EntityPatch, type EntitySnapshot, type KeyedCollection } from './collection';
export { recordSource, replaySource, sceneClock, validateRecording, type FrameSource, type Recorder, type RecordOptions, type Recording, type RecordingEntry, type RecordingProblem, type ReplayOptions, type SceneDataClock } from './recording';
