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

## Initial results and necessary precision correction

The additive `verify:full` command is integrated as `b2c6be68`, following independent review.
It composes existing gates and preserves existing entrypoints. Its removed duplicate pass was
347.00 s wall / 408.47 CPU; do not claim a measured CI or individual-suite improvement. Package
and documentation checks remain part of final integration; the explicit shell chain does not
justify another full execution of equivalent already-verified constituents.

The first GPU experiment confirmed the same Chromium 149.0.7827.55 selects SwiftShader in the
existing headless shell and ANGLE Metal / Apple M5 Pro with `channel: 'chromium'`. Both retain
WebGL2, float color rendering and context loss. All eight unchanged full-size witness runs passed:

| Witness | Shell wall samples | Hardware wall samples | Mean shell CPU | Mean hardware CPU |
|---|---|---|---:|---:|
| Raw checkpoint and context loss | 18.37 / 18.19 s | 14.64 / 11.18 s | 59.52 s | 11.02 s |
| Keyless edit, mark and provenance | 35.22 / 35.92 s | 8.45 / 8.74 s | 254.92 s | 10.31 s |

These are controlled witnesses, not a measured whole-suite saving. Full command experiments
were held when the unchanged Metal LUT oracle failed, while blend/Blend If passed. The exact
same parity configuration passes all three specs on SwiftShader. The original failure trace
and original test/config sources are retained under `/private/tmp/tsp4-gpu`.

> **DEVIATION (precision contract, 2026-09-06): a blanket browser-only switch cannot preserve
> the old hardware-interpolation promise.** CPU RGB is approximately
> (0.235827748, 0.523839754, 0.553077754), while Metal's hardware interpolation gives
> (0.236046031, 0.522872686, 0.553904355), beyond the unchanged 0.00005 bound. Explicit shader
> interpolation matches the CPU bound. Independent arithmetic reproduces the Metal result to
> 1.3e-8 by rounding lattice fractions (0.71, 0.31, 0.37) to 1/256 steps. The filtering extension
> promises availability, not that application error bound; this does not establish a defective
> GPU or a nonconformant driver. The existing test explicitly forces raw hardware interpolation,
> so preserving its obsolete mode assertion literally is impossible on this device.

Root approved a bounded product correction: canonical highp trilinear shader interpolation using
eight exact lattice texelFetch samples, NEAREST texture state, and removal of the obsolete mode
uniform/selection. Keep domain normalization, size limits, nonlinear off-grid samples, alpha and
all numerical tolerances. Update the browser and co-located GPU oracle to exercise the corrected
shipped contract, record any exact title mapping, and retain the original failure as evidence.
GIMP_ALGORITHMS' hardware-filter wording needs correction, ADR 0038 a dated clarification and the
changelog a user-visible precision entry. Do not route parity to software to hide the discrepancy.

The GPU lane owns texture3d, color LUT shader, executor binding, paired GPU tests and the two
algorithm documents after checking source readers. Root owns this spec/changelog. Independent
precision review is `astra_lut_precision`. Subsequent acceptance includes Metal and SwiftShader
parity, executor-path proof, a representative full-image LUT cost check, complete browser commands
and the affected unit/coverage/build gates. No tolerance reduction or platform-specific forced
renderer is authorized.
