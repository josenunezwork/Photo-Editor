# CC8 — Experience and release evidence

Program: [Creative Continuity](north-star-creative-continuity.md). Its wave schedule, shared ownership and central release gate govern this spec.

Status: all-wave targeted native browser evidence and quiet timing are recorded here, in the feature lane reports and in the program evidence map. The central full-wave gate passed at `e1469779`; the final artifact checks also pass as recorded in the program closeout. No human study or live-model quality result is claimed; the 3 MP regional latency targets were measured and missed.

## Read first and order

Read `AGENTS.md`, `PLAN.md`, `docs/agents/spec-authoring.md`, `docs/agents/e2e-discipline.md`, `docs/agents/verify-baseline.md`, `docs/agents/bundle-audit.md`, `tests/runner/README.md`, then the merged CC contract and applicable implementation packets. Contract/schema merges before dependent browser implementation. CC8 works alongside each wave in its own checkout; CC9 integrates after packet checks. No two writers share a checkout.

## Why and goal

The evidence gap is concrete: `docs/benchmarks/agent-task-success/README.md:8–19` excludes subjective quality and release claims. `src/lib/automation/studio/lab/labBlindReview.ts:34–83` distinguishes shipped-renderer images from inadmissible lab glyph-coverage renders. `docs/agents/e2e-discipline.md` records actual pointer-capture, focus, mask-orientation, and phone-overlay failures that synthetic events missed. `tests/runner/README.md:3–7` requires fresh worker/process isolation. These establish boundaries, not a measurement of the proposed experience.

Goal: prove the continuous first-result/first-correction path preserves the decisions it promises, then measure whether people prefer the resulting work and effort to current Canvas Reply. Report unsupported claims honestly; do not reshape fixtures to make a baseline pass.

## Ownership and coordination

| Owner | Exclusive responsibility |
|---|---|
| Packet implementer | Co-located module/component/parser/numerical tests beside its owned production files; exact parameter and mutation semantics. |
| CC8 | Implemented `tests/e2e/cc-first-correction.agent-run.browser.spec.ts` and shared `tests/e2e/cc-fixtures.ts` (ownership explicitly transferred by root); proposed `cc-instruments.agent-run.browser.spec.ts`, `cc-visual-planner.agent-run.browser.spec.ts`, `cc-series.agent-run.browser.spec.ts`; proposed `tests/creative-session-lab/` study protocol, render manifests, and scoring/report apparatus. No production edits. |
| CC9/root | Shared fixtures, `tests/e2e/helpers.ts`, existing shared specs, Playwright/Vitest configs, package scripts, all chunk registration files/tests, PLAN/CHANGELOG/spec index, integration checkout and release report. CC8 submits concrete patches/requirements; CC9 alone applies them. |

You are not alone: preserve sibling edits, reuse agreed seams, and request ownership transfer before editing outside this table. Do not create a second taste ledger or change existing benchmark scores. Lab files needing automated tests require CC9 discovery registration. Proposed browser filenames deliberately end `agent-run.browser.spec.ts`; a bare `cc*.browser.spec.ts` is silently uncollected by current configs.

## Fixtures and wave exits

CC9 freezes a fixture manifest with source/license, dimensions, orientation, color space, alpha, raster/mask resources, accepted-region bytes and hashes. Use a small asymmetric numeric image with top/bottom markers, saturated patches, transparent edges, a feathered region and its complement; retain one full-resolution portrait with fine boundaries for GPU/resource assertions. Use participant-authorized real photos for quality evaluation. Compact interaction fixtures cannot substitute for full-size resource proof.

