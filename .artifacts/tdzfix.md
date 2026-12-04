# Pre-mortem

Scope: repair production module initialization, with no image-operation, provider, publication, or command-text changes. Recorded before product edits. Initial shell checks found a clean cx/tdzfix at 8105d978c and 105 GiB free.

1. Photo regressions: cannot arise from changed algorithms because no algorithm changes are allowed. Catch accidental range changes with exact table equality and existing validation tests.
2. Offline/live mismatch: the affected step is JavaScript module evaluation, not provider execution. Catch it by evaluating actual emitted production chunks, cold and after entry, in Chromium for both build modes.
3. An overbroad guard disables ordinary work: add no product guard. Existing range and setup-command behavior is covered by focused tests.
4. Neighbor/pixel corruption: no pixel or publication path changes. Preserve the same range data and object identity, and run the required runtime/worker tests if shared engine code is touched.
5. Bundled ideas: one repair class, removal of cross-chunk eager reads. Test each of the two reported early reads independently.
6. Invented pass bars: use existing production chunk and bundle checks unchanged, with measured baseline outcomes.
7. Model/judge failures: cannot happen because no model or judge runs are part of this repair.
8. Noisy measurement: no visual-score or latency gain claimed. Deterministic initialization, table identity, and command output are the gates.
9. Latency/size: no added model calls or packed worker instructions. Bundle check catches changed chunk size and residency; no forecast is used as a gate.
10. Lost report: verdict first, explicit commit SHAs, durable text receipt and bisect results.
11. Held-out exposure (including 11b/11c): no fixture directory walks, listings, globs, or photo reads. Code search uses git grep on explicit source/script paths.
12. Non-executing guards: isolated imports must execute the registry and copy module. Delayed dependency getters count reads; production checker prints its actual import-order count.
13. Unbounded lane: one startup-repair item, with bisect, focused tests, production proof and explicit remaining blockers.
14. Port collision: production checker and final preview bind an OS-selected loopback port, with strictPort for preview.
15. Paid artifacts: cannot happen; spend remains zero.
16. Opt-in-only gain: verify standalone and agentic production startup, including default Projects. No image-quality claim.
17. TypeScript drift: run typecheck and typecheck:scripts before READY.
18. Committed image data: commit only source/tests and text/numeric receipts; any browser screenshots remain ignored.
19. Saved-Look identity: run methodLocalCatalog.test.ts. If extracting source data, prove identical data and behavior before updating an equivalence hash; pin the extracted source too.
20. Fixture-enumerating tests: exclude projectMethodShare.test.ts and methodLocalCapabilityParity.test.ts; they remain integrator-only.
21. Live check: unnecessary if the repair demonstrably preserves live-operation data and logic. No paid run is needed for this startup-only repair.
22. Repository walks: no lint:imports or full gate. Only the explicitly requested production build, chunk evaluation and bundle step are run.

Additional risk: a moving origin/main invalidates proof. Fetch/merge before final production validation; record the merged revision.


# Result and cause

Production startup repaired on source commit `4e364462970e4910a5e7301cc1da7358dfc07c74`. Standalone production build, chunk evaluation and bundle guard pass. Agentic production build and chunk evaluation pass; its existing oversized chunks remain a separate integrator issue, quantified below. No checks or budgets were weakened.

First bad merge: **8811829925a19ffb624aa703875b77ca479125ed**, merging `cx/pausecopy` (source commit `475e99ab6`). Parent `9fb0ebd5c070e0f16f54e8732e77e2bfd12dec12` passes. A new import in `automationJobsCopy.ts` obtained “Paused” from `project-methods-lazy/projectMethodRunControlCopy.ts`; that directory is pinned to the heavy Review chunk by Vite. A text-only change therefore closed a production chunk cycle.

The emitted baseline loop is:
`agent-run-Cxf0R-Fy.js → assets/projectMethodBatchProtocol-UUD2LWkW.js → project-methods-e4luqHQ-.js → project-method-CXswGpYC.js → agent-run-Cxf0R-Fy.js`.

The reported `gi` is `GENERAL_IMAGE_WORKER_ORIGIN`, read by the top-level setup-command construction in `generalImageConnectionCopy.ts` through `engineSetupCommand`. The registry's range source and consumers also cross the `agent-image-task ↔ agent-run` cycle: `operationRegistry.ts` reads `CREATIVE_ASSIGNMENT_CP2_FIELD_RANGES_V1` from `assignmentValidation.ts` during `toneParameter` initialization. Successive rebuilt source maps exposed two further eager reads previously hidden by those exceptions: `UPSCALE_MODEL_SCALE` from `upscale.ts`, and the top-level `GeneralImagePhotoWarmup.tsx` subscription to `generalImageSessionSetup`. Minified names change with each build; the same reported `Qs` represented different values across rebuilt artifacts.

