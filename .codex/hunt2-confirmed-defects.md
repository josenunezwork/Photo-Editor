# HUNT2 — Confirmed defects and mutation-proven regressions

Read `AGENTS.md` and `PLAN.md` first. The owner explicitly requested a fresh defect hunt and fixes on 2026-09-12.

## Baseline and scope

Clean `main`, `c960b8a90231e5e693507f5e63741caf48c6f766`, one checkout, Node 26.3.0. HUNT1 is already included. Audit bounds, discarded gestures, resource retirement, pixel math, ineffective gates, misleading contracts, swallowed errors, persistence inverse pairs, accessibility behavior, and work proportional to unchanged data.

Every suspicion must have a reachable production caller and a concrete counterexample before editing. A refuted suspicion is recorded without changing code. Independent discovery is read-only; implementation uses one writer per isolated checkout. Root owns this report, `PLAN.md`, `CHANGELOG.md`, and integration.

## Constraints and acceptance

1. Preserve exact pixels, undo integrity, user data, authority boundaries, existing tests, and every `eslint-disable`.
2. Add a discriminating regression for each fix, execute it against faulty behavior, restore the fixed source byte-identically, and rerun it. Record the mutation and any survivor explicitly.
3. Use minimal behavior corrections. Do not refactor by file size, widen budgets, or make unrelated cleanup edits.
4. Run focused tests and review, `npm run verify`, and the full `npx vitest run --no-file-parallelism` corpus. Run browser checks relevant to the changed production paths. Report every remaining failure and any unrun proof separately.
5. Record exact evidence and integration outcomes below before closeout. No publication or deployment is requested.

## Findings and evidence

## Confirmed corrections

| Defect and reachable consequence | Regression and deliberate mutation |
|---|---|
| Bilinear resampling mixed straight sRGB RGBA. The capped whole-layer filter path restored source alpha over contaminated RGB. | A 2×2 transparent-red/black/white/transparent-green fixture becomes `[188,188,188,128]`, not `[128,128,64,128]`. An actual capped filter caller keeps the first opaque blue edge `[0,0,255,255]`, not `[0,0,191,255]`. Restoring the old bilinear loop fails both. Separate gamma-only and alpha-only mutants also fail. |
| Seam insertion independently averaged straight RGBA bytes. In-cap content-aware enlargement therefore generated dark translucent seams even without resampling. | Unequal-alpha midpoint `[137,0,225,128]` replaces `[127,0,127,128]`; original texels remain exact. Restoring the four original `>> 1` averages fails inserted-texel and hidden-RGB assertions. |
| Explicit recovery Discard emptied the prompt before persistence answered, hiding failed deletions. | Awaited helper tests cover pending, partial/rejected, all-failure, success and retry. Production callback guards retain failed rows, report an accessible error and fence concurrent actions. Restoring the exact original optimistic callback fails the production-wiring test. |
| Library snapshot v1 predates `Document.annotations`; the reader published undefined annotations to unguarded consumers. | Literal legacy records exercise real IndexedDB header/full readers, editable/flattened fidelity and `planDocumentGeometry`. A constructor-derived omission sweep covers additions after v1. Removing only the annotations default produces 2 failures/48 passes; restoration gives 50 passes. |
| Clear Recent Files ignored failed deletion of thumbnails and re-grantable handles. | Real store tests retain MRU on false; mounted MenuBar/ConfirmDialog tests cover visible error, retry and pending submission. Restoring fire-and-forget deletion and unconditional success makes the false-result regression fail. |
| Annotation gesture bookkeeping strongly retained full Documents after their history and tabs were gone. | Real garbage collection with a strongly held control proves two retired models are released while the slice remains alive and idle. Restoring the original Map yields 1 failure/1 pass. A naive reset-on-key-change mutant yields 2 failures/3 passes because Undo loses the original gesture origin; exact command-keyed WeakMap preserves it. Final focused slice/history run: 7 passes. |
| Cull retained every full-resolution preview in unbounded Maps and could display a handle result after navigation. | The shared cache caps backing-buffer ownership at 96 MiB. Actual component tests use the production cache with mocked IO. Disabling LRU eviction, undercounting a subview, bypassing pending-request deduplication, permitting stale publication and accepting completion after disposal each fail a regression. |
| Content-Aware Scale used a captured document after the busy yield, ignored a refused history publication and reported success while retaining a provisional layer. | The callback now checks exact document/compositor identity and active raster work before readback, and disposes a layer whose commit returns null. Production helper tests and ordered callback contracts cover admission, cleanup and success. Inverting document identity fails a compiling runtime test; reversing the missing-witness branch fails the callback guard. |
| Worker source maps embedded application source bodies despite the distribution privacy contract. The worker has an independent Rollup output which lacked the main output's exclusion. | The existing 55 config/privacy tests passed on the baseline while its real artifact failed inspection. The new test invokes the production Vite config. Removing only the worker `sourcemapExcludeSources` flag fails the assertion; restoration gives 56 passes. Rebuilt standalone and agentic worker maps contain 29 source paths and zero source bodies. |

