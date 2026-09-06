# TSP1 — Measured test-suite performance

Owner request (2026-09-05): audit and optimize all suites using several subagents, up to 20.
Baseline source: `1b560ac34dba8bc6fec93c5352f6ba809a2376c2` (completed APS1 pilot).
Integration branch: `codex/test-suite-performance`.
Status: complete; accepted implementations and final integration gates verified locally.

## Read first

Read `AGENTS.md`, `CLAUDE.md`, `docs/agents/verify-baseline.md`,
`docs/agents/e2e-discipline.md`, `docs/agents/moving-files.md`, and this spec.
The owner has explicitly authorized Codex implementation and multi-agent work.

## Objective and boundaries

Reduce repeated CPU work and unnecessary elapsed time across the actual verification system.
Audit every test family; modify only cases with a justified benefit and retained evidence.
No assertion removal, weakened fixture invariants, coverage-floor changes, new skips, weakened
consent/credential/source guards, or shorter production timers. Keep canonical serial execution,
fresh browser contexts, Vitest file isolation, and failure diagnostics. No paid provider runs,
release, push, or deployment. Test-only changes do not require a user-facing changelog entry.

The audit uses 10 focused specialists plus an independent test-validity reviewer: runner/setup,
source-contract scans, subprocess tests, mounted UI tests, browser harness, editor/GPU scenarios,
project/hosted/responsive scenarios, Agent Run core/procedures, Canvas Reply, and verification/CI.
Root owns integration and evidence. Writers receive separate worktrees and explicit file lists;
no shared node_modules symlinks. Tests/builds/benchmarks remain serial on quiet ground, including
across worktrees. A writer needs the root's test slot before running a measurement or test suite.

## Current baseline

Captured immediately before this request while verifying APS1, with unchanged source throughout
all heavy gates, Node v26.3.0 and installed npm dependencies:

| Gate | Baseline |
| --- | --- |
| Full serial Vitest | 1,078 files / 14,288 tests pass, one intentional file/test skip; 387.83 s |
| Vitest phase totals | execution 139.74 s; collection 53.26 s; setup 23.10 s; environment 20.10 s; preparation 25.05 s; transform 8.62 s |
| Default Playwright | 122 pass; 7.6 min |
| Agent Playwright | 144 expected outcomes, including 2 historical expected failures; 12.8 min |
| Verify, bundle, privacy | Pass; see APS1 for detailed artifact evidence |

Phase totals overlap and must not be summed into a novel wall-clock breakdown. Full-suite logs
are `/private/tmp/aps1-vitest-full.log`, `/private/tmp/aps1-playwright-default.log`, and
`/private/tmp/aps1-playwright-agent.log`; these temporary files are evidence, not committed assets.
Existing full runs are the integration baseline; do not repeat them merely to create another log.
Record focused A/B timings with the same command, environment, and worker count; use repeated
samples for noisy claims and `/usr/bin/time -l` where useful for CPU/RSS. Performance is measured,
not inferred from fewer lines or a changed timeout. Do not confuse summed test durations with wall time.

## Candidate implementation lanes

### A — Per-file test setup and browser lifetime

Own `src/test/setup.ts`, `src/lib/text/text.browser.test.ts`, and
`scripts/openai-automation-image.test.ts`.

- Load Testing Library DOM configuration only in DOM environments; preserve the 5 s async
  deadline for those tests and retain the memory-localStorage installation/reset exactly.
- Where a browser is repeatedly launched inside one test file, share the browser process for
  that file while creating/closing a fresh context and page per test. Retain server lifetime,
  pixel assertions, cookies/storage isolation, and guaranteed cleanup on failures.
- Do not share handles across Vitest files or introduce global browser startup for Node tests.

### B — Mounted-test fixtures and deterministic timer checks

Own `AgentRunWorkspace.test.tsx`, `AgentRunWorkspace.localPlanner.test.tsx`,
`AgentRunWorkspace.segmentConsent.test.tsx`, `AutomationPanel.mcpInbox.test.tsx`,
`CreativeStudioRoot.test.tsx`, `CreativeStudioRoot.agentRunDraft.test.tsx`, and
`CommandPalette.agentOffer.test.tsx` in their current directories.

- Replace character-by-character entry only where it is fixture setup for a different contract.
  Prefer one real paste into a focused input; retain actual typing in typing/keyboard/debounce tests.
  Keep real actionability-aware clicks, final field-value assertions, and focus/consent behavior.
- Advance the MCP interval through its registered callback or a narrowly scoped clock while
  retaining registration/cleanup and mounted result-attribution evidence.
- Replace the stale 1,200 ms segment wait with the exported real dispatch interval plus
  one millisecond, preserving the asynchronous flow. Use controlled advancement for the
  300 ms palette waits, proving each negative assertion after the production debounce boundary.
- No new production props, zero-debounce hooks, global fake timers, or component changes.

### C — Repeated deterministic script and source work

Own `scripts/design-eval.test.ts` and
`src/lib/automation/agent/project/agentProjectFanOutBoundary.test.ts` initially.