# Bisect evidence

Ran first-parent `git bisect` from known-good `bdaa4cb97` through failing `8105d978c`; each probe ran an actual production build and the unchanged `scripts/check-chunk-evaluation.ts`. Exit codes:

| Revision | Result |
| --- | --- |
| 8105d978c | 1, failure reproduced |
| 816b91273 | 0 |
| 42f940557 | 0 |
| 7e143c158 | 0 |
| f8aa80129 | 1 |
| 881182992 | 1, first bad merge |
| 9fb0ebd5c | 0, first bad merge's parent |

Original failing head evaluated 474 orders and reported 18 range-table errors and 32 origin errors. Logs and the complete bisect transcript are under `.tmp/tdzfix/` (ignored, local evidence).

# Changes

- `src/ui/projects/projectRunStatusCopy.ts:1`: dependency-free shared “Paused” copy. Activity, waiting summaries and the lazy Review control consume the same string without importing the heavy Review graph.
- `src/lib/automation/core/modelOperationRanges.ts:10`: exact existing frozen model bounds, extracted without changing values. `assignmentValidation.ts:1` retains its public export and validators; `operationRegistry.ts:2` imports the leaf directly.
- `src/lib/automation/core/upscaleLimits.ts:2`: existing upscale limits in a neutral leaf; upscale, registry, layer contract and raster consumers import it. Keeping the file outside the `generalImage/` manual-chunk prefix prevents a new heavy dependency.
- `src/ui/automation/agentRun/generalImage/generalImageConnectionCopy.ts:40`: compute setup/doctor commands when accessed after initialization. Command function and expected command text are unchanged.
- `src/ui/automation/agentRun/generalImage/GeneralImagePhotoWarmup.tsx:19`: begin the module-lifetime session observer after the first component mount. Preserve the cache cleanup observer across unmounts, including disconnect/reconnect while unmounted.
- Added focused cold-import, table/identity and manual-chunk routing regressions. Updated only the saved-Look equivalence mapping and added an explicit source pin for the extracted bounds; the product implementation digest is unchanged.

Source equivalence receipt: `.artifacts/tdzfix-source-equivalence.json` records all eight comparisons true against `8105d978c`, including exact range-table text, validators, registry/raster/layer-contract bodies, upscale functions, warmup capture/sharing body and setup-command function. This proves preservation of those source bodies, not a measured pixel comparison or an image-quality gain.

# Verification

Node **24.20.0**; all heavy commands used the shared slot limiter. No provider calls or spend.

| Check | Result |
| --- | --- |
| `npm run build` | PASS, standalone, 44.58 s Vite build |
| `npx vite-node scripts/check-chunk-evaluation.ts` | PASS, standalone, **506 fresh-page orders / 55.68 s** |
| `npx vite-node scripts/check-bundle-budget.ts` | PASS, standalone, all structural/provenance/offline checks |
| `VITE_AGENTIC_BUILD=true npm run build` | PASS, 43.82 s Vite build |
| Agentic chunk evaluation | PASS, **492 fresh-page orders / 50.74 s** |
| `npm run typecheck` | PASS on final source |
| `npm run typecheck:scripts` | PASS on final source |
| Full `src/automationRuntime/generalImage` + `scripts/generalImageWorker` | **212 files passed, 1 skipped; 2911 tests passed, 6 skipped**, 192.48 s |
| Final registry/upscale/layer-contract/runner/catalog tests | **5 files, 75 passed** |
| Manual-chunk leaf routing | **1 file, 3 passed** |
| Warmup, cold initialization and catalog | **3 files, 33 passed** |
| Activity/waiting/Review copy | **5 files, 85 passed** |
| Connection copy and upscale initialization regressions | **4 files, 37 passed** |
| Connection status and task-entry UI | **2 files, 69 passed** |
| Layer contract and upscale runner | **2 files, 50 passed** |

Some focused groups overlap; they are not summed. The full engine-folder total is one complete final-source run. It includes runtime 828 passed/5 skipped and worker 2083 passed/1 skipped. `methodLocalCatalog.test.ts` passes all 15 cases and is included in the final 75-test group.

Before fixes, Activity/waiting cold imports failed twice; bounds/registry regressions failed twice; unavailable-origin/upscale regressions failed twice; warmup cold import failed once. After fixes, the cold registry test constructs all five tone schemas and counts **5** range reads while forbidden validation/upscale imports remain unused. Connection-copy import counts **0** origin reads, then both command getters count **2**. Warmup cold import counts **0** session-store reads; behavioral tests exercise normal warmup, deduplication and disconnect/reconnect. The routing regression executes the real `manualChunkForPinnedSource` for **3** leaf paths. Production import-order coverage exercises the emitted code, not only source transforms.

