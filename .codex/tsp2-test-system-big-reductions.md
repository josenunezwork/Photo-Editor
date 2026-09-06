# TSP2 — Largest justified test-system reductions

Owner request: “go for biggest reductions”, following the completed TSP1 measurement/audit.
Baseline: `d52e8e6046852f161ac1019744d8d1d6e8e79830`, clean
`codex/test-suite-performance`; product/test implementation at `a5a61e67`.
Status: complete; final default correctness gate passed on successor TSP3 revision c5ed465c.

## Read first

Read `AGENTS.md`, `CLAUDE.md`, `PLAN.md`, the TSP1 spec, and
`docs/agents/{verify-baseline,e2e-discipline,spec-authoring}.md`.
Engine changes additionally require `GIMP_ALGORITHMS.md` and the applicable engine architecture;
automation changes require `docs/agents/automation-contracts.md` and the automation contributor map.
Owner authorization to implement and use Astra subagents persists. Root owns planning, integration,
shared-file sequencing and final evidence. One writer per checkout; independent worktrees have
APFS-cloned dependencies. All tests, builds, profilers and browser probes run serially on quiet
ground under the root's explicit slot. Read-only analysis and isolated edits may run in parallel.

## Measured reason and acceptance

TSP1's current three-suite wall is 364.99 s Vitest + 424.180 s default browser + 613.361 s Agent
browser = 23.38 min. Browsers are 74.0% of elapsed time and 90.9% of reported CPU. Native actions,
assertions and Evaluate account for about 81% of browser wall. Main Agent + editor files account
for 48.1% of browser case time. Browser launch totals less than one second, global Node setup
1.894 s, and collection across the 13 workspace test files 5.460 s: these are not headline targets.

Prioritize demonstrated paths to roughly 30 s of suite wall or substantial repeated browser CPU
savings before adding architectural complexity. This is an engineering selection criterion, not
a promised result. A small simple fix can land with its measured benefit, but cannot stand in for
investigating shared work. Count cold initialization, cache writes and teardown in every comparison.
Use fixed cohorts and repeated before/after samples; full-suite measurements follow only accepted
changes. Keep failed experiments and limitations visible. TSP1 remains the already-green baseline;
do not spend another full run merely reproducing its numbers.

## Non-negotiable evidence

Keep full test enumeration, assertions, fresh browser contexts, file isolation, failure diagnostics,
calibration samples, numerical tolerances, precision paths, and all seven coverage surfaces/28 floors.
Never weaken consent, budget, witness, quarantine, provider/CLI or source guards. No live providers,
push, deployment, general new authority, fixture/result caching across tests, or globally shared
mutable mounts. No blanket pool/isolation change. Existing npm scripts remain byte-for-byte intact;
a measured alternative may be an additive command. Do not patch installed dependencies as a shipped
solution. Preserve Node20 fallback and document tested Node26 versus CI Node24 compatibility.

## A — Fresh-process compilation cache

Astra runner lane owns scratch probes, then a proposed additive script plus its focused tests if
accepted. Root owns package/index integration. First test environment-only `NODE_COMPILE_CACHE`
against disabled control on fixed 8/32 tiny-file cohorts, cold and warm, retaining fresh isolated
forks. Inspect persistence because worker termination may bypass natural-exit cache flushing.
No explicit flush hook or VM loader before its necessity is demonstrated.

Adoption gate: at least 15% warm32 wall reduction, 10% CPU reduction, about 20 ms/file improvement
in scaling, bounded cold penalty (target no more than 15%), and passing global/module/PID isolation,
content-change invalidation, stack-location and cache-disabled fallback probes. Treat scaling as a
reason for a full trial, not a full-suite result. Native Node cache does not imply caching of
vite-node's VM-transformed modules. Node warns of reduced V8 coverage precision: this candidate is
noncoverage-only and must explicitly disable caching for coverage. Existing canonical commands
and all normal coverage proof remain available unchanged.

## B — Provenance checkpoint synchronization

