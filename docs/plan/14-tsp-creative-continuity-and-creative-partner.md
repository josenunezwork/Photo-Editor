# APS1, the test-suite performance rounds, Creative Continuity and Creative Partner

> Archived from `PLAN.md` on 2026-09-09 and editorially revised on 2026-09-12 from
> `ecf9920c`. This historical account retains every milestone heading, identifier, date,
> acceptance command, measurement, and deferred item, while clarifying the narrative. Its results
> apply only to the stated checkout and run; they are not proof of current source, runtime,
> deployment, provider, hosted-service, or human-quality behavior. Status markers are as of the
> archive date, with later closures recorded in dated *Status notes*. Use [`PLAN.md`](../../PLAN.md)
> for live work.

2026-09-05 to 2026-09-07: Pure Agent Run plan staging, TSP1–TSP4, the Creative Continuity planning and all-wave implementation, and Creative Partner planning and delivery.

---

## APS1 — Pure Agent Run plan staging (2026-09-05)  ✅

The owner requested a plan and implementation of the justified extraction pilot. The plan is
[APS1](../../.codex/aps1-agent-plan-staging.md): move the two pure plan-staging functions and their
plain-data result types into the existing Agent Run plan directory, with direct behavioral-test
imports. Keep consent, promise resolvers, execution, rollback, and the keyless-only caller in
`AgentRunWorkspace`. Source-reader preparation precedes extraction; final verification and the
measured result will be recorded here. Canvas/store extraction remains follow-up work.


**Status note (2026-09-05):** the four-declaration pilot was implemented and its six-case test moved
to Node in `plan/agentPlanCanvasStaging.test.ts`. The workspace component body is byte-identical;
source refusal and duplicate-ownership guards were mutation-proven. Independent review found no
remaining issue. `verify`, standalone privacy, and all bundle fences pass; full serial Vitest
passes 14,288 tests (one existing skip), editor Playwright 122, and Agent Run Playwright 144
expected outcomes (two existing expected-failure sentinels). The precise evidence, scope limits,
and reader-tracing deviation are recorded in the spec. The owner has now requested optimization
of the complete test system; that is separate follow-up work with its own baseline and plan.


## TSP1 — Test-suite performance (2026-09-05)  ✅

The owner requested a comprehensive suite audit and optimization with several subagents, up to 20.
[The plan](../../.codex/tsp1-test-suite-performance.md) records the APS1 full-run baseline, disjoint
implementation ownership, serial measurement slots, isolation constraints, and acceptance gates.
Optimize repeated setup, fixture input, clocks, scans, and browser work only when equivalent
coverage and behavior are demonstrated. Keep complete diagnostics and the canonical serial gates.

**Status note (2026-09-05):** the measured pass followed 18 Astra whole-system audits.
Test and harness changes retained file/context isolation, coverage floors, calibration samples, and
pixel/history/authority proof. The recorded full serial Vitest result was 14,288 tests (one existing skip),
coverage passes every threshold, default Chromium passes 122, and Agent Run records 144 expected
outcomes (143 ordinary passes and one narrow historical expected failure). A malformed drift
fixture is now a strict passing regression test; a separately baseline-reproduced Look input race
was repaired without relaxing inspection counts. Verify, privacy and bundle gates pass; final
source is `a5a61e67`, with this documentation-only closure afterward. Observed three-suite wall
fell from approximately 26.86 to 23.38 minutes (13%); Agent fell about 20%, default 7%, Vitest 6%.
The spec records focused CPU/RSS evidence, passive full-run attribution, the rejected screenshot
experiment, and bounded next investigations into browser work, isolated-runner lifecycle and
coverage. CI scheduling and runtime architecture changes remain measured follow-up opportunities.
Committed locally on `codex/test-suite-performance`; no publication requested.

## TSP2 — Largest test-system reductions (2026-09-05)  ✅