## Production browser verification

Both preserved final production artifacts were opened in one headless Chromium worker at **1440 × 900**, each in a fresh context and on a separate OS-selected strict preview port. Both displayed the app shell and Projects empty state; mouse navigation opened the creation dialog, keyboard input entered a name, and Cancel closed it. Both had **0 error boundaries, 0 page errors, 0 console errors, 0 external requests**. Inspected both Projects screenshots visually; no startup overlay or error UI appeared.

The first script attempt used the wrong empty-state button label and timed out after Projects had already loaded. Corrected the selector from “New Project” to the observed “Create your first project”; the complete second run passed in both modes. This was a test-selector error, not an application failure. Raw numeric browser results are committed in `.artifacts/tdzfix-browser-results.json`; screenshots remain ignored under `.tmp/tdzfix/`. No document was created. All preview servers and Chromium processes launched by the script were closed, and no checker/server process from this lane remained.

## Bundle limits

| Metric (gzip unless noted) | Standalone final | Ceiling |
| --- | ---: | ---: |
| Entry | 303.53 kB | 450 kB |
| Boot | 692.82 kB | 950 kB |
| Precache JS | 1659.14 kB | 2500 kB |
| Precache storage, raw | 5.84 MB | 10 MB |
| Largest first-use chunk | 424.67 kB | 425 kB |
| Largest first-use closure | 1496.07 kB | 1500 kB |

Standalone closure headroom is only 3.93 kB and largest-chunk headroom only 0.33 kB; the integrator must regenerate pins and recheck the merged batch.

The **agentic bundle guard is still red**. Rebuilt `8105d978c` in the identical agentic mode to verify that these large violations predate this repair:

| Agentic metric | Baseline 8105d978c | Final 4e3644629 | Ceiling |
| --- | ---: | ---: | ---: |
| Agent image task | 634.43 kB | 634.71 kB | 425 kB |
| Agent run | 444.77 kB | 444.88 kB | 425 kB |
| Largest closure | 1823.86 kB | 1825.93 kB | 1500 kB |

Final agentic entry 305.03 kB, boot 694.54 kB, precache JS 1663.96 kB all pass their ceilings. Baseline also fails a precache-to-lazy static-import boundary via `projectMethodBatchProtocol → project-methods`; this repair makes that structural guard pass. No budget changes, source golfing or check exemptions were made.

# Pre-mortem outcome

The real failures were bundled initialization hiding multiple earlier reads (2, 5, 12), manual-chunk placement pulling a heavy graph into a leaf (9), and an initially stale equivalence mapping caught by the saved-Look digest test (19). The first cold-import warmup test also polluted a later dynamic-import test in its file; placing it in an isolated test file removed that interference. Each final check then exercised the intended path. The scope took longer than the 90-minute target because each hidden read required another actual production build/import-order run; the delivered item remains one end-to-end startup repair. No held-out directory was listed or walked, no image was manually opened, no safety guard was weakened, and no paid experiment was run.

# Decisions and handoff

No product, permission, spending, image-math or persisted-format decision changed. Shared startup values belong in dependency-free modules outside optional manual-chunk prefixes; mount-dependent observers must not access cross-chunk stores at module evaluation.

No specification needs repair. No ADR, changelog, PLAN, docs index or mechanical pins were edited, as required for this lane. The integrator owns pin generation and merged-tree checks, including the separate pre-existing agentic bundle overages. `projectMethodShare.test.ts` and `methodLocalCapabilityParity.test.ts` were not run because their loaders enumerate photo fixtures; they remain integrator-only. No full unit corpus, lint, gate, deployment or paid/live image-quality test was run.

Fetched and merged `origin/main` before final handoff; latest remote revision remains `8105d978c8b679dcbb02445fa52aca995ee1f347` and merge reports already up to date. No push.

Source commits:
- `9b90e51094b97f86b01e73f9576cfff04791b698` shared status leaf
- `54167f30aeda5ccb79518ab78c5cbe2904926b70` bounds leaf and identity tests
- `c91364be30a01a2be8d5c5516e0fd60a5463aa57` deferred commands and upscale bounds
- `ef25668fe50a7d689de3a7e9f9c24f2c0b000bdd` mounted warmup observer
- `4e364462970e4910a5e7301cc1da7358dfc07c74` neutral upscale leaf and chunk routing regression
