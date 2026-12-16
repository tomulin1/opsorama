import { createSceneRenderer, type SceneRenderer } from '@opsorama/three';
import { exampleAssets } from './appearance';
import { freshnessOf } from '@opsorama/core/data';
import { dataPanel, type PanelNode } from '@opsorama/ui';
import { mountPanel, type DOMContent } from '@opsorama/ui/dom';
import { createDataSourcesSession, dockSummary, palletSummary } from './data-sources-data';

/** Plain JavaScript: the renderer, two panels from the DOM panel builder, and subscriptions to both sources. */
export function mountDataSourcesJavaScript(container: HTMLElement, failing: () => boolean, ready: (renderer: SceneRenderer) => void) {
  const doc = container.ownerDocument, session = createDataSourcesSession(failing);
  const scene = doc.createElement('div'); scene.style.height = '380px'; scene.style.position = 'relative';
  const panels = doc.createElement('div'); panels.className = 'data-sources-panels';
  container.append(scene, panels);
  const renderer = createSceneRenderer(scene, session.store, { assets: exampleAssets }); ready(renderer);
  const list = (lines: string[]) => { const element = doc.createElement('ul'); for (const line of lines) { const item = doc.createElement('li'); item.textContent = line; element.append(item); } return element; };
  const docksPanel = (): PanelNode<DOMContent> => { const snapshot = session.docks.getSnapshot(); return dataPanel<DOMContent>({ title: 'Docks · polled every 2 s', label: 'Docks', density: 'compact', freshness: freshnessOf(snapshot), children: list(dockSummary(snapshot.value)) }); };
  const palletsPanel = (): PanelNode<DOMContent> => { const snapshot = session.pallets.getSnapshot(); return dataPanel<DOMContent>({ title: 'Pallets · recorded event stream', label: 'Pallets', density: 'compact', freshness: freshnessOf(snapshot, { labels: { live: 'Replaying a recording' } }), children: list(palletSummary(snapshot.value)) }); };
  const docksView = mountPanel(panels, docksPanel()), palletsView = mountPanel(panels, palletsPanel());
  const stops = [session.docks.subscribe(() => docksView.update(docksPanel())), session.pallets.subscribe(() => palletsView.update(palletsPanel()))];
  return { store: session.store, dispose: () => { stops.forEach(stop => stop()); docksView.dispose(); palletsView.dispose(); renderer.dispose(); session.dispose(); scene.remove(); panels.remove(); } };
}