Astra provenance lane owns an isolated temporary trace of the unchanged full-size desktop mark
reading case (30.403 s, including 20.900 s inspector visibility wait). Measure import readiness,
inspection, inspector mount, full composites, native/deep pixel reads and GL synchronization with
no extra reads, fences or `finish()` calls. Source predicts around 31 stage/final composites and
62 reads; verify those counts before designing around them.

Potential implementation, conditional on attribution: batch checkpoint samples in bounded separate
RGBA8 and RGBA16F atlases and read once per precision path. Preserve every full-resolution stage,
ordering/cap, independent quantization, deep fallback, resource/GL-state restoration and exact output.
Do not crop the scene, remove stages, derive 8-bit from 16-bit, or shrink this witness fixture.
Likely ownership: `pixelProvenance.ts`, `CompositorReadback.ts` and focused tests. `Compositor.ts`
is shared with C: only one designated writer may integrate its changes at a time, after root review.

## C — Repeated unchanged-source thumbnail work

Astra render lane owns a separate probe of the unchanged multi-select case (14.671 s; seven native
semantic actions total 8.330 s). Attribute compositor, thumbnail readback/PNG encoding, and recovery
separately using nested timestamp intervals. A readPixels wait may charge earlier GPU work, so a
subsequent conservative A/B cache comparison must establish actual wall/CPU savings.

Potential implementation: per-compositor thumbnail reuse keyed to texture identity, dimensions,
mask/color semantics and relevant source/mask generations, with bounded retention and audited
invalidation for paint, undo/redo, mask mutations, replacement, disposal and context restoration.
Prove every reachable texture mutation advances identity/generation or invalidates the cache.
Start conservatively; do not cache recovery snapshots or conflate thumbnail bytes with provenance.
Likely ownership: `Compositor.ts` and dedicated tests, serialized against B's adapter changes.
Reject complexity if the probe shows thumbnails are not a material source of repeated cost.

## D — Remaining expensive interaction fixtures

Astra fixture lane classifies exact remaining consumers, with an assertion-to-fixture-contract map.
Main Agent already defaults to 128x96; only explicit layered fixtures offer that opportunity.
The first three remaining touch cases total 28.660 s; their dimensions/strength rail/touch proof
must remain meaningful. Instant has 19 transparent 1600x1000 cases, but its 46 s total is not a
predicted savings budget. Use compact real imported images only for qualified interaction cases,
retain full-size layer/mask/provenance/selection witnesses and all native input assertions.
No global helper replacement without qualifying every consumer. Root assigns non-overlapping
files after classification, excluding the desktop provenance witness in B.

## Integration and verification

1. Commit this plan before implementation. Grant bounded probe slots; root records every hypothesis,
   measured result, rejection and narrowed ownership before accepting product/test edits.
2. Each accepted lane proves focused behavior and repeated wall/CPU/RSS comparison. Engine caches
   additionally prove stale-resource rejection, undo/redo, alpha/precision and context-loss behavior.
   Product-visible performance fixes get a changelog entry, owned by root.
3. Independent Astra review challenges proof preservation and materiality before integration.
4. On the clean integrated revision, run one final `verify`, ordinary serial Vitest, unchanged
   coverage and both browser suites, plus privacy/bundle checks. Run focused artifact configurations
   only when changed runtime/engine surfaces reach them. If A lands, measure the additive cached
   full run against the ordinary same-source full run, including cold/warm behavior as justified.
5. Record exact outcomes, timing/CPU limitations, source identity and remaining defects in this
   spec and PLAN. Preserve the existing one Vitest skip and one narrow Agent authoring expected
   failure unless its real product bug is intentionally fixed and independently verified.
6. Commit locally; no publishing has been requested.

## Evidence / decisions

Initial scratch analysis and manifests: `/private/tmp/tsp2-runner-cache-probe/` and the TSP1
final reports listed in its evidence inventory. These are temporary; durable conclusions belong here.


### Probe decisions (2026-09-05)

