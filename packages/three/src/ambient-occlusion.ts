import * as THREE from 'three';
import type { SceneSettings } from '@opsorama/core';

type Settings = Pick<SceneSettings, 'ambientOcclusion' | 'quality'>;
type Camera = THREE.OrthographicCamera | THREE.PerspectiveCamera;

const vertexShader = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0., 1.);
}`;

// Project back into view metres for both camera types. Reject depth discontinuities when
// reconstructing the normal so a silhouette does not darken an unrelated surface behind it.
const depthFunctions = `
uniform highp sampler2D sceneDepth;
varying vec2 vUv;
uniform mat4 inverseProjection;
uniform vec2 pixel;
// In the half-resolution pass a fragment can land exactly between four depth texels.
// Always reconstruct at the sampled texel centre, including on odd-sized buffers.
vec2 depthUV(vec2 uv) { return clamp((floor(uv / pixel) + .5) * pixel, .5 * pixel, 1. - .5 * pixel); }
vec3 viewPoint(vec2 uv, float depth) {
  vec4 p = inverseProjection * vec4(vec3(uv, depth) * 2. - 1., 1.);
  return p.xyz / p.w;
}
vec3 pointAt(vec2 uv) { return viewPoint(uv, texture2D(sceneDepth, uv).x); }
`;

const occlusionShader = depthFunctions + `
vec3 tangentAt(vec2 uv, vec3 p, vec2 stepUV) {
  vec3 a = pointAt(uv + stepUV) - p;
  vec3 b = p - pointAt(uv - stepUV);
  if (any(lessThan(uv - stepUV, vec2(0.)))) return a;
  if (any(greaterThan(uv + stepUV, vec2(1.)))) return b;
  return abs(a.z) < abs(b.z) ? a : b;
}
void main() {
  vec2 uv = depthUV(vUv);
  float depth = texture2D(sceneDepth, uv).x;
  if (depth >= 1.) { gl_FragColor = vec4(1.); return; }
  vec3 p = viewPoint(uv, depth);
  vec3 dx = tangentAt(uv, p, vec2(pixel.x, 0.));
  vec3 dy = tangentAt(uv, p, vec2(0., pixel.y));
  vec3 normal = normalize(cross(dx, dy));
  float metresPerPixel = abs(viewPoint(uv + pixel, depth).x - p.x);
  const float radius = .72;
  float reach = clamp(radius / max(metresPerPixel, .00001), 2., 64.);
  // A fixed screen-space pattern avoids temporal noise when the simulation is paused.
  float angle = 6.283185 * fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(.06711, .00584))));
  vec2 direction = vec2(cos(angle), sin(angle));
  float sum = 0.;
  for (int i = 0; i < SAMPLES; ++i) {
    float t = (float(i) + .5) / float(SAMPLES);
    vec2 sampleUV = uv + round(direction * (1. + t * t * reach)) * pixel;
    direction = mat2(-.73737, .67549, -.67549, -.73737) * direction;
    if (any(lessThan(sampleUV, vec2(0.))) || any(greaterThan(sampleUV, vec2(1.)))) continue;
    vec3 delta = pointAt(sampleUV) - p;
    float distanceToPoint = max(length(delta), .00001);
    float above = max(0., dot(normal, delta) / distanceToPoint - .085);
    sum += above * (1. - smoothstep(.0, radius, distanceToPoint));
  }
  gl_FragColor = vec4(1. - min(.63, sum * (3.4 / float(SAMPLES))));
}`;

// Blur only across similar depths. The HDR scene is tone mapped exactly once, leaving the sky
// and flat background in their original colors. DOM labels and HUD panels stay outside this pass.
const compositeShader = depthFunctions + `
uniform sampler2D sceneColor;
uniform sampler2D visibility;
uniform vec2 sampleStep;
void main() {
  gl_FragColor = texture2D(sceneColor, vUv);
  float depth = texture2D(sceneDepth, vUv).x;
  if (depth < 1.) {
    float z = viewPoint(vUv, depth).z;
    vec2 centre = (floor(vUv / sampleStep) + .5) * sampleStep;
    float sum = 0., total = 0.;
    for (int y = -1; y <= 1; ++y) {
      for (int x = -1; x <= 1; ++x) {
        vec2 uv = centre + vec2(float(x), float(y)) * sampleStep;
        float weight = 1. / (1. + 24. * abs(pointAt(depthUV(uv)).z - z));
        sum += texture2D(visibility, uv).r * weight;
        total += weight;
      }
    }
    gl_FragColor.rgb *= sum / total;
    #include <tonemapping_fragment>
  }
  #include <colorspace_fragment>
}`;

/** One scene draw with depth, then two fullscreen draws. All targets belong to this renderer. */
function createPass(balanced: boolean) {
  const depth = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
  const color = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthTexture: depth });
  const visibility = new THREE.WebGLRenderTarget(1, 1, {
    format: THREE.RedFormat, depthBuffer: false, magFilter: THREE.NearestFilter, minFilter: THREE.NearestFilter,
  });
  const size = new THREE.Vector2();
  const shared = {
    sceneDepth: { value: depth }, pixel: { value: new THREE.Vector2() }, inverseProjection: { value: new THREE.Matrix4() },
  };
  const sampleStep = { value: new THREE.Vector2() };
  const ao = new THREE.ShaderMaterial({
    uniforms: shared, defines: { SAMPLES: balanced ? 10 : 18 }, vertexShader, fragmentShader: occlusionShader,
    toneMapped: false, depthTest: false, depthWrite: false,
  });
  const composite = new THREE.ShaderMaterial({
    uniforms: { ...shared, sampleStep, sceneColor: { value: color.texture }, visibility: { value: visibility.texture } },
    vertexShader, fragmentShader: compositeShader, depthTest: false, depthWrite: false,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), ao);
  quad.frustumCulled = false;
  const screen = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  return {
    balanced,
    draw(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: Camera) {
      renderer.getDrawingBufferSize(size);
      const { x: width, y: height } = size;
      if (!width || !height) return;
      // Avoid a second multisampled HDR/depth allocation on large and high-DPI canvases.
      color.samples = width * height > 4_000_000 ? 0 : balanced ? 2 : 4;
      color.setSize(width, height);
      visibility.setSize(balanced ? Math.ceil(width / 2) : width, balanced ? Math.ceil(height / 2) : height);
      shared.pixel.value.set(1 / width, 1 / height);
      shared.inverseProjection.value.copy(camera.projectionMatrixInverse);
      sampleStep.value.set(1 / visibility.width, 1 / visibility.height);
      const reset = renderer.info.autoReset;
      try {
        renderer.setRenderTarget(color);
        renderer.render(scene, camera);
        renderer.info.autoReset = false;
        quad.material = ao;
        renderer.setRenderTarget(visibility);
        renderer.render(quad, screen);
        quad.material = composite;
        renderer.setRenderTarget(null);
        renderer.render(quad, screen);
      } finally {
        renderer.setRenderTarget(null);
        renderer.info.autoReset = reset;
      }
    },
    dispose() {
      color.dispose(); visibility.dispose();
      quad.geometry.dispose(); ao.dispose(); composite.dispose();
    },
  };
}

/** Disabled and low-quality scenes retain no AO targets or shader resources. */
export function createAmbientOcclusion(renderer: THREE.WebGLRenderer, onError?: (error: Error) => void) {
  let pass: ReturnType<typeof createPass> | undefined, failed = false;
  const dispose = () => { pass?.dispose(); pass = undefined; };
  return {
    configure(settings: Settings) {
      if (!settings.ambientOcclusion || settings.quality === 'low') { dispose(); failed = false; return; }
      const balanced = settings.quality === 'balanced';
      if (failed || pass?.balanced === balanced) return;
      dispose();
      if (!renderer.extensions.has('EXT_color_buffer_float') && !renderer.extensions.has('EXT_color_buffer_half_float')) {
        failed = true;
        onError?.(new Error('Ambient occlusion requires half-float render targets. Rendering without occlusion.'));
        return;
      }
      pass = createPass(balanced);
    },
    render(scene: THREE.Scene, camera: Camera) {
      if (pass) pass.draw(renderer, scene, camera);
      else renderer.render(scene, camera);
    },
    dispose,
  };
}
