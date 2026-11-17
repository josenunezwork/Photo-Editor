# Boot and install first-use boundaries

Source revision: `59b50b46b`, based on `0d94f553b`. Earlier coherent commits: `648095917` (isolated export/size-pack protocols) and `14f52dc22` (first-use graph boundaries). No budget constants changed; no dependency added; no push.

## Results

All numbers are decimal kB gzip, measured with Node 24.20.0 / zlib 1.3.2.1-motley-42c2f19 against production bytes.

| Measure | Before 0d94f553b | After 59b50b46b | Change | Requested target |
| --- | ---: | ---: | ---: | ---: |
| Entry | 285.079 | 284.602 | -0.477 | unchanged or lower |
| Boot | 714.822 | 682.300 | -32.522 | 688 |
| Install precache | 1515.120 | 1487.400 | -27.720 | 1488 |
| Non-Agent on demand | 783.693 | 772.248 | -11.445 | 775 |
| Agent on demand | 388.883 | 397.101 | +8.218 | 450 existing fence |

The task's quoted initial numbers differed slightly from the reproduced starting tree. The table uses the actual checked-out source and identical toolchain for before/after. Rebuilding ADR 0145 revision `43ae80a37` produced boot 693.369 and precache 1493.922 kB; growth to the task baseline was +21.453 / +21.198 kB respectively. The final build is below both those historical totals and all requested targets.

## Source attribution

`source-attribution.csv` inventories 739 boot and 1322 precache source/generated buckets, including negative changes and sources that disappeared. `attribute.mjs` reproduces it from `.tmp/bootcut2/baseline/dist` (43ae80a37), `.tmp/bootcut2/before-dist` (0d94f553b), and `dist` (59b50b46b). `attribution-totals.json` retains exact byte totals and runtime versions.

Gzip is not additive by module: these are pro-rata allocations of each chunk's exact compressed size using decoded production sourcemap generated-column spans. Generated export tables and unmapped bytes get separate buckets, so no compressed bytes disappear into a last-mapped source. Source numbers are attribution estimates, not causal independent gzip savings; totals account for every byte (CSV rounding is to 0.001 byte).

| Source | Boot growth since 43ae80a37 (attributed kB gzip) |
| --- | ---: |
| `src/engine/Compositor.ts` | 3.954 |
| `src/ui/canvas/CanvasView.tsx` | 2.071 |
| `src/model/Selection.ts` | 2.014 |
| `src/ui/canvas/hooks/useCanvasInteraction.ts` | 1.999 |
| `src/engine/shaders/ops/maskedColorFill.ts` | 1.592 |
| `src/engine/CompositorReadback.ts` | 1.553 |
| `src/engine/gl/rawTextureSnapshot.ts` | 1.284 |
| `src/ui/canvas/overlay/selectionDragOverlay.ts` | 1.190 |
| `src/tools/paint/smudge.ts` | 1.063 |
| `src/lib/selection/selectionInteraction.ts` | 0.818 |


## What moved and first-use cost

| Moved code / production closure | First-use trigger | Cold localhost load + evaluation (ms) |
| --- | --- | ---: |
| Compositor class | Open/New/sample, Library hydration or automation document creation | 26.0 |
| Native selection math, outline, Color Range | Selection first chosen / Color Range opened | 23.6 |
| Photo Action dialog + live preview | Parameterised photo action opened | 33.3 |
| Image codecs and export helpers | Import/export / worker codec first needed | 6.0 |
| Raster transform execution + commit witness in Agent graph | Agent operation first invoked | 53.3 |
| Shared export/size-pack worker graph | Export or size-pack worker first created | 9.3 |
| Decode worker using shared codecs | Image decode worker first created | 4.8 |
| Recovery worker using shared codecs | Recovery resource worker first created | 7.5 |
| Ask preparation worker in Agent root | Ask preparation worker first created | 3.8 |