The owner requested the biggest remaining reductions after TSP1. The [TSP2 plan](../../.codex/tsp2-test-system-big-reductions.md)
prioritizes compilation caching with fresh processes, provenance synchronization, repeated thumbnail
work and qualified remaining interaction fixtures. Five Astra investigations run independently;
heavy probes stay serial. Accept changes only with substantial measured benefit and preserved
precision, invalidation, authority, isolation and coverage. Implementation follows causal probes.

**Status note (2026-09-06):** integrated the independently reviewed compact fixtures for 22 Agent
browser outcomes. Four matched eight-case runs passed; median wall fell 59.4% and CPU 83.8%.
Compile-cache and renderer-cache hypotheses did not establish a large removable cost and produced
no runtime changes. Two full-size mask-completion cases remain unchanged after paired diagnostics
exposed an existing selection-mask resource gap; the spec records its precise follow-up boundary.
Final integrated verify, serial Vitest and both browser suites are pending. Covered source/tests,
runner configuration and thresholds remain identical to TSP1's green coverage result.


**Verification note (2026-09-06):** verify/build, full serial Vitest (14,288 passed / one existing
skip), full Agent browser gate (143 ordinary passes / one retained expected failure), strict scripts
checks, lint, privacy and bundle checks pass. Agent command wall measured 613.76 → 462.52 s and
CPU 2814.83 → 1873.21 s; changed outcomes fell 163.225 → 48.030 s, while retained outcomes also
ran faster, so the whole-run delta is not attributed solely to fixtures. The repeated eight-case
59.4% wall / 83.8% CPU reduction remains the strongest controlled evidence.

The first default gate exposed a baseline-reproduced culling test assumption about grid/Cull order;
`4a660bcb` binds its native toggle to the exact picked document, adds identity/initial-state proof,
and passes two focused runs. The full rerun then encountered four system sleeps and unrelated
timeouts. It is invalid for timing and is not a green gate. TSP2 remains open for one uninterrupted
full default run when the Mac is awake; source/input equivalence and preserved traces are recorded
in the spec. The separate selection-mask resource issue is tracked in Open work. No product code
changed and no publishing action was taken.


**Final status (2026-09-06):** the successor TSP3 gate at `c5ed465c` passed all 122 unchanged
default-browser cases without retries or sleep interruption. TSP2 correctness is now complete;
its missing post-repair timing baseline remains missing.


## TSP3 — Seven further measured performance rounds (2026-09-06) ✅

The owner requested seven more creative optimization rounds. Parallel Astra analysis selects
mechanisms from the remaining measured costs; implementation and benchmarks retain isolated
worktrees and one serial test slot. The [spec](../../.codex/tsp3-seven-performance-rounds.md) records
round ownership, proof preservation, rejection criteria and the final integration gates.

Six rounds are integrated: compact real editor fixtures, secondary mounted goal entry, source-scan
reuse, isolated module-browser hosting, exhaustive numerical scans and compiler/CLI startup. Each
has controlled before/after evidence and review. The seventh round demonstrated isolated-thread
savings but rejected automatic routing: its broad fingerprint would require frequent manual
requalification for a small whole-suite gain. Existing runner behavior remains. The combined full
gates are pending.


**Final status (2026-09-06):** all integrated gates pass at `c5ed465c`: verify/build, 14289 ordinary
unit passes plus one skip, full coverage with all 28 floors, 122 default and 144 expected Agent
browser outcomes, privacy and bundle checks. Ordinary command wall is 347.00 s, coverage 446.38 s,
default 412.87 s and Agent 506.94 s. Focused improvements are supported; a whole-suite speedup is
not. The owner requested minutes-scale gains, which continue in TSP4.

## TSP4 — Minutes off complete verification commands (2026-09-06) ✅

