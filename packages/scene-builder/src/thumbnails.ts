import * as THREE from 'three';
import { catalogAssets } from '@opsorama/objects';
import { disposeObject } from '@opsorama/three';

const WIDTH = 480, HEIGHT = 340;
const cache: Record<string, string> = {};

/**
 * Renders catalog thumbnails (PNG data URLs) one after another in one temporary WebGL context and caches them for the page;
 * no card keeps a renderer. Each model is built from a bare asset node, fitted from the front-right, and disposed.
 */
export async function renderThumbnails(assets: readonly string[], onImage: (asset: string, image: string) => void, signal: AbortSignal): Promise<void> {
  for (const asset of assets) if (cache[asset]) onImage(asset, cache[asset]);
  const missing = assets.filter(asset => !cache[asset] && catalogAssets[asset]);
  if (!missing.length || signal.aborted) return;
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(WIDTH, HEIGHT); renderer.setPixelRatio(1);
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.15;
  const scene = new THREE.Scene(); scene.background = new THREE.Color('#edf2f8');
  scene.add(new THREE.HemisphereLight('#ffffff', '#9aaecb', 2.8));
  const light = new THREE.DirectionalLight('#ffffff', 3); light.position.set(-4, 8, 6); scene.add(light);
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, .01, 200);
  try {
    for (const asset of missing) {
      if (signal.aborted) break;
      let model: THREE.Object3D;
      try { model = catalogAssets[asset]({ id: `${asset}-thumbnail`, kind: 'asset', asset }); } catch { continue; }
      scene.add(model);
      try {
        const bounds = new THREE.Box3().setFromObject(model), center = bounds.getCenter(new THREE.Vector3());
        camera.position.copy(center).add(new THREE.Vector3(12, 10, 14)); camera.lookAt(center); camera.updateMatrixWorld();
        // Fit all eight corners in camera coordinates, so long or flat models fit too.
        let x = 0, y = 0;
        for (const bx of [bounds.min.x, bounds.max.x]) for (const by of [bounds.min.y, bounds.max.y]) for (const bz of [bounds.min.z, bounds.max.z]) {
          const point = new THREE.Vector3(bx, by, bz).applyMatrix4(camera.matrixWorldInverse); x = Math.max(x, Math.abs(point.x)); y = Math.max(y, Math.abs(point.y));
        }
        const halfHeight = Math.max(y, x / (WIDTH / HEIGHT)) * 1.22;
        camera.top = halfHeight; camera.bottom = -halfHeight; camera.right = halfHeight * WIDTH / HEIGHT; camera.left = -camera.right; camera.updateProjectionMatrix();
        renderer.render(scene, camera);
        cache[asset] = renderer.domElement.toDataURL('image/png');
        if (!signal.aborted) onImage(asset, cache[asset]);
      } finally { scene.remove(model); disposeObject(model); }
      await new Promise(resolve => setTimeout(resolve, 0));
    }
  } finally { renderer.dispose(); renderer.forceContextLoss(); }
}