| Wave | CC8 named scenarios and required evidence |
|---|---|
| Contract/schema | Packet tests reject unknown fields, non-finite/out-of-range values, wrong source/revision/mask identity, and unaccepted regions; no durable record becomes authority. Freeze preserve semantics and tolerances before rendering work. CC8 reviews a source-to-test map; no browser-credit claim yet. |
| First correction | **CC-F1 First useful frame:** whole-photo audition before region setup, then one accepted region plus preserved complement and continuous correction; preview causes no store/history publication. **CC-F2 Preserve survives correction:** independently measure protected pixels and the unchanged complementary treatment against the correct baseline. **CC-F3 Keep is exact:** committed graph/frame matches the displayed candidate and one declared undo transaction; double activation cannot duplicate it. **CC-F4 Stale and partial:** invalidate while preview/render is pending and inject failure before publication and between resource preparation and publication; no silent partial success. |
| Instruments + alternatives | **CC-I1 One control, bounded effects:** pointer drag and keyboard steps use identical closed clamps; displayed value, candidate fingerprint and committed value agree. **CC-I2 Alternatives remain distinct:** switching twice, cancelling, and correcting preserves selected treatment identity; no unselected branch leaks. Machine difference establishes distinct renders, never meaningful creative variety. |
| Visual planner | **CC-V1 Proposed is not executed:** prerecorded valid/invalid visual-planner responses traverse actual parsers/admission; invented numbers, masks, unsupported operations and stale references refuse as the merged contract requires. **CC-V2 Evidence follows frame:** observations belong to the displayed revision; late responses cannot replace a newer correction. Route-controlled responses prove integration, not live-model quality. |
| References/series + adaptive batch | **CC-S1 Reference stays scoped:** removal/replacement and unrelated photos invalidate binding without changing authority. **CC-S2 Six-photo story:** mixed-light set includes sunset and monochrome exceptions; per-target evidence, explicit counted grant, version availability, stop/resume and failed-target behavior remain truthful. **CC-S3 Restore one result:** restore a failed target without undoing accepted siblings; no partial batch described as complete. |

First-correction exit is independently usable; later waves cannot compensate for its failure. Batch tests begin only after reference/series contracts merge; no pretend per-image adaptation from identical parameters.

## Browser and numerical obligations

Across F1–F4 use real Playwright pointer/touch/keyboard input on desktop and 375×812. Pin target centers with `elementFromPoint` after peek-strip growth, pointer-capture behavior, focus ownership, arrow keys not nudging the canvas, Escape addressed to the owning control, and focus return after Keep/cancel. Capture live announcements before the action; avoid sleeps and DOM-only “render settled” signals.

Prove masks are real data resources, not matching IDs alone: readback orientation, channel interpretation, dimensions, hash/currentness, empty/full masks, feather and complement. The numeric oracle must derive expected output independently of the candidate builder. Check mask composition at document coordinates through real WebGL, with full RGBA/alpha evidence and a documented format-specific tolerance. Define whether “exact” means source bytes, graph invariance, or output pixels; zero-tolerance byte preservation cannot silently become perceptual similarity. If GPU conversion prevents the proposed exact promise, narrow the product promise before release.

Cover RGBA16F and available RGBA8 fallback separately; record actual backend/extensions, and mark unavailable modes unverified. Never claim a software mock proves GPU fallback. Test document switch, user edit, mask replacement, cancellation and context loss while work is outstanding. Assert command/resource counts as well as UI text. Verify native undo/redo, candidate cancel, and existing Instant/review posture interoperability separately; reopening/reload must restore safely or explicitly expire the session, never recover authority from storage.

Load-bearing mutation: in an isolated throwaway checkout, bypass the source-revision comparison at candidate publication. CC-F4 must fail on actual executor entries or document/history change, not just copy. Record exact symbol/line after implementation, command, red assertion, original/restored SHA-256. Restore before further checks; no mutants in the integration tree.

## Execution and central gate

Lane checks are targeted, for example:

```sh
npm test -- --no-file-parallelism <owned-test-path>
npm run test:e2e:agent-run -- tests/e2e/cc-first-correction.agent-run.browser.spec.ts --list
npm run test:e2e:agent-run -- tests/e2e/cc-first-correction.agent-run.browser.spec.ts
```

Paths in these commands are proposed until created. Confirm all new titles are collected. Preserve fresh files, browser contexts, process-sensitive exceptions and credential subprocesses. Do not alter active TSP runner qualification, isolation, fixture precision, sample counts, retries or coverage floors. Each worktree has its own dependencies/cache/server; no HMR writes during browser checks.

CC9 reserves one quiet integration checkout and one heavy-test slot, freezes the wave commit, then runs this existing gate ONCE per wave:

```sh
npm run verify:full
```

At `package.json:15–29`, this expands to `npm run verify`, full serial Vitest via `npm run test:coverage`, both `npm run test:e2e` and `npm run test:e2e:agent-run`, `npm run privacy:inspect:dist`, and `vite-node scripts/check-bundle-budget.ts`. Coverage is the full serial corpus; do not add a redundant ordinary sweep. When diagnosing without coverage, the existing equivalent is `npm test -- --no-file-parallelism`.