> **DEVIATION (implementation, 2026-09-05): A's environment-only compilation cache is rejected.**
> Ten passing fixed-cohort runs took 45.01 s combined command wall. For 32 files, control/warm
> median command wall was 6.715/6.650 s (0.97% better), CPU 7.900/7.825 s (0.95%), and runner
> duration 6.395/6.340 s (0.86%). Scaling improved only 4.375 ms/file. The cache populated
> 594 files/about 2.84 MB, but this does not prove terminated child workers flushed their modules.
> No additive command, isolation change, dependency patch, or full-suite cache trial is warranted.
> The remaining runner residual receives a bounded lifecycle source analysis before any further probe.

> **DEVIATION (implementation, 2026-09-05): B's atlas is not accepted from readback duration alone.**
> The unchanged full-size provenance case passed control and instrumented runs, respectively
> 34.62/35.16 s command wall and 247.01/256.20 CPU seconds. Instrumentation observed 30 checkpoints
> plus final, 31 composite misses and 31 hits. The 63 readbacks consumed 20.014 of 20.075 s inspection;
> the second, deep-color read for each stage consumed only 42 ms in total. Full shader execution is
> deferred until the first read: base stages cost 19–49 ms, later grade stages about 0.9–1.1 s.
> Atlas batching would retain those full graphs, so the trace establishes no large removable saving.
> Imports total 97 ms and state/error/framebuffer checks about 50 ms. No product change was made.
> Temporary instrumentation was restored byte-identically; both worktrees are clean after probes.

Probe receipts: `/private/tmp/tsp2-runner-cache-probe/env-result-report.md`,
`env-results.json`, and `run-env-probe.py`; `/private/tmp/tsp2-provenance-probe/findings.md`,
`stage-timings.json`, `instrumented.json`, `control-selected.log`, and `instrumented.log`.
These are single-host measurements on Node 26.3.0; they do not establish Node 24 CI performance.


> **DEVIATION (implementation, 2026-09-05): C's thumbnail cache is not justified by this trace.**
> The unchanged multi-select control/profile both passed: 19.86/19.97 s command wall and
> 97.36/98.22 CPU seconds, using SwiftShader. There were 54 thumbnail captures (six source keys,
> nine document revisions), including 48 repeats charged 7.966 s. However, 10.020 of 10.052 s
> thumbnail time was readPixels, almost entirely the first thumbnail after each revision; PNG
> encoding took 2.6 ms. Nine full composite cache misses preceded those reads. Recovery took
> 43.8 ms once. Reusing thumbnails could move the GPU wait without removing shader work, so no
> cache implementation or claimed eight-second saving follows. Temporary changes were restored.
> Receipt: `/private/tmp/tsp2-render-results.md` and adjacent raw spans/control/profile logs.

Provenance's existing raster effect cache is already used and retains one variant per layer;
checkpoint prefixes replace it. Group caching occurs after descendant rendering and its key
includes document revision. Removing that revision is not proven safe for mask/color/document
semantics. An inspection-scoped immutable subtree cache needs a separate rendering design,
complete dependency identities, bounded VRAM, exact full inspection parity, and measured CPU/wall
benefit. This pass defers that architecture rather than weakening the full-size witness.

D's reviewed scope is 20 main-file call sites producing 21 outcomes plus three touch outcomes.
Only these cases explicitly choose new fixtures. A uses a real 384x240 PNG with binary transparent
border and opaque nonuniform center; B imports a real two-raster archive with a measurable opaque
base left visible when the active layer is hidden; C supplies actual black/dark selected pixels and
an excluded gradient for the shipped threshold-24 Color Range plan. Mounted resource checks prove
initial dimensions, alpha, history/revision, and C's nontrivial selection. The completed standing-
consent case additionally checks the real mask. All original numeric values/tolerances, consent,
History and native touch assertions remain. The four full-size main rendering/resource witnesses,
known authoring xfail, later layered phone cases and two existing compact phone cases are retained.
Independent Astra source review found no must-fix finding; runtime and net-cost proof remain pending.