- Reuse a deterministic scorecard for tests that only exercise CLI baseline/error comparison;
  preserve real full lab runs for semantic output, blind-review artifacts, and independent
  byte-determinism proof. Do not change executable/credential boundary tests for speed.
- Index immutable production importers once within the fan-out boundary test instead of
  repeatedly walking/reading the same tree for each target. Keep exact assertion semantics and
  mutation visibility. Do not add a broad process-global source cache speculatively.

### D — Agent Run browser setup and interaction work

Own `tests/e2e/reviewed-procedure-v3.browser.spec.ts`,
`tests/e2e/mcp-inbox.agent-run.browser.spec.ts`, and `tests/e2e/agent-run.browser.spec.ts`.

- Remove the V3 two-second optional Restore probe: the standard page fixture is a fresh context
  with empty IndexedDB, and opening the explicit document also suppresses late recovery offers.
  Preserve fresh contexts; document the same invariant already used by the V2 helper.
- Use the immediate MCP mount poll for tests about receipt/arrival behavior; retain a dedicated
  periodic-poll scenario proving the real cadence.
- Replace ten unsampled strength drag moves with the smallest real captured gesture that still
  proves changed preview strength, no pre-release store/history mutation, release, and exact apply.
- Narrow the two non-live expected-failure sentinels so unrelated setup/locator failures are
  strict failures. Preserve their intended known-defect assertion. If the intended defect no
  longer reproduces, keep a normal strict regression test and record the status change.
- Do not edit SHA-pinned live evaluator files or run paid providers.

### E — Lossless screenshot experiment, then decide

A verifier owns a temporary isolated experiment, initially no committed source change.
Candidate scope if proven: only `tests/e2e/cr8-critic-calibration.editor-canary.spec.ts`.

Compare public Playwright capture, CDP capture without the speed option, and CDP lossless PNG
`optimizeForSpeed` on identical settled CR8 states. Preserve clip/DPR mapping, screenshot styles,
font readiness, animation/caret behavior, serialization, dimensions, decoded RGBA, all 390 trials,
critic verdicts, and corpus outputs. Measure latency, output bytes, CPU/RSS and a full focused run.
Reject the candidate on pixel drift or an immaterial/noisy gain. Do not generalize raw CDP to
other screenshot helpers or remove trace screenshots. Failure diagnostics stay complete.

### F — Phone interaction fixtures and project readiness

Own `tests/e2e/touch-agent-run.browser.spec.ts` and
`tests/e2e/canvas-reply-project-rollout.agent-run.browser.spec.ts`.

- Introduce a deterministic 384x240 (8:5) real PNG fixture with binary transparent border and
  opaque gradient center, initially local to the touch spec. Use it only for the phone
  post-edit provenance and Circle composite scenarios, whose contract is phone interaction.
  Keep both real provenance routes, all geometry/44px/160px checks, selection proportions,
  exact History/revision deltas, no-mutation assertions, and fresh contexts. Keep the full-size
  layered desktop provenance and selected-composite cases unchanged as integration coverage.
  Reject the compact fixture if a target/preview/alpha/geometry assertion becomes invalid.
- Replace project-count analytics polls that load snapshot bytes with the existing durable
  project-summary signal. Keep all three ordered document references, assignment and authority
  evidence, and real queue/persistence checks. Read the durable jobs database directly and
  retain exact one/zero rollout counts, including durable-only and duplicate records. Do not
  combine or delete scenarios.

### G — Root-owned editor gestures

Own only the two styled/masked warp cases in `tests/e2e/editor-canary.spec.ts`.
Keep the 1600x1000 layered fixtures, all captures and exact pixel/History assertions, but remove
12 unsampled interpolation points in each topology-specific drag. Keep a real move/down/move/up
and retain the separate base corner/edge scenario's multi-move gestures. Measure both cases.

### Other audited areas

Project/hosted/responsive tests, CI/build orchestration, coverage, alternative artifacts, and
other Canvas Reply tests remain part of the audit. New edits require concrete causal evidence,
explicit ownership, and an updated lane record. Helper deduplication without a runtime gain is
not a performance change. Negative provider-race waits can only be replaced by a real completion
signal, never an immediate absence check. Keep intentionally slow pixel provenance and real
checkpoint/resource tests until an equivalent cheaper proof exists.

## Verification and landing

1. Commit this plan before editing. Preserve APS1 as its own completed commits.
2. Take focused baseline timings from the clean source; record any additional samples and cost.
3. Implement disjoint lanes in isolated worktrees. Root serializes test slots; no competing builds
   or dev servers. A writer reports exact files, before/after evidence, tests, and remaining risks.
4. Independently review patches for omitted behavior, isolation, timer boundaries, and failure
   diagnostics. Mutation-prove new scheduler/source guards and expected-failure setup strictness.
5. Integrate only demonstrated wins. Compare test collection/counts and expected outcomes;
   meaningful added checks or repaired expected failures are recorded, not hidden.
