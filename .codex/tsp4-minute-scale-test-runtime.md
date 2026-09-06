# TSP4 — Minutes off complete verification commands

Status: in progress. Baseline c5ed465c on codex/test-suite-performance.

## Read first

Read AGENTS.md, PLAN.md, docs/agents/verify-baseline.md, docs/agents/e2e-discipline.md,
docs/agents/spec-authoring.md, and .codex/tsp3-seven-performance-rounds.md. Integrate after
TSP3 c5ed465c and its completed gates. Root owns the spec, PLAN, indexes and integration;
lanes use disjoint worktrees with cloned dependencies. The owner explicitly requested Astra.

## Why this lane exists

Owner steering on 2026-09-06: “dont go for little gains ... we need minutes off not seconds.”
TSP3's six accepted changes improve their matched cohorts, but the final ordinary command is
347.00 s, not faster than the prior 327.12 s. Changed-file execution fell 12.33 s while broad
retained setup/collection/preparation and unattributed runner costs rose. Coverage passed in
446.38 s, verify in 54.79 s, and all 122 default browser cases in 412.87 s. The Agent baseline passed all 144 expected outcomes in 506.94 s wall / 2029.33 CPU seconds. Do not call those focused improvements a minutes-scale result.

The local gate ran the full unit corpus twice (ordinary then coverage): both contain the same
1079 files and 14290 cases. CI already runs only coverage. A consolidated acceptance entrypoint
can remove 347.00 wall / 408.47 CPU seconds of duplicate work; this is a workflow saving, not
an individual-suite or CI speedup. Uninstrumented runs remain needed for runner performance proof.

Prior browser profiling recorded SwiftShader software rendering and approximately ten seconds
of queued-render synchronization in a full-size case; PNG encoding cost only 2.6 ms. Current
renderer and full-suite attributable rendering cost are unknown. Installed Playwright's documented
chromium channel selects bundled full Chromium/new headless, allowing a small causal experiment.

## Goal

Remove minutes from complete commands with unchanged proof, or report the measured limit honestly.
Prefer actual CPU reductions as well as wall time. In addition to eliminating the duplicate
acceptance pass, target at least 60 seconds from an individual long suite and 120 seconds across
the nonduplicated suite sequence. These are stop/go targets, never permission to weaken tests.

## Constraints

1. Preserve test identities, assertions, complete corpora, coverage groups/floors, intentional
   skips/expected failure, resource/history/authority proof, native input and diagnostics.
2. Keep one serial benchmark/test/build slot across all worktrees. A deliberate parallel-runner
   candidate is one measured workload; never overlap it with another baseline or candidate.
3. Retain fresh per-file workers and browser contexts. Never use isolate:false or singleThread.
   Explicitly distinguish JS-realm isolation from OS-process requirements and native-addon state.
4. No product authority, provider credentials, paid calls, live transport or publishing changes.
   No dependency/browser download unless the available installed runtime is insufficient.
5. Keep existing npm entrypoints intact; add a consolidated acceptance entrypoint. Record any
   later justified deviation in this spec before integration.
6. No repeated large source-hash manifest or global source-inventory reapproval for small savings.
7. Freeze source within serving checkouts. Keep failed logs/traces and discard sleep-interrupted
   performance samples. Compare wall, CPU, RSS and full outcomes; no summed microbenchmark fiction.

## Suggested design and ownership

Deviate with measured justification recorded here.

| Lane | Owner | Boundary and decision |
|---|---|---|
| Full acceptance | astra_gate_duplication | package.json and README.md only; verify → full coverage → default browser → Agent browser → privacy/bundle. Every existing gate remains available. |
| Rendering backend | astra_gpu_minutes | Isolated probe configs first. Compare actual renderer/float/context-loss capabilities for existing headless shell versus channel chromium. If renderer remains software with similar cost, stop immediately. If material, pair unchanged full-size cases, then unchanged parity/context-loss and full suites. No OS-specific forced renderer or relaxed pixel tolerances. |
| Broad fresh threads | astra_runner_cost; astra_test_architecture review | Qualify Node plus DOM JS-realm tests with stable fork categories for scripts, browser, provider/security, process and native-sensitive tests. Dependency-level qualification may be appropriate; no per-source approval. Native load attempts and optional jsdom canvas require explicit treatment. First prove isolation/discovery/serial sequencing, then matched full ordinary and coverage command savings. |
| Browser lanes | astra_browser_sharding, held pending earlier outcomes | Only consider independent Vite/companion/MCP processes, ports, caches and artifact directories. Main Agent vs complement gives an ideal ~211-second scheduling opportunity, before contention. Report increased CPU/RSS honestly. Never merely raise workers against the shared singleton server. |

Shared Vitest browser/server startup is rejected by its whole-envelope ceiling: nine relevant
files total only 56.63 seconds across ordinary and coverage including assertions. Another fixture
sweep is not the primary mechanism: remaining default fixtures plausibly offer tens of seconds,
and Agent full-resource witnesses consume much of the apparent removable budget.

## Acceptance and reporting

Use existing c5ed465c full runs as the current correctness/baseline evidence. Do not rerun the
ordinary full suite merely before coverage when no runner comparison is required. For actual
runner changes, obtain paired uninstrumented evidence as well as the full coverage gate.

Run npm run verify, full coverage, both complete browser suites, standalone privacy and bundle
checks on affected final inputs. Carry forward only gates with an explicit unchanged-input basis.
The accepted workflow chain itself requires package/docs verification and constituent-command
evidence; do not repeat every constituent solely to test shell && composition.

Every accepted runtime change must show complete command wall/CPU outcomes, exact discovery,
unchanged diagnostics and independent review. Reproduce failures at a known baseline before
attributing them. Record rejections promptly when their ceiling is below the owner's bar.

Report workflow minutes removed separately from suite runtime reductions and concurrency gains.
Include actual cold/warm policy, runtime version/renderer, isolation limits, source revisions,
unresolved failures and local publish state. No push has been requested.
