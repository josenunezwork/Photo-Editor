# ADR 0207 — A wall-clock speed bench drives the real app headlessly, outside every gate

- Status: accepted (lane speedbench)
- Relates to: [ADR 0162](0162-experience-tied-bundle-guards.md) (start-up timing definitions, throttling profile)
  and the 2026-11-21 removal of browser suites from the landing gate.

## Context

Speed work needs one number per step a person waits through, from the same photos every time, and a noise floor
a change must beat. The existing timings cover start-up only (`check-startup-timing.ts`, throttled, built
`dist/`). Browser suites were taken out of the landing gate on 2026-11-21 because they cost hours per landing.

## Decision

1. `npm run bench:speed` is a measurement tool, not a test: it is not in `gate`, `verify:*` or CI, it asserts no
   threshold, and it runs only when someone asks for numbers. The 2026-11-21 removal of browser suites stands.
2. Browser steps drive the shared preview build in headless Chromium on the Metal GPU path
   (`scripts/headlessBrowser/launchOptions.mjs`), unthrottled by default; `--profile adr0162` applies the
   ADR 0162 profile (b) unchanged.
3. The app is not changed for measurement. Start events are the trigger's own DOM event `timeStamp`; end events
   are observed from outside (DOM state in an animation frame, WebGL draw calls on the workspace canvas, files
   committed in the export folder). The OS folder picker is replaced by the real File System Access handle of an
   OPFS folder the bench fills before the timer starts, so the app's own folder-import and export code runs.
4. The CLI step is `catalogue:release`: the documented release route (Prepare, then Method), entirely on
   device, deterministic for fixed inputs and $0. Its own summary must report `localOnly`, zero provider
   requests and zero spend, or the run fails.
5. Receipts hold numbers only: sha256 and byte size per input, never names or paths, and no images. The photos
   are staged as `photo-NN.<ext>` for both the app and the CLI.
6. TOTAL is the sum of step medians, with folder import and first thumbnail (one shared start event) counted once
   as the longer of the two.

## Consequences

- The browser steps measure the preview's commit and the CLI step measures the checkout's commit; the receipt
  records both.
- Instrumenting WebGL draw calls adds a counter per draw; it is negligible next to the steps measured and is the
  same in every run, so it cancels out of before/after comparisons.
- A change to the app's visible labels (`Add Folder…`, `Export Photos…`, `Auto Levels`, a photo tile's name) breaks
  the bench loudly, not silently.