Before an Agent/chunk-affecting wave ships, CC9 additionally runs `npm run test:e2e:agent-run:shipped`; run `npm run test:e2e:agent-run:agentic` for an affected agentic artifact. These build artifacts and must run sequentially on frozen source. No billed provider call is authorized by this plan.

Capture complete logs/discovery/outcomes and preserve failures before another config overwrites artifacts. A failure gets targeted reproduction and baseline attribution first; rerun affected gates after fixes, with a fresh complete gate only when integration changes invalidate its coverage. No repeated green sweeps. Baseline/final bundle builds use CC9-scheduled quiet slots; quote all five budget numbers and shape/static-boundary status, respecting the >2 kB escalation and CC9-only registration. No performance benchmarking under fleet load; record invalid/sleep-interrupted timing as invalid.

## Humane experience experiment

After first-correction automation is green, pilot with eight volunteers, 40 minutes maximum each, break/stop anytime. Explain that the system is being tested; obtain consent for recording and image use. Give neutral tasks without interface coaching; record any assistance. Compare current Canvas Reply and candidate on matched photos with counterbalanced order.

Each participant performs two task families in both versions: first useful portrait correction; inviting but believable food; genuinely different portrait directions; coherent six-photo story with exceptions. Run only families implemented in that wave; deferred tasks remain untested. Capture time to first self-identified worthwhile result, required decisions, correction turns, abandonment, constraint violations, final willingness to publish, and reasons for preference. Do not prompt participants to call it magical.

Three independent relevant practitioners review anonymous real final renders against briefs, with ties allowed and no author/model labels. Report per-task preference counts, quality dimensions/spread, all failures and assistance; small pilot findings guide decisions, not population claims. Label capture source: shipped renderer, prototype renderer, lab coverage model, replay, or live provider. Source fixtures and generated scorecards cannot establish aesthetic quality. Never fabricate participants, scores, or a completed review.

## Release report

Report separately: **code complete** (scoped path implemented); **automated verified** (exact commit, collected cases, gate/artifact coverage, backend and gaps); **experience evaluated** (actual participant/reviewer counts, protocol, task outcomes and limitations). Also state publication status independently. Include files changed, commands, mutation result, byte deltas, remaining work and deviations. Missing human evidence does not falsify functional delivery; it does prohibit claiming proven creative quality or a magical user experience.


## Execution evidence — 2026-09-06

CC8 worked in `/private/tmp/cc-evidence`, branch `codex/cc-evidence`, with independent dependencies and one reserved localhost server. It changed only its new acceptance spec/shared fixture and this owned specification. Product fixes were supplied by their owners and cherry-picked or rebased before each frozen run. The current documentation/discovery baseline is root `973d4d18`; all 13 scenarios are collected there. **The table is evidence across named development stages, not a 13/13 run or a final gate at that latest integration commit.**

### Actual mounted journeys

