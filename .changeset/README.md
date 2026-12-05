# Changesets

From the first release on, every pull request that changes a published package (`@opsorama/core`, `editor`, `three`, `objects`, `ui`, `react`, `vue`, `scene-builder`, `cli`) adds a changeset:

```sh
pnpm changeset
```

Choose the affected packages and the bump (`patch`, `minor`, `major`) and describe the change for users. All `@opsorama/*` packages share one version (the `fixed` group in `config.json`), so a bump in one package bumps them all. The website (`@opsorama/site`) is never versioned or published.

`pnpm version-packages` applies the pending changesets: it bumps versions and writes each package's `CHANGELOG.md`.

Publishing runs only when a maintainer starts the Release workflow (`.github/workflows/release.yml`) by hand on `main` (Actions → Release → Run workflow):

1. With pending changesets, the run opens or updates a "Version packages" pull request. The required checks do not start on it by themselves, because it is opened with the workflow's token; close and reopen it to start them, then merge it.
2. With no pending changesets, the next run executes `pnpm release`: it builds the packages and publishes every version that is not on npm yet, with provenance through npm trusted publishing.

Until the first release, changes are not recorded as changesets: nothing has been published, so there is no earlier version to describe changes against. The only pending changeset, `first-public-release.md`, takes the packages to 0.1.0 and describes the first release as a whole.