6. Run one completed-source integration gate: `npm run verify`, full serial Vitest, both default
   and Agent Run Playwright configs, bundle/privacy inspection, and unchanged coverage floors.
   A coverage run supplements the serial timing run because changed fixtures must retain the
   same coverage guarantees. Run any other artifact/browser configs only when shared edits
   actually affect them. No live Gemini/paid or unrelated hosted database evaluation.
7. Record exact wall/CPU comparisons and correctness/coverage results, including rejected ideas
   and unresolved defects. Commit locally; no push/deployment is requested.

## Stop conditions

Reject changes that require lower thresholds, new skip/xfail allowances, weaker fixtures, loss of
fresh-context/file isolation, stale caching across mutation probes, new production authority,
shorter production timing, or reduced diagnostics. Reassess any claim that cannot be measured
against equivalent behavior. A slow test can be the correct retained result of this audit.

CI sharding is deferred: it trades extra runner setup/compute for elapsed time, while the owner
asked to reduce both. Keep existing npm aliases, trace screenshots, coverage concurrency/floors,
artifact-specific builds and source pins. No low-value CI rewrite is needed for the local wins.

## Implementation and evidence record

### A — Verified and integrated

Local lane commit `b6a49af4`, integration commit `4f21ca5a`.
Browser process sharing remains lazy for the mixed Node/browser image suite. Fresh contexts,
pages, storage, timeout configuration, and teardown are retained.

- Runtime browser pair: two baseline wall samples 14.066 / 13.274 s; three permitted after
  samples 11.04 / 10.40 / 10.38 s. Median 13.670 -> 10.40 s (23.9% lower).
- All three after runs passed 2 files / 19 tests. Median combined reported user/system CPU
  fell from 21.865 s (baseline midpoint) to 17.67 s. Time-reported maximum RSS was comparable:
  baseline midpoint 789,135,360 bytes; after median 787,873,792 bytes. This process metric is
  not an aggregate peak across the Chromium process tree.
- Node color group: 7 files / 62 tests passed each run; 1.896 -> 1.89 s is within noise.
  The conditional DOM setup win must be judged in the final full suite, not this small sample.
- GoalComposer: 72 tests pass. A filtered pure-Node image case passes without browser launch.
  App typecheck and focused ESLint pass.
- Initial sandboxed browser attempts failed at Chromium MachPort startup before assertions;
  these are excluded from performance comparisons. Permitted reruns passed.

Logs: `/private/tmp/tsp1-before-runtime-browser-{1,2}.log` and
`/private/tmp/tsp1-after-runtime-browser-permitted-{1,2,3}.log`.

### Review-driven scope refinements

- A: eager browser startup in the mixed image test file was rejected; only fixture cases
  initialize the shared process.
- B: a fake clock spanning the async segment transition timed out. Keep that flow on real
  timers and wait the actual 30 ms boundary plus one millisecond; the stale 1,200 ms wait was
  forty times the production interval. Other focused fake clocks remain subject to mutation proof.
- B: MCP cleanup must assert the exact registered interval handle; another mounted coordinator
  owns a separate interval and could satisfy a generic clearInterval assertion.
- C: no-sample scorecard reuse is lazy. Parser-only filtered tests do not compute the corpus;
  keepSamples and byte-determinism paths retain independent real full executions.
- D: an expected failure must follow exact status, state, request, and browser-error proof,
  and fail synchronously on the one desired outcome. Layers is actually unmounted while Agent
  Run owns the workspace; its DOM rendering proof must run after closing the workspace.
- F: a single loaded job selected from in-memory state was rejected because it could miss
  duplicate or durable-only jobs. Exact durable database one/zero counts are retained.

### B — Verified and integrated

Local lane commit `d9b3905d`, integration commit `e02ba8ee`.
All 7 files / 168 tests passed in three serial measurements: 23.44 / 23.68 / 23.65 s.
Baseline 39.503 / 40.108 s gives a 39.806 s midpoint; median after is 23.65 s (40.6% lower).
Combined time-reported CPU midpoint/median is 32.47 -> 25.26 s (22.2% lower).
Logs: `/private/tmp/tsp1-before-mounted-{1,2}.log` and
`/private/tmp/tsp1-after-mounted-{1,2,3}.log`.

The test-only scheduler probe scheduled a third mocked provider call at the exported 30 ms
boundary. The negative assertion correctly failed with expected 2 calls / received 3 after the
31 ms wait. Exact test bytes were restored (SHA-256
`bb43cb03132462f12db0c7f493b6076e735fa513352f838f7d66816ed3e1e178`). This proves the wait/check
ordering, not a production consent-gate mutation. Automatic review rejected temporary production
consent/admissibility mutations; no production bytes changed. Existing authority tests and the
final full suite remain the product-gate evidence.

### C — Verified and integrated, including memory refinement

Local initial commit `23f95d57`, integration commit `11ec7b90`.
The 2-file / 17-test group passed three times; initial median wall 7.985 -> 4.28 s.
However, time-reported maximum RSS rose from ~464 MB to ~545 MB. Review found an avoidable
retainer: `vi.fn().mock.results` held the real sample-bearing scorecards from all three full
review/determinism runs. A typed plain forwarding function now replaces the spy; no assertion
uses its call history. The no-sample cache contains structured results with `sample: null`, not
pixel arrays. Follow-up lane commit `0dca524f`, integration commit `98d95e6f`, removes that retention.

