# TSP1 — Measured test-suite performance

Owner request (2026-09-05): audit and optimize all suites using several subagents, up to 20.
Baseline source: `1b560ac34dba8bc6fec93c5352f6ba809a2376c2` (completed APS1 pilot).
Integration branch: `codex/test-suite-performance`.
Status: in progress; read-only audits complete or completing, implementation follows measurement.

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
- Replace stale 1,200 ms segment pacing and 300 ms palette waits with controlled advancement
  through the production constant, proving the negative assertion after the entire boundary.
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
  evidence, and real queue/persistence checks. Do not combine or delete scenarios.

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

Pending. Lane evidence and final comparisons will be appended here.