### Final candidate boundary and runner attribution (2026-09-05)

The eight-file lifecycle probe passed control/instrumented/restored-control in 1.930/1.942/1.912 s
command wall (5.783 s combined; about 1.1% instrumentation overhead). Seven temporary dependency
patches were restored with SHA equality. Parent fork-to-ready totaled 802 ms, about 100 ms/file;
child entry-to-prepare totaled 409.5 ms, mainly the native worker import graph. Tinypool's existing
macOS physical-CPU query accounted for 35.8 ms total. Final task-update flush was only 2.47 ms,
parent update handling 1.43 ms, RPC drain 0.063 ms, teardown 0.167 ms, and kill-to-exit 17.85 ms.
This cohort supports actual pre-clock process/bootstrap cost, not a 100 ms task-update delay.
No demonstrated large removable component or shipped runner change follows. Scaling the CPU query
would suggest only about 4.8 s across the suite, not a measured saving, and does not justify a
maintained dependency patch. Receipt: `/private/tmp/tsp2-lifecycle/` including restoration hashes.

> **DEVIATION (implementation, 2026-09-05): D was requalified after its new mask check failed.**
> Original seven-case baseline passed (63.05 s wall, 345.27 CPU seconds); initial candidate passed
> six and failed the added completed-mask resource check (42.12 s wall, including its 15 s timeout;
> no accepted performance claim). Paired original/candidate diagnostics both finished at revision 5
> with the same four selection/mask/selection/effect History entries, cleared selection, and mask
> metadata but no readable active-layer mask resource. The original sample's other existing mask
> read successfully, confirming the bridge worked. R2 requests add-mask-from-selection; the agent
> executor sets metadata without allocating/uploading selection bytes, unlike the native editor
> command. This is an existing selection-mask resource gap, not caused by smaller fixtures. The
> new helper also incorrectly assumed vignette would be on the raster; it is a separate adjustment.
> Keep the original full-size setup and test body for completed standing consent and revocation.
> Remove the unlanded completed-mask assertion/helper; it cannot justify fixture equivalence.
> Preserve the diagnostic as a separate follow-up, without changing product code in this pass.

Final D scope is **19 main outcomes plus three touch outcomes**. Three warm-preset cases use A:
they exercise exact parameters/staging/strength and never invoke mask tooling. Two R2 cases use C:
plan budget stops at the leading read, and single-approval/per-generation stops after the first
selection mutation behind fresh consent. C's real nontrivial selection precondition remains.
The completed/revocation cases retain their original fixtures alongside the earlier full-size
witnesses and known authoring expected failure. Revised matched timing and final review are pending.

> **DEVIATION (verification, 2026-09-05): unchanged coverage is carried forward for test-only scope.**
> A/B/C did not produce source or runner changes. The accepted candidate only changes Agent
> Playwright fixture setup and adds its helper, outside Vitest collection/coverage. Final verification
> still runs verify, ordinary full serial Vitest and both full browser configurations, plus privacy
> and bundle checks. Repeating the 472.53 s coverage run would add no coverage-surface evidence:
> source, Vitest tests/configuration and all seven coverage surfaces/28 floors remain byte-identical
> to TSP1's green a5a61e67 coverage run. No current coverage rerun will be claimed. If scope widens
> into covered source or runner paths, this exception no longer applies.


### Accepted focused evidence (2026-09-06)

The revised eight-outcome cohort passed all four runs in baseline/candidate/candidate/baseline
order, using the same worktree/configuration, one worker, complete assertions and fixture checks.

| Metric | Original runs | Candidate runs | Median reduction |
|---|---|---|---|
| Command wall | 56.49 / 56.43 s | 22.80 / 23.07 s | 56.460 → 22.935 s, 59.4% |
| User + system CPU | 305.69 / 303.98 s | 49.03 / 50.02 s | 304.835 → 49.525 s, 83.8% |
| Reported maximum RSS | 757.79 / 741.64 MB | 531.17 / 534.12 MB | 749.72 → 532.64 MB, 29.0% |