| Cases | Frozen source dependency and actual result |
|---|---|
| First visible audition, Cancel, 375/390 keyboard Enter/Escape (4) | `1376911a`: 4 passed, 22.1s total. Ordinary local GoalComposer mounts the same session; the visible frame changes before region setup without publishing. Cancel restores the source frame and document/history. Normal Enter adds a newline; no region means no correction submission. |
| Three regional corrections, repeated Keep, native proof, Undo/Redo (1) | `7765e8fe`: passed, initially 35.3s command; later artifact-producing case 28.0s. Real ring → sole explicit acceptance → three corrections. First Keep double-click yields one checkpoint, later Keeps reuse owned layer/effect IDs, and Undo/Redo restores exact prior layer states. Original source bytes and live selection remain unchanged. |
| Proven regional Cancel; transparent source; existing live selection (3) | `7765e8fe`: passed in 5.5s, 3.1s, 4.4s respectively. Cancel returns to the exact source/frame and unmounts the session. Unsupported sources fall back to ordinary reviewed Agent Run with an unchecked approval; they do not silently publish or gain Creative Keep. The live selection is created with a real editor shortcut and stays intact. |
| Actual graphics context loss (1) | `7765e8fe` plus cleanup fix `fae59893` and event invalidation `969ed68f`: 1 passed, 9.5s command (8.3s case). Real `WEBGL_lose_context` emits `webglcontextlost`, `isContextLost()` is true, phase becomes recovery-required, Keep disables, model/history remain unchanged after a keyboard attempt, and console/page diagnostics are empty. |
| First whole-photo Keep → regional Keep → two Undo/two Redo (1) | `c3423c43`, containing whole-photo host `3a39b76e` and final executor fences: 1 passed, 18.6s command (17.2s case). Initial double-click adds one effect/checkpoint on the existing source. Its committed frame matches the audition. Regional correction continues in the same session. Undo/Redo reproduces both states and the original source exactly. Test commit `9d2b4f3e`. |
| 375/390 touch correction, Keep and keyboard focus (2) | `c3423c43` plus compact component `c99db302` and host wiring `ccdb91b5`, retaining phone fit `203cde50`: both passed. Latest strengthened run: 23.8s total (13.0s, 9.2s). Real touch ring, acceptance, correction and center-hit Keep produce one checkpoint. Deliberate composer tap/fill, Tab → Show Correction and Shift+Tab → same composer preserve draft/document; there is no horizontal page overflow. This proves reacquired focus, **not automatic focus after Keep**. Test commits `37716700`, `9c80c7e5`. |
| External edit makes the candidate stale (1) | Same `c3423c43` stage: strict canonical stale assertion passed in 6.8s. Real Select All invalidates the displayed proof, retains the draft, disables Keep/submission and adds no CC command. The earlier implementation reported recovery-required; the exact source-invalidation fix is now exercised. Original assertion commit `5b41d9d8` is replayed on the latest evidence branch. |

The active browser was Chromium with WebGL2 enabled, one worker and zero retries. Functional run durations above were observed under development/fleet load and are **not latency measurements**. The native format actually observed was `rgba16f-float32` (RGBA16F render storage read back into Float32). GPU vendor/driver was not captured; no hardware-backend comparison or RGBA8 fallback proof is claimed.

### Independent pixel evidence and supported bounds

The positive fixture is CC2's canonical asymmetric 8×4 source pattern, replicated by nearest-neighbor to 384×240, encoded as PNG and imported through the normal mounted decoder/upload path. Positive source-byte hashes match actual resource readback. The alpha fixture is a deliberate negative input. No duplicate numeric source pattern or fabricated controller/fixture route was introduced. The normal drawing gesture supplies the accepted mask; its actual committed bytes, dimensions, center and far-corner orientation are inspected.

A test-only pass-through recorder observes the existing `Compositor.captureCreativeNativeSnapshot` method. It preserves its original `this`, call, return and exceptions, clones at most 100,000 pixels per capture, caps total captures, and restores the wrapper in `finally`. It neither substitutes a proof nor drives an extra hidden renderer. The oracle evaluates `C + m(R − C)` independently from the candidate builder using the production-captured reference/parent/revised/candidate frames. Zero-mask channels are compared byte-for-byte against both parent and candidate.

All three corrections observed 79,702 protected, 12,197 fully selected and 261 fractional pixels. Protected-byte mismatches were zero. The largest blend error was 0.0001866958 against the recorded half-float bound 0.00048828125; the chosen reference hash stayed fixed. This is evidence for that bounded fixture and temperature sequence, not arbitrary HDR graphs, 3-megapixel capacity, every mask topology, or aesthetic success. The larger source helper has not supplied those missing proofs.

Persisted execution artifacts live under `/private/tmp/cc-execution/`:

- `cc8-native-negative-7765e8fe`: three native JSON reports with counts, errors, hashes and layer treatments.
- `cc8-gpu-loss-969ed68f`: actual loss-event/phase/model/diagnostic JSON.
- `cc8-phone-keyboard-c99-ccdb`: 375/390 proven-before-Keep and post-Keep composer screenshots plus focus/width JSON. Case folders end `b9f73-n-and-Keep-remain-reachable-chromium-agent-run` and `f8383-n-and-Keep-remain-reachable-chromium-agent-run` respectively, prefixed `cc-first-correction.agent--`.
- `cc8-browser-evidence-ledger.md`: chronological source-attributed evidence. Earlier failures remain in `cc8-browser-0858795c-rejected-phrase`, `cc8-touch-refusal-7765e8fe`, `cc8-phone-203cde50`, and `cc8-gpu-loss-7765e8fe`; none was overwritten to imply an initial pass.