Final forwarder samples all passed 2 files / 17 tests:

- Wall: 4.22 / 4.34 / 4.23 s; median 4.23 s vs baseline 7.985 s (47.0% lower).
- Combined reported CPU: 5.04 / 5.15 / 5.05 s; median 5.05 vs 9.33 s (45.9% lower).
- Maximum RSS: 433,356,800 / 430,456,832 / 470,106,112 bytes; median 433,356,800 vs baseline
  midpoint 464,027,648 bytes (6.6% lower). No claim that this measures the entire machine.
- Focused ESLint passed. Final script SHA-256:
  `23713c9f0d90e0b0ccd09241860d1450acf63fecbb232c92ba81a305e0f2cad6`.
- Logs: `/private/tmp/tsp1-after-scripts-forwarder-{1,2,3}.log`.

Fresh lexical-index probe: an inert source comment containing the existing raw regex's importer
token caused the dormant-importer guard to fail, identifying the exact file. This changed no
executable import or authority. Restored source SHA-256 matched the backup:
`bf5fd8d4dc3975a7d947e6cb0e35162ac5a6aa51ab5acba191c8935f10127a2c`.
The restored boundary test passed 7/7; focused ESLint passed.

### F — Verified and integrated

Local lane commit `ef4d5b31`, integration commit `2b1868c9`.
Exactly four intended cases were collected and passed twice: the two phone cases and the two
project-rollout cases. Focused command wall 33.76 / 33.08 s; Playwright reported 33.4 / 32.7 s.

| Case | Original full-gate per-test duration | Focused after durations |
| --- | --- | --- |
| Phone Circle It | 16.9 s | 2.5 / 2.6 s |
| Phone post-edit provenance | 50.7 s | 3.0 / 2.9 s |
| Rollout with assignment | See original full-gate log | 15.3 / 15.1 s |
| Rollout without assignment | See original full-gate log | 11.0 / 11.1 s |

The two phone cases total 67.6 -> 5.5 s (91.9% lower). These are comparable per-test reporter
values, not a full-suite wall claim. Full-size layered desktop cases remain in the final Agent
gate. Both real inspector routes and all phone geometry/alpha/provenance/history checks passed.
Ordered project snapshot references and exact durable one/zero rollout counts passed. Focused
ESLint passed. Logs: `/private/tmp/tsp1-after-touch-{1,2}.log`.

### G — Verified and committed

Root commit `981917c7`. One fresh before measurement and three after measurements use the
same focused two-case command, the same large fixtures, and the same real Chromium configuration.
All cases passed in every run; all captures, exact pixel comparisons, History, Reset and Undo
assertions remain. The separate multi-move corner/edge case is unchanged.

- Command wall: before 53.507 s; after 29.412 / 29.000 / 28.745 s. Median 29.000 s (45.8% lower).
- Combined reported CPU: before 355.65 s; after 144.68 / 143.00 / 142.03 s (median 59.8% lower).
  Multi-process CPU can exceed wall time and is not a single-core clock.
- Time-reported max RSS: before 740,048,896 bytes; after median 706,134,016 bytes.
- Per-test durations: styled before 26.9 s, after 15.5 / 15.0 / 14.9 s; masked before 24.7 s,
  after 12.1 / 12.3 / 12.1 s. The original full-gate values were 23.3 / 24.3 s; the fresh focused
  baseline above, not those older values, is used for the quoted percentage.
- Focused ESLint and diff whitespace check passed. Candidate source SHA-256:
  `ae2216a7105b5136c1a3f6c82da38360d7e59781b1b54da0ce85885979516397`.
- Logs `/private/tmp/tsp1-{before,after}-editor-*.log`; machine-readable evidence
  `/private/tmp/tsp1-editor-measurements.json`.

### E — Measured and rejected

The isolated nine-state smoke covered initial/high/low contrast across all three CR8 families.
All nine pairs matched exact decoded RGBA and 1030x430 dimensions, but raw CDP PNG with
`optimizeForSpeed` was slower and larger after equivalent preparation and cleanup were included.
Public mean/p95 capture latency was 24.547 / 28.135 ms; CDP fast was 37.560 / 42.884 ms
(53.0% slower mean). The gain threshold correctly failed. No full 393-frame probe was run and
no screenshot implementation, capture count, crop, diagnostic, or committed spec changed.

The first instrumentation pass incorrectly excluded raw preparation from its timer; that sample
was rejected, the temporary probe was corrected, and the complete comparison rerun. Corrected
command wall was 19.91 s, with 56.94 s user / 9.73 s system CPU. Evidence is preserved at
`/private/tmp/tsp1-capture-smoke.log`, `/private/tmp/tsp1-capture-smoke.json`, and
`/private/tmp/tsp1-rejected-capture-probe.ts`. The failing speed assertion is an experimental
acceptance result, not a failure of a committed repository test.

