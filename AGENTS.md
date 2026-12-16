# Working rules for contributors and their agents

**Opsorama** (pronounced "ops-oh-RAH-ma", operations + panorama) is an open-source, framework-agnostic toolkit for declarative, data-driven 3D scenes in web applications, with animated operational dashboards as the flagship use, native React and Vue adapters and plain JavaScript support. These rules apply to everyone who changes this repository, human or AI agent. `CLAUDE.md` points here. Maintainers may add local, git-ignored instructions (`CLAUDE.local.md`, `AGENTS.local.md`); those never change the rules below for public contributions.

## Language and identity

- Use English for all repository content: documentation, code comments, identifiers, examples, UI copy and commit messages. Preserve proper names and externally supplied data.
- Project attribution: **Tomas Jirsa**, contact **contact@opsorama.dev**, domain **opsorama.dev**, repository **https://github.com/tomulin1/opsorama**.

## Built for AI agents

The toolkit is built and used with AI coding agents. Logic, architecture, APIs and documentation must be understandable to an agent that reads only this repository:

- Prefer explicit, typed and declarative contracts (descriptors, enums, documented defaults) over implicit conventions, hidden side effects or behavior visible only at runtime.
- Use descriptive names and one obvious way to do each task. Avoid aliases and parallel APIs.
- Document each public type, option and function with its purpose, units, valid ranges, defaults, lifecycle and limits, close to the code.
- Keep examples complete, copyable and runnable; mark proposals as proposals.
- Make errors and validation messages name the problem and the fix.
- Keep documentation and code consistent; an agent should not have to guess which source is current.

## Read first

- `docs/PROJECT_VISION.md`: goal, scope, principles and success criteria.
- `docs/ARCHITECTURE.md`: layers, packages, data, motion, lifecycle and package builds.
- `docs/ROADMAP.md`: what is implemented and what is planned.
- `docs/CONTRIBUTING_OBJECTS.md`: the contract and checklist for catalog objects.

## Architecture boundaries

- `@opsorama/core` is TypeScript without React, Vue, Next.js, DOM or Three.js imports.
- `@opsorama/three` is the shared Three.js renderer without a framework runtime and without models; it must never import `@opsorama/objects`.
- `@opsorama/objects` holds every catalog model, split into kits that mirror the object browser categories.
- React and Vue are first-class native adapters with the same capabilities and scene contract. Do not hide a React runtime inside Vue.
- Keep domain records separate from visual nodes, assets and animation state. Host applications own business rules, authentication, authorization, data sources and commands.
- Generic building blocks stay generic; domain scenes are optional compositions in the website.
- HTML UI (`@opsorama/ui`) is optional and replaceable; never require the host's router, state library or design system to change.
- `@opsorama/scene-builder` is an application, not an adapter component: it mounts with `mountSceneBuilder(element)` and uses React internally, so the React and Vue parity rule does not apply to it. Editing logic belongs in the framework-free `@opsorama/editor`.

## Catalog objects

Follow `docs/CONTRIBUTING_OBJECTS.md`. In short:

- Every object inherits the scene's semantic palette, supports documented instance customization and has a useful static appearance with animation off. Object settings cannot re-enable motion that the scene or reduced-motion policy disabled.
- Declare bounds, pivot, forward direction and named anchors; keep host commands, layout bindings and optional behaviors out of geometry. No physics or domain rules in generic objects.
- A new or changed object declares an `ObjectDescriptor` in `assetDescriptors` that passes `checkAssetDescriptor`, belongs to exactly one kit and to the matching browser category, and has JavaScript, React and Vue usage.
- Show animation controls only for models with built-in animation; distinguish host-driven movement from local animation.
- Countable objects declare a finite integer range or exact variants; a disclosed `multiplier` expresses symbolic totals. Never encode quantity with geometric scale. Hosts keep exact totals and unit identities. See `docs/QUANTITY_SCALING.md`.

## Website examples

