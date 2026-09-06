# TSP2 — Largest justified test-system reductions

Owner request: “go for biggest reductions”, following the completed TSP1 measurement/audit.
Baseline: `d52e8e6046852f161ac1019744d8d1d6e8e79830`, clean
`codex/test-suite-performance`; product/test implementation at `a5a61e67`.
Status: in progress; bounded causal probes precede implementation.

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