### D — Verified and integrated

Lane commit `08ed4375`, integration commit `bd7f58c2`. All three owned specs pass focused
ESLint and retain their collection (72 top-level declarations in the main Agent Run file).
The complete V3 + MCP group passed 21 tests in 77.25 s command wall; the strength scenario
passed in 18.63 s command wall (18.2 s test duration). The two sentinel outcomes passed in
13.44 s command wall (13.0 s runner), including one narrowly scoped expected failure.
Logs: `/private/tmp/tsp1-after-agent-browser-{sentinels-3,strength,v3-mcp}.log`.

> **DEVIATION (implementation, 2026-09-05):** the old plan-drift expected failure was a
> malformed response fixture. Protocol turn numbers restart at 1 after plan approval, so
> its turn-based helper sent the plan twice and reused action ID 1. The repaired fixture
> uses an explicit request-ordinal option, leaving every other caller's behavior unchanged.
> It now proves the second exposure response, approved budgets and journal, exact plan-drift
> receipt, and zero document/history mutation as an ordinary passing regression test.

The remaining authoring product defect stops after creating its adjustment layer. Before its
sole deliberate expected-fail assertion, the test now requires the exact stopped banner and
cause receipt, one provider request, unchanged existing layers, exactly one intended new layer,
revision/history deltas, no browser errors, and a real Close plus remounted Layers UI check.
The desired repaired three-turn path remains strict but unexecuted while the known defect
persists. A wrong-request-count mutation failed before `test.fail`; exact restoration passed.
Logs: `/private/tmp/tsp1-after-agent-browser-mutation-{red,green}.log`.
Expected final collection is 144 outcomes: 143 ordinary passes and one historical expected
failure, instead of 142 ordinary passes and two expected failures. No new skip was introduced.
Independent Astra review of the integrated diff found no actionable issue.

During lane repair, automatic review rejected a reset/broad deletion of the worker's dirty file
as a discard risk. Root preserved the complete file and patch, reconstructed only the owned test
blocks from the known baseline, and verified the declaration count and parse result before the
worker resumed. No unrelated changes were discarded. Backups remain under
`/private/tmp/tsp1-agent-browser-before-repair.*` and `...reconstruction.patch`.

## Whole-system audit requested by the owner

Eighteen explicitly routed Astra analysts independently examined runner lifecycle, numerical
operations, automation CPU, mounted UI, source scans, subprocesses, default GPU/browser tests,
Agent Run, project/hosted/touch scenarios, waits, coverage, browser startup, memory fixtures,
verification orchestration, test architecture, calibration, measurement design, and competing
large-scale explanations. Their source/log audits ran in parallel; heavy measurement stayed
serial. Detailed scratch reports are `/private/tmp/tsp2-astra_*.md`.

### Where the measured time is

| Baseline family | Scope | Elapsed time | Share of these three suites |
| --- | --- | --- | --- |
| Serial Vitest | 1,079 collected files, 14,289 tests including one skip | 387.83 s | 24.1% |
| Default Playwright | 122 outcomes | approximately 456 s | 28.3% |
| Agent Playwright | 144 outcomes | approximately 768 s | 47.6% |
| Combined | Same serial baseline environment | approximately 26.86 min | 100% |

Browsers contribute 75.9%. These totals exclude coverage instrumentation, verify/build,
provisioning, database checks and alternate artifacts. Browser per-case sums are 451.936 s and
764.731 s: most browser cost occurs inside timed cases, which include navigation, context setup,
fixture import, actionability, rendering, traces and cleanup. This is not a pure GPU/CPU measure.

Vitest's 139.723 s summed file execution separates into disjoint categories:

| Category | Files | Tests | Summed file execution |
| --- | --- | --- | --- |
| jsdom | 181 | 1,926 | 76.802 s |
| Scripts | 50 | 775 | 33.314 s |
| Browser-suffix source tests | 2 | 11 | 10.196 s |
| Other source/tests | 845 | 11,576 | 19.411 s |

The nominal unit suite contains real Chromium and CLI integration. Across all passing files,
883 execute in at most 50 ms each, totaling only 7.726 s; 668 execute in at most 10 ms,
totaling 2.493 s. Median file execution is 6 ms. The narrow numerical/editor core is 126 files /
1,645 tests / 1.473 s. Large byte-limit witnesses and algorithm assertions are not the main cost.

The 248.09 s difference between Vitest wall and reported file execution is **not measured fork
cost**. It contains collection, setup, environments, runner lifecycle, scheduling and cleanup.
Installed Vitest uses fresh isolated child processes even with one serial worker, and its prepare
timer starts after initial worker imports. Existing phase sums leave an arithmetic residual,
but no complete exclusive interval ledger exists. Do not call this entire difference recoverable,
and do not stack transform/collect/setup totals as a wall-time pie.

### Largest defensible next targets