Each timing is one fresh Chromium context with its own empty HTTP/module cache, production files on localhost, no throttling, no provider traffic, and a blank page or fresh module worker. It includes dependency fetch/preflight and evaluation, not React presentation, GPU construction or network latency outside this machine. Agent timing measures its whole emitted closure rather than claiming the moved helper alone costs that much. Worker instances remain isolated even when their pure codec modules share emitted bytes.

The complete production Open Sample action took 2083 ms, including procedural sample hydration, renderer construction and presentation. This is an observed first-use duration, not a before/after speedup claim.

## Implementation

- `src/engine/rendererFirstUse.ts` caches successful code, shares concurrent preparation and clears pending failures. `CanvasView.tsx:1452` prepares the compositor at the asynchronous document trigger; the class remains install-precached under assets, but is absent from empty-Hub boot/preload links. Context restoration reuses already-loaded code synchronously.
- `useDocumentIO.ts:1544` prepares before tab resource work. Saved Library snapshot validation now reads the compositor inside the initialized operation rather than refusing a cold compositor before it can load. Both ordinary and transient Library facade paths have regression coverage.
- `automationBlankDocument.ts:13`, `AutomationBridge.tsx:321` and the Automation panel await preparation before blank-document resource initialization and publication. Automation's separate path was discovered by the drop/import browser test; leaving it unchanged would publish a blank model with no GPU source resources. The two local mock helpers and all five bridge/panel adapters also propagate and await this preparation Promise before capture/status/tool work, including rejection.
- `vite.config.ts:355` removes forced boot colocation for first-use-only code and pins shared worker-safe leaves precisely. New optional roots are registered in bundle accounting, service-worker exclusion and emitted-file policy; no roots escape aggregate accounting. Photo Action imports its own dialog directly instead of the wider menu dialog barrel.
- `scripts/shared-codec-workers.ts` emits exactly the reviewed export/decode/recovery entries through the main Rollup graph, sharing codec bytes with their callers. Other workers retain the existing Vite worker pass. Export and size-pack select a closed protocol by worker name, with separate per-instance state; size-pack no longer embeds a second copy of export/PNG code.
- `swPreload.ts` and the generated Vite helper preflight module-worker imports without calling DOM preload logic. A miss rejects before native import, so an explicit retry can recover; tests exercise worker and window realms. `check-chunk-evaluation.ts` imports secondary worker entries inside workers while still checking every shared application chunk cold and after entry.
- The Ask-only preparation worker is emitted under `agent-lazy`, counted in the Agent aggregate. The Agent aggregate grows 8.218 kB while non-Agent falls 11.445 kB; this is explicit accounting, backed by Ask-only reachability, not an unmeasured folder.

Measured optional-root ledger before the final mock-only follow-up: native-selection +11.039 kB, photo-action-preview +3.666 kB, image-codecs +11.855 kB; worker-lazy falls from 108.488 to 70.771 kB. All four remain inside the non-Agent total; the final exact per-root values are in `after-report.json`.

## What stays resident and why

- UI chrome, document/layer/selection model, History ownership, resource bridge contracts, and CanvasView's input coordinator are required synchronously to present the first screen and enforce edit/Undo fences. No asynchronous renderer import is added to pointer or replay handlers.
- `useCanvasInteraction` retains pointer-down state, gesture arbitration and tool dispatch: a first stroke must not wait for a fetch. `Selection` retains canonical selection construction/combine math consumed by synchronous tools and history, while heavier outline/fuzzy/Color Range implementations now load separately.
- `CompositorReadback`, raw snapshot/tile primitives and the operation executor are shared by synchronous drawable backup, exact Undo and the first render/stroke. Splitting those methods independently would introduce asynchronous work into the synchronous resource/replay contract; this change instead defers the Compositor owner at Open/New.
- The masked-colour-fill module exports a cached shader factory; it already builds the source on first call. Its synchronous executor users keep the factory resident so a prepared renderer can execute a selected fill without waiting. No shader source is eagerly built by this change.
- The small neutral worker-codec core contains pure dimensions, colour/byte/metadata contracts and the preload guard needed by both boot and workers. `fflate` remains in one neutral asset because native archive/recovery callers use it synchronously; assigning it to an optional root would drag that root into startup through static imports.