The [spec](../../.codex/tsp4-minute-scale-test-runtime.md) raises the acceptance bar to complete-command
minutes, with CPU and wall time reported separately. The local gate duplicates the complete unit
corpus before coverage; a consolidated entrypoint can remove that 347-second pass. Runtime work
first compares actual GPU backends, then qualifies a broad fresh-thread test family with stable
process-sensitive exceptions. Shared server startup and another small fixture sweep are rejected
by their measured ceilings. Existing assertions, isolation, coverage floors and failure evidence
remain binding. The owner subsequently requested publishing every verified improvement directly to main.


**Status note (2026-09-06):** TSP4 GPU implementation `f5e6932d` is integrated. Default browser
412.87 → 331.35 s; Agent browser 506.94 → 339.95 s. Combined savings are **4m08.51s (27.02%)**,
with reported command CPU down 59.23%. All 266 expected outcomes remain, zero retries; the LUT
oracle has one documented title/contract correction with stronger inputs and unchanged numerical
bounds. Canonical shader interpolation fixes a product precision discrepancy exposed by Metal.
The `verify:full` entrypoint also removes the duplicate ordinary unit pass from local acceptance;
that workflow saving is separate. Full-runner qualification and final integrated build/coverage
continue; no push has been requested.


**Publication update (2026-09-06):** the owner authorized direct pushes after each verified
improvement. The broad-thread full candidate failed native-build-tool collection in two files;
twenty missing cases invalidate its apparent timing gain. It remains isolated. Root final
acceptance now prioritizes the integrated GPU/workflow improvement for publication, with subsequent
runner work retaining its own complete verification boundary.


**Verified publication checkpoint (2026-09-06):** GPU/workflow acceptance is complete at
5985ebaa: actual npm coverage 14289 passes plus one skip, all 28 floors; static/build,
scripts typing/lint/docs, standalone privacy and bundle/WASM/precache gates pass. Browser gates
retain all 266 expected outcomes by verified unchanged inputs. This portion is being pushed
directly to main; the broad-thread candidate remains isolated. The owner requested two further
hours on large levers, with each subsequent accepted improvement published after verification.

**Second-window checkpoint (2026-09-06):** GPU/workflow publication succeeded at `9e6f02da`.
The corrected fresh-worker prototype passes all 14290 cases, saving 94.36 s (26.89%) ordinary
command wall time and 21.22% CPU, with reported maximum RSS increasing 59.29%. Production
integration/full coverage remain pending; this is not yet a published runner gain. An independent
two-server Agent browser candidate is under review with a theoretical 156.8-second scheduling
ceiling, not a measured result.

**Runner acceptance (2026-09-06):** production serial worker routing is verified at `b164c644`.
Actual full coverage falls **449.90 → 326.18 s**, saving **2m03.72s (27.50%)**, with CPU down
23.34% and reported maximum RSS up 13.57%. All 14290 original outcomes, 1075 covered source paths,
statement coordinates/denominator and 28 floors remain. V8 function/branch maps and incidental async
counts differ; source review found no weakened assertion. Build/static, Node 24/26 qualification,
privacy and bundle gates pass. This improvement is ready for the requested direct-main push;
two-worker scheduling and independent Agent/default browser lanes continue separately.


**Owner-requested stopping point (2026-09-06):** the new opt-in `test:parallel` ordinary mode saves
100.44 s (37.86%) in its matched complete-unit comparison, with 1.44% more CPU and 22.73% more
reported maximum RSS. Production qualification on Node 24/26, exact discovery/scheduling, complete
coverage, verify/build, privacy and bundle checks pass. The final parallel coverage gate takes
331.95 s, so no additional coverage speedup is claimed; canonical coverage and full verification
remain unchanged. Browser scheduling, recovery and fixture experiments are preserved on
`codex/tsp5-browser-candidates` and excluded from this publication. No further optimization work
is active; this verified unit checkpoint is being pushed directly to main.

## Creative Continuity — implementation planning (2026-09-06)  ✅