1. **Repeated browser application work.** The main Agent file contributes 408.6 s; default
   editor canaries 157.2 s; CR8 calibration 64.567 s. The layered sample represents 53.04 MB
   of RGBA16F source texture storage plus a 6.4 MB float mask before effects/history. Classify
   interaction-only consumers for compact real fixtures, retaining full layered pixel witnesses.
   Profile thumbnails, recovery capture, readbacks and actionability separately before changing
   product code. Shader programs already cache; repeated shader compilation is not established.
2. **Tiny-file lifecycle and import costs.** Narrow unnecessary import/setup graphs and measure
   fresh-process bootstrap/teardown. Keep isolation; do not combine files, share mutable mounts,
   disable isolation or change pools merely to erase startup. Compiled-artifact reuse needs an
   explicit cache identity and mutation visibility. Per-file timing export is the next evidence.
3. **Repeated calibration computation.** CR8 performs 393 captures but 780 inspections; retaining
   the previous frame's real inspection could reduce the latter to 393 while keeping all 390
   trials and independent references. Measure this before editing the calibration pipeline.
   The rejected screenshot experiment already shows that an appealing lower-level API can lose.
4. **Workflow duplication and scheduling.** CI already runs coverage without a redundant plain
   unit pass. Cassette replay is repeated by the evidence-ladder wrapper, and application tsc
   appears before build tsc. Measure before changing either. Independent CI lanes may reduce
   wall time but add provisioning/CPU/RAM; the 408.6 s main Agent file limits naive file-level
   parallelism, and the MCP inbox/evidence writers require explicit isolation.
5. **Smaller bounded work.** Setup-only typing in nine further workspace files, immutable
   source indexes and corpus preparation, module-only browser harnesses, and unused spy histories
   can save additional seconds. Their measured ceilings do not justify presenting them as the
   cause of multi-minute suite latency. Preserve real decompression/archive caps and adversarial
   consent/budget/witness proof.

### Passive timing probe

Temporary buffered reporters export existing Vitest scalar diagnostics and Playwright step trees;
no V8 profiler, worker instrumentation, changed pool, or changed trace policy is used. The small
Vitest wrapper control/reporter pair both passed 8 files / 63 tests: command wall 4.11 -> 4.14 s
and combined reported CPU 5.69 -> 5.74 s. One real Chromium multi-select control/reporter pair
both passed: 20.07 -> 19.47 s wall and 98.11 -> 99.56 s CPU. These differences are consistent with
small overhead plus ordinary variance; they do not prove zero overhead.

The mounted segment-consent file recorded 1,850.7 ms collection and 548.1 ms execution. Seven
Node color files together recorded 51.7 ms collection, 13.1 ms execution and 169.1 ms preparation.
In the browser sample, launch was 155 ms, navigation 3.628 s, one Evaluate 2.045 s, and seven
native interactions each 1.025–1.246 s. That locates the next question in application/interaction
work, without assigning it all to GPU execution or Playwright polling.

Direct Vitest loading of a reporter outside the repository was refused by Vite's file allowlist.
The temporary native-Node wrapper supplies the reporter instance through installed `startVitest`
and `parseCLI`, preserving the original config and gate flags. Standard reporter output stays.
Final comparisons will therefore disclose passive reporting; no extra full run is warranted solely
to remove this small measurement difference. Playwright retains its local list reporter and
failure traces. Coverage retains all seven aggregate surfaces and 28 floors, with debug timing
for collection/merge/remap/backfill/reporting. No coverage baseline exists yet.

The final whole-suite comparison is recorded below. Per-step exclusive durations subtract the union of
immediate child intervals; root/sibling intervals can overlap and may extend beyond the result's
clock boundary. Keep step envelopes and result durations separate rather than forcing a false
exclusive wall budget.

## Integration verification: first attempt and diagnosed baseline race

`fa0495f1` passed verify (70.11 s), standalone privacy (0.48 s), and bundle budgets (1.20 s).
The full passive-reporter Vitest run completed in 363.96 s runner / 364.34 s command wall,
but was correctly rejected: 1 file/test failed, 1,077 files / 14,287 tests passed, one existing
skip. The failure was `AgentLookController.test.tsx` expecting one displayed inspection and
receiving two. Remaining gates stopped automatically; this is not a green performance result.

> **DEVIATION (integration, 2026-09-05):** add one root-owned test-only repair to
> `AgentLookController.test.tsx`. Its default `user.click` issues a hover before press/focus.
> Both hover and focus request an audition; lazy critic timing determines whether the first
> inspection completes before the second invalidates its generation. The test intends to count
> one first activation but accidentally exercises two independent auditions. `skipHover: true`
> for this case removes only that preceding gesture. Pointerdown/focus/click remain real
> user-event input, and exact one displayed/committed inspection, metric groups, document,
> revision and 2.4% output assertions all remain unchanged. Product code is unchanged.

