# Opsorama

**A clear view of your operations.**

![Opsorama — a clear view of your operations](apps/site/public/brand/opsorama-lockup.svg)

**[opsorama.dev](https://opsorama.dev)** · [Documentation](https://opsorama.dev/docs) · [Examples](https://opsorama.dev/examples) · [Object catalog](https://opsorama.dev/docs/objects)

Opsorama (pronounced "ops-oh-RAH-ma", operations + panorama) is an open-source toolkit for declarative, data-driven 3D scenes in web applications. Its flagship use is animated 3D dashboards inside existing admin interfaces: warehouses, shops, offices, datacenters, restaurants and other operational spaces. Management games, interactive explainers and spatial visualizations are further target uses on the [roadmap](docs/ROADMAP.md). It has native **React** and **Vue** adapters and works with **plain JavaScript**. Your application keeps its data, rules and commands; Opsorama draws the scene.

- **168 procedural models** in 22 kits (vehicles, work items, furniture, datacenter, restaurant, …), with typed options, semantic palettes, static poses and documented anchors. No downloaded models or textures.
- **One renderer** for every framework, with selection, labels, markers, camera control, motion, instancing and explicit disposal.
- **Optional HTML panels** for metrics, inspectors and lists that you can replace with your own UI.
- **Built for AI coding agents**: typed contracts, scene validation that reports every problem with its location and a fix (`validateScene`, plus a JSON Schema in `@opsorama/core/scene-definition.schema.json`), a machine-readable object catalog (`@opsorama/objects/catalog.json`) and an agent skill in [`skills/opsorama`](skills/opsorama), and the `opsorama` command (`@opsorama/cli`): it checks scene files without a browser, renders a scene to a PNG so an agent can see what it built, finds catalog models (`opsorama catalog search`, `opsorama catalog show`), prints the documentation of the installed version (`opsorama docs`) and installs the agent skill (`opsorama skill`).

Four of the [domain examples on opsorama.dev](https://opsorama.dev/examples), with fictional data:

<table>
  <tr>
    <td width="50%"><img src="docs/media/ecommerce.gif" alt="Online shop and fulfilment centre: shoppers, pickers and a delivery truck move while the order and cut-off metrics update" width="100%"><br><sub><b><a href="https://opsorama.dev/examples/ecommerce">Online shop &amp; fulfilment centre</a></b> · orders from picking to dispatch</sub></td>
    <td width="50%"><img src="docs/media/restaurant.gif" alt="Restaurant floor and kitchen: guests and waiting staff move between tables, the bar and the kitchen" width="100%"><br><sub><b><a href="https://opsorama.dev/examples/restaurant">Restaurant</a></b> · tables, kitchen tickets and takeout</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/media/aquatics.gif" alt="Aquatic centre: swimmers move along the lanes of a 25 m pool next to a teaching pool and lifeguard chairs" width="100%"><br><sub><b><a href="https://opsorama.dev/examples/aquatics">Aquatic centre</a></b> · lanes, lifeguard cover and water quality</sub></td>
    <td width="50%"><img src="docs/media/farm.gif" alt="Farm: a farmer and a dog walk past the barn, pens, pastures and fields" width="100%"><br><sub><b><a href="https://opsorama.dev/examples/farm">Farm</a></b> · pens, troughs, animals and chores</sub></td>
  </tr>
</table>

> **Status: pre-release.** The packages are published on npm as 0.x versions, and the API can change before 1.0. See the [roadmap](docs/ROADMAP.md).

## Quick start

```sh
npm install @opsorama/core @opsorama/three @opsorama/objects @opsorama/react three react
```

The renderer ships no models. Pass the kits your scene uses:

```tsx
import { createSceneStore } from '@opsorama/core';
import { createAssetRegistry } from '@opsorama/three';
import { workItemsKit } from '@opsorama/objects/work-items';
import { DashboardProvider, SceneCanvas, Ground, Zone, Asset } from '@opsorama/react';

const assets = createAssetRegistry(workItemsKit);
const store = createSceneStore();

export function Dashboard() {
  return (
    <DashboardProvider store={store}>
      <SceneCanvas assets={assets} style={{ height: 420 }}>
        <Ground id="floor" size={[20, 12]} />
        <Zone id="packing" size={[7, 7]} color="#e4ecff" label="PACKING" />
        <Asset id="order-1" entityId="1" asset="parcel" label="#1" position={[0, 0.08, 1]} />
      </SceneCanvas>
    </DashboardProvider>
  );
}
```

<details>
<summary>Vue</summary>

```vue
<script setup lang="ts">
import { createSceneStore } from '@opsorama/core';
import { createAssetRegistry } from '@opsorama/three';
import { workItemsKit } from '@opsorama/objects/work-items';
import { DashboardProvider, SceneCanvas, Ground, Zone, Asset } from '@opsorama/vue';

const assets = createAssetRegistry(workItemsKit);
const store = createSceneStore();
</script>

<template>
  <DashboardProvider :store="store">
    <SceneCanvas :assets="assets" style="height: 420px">
      <Ground id="floor" :size="[20, 12]" />
      <Zone id="packing" :size="[7, 7]" color="#e4ecff" label="PACKING" />
      <Asset id="order-1" entity-id="1" asset="parcel" label="#1" :position="[0, 0.08, 1]" />
    </SceneCanvas>
  </DashboardProvider>
</template>
```

</details>

<details>
<summary>Plain JavaScript</summary>

```ts
import { createSceneStore } from '@opsorama/core';
import { createSceneRenderer } from '@opsorama/three';
import { workItemsKit } from '@opsorama/objects/work-items';

const store = createSceneStore({ schemaVersion: 1, nodes: [
  { id: 'floor', kind: 'ground', size: [20, 12] },
  { id: 'packing', kind: 'zone', size: [7, 7], color: '#e4ecff', label: 'PACKING' },
  { id: 'order-1', entityId: '1', kind: 'asset', asset: 'parcel', label: '#1', position: [0, 0.08, 1] },
] });
const renderer = createSceneRenderer(document.querySelector<HTMLElement>('#scene')!, store, { assets: workItemsKit });

// When the view goes away:
renderer.dispose();
store.dispose();
```

</details>

Complete projects for plain TypeScript, Vite + React, Vite + Vue and Next.js are in [`examples/`](examples).

## Packages

| Package | Purpose |
| --- | --- |
| `@opsorama/core` | Framework-free, domain-free scene model: nodes, scene validation and its JSON Schema, settings, selection, subscriptions, containment, movement and behaviors. No DOM or graphics. |
| `@opsorama/three` | The Three.js renderer: camera, selection, labels, markers, motion playback, instancing and disposal. Ships no models. |
| `@opsorama/objects` | The object catalog: 22 kits on subpaths such as `@opsorama/objects/vehicles`, `catalogAssets` with every model, descriptors and `catalog.json`; handling rules and move mode in `@opsorama/objects/handling`. |
| `@opsorama/react` | Native React adapter: `DashboardProvider`, `SceneCanvas`, hooks and scene components. `@opsorama/react/ui` adds panels. |
| `@opsorama/vue` | Native Vue adapter with the same contract (no React runtime). `@opsorama/vue/ui` adds panels. |
| `@opsorama/ui` | Optional framework-neutral panel builders, a DOM mount and scoped CSS. |
| `@opsorama/cli` | The `opsorama` command: checks scene files without a browser, renders a scene to a PNG image in headless Chromium, searches the object catalog, prints the documentation and installs the agent skill. |

All packages are ESM-only, ship TypeScript declarations and declare `"sideEffects": false` (the UI stylesheet excepted). `three` is a peer dependency.

## Documentation

- The documentation website at [opsorama.dev](https://opsorama.dev/docs) has the API reference, guides, a live playground and the [object browser](https://opsorama.dev/docs/objects), where each object page shows its kit, options and usage snippets. To run it locally, use `pnpm dev` and open http://127.0.0.1:3100/docs.
- [Architecture](docs/ARCHITECTURE.md), [project vision](docs/PROJECT_VISION.md) and [roadmap](docs/ROADMAP.md).
- [Performance measurements](docs/PERFORMANCE.md) on a documented reference machine.
- Guides: [panels](docs/DATA_PANELS.md), [indicators](docs/INDICATORS.md), [object labels](docs/OBJECT_LABELS.md), [object composition](docs/OBJECT_COMPOSITION.md), [bounded counts](docs/QUANTITY_SCALING.md), [handling units](docs/CONTAINMENT.md), [performance playground](docs/PERFORMANCE_PLAYGROUND.md), [brand](docs/BRAND.md).
- Domain notes: [e-commerce](docs/domains/ecommerce.md), [distribution centre](docs/domains/warehouse.md), [office](docs/domains/office.md), [datacenter](docs/domains/datacenter.md), [car park](docs/domains/parking.md).

## Browser support

Opsorama needs WebGL. It is developed and tested in Chromium-based browsers (including Playwright with software WebGL). Firefox and Safari have not been verified yet; reports are welcome.

## Development

Requires Node.js 22+ and pnpm 11+.

```sh
pnpm install
pnpm dev          # website at http://127.0.0.1:3100
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

Package builds and their checks:

```sh
pnpm build:packages
pnpm check:packages
pnpm check:bundles
pnpm smoke:starters
```

End-to-end tests (slow): `pnpm --filter @opsorama/site exec playwright install chromium`, then `pnpm test:e2e`, which builds the website and tests the production build. `pnpm test:e2e:measure` runs the WebGL resource and remount measurements, which regular runs skip. The animations at the top of this README are recorded from the running website by [`apps/site/scripts/capture-readme-media.mjs`](apps/site/scripts/capture-readme-media.mjs) (needs ffmpeg). See [CONTRIBUTING.md](CONTRIBUTING.md) for how to contribute, [AGENTS.md](AGENTS.md) for the rules every contributor and AI agent follows, and [the object guide](docs/CONTRIBUTING_OBJECTS.md) for catalog objects. Security reports: [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE), copyright 2026 Tomas Jirsa. This covers the source code, procedural models, documentation and supplied SVG assets unless identified otherwise; third-party material keeps its own license; see [third-party notices](THIRD_PARTY_NOTICES.md).

### Crediting Opsorama

If Opsorama helps your project, we would appreciate a link to [opsorama.dev](https://opsorama.dev), for example in your README, documentation, an about page or an application footer. It helps other people find the toolkit and keeps the project going. This is a request, not a license condition: the MIT License only requires that you keep the copyright and permission notice, and you may leave the credit out, for example in white-label or internal applications.

Copy whichever form fits:

```md
Built with [Opsorama](https://opsorama.dev)
```

```md
[![Built with Opsorama](https://img.shields.io/badge/built_with-Opsorama-4C70A6)](https://opsorama.dev)
```

```html
<a href="https://opsorama.dev">Powered by Opsorama</a>
```

Brand assets and usage guidance are in [the brand guide](docs/BRAND.md).

Contact: [contact@opsorama.dev](mailto:contact@opsorama.dev) · [Website](https://opsorama.dev) · [GitHub](https://github.com/tomulin1/opsorama)