- Domain examples that model a physical or process space (a facility, site or floor) are a **full-viewport scene with a floating HUD**, like `/examples/datacenter`: one canvas fills the window below the site header, panels float inside the scene, an expanded mode covers the header and exits with Escape, and narrow layouts keep panels inside the viewport with internal scrolling. Compose the HUD in example code from `@opsorama/ui` components, the zones in `apps/site/src/app/hud.css` and the helpers in `apps/site/src/features/example-hud.tsx`; never add domain fields or a layout API to the generic packages. Extra panels start closed; metric cards open the details behind them. An inspector starts with `HudNodePreview`, a live 3D copy of the inspected node. Keep the scene mounted when panels toggle, and keep panel clicks from picking 3D objects behind them.
- Domain examples mount one adapter and show no framework switcher; adapter parity is shown by `/examples/adapters`, the object pages and tests.
- Documentation previews and building-block examples show a React/Vue/JavaScript switcher only where it changes generated code. A building-block example mounts React and reads `?adapter=vue` or `?adapter=javascript` with `useExampleAdapter` (`apps/site/src/features/docs/example-adapter.ts`) to mount its Vue or plain JavaScript source; the browser tests use it for adapter parity.
- Move mode (`createMoveMode`, `bindMoveMode`) is optional; it has its own example (`/examples/move-mode`) and is not added to domain examples.
- The home page (`/`) is one screen: a full scene with a manual carousel over it that presents the toolkit's uses. The visitor can move the carousel panel by its grip in the top-left corner and collapse it to the slide's title and one sentence. Each slide links to an example and shows that example's own scene and feed behind the panel (shop and warehouse, distribution centre, datacenter, Cut-off), created from the example's functions in `apps/site/src/features/landing/scenes.ts` and disposed when the slide changes. The agent slide builds the office example node by node with a log of a coding agent's steps (`agent-build.ts`), labelled as an illustration; its final check runs the real `validateScene`. The example scenes show their example's top panels from the example's own metric functions (`ecommerceHudMetrics`, `warehouseHudMetrics`, `datacenterHudMetrics`, `cutoffHudMetrics`), light except Cut-off's, which keep the game's dark panel variant (`data-panel-theme="dark"` inside the light home page viewport). The game scene runs the Peak shift with every actor's assist on and opens with the forklift's command ring over it; the crew takes commands as in the game through the game's own `useShiftCommands` (`features/cutoff/commands.tsx`), while the shift keeps running without its briefing, pause or report. The shop, distribution centre and datacenter scenes show the examples' own right-hand panels (`EcommerceSidePanel`, `WarehouseSidePanel`, `DatacenterSidePanel`, adapted in `features/landing/side-panels.tsx`): a selection in the scene opens its inspector, and only the top panels that open the right-hand panel in the example are buttons, so nothing leaves the home page. The distribution centre opens with rack bay A05-07-L selected. Every home scene starts two zoom steps (0.4) closer than its example. While a scene is built the hero shows its image from `public/landing-scenes/`; recapture them with `apps/site/scripts/capture-landing-scenes.mjs` when a scene, its zoom or its example changes. Never copy example scene code into it.
- `/docs/objects` uses static gallery thumbnails and one live detail viewer, never an active renderer per card. Keep capability and availability labels honest.

## Quality

- Use `pnpm` and strict TypeScript.
- Add public APIs with documented types, lifecycle, a working example and tests. Test renderer mount, resize, update and dispose, subscription cleanup and adapter parity where relevant.
- Measure performance; never claim frame rates, bundle sizes or integration support without evidence.
- Run the checks that fit the change (see Commands). Documentation-only changes need a link and content check. End-to-end tests are slow; run the specs that cover your change.

## Public boundary

This repository contains only public material. `scripts/check-public-boundary.mjs` rejects references to non-public material: `--staged` runs from the versioned pre-commit hook (enable once per clone with `git config core.hooksPath .githooks`), `--hook` can run as a Claude Code `PreToolUse` hook, and `pnpm check:boundary` checks the whole tree. Fix a reported line instead of bypassing the check with `--no-verify`.

## Git

- Commit coherent, reviewable changes with concise English messages describing the result.
- Inspect the staged diff before committing; stage explicit paths and never include dependencies, caches, builds, test reports, screenshots, local environment files or logs.
- From the first release on, changes to published packages add a changeset (`pnpm changeset`). Until then only `first-public-release.md` is pending; see `.changeset/README.md`.
- Do not push, publish or rewrite history unless a maintainer asks.

## Repository layout

- `packages/core`, `packages/editor`, `packages/three`, `packages/objects`, `packages/ui`, `packages/react`, `packages/vue`, `packages/scene-builder`, `packages/cli`: the `@opsorama/*` packages published on npm. Workspace code imports their `src/` through `exports`; published tarballs use `publishConfig.exports` (`dist/`).
- `apps/site`: the private website `@opsorama/site` (Next.js in `apps/site/src/`, website fixtures and adapter samples in `apps/site/examples/`, Playwright specs in `apps/site/e2e/`).
- `examples/`: standalone starters (`vanilla`, `vite-react`, `vite-vue`, `next`) outside the workspace; they never import repository sources.
- `tests/`: workspace-wide unit tests. `scripts/`: build, package, bundle and boundary tooling. `skills/`: the agent skill for people building with Opsorama.

## Commands

- Website and checks: `pnpm dev` (http://127.0.0.1:3100), `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm test:e2e` (slow; builds the website and tests the production build), `pnpm test:e2e:measure` (measurements only), `pnpm build`, `pnpm check:boundary`.
- Packages: `pnpm build:packages` (builds `dist/` and `catalog.json`), `pnpm check:packages` (publint, clean-consumer type check with `bundler` and `node16`, Node imports), `pnpm check:bundles` (size budgets: an entry over its budget is a warning, not a failure; explain the growth or raise the budget with a note; `pnpm measure:bundles` only prints), `pnpm smoke:starters` (installs and builds every starter from the packed packages). Run them after `build:packages` when a change touches entry points, exports, dependencies or build configuration.
- Versions: `pnpm changeset`, `pnpm version-packages`.