Those failures identified a compiler/placeholder mismatch, photo occlusion during ring marking, unreachable phone Keep, and a missing context-loss UI notification. A separate cancellation/fallback expectation error was corrected in the test. Screenshot review still flags excessive photo shrink at phone width (27%, roughly 104×65 for this source); controls are functional, but phone visual polish is not declared complete from these results.

### First-journey checkpoint: commands and then-remaining evidence

Executed focused commands use the existing runner:

```sh
npx eslint tests/e2e/cc-fixtures.ts tests/e2e/cc-first-correction.agent-run.browser.spec.ts
npm run test:e2e:agent-run -- tests/e2e/cc-first-correction.agent-run.browser.spec.ts --list
npm run test:e2e:agent-run -- tests/e2e/cc-first-correction.agent-run.browser.spec.ts --grep 'CC-F2:'
npm run test:e2e:agent-run -- tests/e2e/cc-first-correction.agent-run.browser.spec.ts --grep 'CC-F2 initial Keep:'
npm run test:e2e:agent-run -- tests/e2e/cc-first-correction.agent-run.browser.spec.ts --grep 'CC-F2:|CC-F3|CC-F4'
npm run test:e2e:agent-run -- tests/e2e/cc-first-correction.agent-run.browser.spec.ts --grep 'CC-F5 touch:'
```

Scoped lint passes. Latest discovery reports 13 tests in one file. Earlier scripts typechecks exposed sibling test diagnostics that were reported to their owners; no latest full typecheck or full-suite pass is inferred from discovery. Port 4193 leases are coordinated directly with CC7 and released when the focused command stops; no shared-checkout HMR edits or duplicate servers are used.

**Historical checkpoint, superseded by the advanced records and program evidence map:** still owed at this first-journey stage: instrument pointer/numeric/keyboard continuity and exact Keep values; actual-render distinct alternatives and retained/new-reference invalidation; reviewed provider request/late-response parser-to-canvas integration; reference save/reload/remove and later-photo application; counted series grant, partial targets, stop/resume and restore boundaries. CC6/CC7 own their deeper feature scenarios; CC8 verifies cross-feature handoffs without claiming their source tests are browser evidence. Pending negative evidence also includes forced partial publication, the isolated mutation-test sensitivity check, RGBA8 fallback, and broader full-resolution/GPU resource behavior.

At this first-journey checkpoint, the root's quiet `npm run verify:full` gate had not yet run. Its later successful execution and the separate standalone/agentic/hosted artifact checks are recorded in the program closeout. No redundant full sweep was launched by CC8.

Historical checkpoint states: the bounded local path was implemented and targeted automation verified; the then-current all-wave/full-gate readiness was pending. At this checkpoint, human participants/reviewer ratings, live-model creative quality and quiet latency were pending; the later quiet timing section supplies the latency distribution. Synthetic source fixtures prove mechanics, not preference or “magic.” The proposed 150ms/1s latency targets were then unmeasured. The later timing record supplies actual machine/backend and cold/warm samples for the compact fixture and admitted cap, including the cap's target misses. Absence of human/provider evidence does not defer authorized implementation, and does not authorize fabricated experience claims.

### Advanced continuation evidence — frozen `63d3ba16` and `25d1b00f`

The later results below supersede the earlier phone-fit/focus limitation and selected pending handoffs, without turning the development-stage table into a complete latest-commit sweep.