## Verification

- Node 24.20.0: `npm run build`, `npx vite-node scripts/check-bundle-budget.ts`, `npx vite-node scripts/check-chunk-evaluation.ts` all pass. The latter covers 404 fresh-page/module-worker import orders in 44.23s. See `production-checks.log`.
- `npm run typecheck` passes. Focused tests on the final tree: 10 policy/boundary files / 292 tests, 6 document/automation/preload files / 124 tests, 8 worker/UI files / 129 tests (25 distinct files / 559 tests across bounded runs, including the mock async follow-up (overlapping files were rerun)). Retained logs name every file; no lint, pins, census, gate or full suite was run.
- Browser specs were run against `14f52dc22`; the subsequent mock-only async propagation is covered by the focused tests and final production build/evaluation/browser pass. One file at a time, one worker, port band 37750: `export-decisions.editor-canary.spec.ts` (3 pass, includes 1440×900 and 1280×720), `ux12-open-import.editor-canary.spec.ts` (1 pass), `whole-layer-filters.editor-canary.spec.ts` (1 pass). On `59b50b46b`, the focused `vector-io.editor-canary.spec.ts --grep "Select ▸ Color Range"` scenario also passes: live preview paints without document/History publication, real threshold typing updates the draft, Select commits once, and one Undo clears it (1 pass, 21.4s including setup). No spec edits were needed.
- Export's cold dev pass initially reloaded while Vite discovered jpeg-js; reproduced alone and compared against passing baseline, then fixed with an exact optimizeDeps include. Drop/import initially refused paging because automation had created a blank document before the renderer; baseline passed and preparation fixed it. Both retain passing final evidence.
- Independent source review found and closed cold Library readiness and mock async propagation gaps; the reviewer reported no remaining blockers in `59b50b46b`.
- The production script uses real mouse/keyboard at 1440×900: empty Hub does not fetch renderer; sample opens; Export has a decoded thumbnail; brush creates one History entry and Undo removes it; Color Range opens; Dehaze live preview becomes ready and Cancel leaves History unchanged. Screenshot `production-export.png` was visually inspected.
- Production worker protocols: export/decode retains exact straight-alpha RGBA8 bytes including hidden RGB; size-pack produces a ready 3 × 2 output; recovery encode/decode retains exact RGBA8. A deliberately aborted first renderer fetch publishes no document; a second Open succeeds without reload. `browser.json` retains timings and zero uncaught page errors.

## Decisions for integrator

1. Prepare the install-precached renderer at document creation/open instead of empty Hub boot. Keep the first-stroke and Undo APIs synchronous, and prepare automation's separate blank-document path before publication.
2. Treat native selection, photo-action UI/preview and codec implementations as first-use optional roots with explicit service-worker and bundle accounting. Keep pure shared contracts in neutral assets and Ask-only preparation in the measured Agent root.
3. Compile the reviewed codec workers as main-graph module-worker entries so shared pure codecs emit once. Preserve separate worker instances/protocol state and evaluate worker entries in their real realm.

## Limits and handoff

No provider request, spending, recipient, document format, command id or budget constant changed. This is desktop Chromium evidence; mobile, cross-browser, full offline install/upgrade and the full integrator gate were not run. Only procedural sample/test pixels were available (`tests/fixtures/photos/` contains its README), and no photo algorithm was changed; this is load/workflow proof, not a new photographic-quality qualification.

Optional roots retain the existing first-fetch/offline-cache refusal and retry policy; they are not newly warmed at installation. The renderer stays install-precached. The integrator owns pins, changelog/PLAN/ADR recording, lint/docs/build/bundle/chunk/browser-suite integration gates on the merged tree; no outstanding spec repair is known. The private dev server and custom production server/browser were stopped. The final production receipt is `browser.json`; `browser-before-mock-followup.json` retains the earlier dev+production pass.