Both normal isolated current and baseline runs passed twice. With the same shuffle command,
current failed seeds 1, 2 and 3; baseline `4a85509d` (test/product-equivalent to `1b560ac3`)
failed seeds 2 and 3 with the identical expected-1/received-2 assertion. Fixed current passed all
22 tests on all three seeds. Command is the passive Vitest wrapper plus
`run src/ui/automation/agentRun/look/AgentLookController.test.tsx --no-file-parallelism
--sequence.shuffle --sequence.seed=<seed>`. Current/baseline command times were 1.66–1.86 s;
fixed 1.65 / 1.65 / 1.79 s. Focused ESLint and whitespace checks pass. Logs are
`/private/tmp/tsp1-look-{baseline,current,fixed}-seed-{1,2,3}.log`.

Independent source review identified this race before the shuffled reproduction. The DOM setup
still awaits the same 5,000 ms configuration; the test also specifies that deadline explicitly.
No claim is made that setup caused the race. Verification resumes with typecheck, docs, a fresh
full Vitest run, coverage and both browsers. The already-green full verification and artifact
checks remain evidence for the pre-repair revision; this final repair changes only test input
and documentation, so it does not invalidate emitted product behavior or artifact boundaries.

## Final result — verified locally

The complete test-only implementation is `a5a61e678f09abd29ef124897f54fb34a90d001c`,
branch `codex/test-suite-performance`. All remaining gates passed on that clean, unchanged
revision. The final documentation closure changes only this spec and PLAN. Nineteen test/harness
files changed relative to the TSP1 baseline; there are no product, runner-config, threshold,
calibration-corpus, npm-alias, or live-evaluator changes. No push or deployment was requested.

| Gate | Outcome | Runner elapsed | Command elapsed |
| --- | --- | --- | --- |
| Full serial Vitest | 1,078 passing files / 14,288 passing tests; one existing file/test skip | 364.99 s | 365.39 s |
| Full serial V8 coverage | Same file/test enumeration; all 28 floors pass | 471.45 s | 472.53 s |
| Default Playwright | 122 ordinary passes, zero retries | 424.180 s | 424.61 s |
| Agent Playwright | 143 ordinary passes plus one narrow historical expected failure, zero retries | 613.361 s | 613.76 s |

The sole Vitest skip remains Node's unavailable WebGL2 LUT test; its real-GPU browser counterpart
passed. Agent's sole expected failure is the known adjustment-authoring continuation defect,
5.647 s in the final run. Its strict preconditions all passed before the deliberate assertion.
The formerly expected-failing plan-drift test is now a strict normal pass. The repaired Look test
passed both the complete suite and coverage; the real-browser Look/critic cases also passed.

`npm run verify`, standalone privacy and bundle checks passed on `fa0495f1`, before the final
Look test-input repair. Final `a5a61e67` additionally passed typecheck, targeted ESLint, docs,
all tests and coverage. The test-only repair does not affect product compilation. Final standalone
budgets were entry 291.96/340 kB, boot 518.82/524, precache 1028.73/1126, Agent 405.08/430,
non-Agent 348.02/351; WASM 18702.12/19100 raw and 5677.24/5850 gzip. Shape/privacy guards pass.
The optional shipped/agentic/live/hosted-database configurations were audited but not rerun because
these edits do not touch their distinct artifact or authority boundaries; no provider was billed.

### Full-suite comparison

| Suite | Before runner elapsed | After runner elapsed | Observed reduction |
| --- | --- | --- | --- |
| Serial Vitest | 387.83 s | 364.99 s | 22.84 s / 5.9% |
| Default browser | approximately 456 s | 424.180 s | approximately 31.8 s / 7.0% |
| Agent browser | approximately 768 s | 613.361 s | approximately 154.6 s / 20.1% |
| Three-suite serial total | approximately 26.86 min | 23.38 min | approximately 3.49 min / 13.0% |

These are local observations with the same Node/dependencies, serial worker counts and isolation.
Before browser suite walls were rounded by the list reporter; after values come from exact
reporter metadata. Summed case durations provide a second comparison: default 451.936 ->
420.659 s (6.92% lower), Agent 764.731 -> 610.530 s (20.16% lower). Do not mix those sums
with shell wall. After runs include the small passive reporters described above; one full run
per revision does not establish a portable statistical performance guarantee. Focused repeated
samples separately support the accepted changes. No baseline coverage/whole-suite CPU record
exists, so no full-suite CPU-reduction percentage or historical coverage speedup is claimed.

### Current compute and coverage cost

| Command | Reported user + system CPU | Reported maximum RSS |
| --- | --- | --- |
| Plain serial Vitest | 430.99 s | 865,632,256 bytes |
| Coverage | 553.68 s | 2,305,294,336 bytes |
| Default browser | 1,506.06 s | 858,112,000 bytes |
| Agent browser | 2,814.83 s | 1,329,954,816 bytes |

Multi-process CPU may exceed elapsed time. These are macOS `time -l` command metrics, not
machine-wide CPU or summed concurrent process-tree memory. In the three-suite comparison,
browsers account for 74.0% of current elapsed time and 90.9% of reported CPU. Repeated focused
measurements did establish CPU reductions for mounted fixtures (22.2%), script work (45.9%),
and the two warp cases (59.8%); their percentages are not extrapolated to the whole suite.