This is focused cohort evidence, not a measured whole-suite result or total concurrent memory.
Logs are `/private/tmp/tsp2-fixture-revised-{baseline,candidate}-{1,2}.log`. The eight outcomes are
bounded numeric receipts, bounded rectangle, milestone auto-undo, R2 first-selection/per-generation
consent, R2 plan capacity, and the three changed phone cases. Final Agent coverage will exercise
all 22 candidates together with the retained witnesses; no duplicate 22-case lane run is needed.

Independent Astra final review found no must-fix findings: 18 main call sites produce 19 outcomes
(16 A, one B, two C), plus three touch outcomes (two A, one B). It byte-compared the complete
standing-consent and revocation blocks against the original and confirmed the full-size witnesses,
original assertions, per-test resources and DataTransfer cleanup. The only post-timing code change
was a Uint8Array copy for File's strict BlobPart typing; bytes and fixture semantics are unchanged
and the final browser gate will execute it. Scripts typecheck and targeted ESLint are lane gates.


## Final verification and follow-up (2026-09-06)

Implementation is committed at `78faf2dc` (22 compact Agent outcomes) and `4a660bcb` (one default
culling test identity repair). No product, runner, dependency, threshold or calibration changes
landed. The full default browser gate remains pending; do not describe TSP2 as fully verified yet.

### Confirmed performance

| Measurement | TSP1 baseline | TSP2 result | Observed reduction |
|---|---|---|---|
| Agent command wall | 613.76 s | 462.52 s | 24.64% |
| Agent command CPU | 2814.83 s | 1873.21 s | 33.45% |
| Changed 22 outcome durations | 163.225 s | 48.030 s | 70.57% |
| Retained 122 outcome durations | 447.305 s | 411.610 s | 7.98% |

All 144 identities/statuses match: 143 ordinary passes and the same narrow authoring expected
failure, with no retries. Main 19 outcomes fell 134.565 → 41.089 s; three touch outcomes fell
28.660 → 6.941 s. The unchanged cases also improved, so the entire whole-run saving cannot be
attributed to fixtures. Unchanged Vitest inputs likewise ran 10.47% faster in command wall and
11.06% faster in CPU. The tightly repeated eight-case comparison (59.4% wall / 83.8% CPU reduction)
is the strongest causal evidence; do not extrapolate it to the whole repository.

| Gate | Source / outcome |
|---|---|
| `npm run verify` | `90df6c32`: pass, 61.95 s; strict types, lint/contracts and production build |
| Full serial Vitest | `90df6c32`: 1078 passing files + one skipped; 14288 passed tests + one skipped; 326.75 s runner / 327.12 s command, 383.33 CPU seconds |
| Full Agent Playwright | `90df6c32`: all 144 expected outcomes, 462.159 s runner / 462.52 s command |
| Final scripts typecheck / culling lint | `4a660bcb`: pass, 3.45 / 0.32 s command; independent lane checks also passed |
| Standalone privacy / bundle | `4a660bcb` with the `90df6c32` build of identical product source: pass, 0.44 / 0.94 s command |
| Full default Playwright | Pending valid awake run after the culling repair; failed attempts preserved below |
| Coverage | TSP1 `a5a61e67` result carried forward; all covered source, Vitest inputs/configuration and seven surfaces/28 floors are byte-identical |

Bundle values are entry 291.96/340, boot 518.83/524, install-precache 1028.83/1126,
Agent on-demand 405.11/430 and other on-demand 348.05/351 kB gzip. Shape, 66-URL precache,
WASM hashes and raw/gzip budgets pass. No artifact rebuild is needed for a test-only identity fix.

### Default gate repair and interrupted rerun