Annotation source SHA-256 before and after both mutation restorations: `b2c2260794322f35ae5f972ee3f84206907a0762989266bf18c3e9505ab1d35d`.
Library migration source SHA-256 before/after restoration: `d5e790b2681c3f7e13babc4fd3df835b3f17367006bbc2f4a5acb733df5220ce`.
Recents store source SHA-256 before/after restoration: `5b403c798e3a0aba7d3e534e4fb5849a1ca0dce0283d39e1b9d551215cb980e4`.
Recovery CanvasView source SHA-256 before/after the original-callback mutation restoration in its isolated branch: `a7b97cb0b0b76287db7fd876d9a648b31ea4bf572191dd9752a2707d80d0a8a2`. After the pending-dialog follow-up and its mutation restoration: `2d2bad3c6210616a892dea2c7898a677bf83900ed99662f007bbfe27c703b1d3`. These are isolated-branch receipts; the integrated CanvasView also contains the independent scale fix.

The Library writer/reader comparison was checked against history: snapshot v1 shipped in `fcc3a8ce` with 12 top-level Document fields; `annotations` arrived in `7e0eab19` and the whole-document structured-clone writer learned it automatically while the reader did not. The current constructor has 15 fields. The generated omission sweep identifies exactly `annotations`, `layoutFrames`, and `lutAssets` as post-v1 additions, preserving the existing migrations for the latter two.

Review found and corrected two additional problems before final acceptance: the recovery dialog's enabled Close button contradicted its pending-dismissal fence (now hidden and explicitly nondismissable while pending), and zero-alpha canonicalization in the initial pixel fix destroyed exact hidden-RGB endpoints. The final interpolation preserves hidden RGB at continuous alpha zero and still unpremultiplies positive alpha that rounds to zero. Removing the dialog props fails its guard; reinstating the alpha-byte-zero black branch fails four pixel cases. Final pixel source restoration SHA-256: `397377bad24536da30f22d6b827a6ad77ab55bbfa310d117ca761cf377c65928`.

Review also traced Clear Recent Files' second persistence half: the localStorage helper swallowed `removeItem` errors. It now returns failure and leaves the MRU visible for retry after an incomplete erase. Restoring swallowed failure produces an expected-false/received-true failure; restored source SHA-256: `cfa215f5672c3b680542106351f342d2c7eeafb78be6d850c5125a006c050ba4`.

An independent Chromium smoke of recovery deletion used a separate Vite/cache/port (43927), seeded a checkpoint with production `saveRecoverySession`, faulted real `IDBObjectStore.delete`, observed pending controls and the retained failure alert, then restored deletion and retried. The dialog closed and production `loadRecoverySessions` returned zero rows; no console/page errors were observed. This closes the real UI/storage-failure proof separately from source wiring tests.