| Actual case | Source and result |
|---|---|
| Phone 375/390 automatic focus and fitted photo | `63d3ba16`, including compact padding 12 and proof-kind mapping: both passed (13.6s, 9.8s). Tests observe automatic composer focus immediately after Keep **before** deliberate tap/fill; the existing physical Tab/Shift+Tab navigation then still passes. At 375px the 384×240 source displays at 63.75%, 244.8×153px, with no horizontal page overflow; actual before-Keep and focused-after-Keep screenshots were inspected. This resolves the recorded 104×65 photo-shrink observation for this fixture. |
| CC-I1: initial Light Balance plus three warmth refinements | `63d3ba16`: passed in 15.8s. Real slider PageUp actions produce balance 200/lift 100, inside +0.30EV/outside −0.10EV. Three Less Warmth actions retain both axes before double-click Keep adds one checkpoint. Actual layers carry outside temperature .18/exposure −.1 and inside .15/+.3; Undo and Redo restore exact source/kept layers. Native `(1−m)O + mI` oracle observes 12 captures, 79,702 outside pixels with exact bytes, 12,197 full and 261 fractional pixels, zero per-sample violations; maximum error .0002163756 is within the maximum sample bound .00048828125. |
| CC-R1: saved temperature becomes a new reference, then local correction | `25d1b00f`, including host `cbb2cfd4` (root `0d7b7741`): 1 passed, 19.6s command/17.8s case. Save regional .17 → Use Example retains but invalidates an unsent draft and removes old region authority → explicit whole-photo .17 Keep → fresh actual ring/acceptance → .16 correction → Keep → Undo back to whole .17. Source bytes/selection remain unchanged. Native C and R are .17/.16; all 79,702 protected pixels match exactly, full/fractional counts are 12,197/261, maximum blend error .0002422258 ≤ .00048828125. |
| CC-I2: committed pair A → new Balance audition B → warmth → Keep B | `25d1b00f`, including paired provisional witnesses/publication mapping: 1 passed, 29.7s command/28.3s case. Balance 100 Keep A → balance 200 → Less Warmth → double-click Keep B creates exactly two checkpoints overall. Pair IDs, source bytes and accepted mask stay stable; B has outside .18/−.2EV and inside .17/+.2EV. Undo B → A → source and Redo A → B reproduce exact layer states. Eight observed native captures yield zero outside byte mismatches and zero sample violations; maximum error .0002101524 ≤ maximum bound .00048828125. C remains the original immutable session reference; Keep advances the source head without silently replacing C. |

The composition oracle is independent of the product evaluator: it calculates the blend from real native I/O frames and the committed mask, tests q=0 byte equality against O, uses a per-channel binary16 error bound (or 1/255 for RGBA8), and rejects nonfinite/out-of-envelope samples. This run observed RGBA16F only. An instrument proof may change either region; it must expose `two-region-composition` and must not display legacy background-preservation copy. Explicit reference reuse exposes `whole-photo-exact`; only the frozen-complement operation exposes `preserve-complement`. These actual browser assertions exposed and then verified the corrected proof-kind presentation.

Preserved causal failures matter. Before the owned-effect fix, CC-R1 captured all nine expected source/C/P/R/A frames but remained computing: the reducer rejected a correction that dropped a prior owned slot. Its trace and bounded capture metadata remain in `cc8-reference-stall-native-63d3ba16`. The prior misleading whole-photo preservation copy remains in `cc8-reference-proof-copy-87a330ccf`. CC-I2's first run failed only an incorrect test assumption that Keep replaces C; product and native composition assertions had passed. That trace remains in `cc8-kept-pair-oracle-expectation-25d1b00f`, and the assertion now checks the immutable-reference contract.

Latest artifacts under `/private/tmp/cc-execution/` are `cc8-lb-phone-reference-63d3ba16` (phone screenshots/focus geometry and initial LB native report), `cc8-reference-pass-25d1b00f` (new-reference pixel report and capture metadata), and `cc8-kept-pair-pass-25d1b00f` (committed-pair composition report). All wrappers restore in `finally`; failure-stage summaries are bounded read-only metadata, not additional renderer calls.

Commands actually executed:

```sh
npm run test:e2e:agent-run -- tests/e2e/cc-reference-continuity.agent-run.browser.spec.ts
npm run test:e2e:agent-run -- tests/e2e/cc-instruments.agent-run.browser.spec.ts --grep CC-I2
npx eslint tests/e2e/cc-instruments.agent-run.browser.spec.ts
```

Root-reported `npm run verify` passed at `973d4d18`; that is distinct from CC8's direct browser observations and from the still-pending frozen final `verify:full`/artifact gates. CC6 separately owns actual reference/preferences depth, CC7 series execution depth, and the independent resource-evidence lane owns new resource-boundary/fault specs and larger/RGBA8/mutation sensitivity evidence. Their reports must retain their own source/backend bounds. CC8 still owes mounted direction/reference handoffs and any reviewed-provider cross-feature path once available. Human preference, live-model aesthetic quality, quiet machine/backend latency distributions, final all-suite readiness and publication remain separate evidence states; these synthetic fixtures establish none of those claims.

