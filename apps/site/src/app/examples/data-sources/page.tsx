import { SiteHeader } from '@/components/toolkit/SiteHeader';
import { DataSourcesExample } from '@/features/docs/DataSourcesExample';
import { exampleMetadata } from '@/features/examples/catalog';
import './data-sources.css';

export const metadata = exampleMetadata('/examples/data-sources');
export default function DataSourcesPage() {
  return <main className="adapter-page"><SiteHeader /><div><span className="docs-eyebrow">DATA</span><h1>Live data sources</h1><p>Connect host data to a scene and its panels with <code>@opsorama/core/data</code>. A source holds the latest value with its connection status, starts when something listens and keeps its last value after an error. Here a mock yard API is polled every two seconds and a recorded stream of pallet events is replayed in a loop; <code>bindScene</code> keeps the scene in step and the panels show how fresh each source is. Switch on the outage to see the docks go stale, then offline, while the scene keeps the last known trucks.</p><DataSourcesExample /></div></main>;
}
