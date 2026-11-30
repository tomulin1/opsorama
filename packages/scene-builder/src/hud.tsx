import type { RefObject } from 'react';
import { NodePreview, useRendererFps, useScene, useSceneZoom } from '@opsorama/react';
import { ZoomControl } from '@opsorama/react/ui';
import { previewNodes, type SceneRenderer } from '@opsorama/three';
import { catalogAssets } from '@opsorama/objects';

/** Zoom buttons, reset and the frame rate of the builder's renderer, in the bottom bar. */
export function BuilderZoom({ rendererRef, defaultZoom }: { rendererRef: RefObject<SceneRenderer | null>; defaultZoom: number }) {
  const zoom = useSceneZoom(), fps = useRendererFps(rendererRef, true);
  return <ZoomControl {...zoom} className="sb-zoom" step={.2} reset onReset={() => zoom.onChange(defaultZoom)} caption="Zoom" fps={fps} labels={{ group: 'Camera zoom' }} />;
}

/** A live 3D copy of the inspected node at the top of the inspector; nothing for a node without geometry. */
export function BuilderNodePreview({ nodeId }: { nodeId: string | null }) {
  const nodes = useScene().nodes;
  if (nodeId === null || previewNodes(nodes, nodeId, 1).length === 0) return null;
  return <figure className="sb-node-preview"><NodePreview nodeId={nodeId} assets={catalogAssets} className="sb-node-preview-canvas" /><figcaption>Live 3D copy · drag to turn</figcaption></figure>;
}