*Status note:* the planning deliverable is complete. The later all-wave entry records implementation
and its historical verification; the following paragraphs retain the original planning boundary.

The owner requested plans that Codex can execute with many agents in parallel or in waves. The
Creative Continuity program defines ten owned specifications and a five-wave implementation
schedule plus the initial contract/evidence checkpoint. Planning used a stable isolated checkout
at `f69f12b6`; product code and the active test-performance work were unchanged.

The first release is one source photo, a useful whole-photo tone audition, a detached reviewed
region, a correction that preserves the chosen outside treatment, and exact final acceptance with
coherent native Undo. Source review identified the existing
`executeExactAgentDocumentCommand`/`commitCompletedDocumentResourceCommand` seam for one history
publication, avoiding a general history rewrite. The generic mask-resource defect remains a
separate open issue until the mandatory diagnosis records a repair or a reviewed-path disposition.

Later waves add bounded instruments and retained directions, actual-recipe project rehearsal,
visual model planning, explicit reference borrowing, project examples and per-target exposure/white
balance decisions. Existing `AgentAssignmentRecordV1` supplies identity; new creative state does
not become a second task system. Shared types have one owner; numerical/candidate derivation has
one owner; existing Workspace/Canvas/store integration has one writer at a time. Independent
packets run in separate worktrees and the integrated release receives one quiet full gate.

The [program](../../.codex/north-star-creative-continuity.md) is the dependency and ownership authority;
[CC0](../../.codex/cc0-contracts-and-authority.md) contains symbolic draft decisions with unassigned ADR
numbers. Planning approval does not silently accept new mutation, provider, persistence or adaptive
batch authority. No implementation has started, and no runtime or human-experience proof is claimed
by this documentation round. Status remains todo for implementation.

**Planning verification (2026-09-06):** all eleven program/lane documents are indexed; local links,
source-reference bounds, dependency/ownership checks and independent contradiction review pass.
`npm run docs:check` passes, and `git diff --check` is clean. The docs gate first reproduced a
pre-existing baseline failure: `test:parallel` and `test:coverage:parallel` were absent from the
script index. This planning branch adds those two alias entries without changing either command.
No product tests, provider calls or human experience study ran for this documentation-only change.


## Creative Continuity — all-wave implementation (2026-09-06) ✅

All six waves are implemented in the isolated `codex/creative-continuity` integration branch,
including the latest test-performance main baseline `22720d98`. Independent agents used owned
worktrees and one shared-host writer. ADRs 0076–0079 record the delegated decisions. The
[program and evidence map](../../.codex/north-star-creative-continuity.md) records exact boundaries.

The delivered mounted experience included request → whole-photo preview → reviewed regional
correction → exact Keep → Undo/Redo, Light Balance, retained directions, reviewed visual
planning in the agentic artifact, explicit local references and preferences, project rehearsal,
per-photo adaptation, Stop, expected-head Put Back and fresh review of remaining photos.
Stage-specific native browser tests covered those paths, including RGBA8 fallback,
3 MP admission, resource cleanup, phone input and post-disposal preference withdrawal.

The final Compare ownership regression was causally green on `a65b4cf4`. Quiet timing at
`a748b899` measured small-photo warm correction median 86.35 ms and 3 MP median 1496.6 ms;
the latter missed the proposed 150 ms / 1 s targets. The historical integration and artifact gates
are recorded below. Human preference, live-model quality, and remote publication were not claimed.

**Final gate:** `npm run verify:full` passed at `e1469779` with typing, lint 0/0, docs/contracts,
automation/readiness, build, full coverage **14,883 passed / 1 skipped**, editor browser **122
passed**, Agent browser **183 expected outcomes** (one unchanged marked authoring failure),
standalone privacy and all bundle/WASM/precache fences. Coverage thresholds remain unchanged.
Later product/config/dependency diff is empty. Seven legacy standalone cases plus the new
strict visible-photo correction/Keep/Undo/Redo artifact case pass in the documented runs;
agentic **11/11** and its privacy inspector pass. Hosted build/inspection passes with offline
PWA disabled; no production service or deployment claim follows from that artifact check.