The initial Content-Aware Scale source mutant renamed the guard symbol, which also broke compilation; that was not accepted as the sole guard proof. A later compiling `===`→`!==` identity mutant fails the production-helper runtime assertion. Final helper restoration SHA-256: `a56f6c2af955cbca5b355cc84fa86c249057153793b4e20bfaf91ff8de427217`.

Cull review rejected the initial unmount test's console-warning oracle: React 18 does not reliably warn after unmount, so the assertion could survive a broken cleanup. The strengthened component test observes the real cache's `dispose()` and late retained bytes; removing the production disposal call makes it fail. StrictMode setup now creates a fresh cache and rearms the mounted flag; making that flag remain false fails the real handle-preview render test. A request-identity fence replaces accumulating invalidation tombstones. Its same-key prune/reload test rejects a delayed obsolete result; bypassing request identity makes the test fail. Final Cull suite: 11 passes. Final restored source hashes: component `723a6d3ecce2747e03fcba31073334e4725ecc97ae464407862d2bbe5e306617`, cache `661cb679547577bbce1c074c84dc9a4560e4565257fb10da66b81e5bd13dc130`.

Worker privacy attribution used a clean baseline worktree at `c960b8a9`: `npm run build` exited 0, then `npm run privacy:inspect:dist` exited 1 because `wholeLayerFilter.worker-CPMZL48o.js.map` contained 27 source paths and 27 nonempty source bodies. History shows the main-output exclusion in `59e704d4e` and the later independent worker output in `e98779863`. The correction adds the same exclusion to that output. Restored source hashes: `vite.config.ts` `b0a8c8f15f07500024eb2caa0f0f0f30a38e3188aad0c1faca38592cfe1aae38`; its config test `9e6f10e7d3b2c5dfabdf202d371e717e08ea8943810ecb1a80e62dde3c531f64`.

### Measurements

- Ten 4096×3072 RGBA8 Cull previews retain `503,316,480` bytes (480 MiB) under the former maps. The new retained-cache bound is `100,663,296` bytes (96 MiB); the currently displayed buffer and already-started IO remain separate owners. These APIs cannot abort already-started IndexedDB/decode work; invalidated results are discarded when they settle.
- Isolated `resampleBilinear`, deterministic nonconstant opaque 1000×1000 → 2048×2048, one warm-up and three measured runs: incorrect old interpolation 40.000/39.556/40.055 ms; direct corrected math 1345.854/1342.695/1361.144 ms; exact 256-entry decode lookup 409.670/300.935/290.337 ms. Correct interpolation is slower than the old incorrect algorithm; no whole-operation speedup is claimed. The lookup matches the pre-lookup correction over all 2,852 output bytes in a deterministic mixed-pixel fixture. Exact color encoding remains the remaining per-pixel cost.

The annotation GC fixture initially had a harness bug (reading `.history` from `pushCommand`, which already returns HistoryState). That setup error was corrected before recording the substantive baseline failure. The final retention assertion fails on retained Documents, not on harness setup.

## Rejected or separate findings

- The old PERF follow-up claiming `CanvasView` lacks a `planCarveWorking` wiring guard is stale: `CanvasView.deferredPixelWork.contract.test.ts` now pins the source/target scaling (5 tests passed).
- GPU distortion, effect fades, selection clipping, regional blur, Gaussian pyramid upsampling and Studio cover/contain sampling already use the required premultiplied operands. No changes.
- Recovery's top-level model migration, FBO idle retirement, publication witness retention, mask generations and short ICC views were already fixed before this baseline. No duplicate fixes.
- The `.gimpshoproj` project metadata writer/parser field sets are symmetric. No change. Library saved-selection omission was not classified as a defect because the documented persistence guarantee names native `.gimpshop`.
- Small procedure handoff replay tombstones are intentional. No deletion policy was invented.
- Provider cassette replay has zero recordings and explicitly reports `skipped`, `cassette-corpus-empty`, and `UNGATED` in CI. The check exits zero by documented policy; this is an acknowledged missing proof stream, not hidden coverage. No fabricated recordings or policy changes. Its focused gate tests passed 22/22 together with the carve guard.
- The CDP IME capability skip is not always true: the browser test ran and passed (1 passed, 0 skipped).

