# RH1 service-worker and generated-artifact audit

Found by: `audit_sw` (2026-09-09). Scope was `scripts/sw-build.ts`, its Vite close-bundle
caller, artifact inspectors/budget guards, shipped-artifact consumers, and the generated output
directory literals they depend on. No build, test, deploy, or `npm run verify` was run.

## Service-worker chain

- `vite.config.ts:70` sets `buildOutDir` from `GIMPSHOP_BUILD_OUT_DIR`, defaulting to `dist`.
- `vite.config.ts:108-133` resolves that output directory, rewrites `sw.js` in place, and for
  hosted mode removes `manifest.webmanifest` and writes the kill-switch `sw.js`.
- `vite.config.ts:140-195` recursively enumerates `dist/assets`, `dist/litert-wasm`,
  `dist/agent-lazy`, and all optional lazy roots, then writes `dist/precache-manifest.json`.
- `scripts/sw-build.ts:49-60` documents the generated manifest as `dist/precache-manifest.json`;
  `scripts/sw-build.ts:64-127` emits scope-relative `./…` URLs, including `./` and
  `./index.html`, and filters reviewed on-demand roots. `scripts/sw-build.ts:319-346` prefixes
  emitted roots (`assets/`, `litert-wasm/`, `agent-lazy/`, etc.) inside the manifest.
- `scripts/sw-build.test.ts:73-74` reads the checked-in source `public/sw.js`; this is not a
  generated-output consumer and must remain `public/sw.js`.
- `tests/e2e/agent-run.shipped.browser.spec.ts:468-469` reads `dist/precache-manifest.json`
  and asserts `agent-lazy/` is absent from install precache.
- `tests/e2e/library-offline.agent-run.shipped.browser.spec.ts:272-273` uses
  `GIMPSHOP_BUILD_OUT_DIR ?? 'dist'` and appends `precache-manifest.json`.
- `scripts/check-bundle-budget.ts:1402-1409,1523-1535,1989-2004,2164-2169` treats the
  artifact directory as `dist`, reads `manifest.webmanifest` and `precache-manifest.json`, and
  reports paths using the `dist/` spelling. Its type comments/messages are path-sensitive audit
  output and should be updated if the default location changes.
- `scripts/check-command-palette-boundary.ts:10-19`, [`scripts/check-project-mission-boundary.ts` (lines 45)](https://github.com/josenunezwork/Photo-Editor/blob/ff15e7f8495b51830dce60f4eca5f9363a45720a/scripts/check-project-mission-boundary.ts#L45),
  and `scripts/check-segmentation-lazy-boundary.ts:96` read `precache-manifest.json` beneath a
  supplied artifact path; their tests create temporary `dist` fixtures and are not fixed repo
  output paths.

## Generated directories: exact consumers found in this scope

Pending root verdict, the candidate old → new mapping is `dist → .artifacts/dist`,
`dist-agentic → .artifacts/dist-agentic`, `coverage → .artifacts/coverage`,
`test-results → .artifacts/test-results`, `ai-treatment-runs → .artifacts/ai-treatment-runs`,
and `playwright-report → .artifacts/playwright-report`. The following are the exact literals
found; `dist` remains a deploy-contract decision for the root agent.

- `vite.config.ts:70,108,112,123-124,131-133,152-195` — `dist` output and every worker/manifest
  path. If moved, the default output must change consistently; `GIMPSHOP_BUILD_OUT_DIR` already
  permits an independent output directory.
- `playwright.agentic.config.ts:13,18,43-44` — `dist-agentic`, its test-results subtree,
  build env, and preview `--outDir`; all four must move together if agentic output relocates.
- `scripts/inspect-client-privacy-dist.ts:171-172` — default `dist`, overridable by
  `GIMPSHOP_PRIVACY_DIST`; relocation can be isolated through this existing env seam.
- `scripts/inspect-hosted-dist.ts:7,11,27-29,37-58` — hard-coded `dist` and child files,
  including `sw.js` and manifest checks.
- `tests/e2e/agent-run.shipped.browser.spec.ts:468` — hard-coded `dist/precache-manifest.json`.
- `tests/e2e/library-offline.agent-run.shipped.browser.spec.ts:272-273` — default `dist` plus
  generated manifest path.
- `.gitignore:2-6,22` — all six generated roots are ignored with their current spellings.

The broader category audit owns the remaining `coverage`, `test-results`, `ai-treatment-runs`,
and `playwright-report` references. This note intentionally records only service-worker and
artifact-chain references to avoid claiming another lane's inventory.

## Relocation and byte-parity implications

Relocating the physical output directory while serving it as the site root does not alter
`sw.js`, `precache-manifest.json`, or hashed asset bytes: the manifest deliberately contains
scope-relative URLs and must continue to contain `./` paths, never `.artifacts/...`. A destination
that becomes part of the public URL would change the service-worker scope/URLs and is unsafe.

`dist-agentic` is independently selected by `GIMPSHOP_BUILD_OUT_DIR` and the Playwright config's
`--outDir`; it can relocate independently of `dist` provided the build and preview use the same
new path and the agentic browser specs update their direct `join(process.cwd(), 'dist-agentic')`
reads (`tests/e2e/agent-run.agentic.browser.spec.ts:723-731`,
`tests/e2e/geometry-lazy.agent-run.agentic.browser.spec.ts:431`, and
`tests/e2e/cc5-visual-correction.agent-run.agentic.browser.spec.ts:11`). Hidden sourcemaps are
emitted beside their JS (`vite.config.ts:884-894`) and contain source paths relative to the
bundle/map location; moving the whole artifact tree preserves sourcemap bytes and mappings.
Changing only the map location or adding a URL prefix would not preserve the manifest.

Recommendation pending root reconciliation: keep `dist` at the conventional deploy path unless
all deploy surfaces and inspectors are changed atomically; relocating `dist-agentic` is lower risk
because it has an explicit env/output seam, but still requires all direct agentic readers above.