The first full default run at `90df6c32` passed 121 and failed the 320px culling Pick-clear check.
Its trace showed the grid had picked touch-three while Cull initially displayed unpicked touch-one.
The grid sorts by addition time; Cull retains project insertion order. Focusing a filmstrip item
alone does not select it. Clean `02b4538b` reproduced the same failure: one pass (14.19 s command)
and one failure (18.56 s). This was a pre-existing wrong-document test assumption.

The independently reviewed repair captures the grid document ID, clicks that exact filmstrip item,
asserts the current ID and initially pressed Pick state, then retains the rating action and original
clear-to-false assertion. Geometry, coarse-pointer target sizes, roving focus and close restoration
are retained. Two focused candidate runs passed (13.18 / 13.12 s); scripts typecheck/lint passed.
Only `tests/e2e/projects-responsive.home-library.spec.ts` differs between `90df6c32` and `4a660bcb`,
so completed unit/Agent/product-build evidence still applies to their identical inputs.

> **DEVIATION (verification, 2026-09-06): the second full default run was interrupted by system sleep.**
> It passed the repaired culling case but recorded four other failures/timeouts. Command real time
> was 3688.04 s while the parent's active monotonic clock measured 448.107 s. The four failed case
> intervals overlap macOS Sleep entries at 01:10:22 (917 s), 01:25:39 (509 s), 01:36:57 (908 s) and
> 01:52:05 (921 s), each recorded as Dark Wake Thermal Emergency. The lid was confirmed closed.
> The interrupted run is neither green nor a valid performance sample. No timeout/assertion change
> follows from it, and no combined three-suite TSP2 performance total is claimed. Further browser
> execution waits for the Mac to be normally awake; protective sleep is not bypassed.

Preserved evidence: `/private/tmp/tsp2-default-cull-failure/`,
`/private/tmp/tsp2-cull-triage.md`, `/private/tmp/tsp2-cull-baseline-2-results/`,
`/private/tmp/tsp2-default-sleep-attempt/`, and
`/private/tmp/tsp2-big-final-playwright-default-attempt-{1,2}.log` with matching passive exports.
Gate/source/clock records are `/private/tmp/tsp2-big-final-gates.json` and archived attempt records.
The Agent comparison is `/private/tmp/tsp2-agent-final-measurement.md` with its per-case JSON.

### Separate product follow-up

The original and compact R2 diagnostics both show selection-mask metadata without a readable
selection-derived mask resource. `executeAgentManageLayerMaskV1` commits metadata for
add-mask-from-selection without the native editor's resource allocation, selection upload and
resource-history work. Null alone could represent white/no attenuation; the specific problem here
is the requested nontrivial selection mask. This performance pass preserves the two original
completion/revocation fixtures and does not repair that product boundary. Its future repair needs
real selection/black-mask pixels, exact undo/redo resources and existing authority checks.

### Resume

After the Mac is normally awake, verify the clean checkout and rerun the full default configuration
once on quiet ground, with all 122 cases and existing diagnostics. A normal idle-sleep assertion
may be scoped to that process if needed; it must not bypass protective sleep. Do not repeat the
already-green unit/Agent/coverage gates unless their inputs change. Archive any previous log before
reuse; the scratch gate harness refuses overwriting evidence. Then update this pending gate and PLAN,
run docs:check, and commit the documentation-only closure. No publication has been requested.

### Final status note (2026-09-06)

The complete default browser suite passed all 122 unchanged case identities, without retries,
at `c5ed465c047f659031246c72c1eaee77c6c68e92`. Its 412.87 s wall / 1400.66 CPU seconds have a
valid real/monotonic clock difference of 0.0049 s. The culling repair is unchanged, and the final
identity signature matches the older green suite and both failed TSP2 attempts. This resolves
the outstanding correctness verification on the successor revision. It does not relabel the
failed attempts, replace their revisions, or supply a TSP2 post-repair performance baseline.
Evidence: `/private/tmp/tsp3-final-attempt-2-default-browser-timing.json` and the final gate report;
TSP3 records the remaining integrated evidence. The selection-mask resource follow-up remains
open separately. No publication occurred.
