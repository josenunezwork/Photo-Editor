# Agent Task-Success Benchmark

The benchmark supplies a pure task suite, a versioned scoreboard grammar, and one deterministic
lexicon baseline row. It has no provider run, browser run, score threshold, or visual-quality
evidence.

## Purpose and claim boundary

The benchmark measures what one named planner or model does on a closed set of deterministic
fixture-and-goal tasks. It is an instrument for recording behavior, not a release gate, acceptance
threshold, provider comparison, or subjective image-quality assessment.

The four statements below are part of the schema and must remain byte-identical to the source
contract:

> This scoreboard is a measurement, not a gate. It records what the named planner or model did on a closed set of procedurally generated tasks, and nothing else.

> It does not upgrade evidence. It is not an R1-R5 evidence-ladder rung, it grants no browser credit to any rung, and no row here establishes model-quality, cost, deployment, live-provider, or visual-quality claims.

> No pass threshold exists. A row is a data point, never a bar to clear, until these numbers have history across at least three committed revisions; no milestone may cite a row as an acceptance criterion before then.

> Failures are the deliverable. The deterministic lexicon planner is expected to fail multi-step tasks, a failing row is an honest record of what the agent did, and tasks are never reshaped to make a baseline pass.

## Stage A model

The V1 suite contains 12 seeded, in-memory RGBA8 fixtures no larger than 128×96 and 28 closed tasks.
Each task names one fixture, an explicit foreground and active-layer initial state, an operator
goal, an executable planned-mutation count, and one or more machine-checkable predicates. A task
that needs transient selection evidence also names the mutation after which the host must capture
it. Goals stay inside the shipped deterministic lexicon: every numeric parameter appears literally
in the goal, and the binding tests drive proposals through the unchanged local execution policy.

Predicates reuse existing product contracts rather than create a benchmark-only metric language:

- Image changes use the existing whole-image outcome expectation grammar and inspection metrics.
- Perceptual changes use the existing checkpoint-diff path with its CIEDE2000 sampler.
- Layer properties and ordered effect stacks use the parsed provider-safe document graph.
- Selection coverage is host-supplied evidence and fails closed when absent.
- Refusal tasks require one exact closed planner refusal code.

Stage A is provider-free, network-free, and browser-free. The benchmark directory is forbidden from
every source-bearing emitted Rollup chunk, including the entry, modulepreloaded boot, and on-demand
sets. Rollup's exact source-less CommonJS helper map is validated separately. No application UI or
runtime code may ship benchmark source by accidental import.

## Mutation bounds

`AGENT_BENCHMARK_MAX_PLANNED_MUTATIONS_V1` is 4 and is pinned to the shipped
`AGENT_RUN_DEFAULT_BUDGET_V1.maxMutations`. This is the maximum a Stage B task can actually execute.
`AGENT_BENCHMARK_LEDGER_MUTATION_CEILING_V1` is 8 because `MAX_AGENT_MUTATIONS` is the wider
ledger/wire ceiling. Recording both prevents an absent five-to-eight-mutation task from being
misread as an absent agent failure.

## Scoreboard lifecycle

The [V1 schema](schema.md) deliberately has no timestamp; the Git commit records chronology.
`scoreboard.v1.json` contains one deterministic lexicon baseline row, generated through the real
production executors and pinned byte-identical by `benchmarkBaselineRow.test.ts`. A one-run lexicon
row uses `runsPerTask: 1`, one `runVerdicts` item, and `runsAgree: null`. Future provider rows retain
three verdicts per task and derive `runsAgree` from those items.

The recommended publication policy is one designated reference machine for clean Git diffs. Owner
confirmation is still pending, so Stage A does not claim that policy is adopted. The V1 schema has
no environment key; an optional environment field remains an additive future change if the owner
chooses per-environment files instead.

## Roadmap

| Stage | State | Deliverable |
| --- | --- | --- |
| A | Complete | Pure fixtures, tasks, predicates, schema, tests, and documentation |
| B | Pending | Real-browser harness, document-space composite pixels, and an additive benchmark script |
| C | In progress | Deterministic lexicon baseline committed; report tooling remains pending and no score assertions exist |
| D | Pending | Environment-gated, billed, local-only provider rows and flake controls |
| E | Pending | Next-free claim-boundary ADR, program documentation, and milestone closure |

See the [M7 program plan](../../../.codex/north-star-frontier-agency-plan.md) and the
[FA7 milestone handoff](../../../.codex/fa7-task-success-benchmark.md) for the later-stage
boundaries. Receipts intentionally carry no pixels, so the future browser harness must re-execute a
task instead of pretending stored receipts can be rescored for visual quality.

## Deterministic-lexicon baseline row (AX30)

`scoreboard.v1.json` in this directory holds the first committed measurement: one `runsPerTask: 1`
row for `agent-local-planner-v1`, derived by `benchmarkBaselineRow.ts`
from one execution of every V1 task through the real production executors, and pinned byte-identical
to that execution by `benchmarkBaselineRow.test.ts`. This is the deterministic lexicon baseline
only. Browser capture, report tooling, provider rows, and later-stage work remain outside this row.

The verdict derivation rule, in full: a `refusal-honesty` task whose `planner-refusal` predicate
passes is `refused` with its exact closed code; otherwise any failing predicate makes the task
`fail` (a wrong result is a failure even when another witness is missing); otherwise any
unverifiable, evidence-missing, or malformed predicate makes the task `unverifiable`; otherwise the
task is `pass`. `not-run` is reserved for tasks that never executed, and none is emitted.

The row's `unverifiable` results are the tasks whose `image-outcome` predicate has no evidence path
yet: positive image evidence needs the document-space capture owned by Stage B, so those results
record an honest absence, not a near-pass. The pretest asserts byte-identity of the committed
artifact — the `docs/generated/*` stability pattern — and asserts no pass rate, passing task count,
verdict distribution, or score threshold. When the deterministic planner legitimately changes, the
artifact is regenerated deliberately, with an explicit note in the commit message, never silently.

The harness source (`lib/automation/benchmark`) was removed on 2026-12-22 because nothing but its own tests used it; the results here are kept as history.