## Integration verification

All confirmed fixes and review corrections are integrated on local `main`. Production source was frozen at `e195e91b5e9735290bfae215ec2bdb6ba2e389c5` throughout the final full corpus and browser runs. The remaining closeout changes are prose only. No push or deployment was requested or performed.

**Qualification correction.** The worker builder edited shared main despite being assigned an isolated checkout, while the first serial suite was running. That provisional run passed but is not accepted as final proof. Root stopped further agent edits, reran verification, and repeated the entire serial corpus on the settled source. All subsequent browser suites ran sequentially with no tree edits. This is a deviation from the planned checkout ownership, not evidence of a test failure.

| Command / check | Settled-source result |
|---|---|
| `npm run verify` | Exit 0: both typechecks, lint, import lint, docs, UI contract, parity, automation/artifact/hosted guards and build. Vite build 9.68 s. |
| `npx vitest run --no-file-parallelism` | 1,401 files; **17,614 passed, 32 skipped, 0 failed**; 497.47 s. Includes native GPU and process-boundary tests. |
| `npm run test:e2e` | **148 passed**, 3.7 min. Desktop, narrow and hosted projects. |
| `npm run test:e2e:agent-run` | **235 passed**, 7.5 min. |
| `npm run test:e2e:agent-run:shipped` | **21 passed**, 1.9 min, against its freshly built standalone artifact. |
| `npm run test:e2e:agent-run:agentic` | **24 passed**, 1.6 min, against its separate built artifact. |
| `npm run privacy:inspect:dist` | Exit 0, standalone policy, rerun after the shipped suite rebuilt `dist`. |
| `VITE_AGENTIC_BUILD=true GIMPSHOP_PRIVACY_DIST=dist-agentic npm run privacy:inspect:dist` | Exit 0, agentic policy. Both emitted worker maps have zero embedded source bodies. |
| `npx vite-node scripts/check-bundle-budget.ts` | Exit 0; byte, shape, WASM allowlist and install-precache checks pass. No existing budget changed. |

Final gzip inventory in decimal kB: entry **208.34 / 340**, boot **535.83 / 700**, install-precache **1115.25 / 1126**, Agent Run on demand **637.14 / 642**, non-Agent on demand **350.91 / 351**. The last category has only **0.09 kB** headroom. WASM remains **18,702.12 kB raw / 5,677.24 kB gzip**, within its existing limits and hash allowlist.

The independent final-diff audit found no weakened existing test, deleted `eslint-disable` (105 at both baseline and final production commit), or raised gate threshold. The recents UI tests control the store action and dialog; production storage handling is proved separately by the real slice/helper tests. Recovery additionally has the real Chromium/IndexedDB fault-injection smoke recorded above. Pixel tests cover transparent exact-coordinate behavior indirectly; the reviewer's specifically named 3→5 exact-center fixture was not added because no remaining incorrect behavior was found.

No executed final check remains red. The existing 32 skips remain; the empty provider cassette corpus remains explicitly ungated. Coverage instrumentation and billed live-provider evaluation were not run, and these results are not a deployment qualification. HUNT1's intermittent series-intent scenarios passed in this full browser run (5.2/6.9/8.5/7.4 s for the four line-340 cases); their prior intermittent mechanism remains undiagnosed. No timing, retry, or oracle relaxation was used to obtain these results.

Full command output is retained in local `/private/tmp/photo-hunt2-final-{verify,unit,bundle,privacy}.log`, `/private/tmp/photo-hunt2-{default,agent,shipped,agentic}-browser.log`, and `/private/tmp/photo-hunt2-agentic-privacy.log`. These are temporary local receipts, not durable CI artifacts; this report retains the terminal outcomes and measurements.