Coverage adds 107.14 s command wall (29.3%), 122.69 s reported CPU (28.5%), and raises maximum
RSS 2.66 times in this same-source pair. Debug output attributes just 15.302 s to coverage
creation: 10.685 s raw read/parse/cumulative merge, 2.946 s executed-source conversion/remap,
and 1.671 s backfill/final remap. Reported file execution grows 62.922 s. These overlapping
phase observations are not an exclusive wall decomposition. HTML generation is not the main
cost; preserving the seven gated surfaces and full corpus matters more than chasing a small
backfill-path hypothesis. The source-path-with-spaces observation in the installed provider is
a follow-up lead, not a proven correctness defect or a reason to alter dependencies here.

### Updated large-scale priorities from complete timings

The passive Playwright analysis subtracts each child's interval union from its parent and then
sweeps all timestamps globally. Same-category overlap counts once; different-category overlap
gets its own bucket. This avoids double-counting nested polling and Evaluate work.

| Recorded category | Default browser | Agent browser |
| --- | --- | --- |
| Native actions | 127.535 s | 132.303 s |
| Assertions/polling excluding nested APIs | 102.584 s | 203.038 s |
| Evaluate operations | 90.972 s | 182.464 s |
| Navigation/reload | 38.396 s | 50.571 s |
| Explicit screenshot APIs | 17.844 s | 0.976 s |
| Fixture startup | 6.152 s | 6.954 s |
| Teardown | 6.129 s | 9.120 s |

Remaining time includes other work, concurrent categories and unrecorded intervals. These are
operation elapsed spans, not CPU attribution: a click includes actionability/protocol/event and
rendering work; Evaluate includes awaited signals and persistence; trace costs remain spread
across operations. Explicit screenshots do not include every diagnostic capture.

1. **Browser actions/readiness/evaluations remain first.** They account for about 81% of combined
   browser wall. The main Agent file is 361.070 s, down from 408.600 s; default editor 134.762 s,
   down from 157.200 s; CR8 remains 65.568 s with all trials intact. Trace a bounded slow operation
   through actionability, thumbnails, recovery and readbacks before deciding on product changes.
   One retained desktop mark-reading case spent 20.900 s waiting for the Pixel Provenance
   Inspector inside a 30.403 s test; inspect that readiness/render path without removing the
   assertion. Default's three browser launches total only 461 ms: generic startup pooling cannot
   save minutes (Agent browser launch totaled 137 ms).
2. **Fixture specialization has demonstrated value.** Touch totals 119.800 -> 56.754 s; the two
   changed phone cases 67.600 -> 5.215 s (92.3% lower). V3 totals 86.100 -> 52.561 s. Keep the
   full-size layered/provenance witnesses; use measured context to find other interaction-only
   consumers, not a blanket dimension sweep.
3. **Vitest lifecycle needs a different probe.** Setup is now 5.382 s, only 1.894 s across all
   898 Node files. The arithmetic residual outside five reported phases remains 129.479 s,
   35.47% of suite wall. Measure worker bootstrap/teardown boundaries on a small cohort while
   preserving fresh processes. Repeated workspace collection is only 5.460 s across 13 files,
   so splitting those modules solely for test speed cannot explain a multi-minute opportunity.
4. **Coverage and orchestration are distinct.** Most added coverage cost occurs during execution;
   measure its raw merge stage before provider changes. CI already avoids a duplicate plain
   unit run. Independent CI lanes can lower waiting time but add provisioning and resource use;
   evaluate them with runner-minutes as well as wall. Keep artifact identity and shared inbox/
   evidence-writer isolation explicit. These architectural experiments are documented follow-up
   opportunities, not unverified changes landed as part of this completed pass.

### Evidence inventory

- Gate receipts: `/private/tmp/tsp1-final-gates.json`, with source SHA, commands, times, exit codes
  and final clean status; initial build/privacy/budget receipts in
  `/private/tmp/tsp1-final-gates-attempt-1.json`.
- Complete logs: `/private/tmp/tsp1-final-{verify,privacy,bundle-budget,typecheck,docs,vitest-full,
  coverage,playwright-default,playwright-agent}.log` (one file per gate).
- Failed first Vitest attempt preserved separately as
  `/private/tmp/tsp1-final-vitest-full-attempt-1.log`; diagnostic export has the same attempt suffix.
- Final scalar/step JSON: `/private/tmp/tsp2-final-{vitest-full,coverage}-phases.json` and
  `/private/tmp/tsp2-final-playwright-{default,agent}-steps.json`.
- Detailed interpretation and every browser file comparison:
  `/private/tmp/tsp2-final-vitest-analysis.md`, `/private/tmp/tsp2-final-coverage-analysis.md`,
  `/private/tmp/tsp2-final-default-browser-analysis.md`, and
  `/private/tmp/tsp2-final-agent-browser-analysis.md`.

Temporary raw evidence can expire; this committed record retains the scope, outcomes, main
measurements, caveats, rejected experiment and justified next targets. Final documentation changes
receive `docs:check` and a whitespace check before the local closure commit.