The Agent aggregate was deliberately repriced to 487 kB from a fully mounted 483.900 kB
measurement, with all five deltas and the no-duplication/boundary audit recorded on the constant.
Entry, boot, install, non-Agent and WASM ceilings remain fixed. The [program closeout](../../.codex/north-star-creative-continuity.md#final-implementation-and-verification-closeout--2026-09-06)
records the exact commands, known expected failure, native proof, latency limits and local-only
delivery boundary. All required CC feature waves are complete.

## Creative Partner — detailed experience and delivery planning (2026-09-06) ✅

The owner requested a creative rethink of the agentic harness, followed by a detailed UI/UX
implementation plan for many agents working in parallel and in waves. This documentation round
uses clean `main` at `29f2682e` as its source baseline and records the plan on
`codex/creative-partner-plan`. Product implementation remains todo.

The [CP program](../../.codex/north-star-creative-partner.md) and five linked specifications define
persistent Ask; Guide Me, Work With Me and Finish for Me; global/local/Keep/global continuity;
typed photographic composition; reviewed regions/protection; visual comparisons; explicit
project context; draft-first series; Activity; manual demonstration; and route migration.
The experience specification includes desktop/phone/keyboard/IME states, ordinary conversational
replies, partial/no-change/unsupported outcomes, source drift, Stop/recovery and return to manual
editing. Finish prepares an editable result for exact final Keep.

Twenty owned execution packets run through W0–W6. CP06-A supplies the first-wave pure compiler
alongside CP02 native resources; later operation expansion follows native qualification. W0
requires design/prototype dispositions and an exact path-to-owner manifest, with later proof
assigned to explicit joins. Storage compatibility precedes writes, and the W4 context-consumer
join covers interpretation, dispatch, stale-work invalidation and private publication. Shared
integration has one writer, with explicit Library/Jobs/verification exceptions. Source-scale,
human/model quality and deployment evidence retain separate status.

**Planning verification:** `npm run docs:check` passes; all six documents are indexed; 38 local
links/anchors resolve; CP00–CP19 coverage and a 33-node staged dependency DAG check pass;
independent architecture, UX and adversarial review findings are reconciled; `git diff --check`
is clean. The existing product, build and dependency files are unchanged. No product tests,
provider calls, human study, implementation completion or deployment are claimed by this plan.


## Creative Partner — CP00–CP19 delivered (2026-09-07)  ✅

✅ **Creative Partner — CP00–CP19 (2026-09-07)** — The recorded delivery landed on `main` at
`479390be` after five Claude-orchestrated waves (48 Opus lanes, one landing gate per wave). It
covered the persistent Ask conversation and its three involvement modes; reversible and partial
local drafts; up to three reviewed areas plus a protected area; taste comparisons; Follow This
Edit; model-sharing review and allowance; Review a Series; Context and Forget; Stop/Continue;
carried clauses with Withdraw; the 12/24 MP streamed tier; and the Advanced Details handoff.
Native History, publication boundaries, offline behavior, and recovery semantics were retained.
The listed public journeys were exercised through the displayed UI on the development server and
built artifacts. Final gate: verify green; bundle green (Agent 638.21/642); full corpus 16,365 / 0 /
33 skipped; cp-* 41/41; legacy 184/185 (R121, attributed below); default 113 + 4 + 7; shipped
20/20; agentic 23/23. *Status note 2026-09-07:* live-model and human-quality rows required owner
credentials and raters, and legacy creative-surface retirement required a separate program after a
replacement row is ready. Backlog R114–R118 is recorded in the ledger. [Ledger](../../.codex/cp-execution-ledger.md),
[handoff](../../.codex/cp-claude-handoff.md).