### Quiet latency sample — frozen `a748b899`

CC8 completed one bounded quiet measurement after root stopped the other repository build/browser/heavy-test lanes. It used an untracked standalone harness with the existing Agent Run Playwright configuration on 4193; the harness was archived outside the repository and removed afterward. No normal-suite, product, package or configuration edits were made, and no build/full suite or optimization ran.

| Actual imported source | First session request, n=1 | Warm regional median, n=10 | Nearest-rank p95 | Warm range |
|---|---:|---:|---:|---:|
| 384×240 | 82.2 ms | 86.35 ms | 133.0 ms | 69.8–133.0 ms |
| 2000×1500, exact admitted 3 MP cap | 156.0 ms | 1496.6 ms | 3388.1 ms | 1460.5–3388.1 ms |

All 22 actual trusted UI actions reached the proven preview endpoint, with no refusals, zero history publication and no browser diagnostic failures. **The 3 MP regional path missed both the proposed 150 ms and 1-second targets in every warm sample.** Compact samples were all under 150 ms in this run; that does not establish a general latency guarantee. The two approximately 3.38-second larger-source samples are retained without trimming or unsupported attribution. With only ten samples, nearest-rank p95 equals the maximum and is not a reliable population-tail estimate.

The machine was an Apple M5 Pro with 64 GiB RAM and 18 logical CPUs, Darwin 27.0.0 arm64. Chromium 149.0.7827.55 was headless with WebGL2; the actual unmasked backend was `ANGLE (Apple, ANGLE Metal Renderer: Apple M5 Pro, Unspecified Version)`. Float-renderable capability was available; native storage format and RGBA8 fallback latency were not instrumented by this harness. A pre-run process inventory found no other Playwright, Vitest or build process. An unrelated project's Vite dev server remained on 5183. OS background activity, power/thermal state and other applications were not controlled.

The first request is **session-cold after editor boot, PNG import and ordinary local Agent workspace setup**, not cold application/OS/browser startup. Each dimension used a fresh browser context, sharing one Chromium process and Vite server. Source pixels reused the CC2 pattern at exact dimensions, passed through the normal mounted decoder, and matched an in-browser source hash before timing. Ordinary GoalComposer Control/Meta+Enter initiated the first whole-photo result. Actual ring drawing and explicit region acceptance preceded ten real Less Warmth clicks (.18 → .08), with no Keep. Drawing/import/setup are excluded from timed intervals. Whole-photo and regional operations differ; this is not a pure cold-versus-cache comparison of one operation.

Browser `performance.now()` starts at the trusted keydown/click capture event and ends when a read-only MutationObserver sees `preview-ready` and a proven proof after pending work; the production path acknowledges the displayed frame before this state. All warm samples observed computing → preview-ready with `preserve-complement`; first requests ended with `whole-photo-exact`. Playwright retrieves browser timestamps rather than determining elapsed time through polling. There are no fixed settling delays, mocked timers, controller bypasses, pixel-copy recorders or extra render operations. This endpoint is the application's displayed/proven DOM state, not optical screen presentation or physical-device input latency.

Raw warm milliseconds:

- 384×240: 91.8, 77.5, 80.9, 132.5, 131.5, 78.4, 80.5, 69.8, 133.0, 131.5.
- 2000×1500: 1563.4, 1533.3, 1501.3, 3383.1, 1488.0, 1474.8, 3388.1, 1460.5, 1491.9, 1463.2.

Actual command: `npm run test:e2e:agent-run -- tests/e2e/cc-quiet-timing.agent-run.browser.spec.ts`; 2 scenarios passed in 32.3s, including setup (scenario durations 8.2s/22.3s are not latency metrics). Scoped harness ESLint passed. The temporary file is not part of the normal suite. Durable report, exact raw JSON, summary JSON, archived harness and runner artifacts are under `/private/tmp/cc-execution/`, prefixed `cc8-quiet-timing-` and suffixed with source `a748b899`; the main report is `cc8-quiet-timing-a748b899-report.md`.

This bounded result replaces the blanket “quiet latency pending” statement only for the stated source sizes, synthetic pattern, one region topology, desktop backend and endpoint. Mobile/other-device latency, production-artifact latency, provider latency, human preference, aesthetic quality and final release gates remain separate evidence. The root's later Compare guard at `a65b4cf4` was not part of this measured frozen source. No further measurement was requested; 4193 and the quiet slot were released.

### Standalone packaged-route smoke and capture diagnosis

CC8 authored `tests/e2e/cc-local-continuity.agent-run.shipped.browser.spec.ts` at `e1469779`; root integrated it as `6a657d10`. This case uses only shipped UI, public read-only `window.gimpshopAutomation.getStatus()`, DOM/screenshots and request observation. Test-runner imports reuse copy constants and the CC2 synthetic pixel pattern; there are no browser source imports, private hooks, synthetic grants or provider interception. The normal opaque PNG import → on-device goal → actual ring/sole acceptance → proven regional correction → double-click Keep must create exactly one checkpoint, two layers and one mask. Real keyboard Undo/Redo checks history and layer/mask counts; visible preview/kept/redone images must match exactly, while Undo must differ. External/provider requests and `/src/` requests must both be absent.

The root's first run passed all seven existing shipped cases and reached the new case's correct Keep status, then failed screenshot equality. The retained trace established a test capture error: clip `{x:241,y:260,width:1062,height:664}` extended to x=1303, beyond the visible photo canvas near x=978 into the Agent panel starting near x=980. The pre-Keep attachment included the composer; actionability scrolling before Keep moved that panel to references/footer. Public viewport values remained exactly pan `(56,64)`, zoom `3.4583333333333335`. The compared hash therefore included changing UI. Comparing the attached crop against the differently sized full failure screenshot also showed small row-edge differences; that mixed-capture comparison was not treated as proof of a product pixel defect or grounds to relax equality.

The corrected test intersects the photo interior with the actual visible main-canvas and panel bounds, fixes integer coordinates for the journey, and validates corner/interior hit targets against the main canvas at every capture. It retains exact hash equality and all history/resource-count assertions. A same-method rerun at frozen `6a657d10` plus this test-only correction **passed: 1 case, 2.8s; canonical command 33.2s including build**. The difference disappeared when comparing matching visible-photo captures. No tolerance or product change was introduced. Post-Keep capture and explicit on-disk PNG/JSON persistence were added for durable diagnostics; the root verified the output-writing update at `136539f1`: one case passed in 14.1s including build, with the case itself taking 2.8s.

The successful command was `npm run test:e2e:agent-run:shipped -- tests/e2e/cc-local-continuity.agent-run.shipped.browser.spec.ts`, using canonical default `dist/`. Relevant optional flags were absent—not false strings—including `VITE_AGENTIC_BUILD`, `VITE_HOSTED_ACCESS_ENABLED`, `GIMPSHOP_LOCAL_AI`, `GIMPSHOP_AGENT_RUNS`, `GIMPSHOP_MCP` and `GIMPSHOP_BUILD_OUT_DIR`. Actual emitted `dist/index.html` had `connect-src 'self'` and no provider/companion origin. This proves the standalone packaged path rather than borrowing the separately verified agentic artifact.

The first failure log is retained at `/private/tmp/cc-execution/final-shipped-artifact.log`; CC8's extracted original clip, pixel-comparison JSON and standalone-mode/CSP observation remain in `/private/tmp/cc-execution/cc8-shipped-capture-diagnosis/`. The canonical final rerun replaced its standard Playwright output directory, so the original full failure trace is no longer retained there. That directory now contains durable passing preview/kept/redone PNGs and `cc-shipped-continuity-observation.json`: `/private/tmp/creative-continuity/test-results/shipped-agent-run/cc-local-continuity.agent--85fde-do-without-provider-traffic-chromium-shipped-agent-run/`. Final log: `/private/tmp/cc-execution/final-shipped-continuity.log`.

The final observed preview and Redo hash is `9b48fb98da477ae44f1e8433bd5c9f809b1e1cc4ccd9aa13988bf07e8e217438`; Undo differs. Keep and Redo each show one history entry, two layers and one mask, with the same correction layer ID. There are zero external and zero development-source requests. This is packaged-route evidence, not an additional native precision oracle, human-quality finding or fresh complete-suite gate.
