# FA7 — Task-success benchmark (measurement without gating)

**Opened 2026-08-21. Stage A complete; Stages B–E pending.** This milestone implements M7 from
`.codex/north-star-frontier-agency-plan.md`. The detailed Stage A implementation handoff is
`.codex/fa7a-benchmark.md`.

## Read first

1. `AGENTS.md`
2. `docs/agents/spec-authoring.md`
3. `docs/agents/verify-baseline.md` before attributing a browser or provider failure
4. `docs/agents/e2e-discipline.md` before Stage B changes any Playwright surface
5. `docs/agents/bundle-audit.md` before changing imports or bundle pins

The benchmark measures a named planner or model on a closed task set. It grants no authority and
creates no pass threshold. A failed task is evidence about the system under test, not permission to
rewrite the task, loosen a predicate, widen the planner, or lower an execution guard.

## Claim boundary

The benchmark is a measuring instrument, not a release gate, evidence-ladder rung, provider-quality
claim, deployment claim, cost claim, live-provider claim, or visual-quality claim. No milestone may
use a row as an acceptance criterion until results have history across at least three committed
revisions. Every future scoreboard must reproduce the claims block exported by
`benchmarkClaims.ts` byte-for-byte.

## Delivery stages

| Stage | State | Deliverable |
| --- | --- | --- |
| A | ✅ Complete | Pure deterministic fixtures, closed tasks and predicates, scoreboard V1 parser/canonicalizer, unit tests, docs, and bundle exclusion |
| B | ⬜ Pending | Real-browser harness, drive-helper extraction, benchmark Playwright config, and additive npm script |
| C | ⬜ Pending | First committed deterministic lexicon row, report tooling, and committed-file honesty checks |
| D | ⬜ Pending | Environment-gated, billed, local-only provider rows with flake controls |
| E | ⬜ Pending | Next-free voluntary claim-boundary ADR, program docs, PLAN closure, and milestone verification |

## Stage A — completed contract

Stage A lives only under `src/lib/automation/benchmark/`; every source-bearing emitted Rollup chunk
forbids that prefix, with the exact source-less generated CommonJS helper shape validated
separately. No module in `src/ui/**` or `src/app/**` imports it.

- `benchmarkFixtures.ts` defines 12 seeded RGBA8 fixtures, bounded by 128×96, rendered into exact
  `Uint8Array` bytes. Only `seeded-luma-noise` consumes the imported `mulberry32` generator.
- `benchmarkPredicates.ts` delegates image assertions to `AgentOutcomeExpectationV1`, computes
  fixture diffs through `AgentCheckpointDiffBaselineStoreV1(deltaE2000Srgb8)`, compares ordered
  root adjustment-layer stack sequences exactly, accepts host-supplied selection coverage, and
  fails missing evidence closed.
- `benchmarkTasks.ts` defines 28 tasks across eight families. Every numeric goal is grounded by the
  shipped lexicon and unchanged execution policy. Each task carries a digested initial state. Four
  refusal tasks and one checkpointed selection-coverage task keep known gaps visible.
- `AGENT_BENCHMARK_MAX_PLANNED_MUTATIONS_V1` is 4, pinned to the actual `interactive-s` run budget.
  `AGENT_BENCHMARK_LEDGER_MUTATION_CEILING_V1` is 8 and records the wider ledger/wire ceiling only.
- `benchmarkScoreboard.ts` defines `agent-task-success-scoreboard-v1`, exact task/claim/exclusion
  synchronization, the pinned suite digest, retained N=1/N=3 per-run verdicts, derived agreement,
  canonical ordering, and no timestamp or score.
- `docs/benchmarks/agent-task-success/` contains only `README.md` and `schema.md`. Stage A commits
  no scoreboard JSON and therefore no numbers.

## Recorded deviations

> **DEVIATION (implementation, 2026-08-21):** The program plan described tasks with up to eight
> planned mutations. `AGENT_RUN_DEFAULT_BUDGET_V1.maxMutations` is 4
> (`src/lib/automation/agent/agentRunProtocol.ts:123-127`); 8 is only `MAX_AGENT_MUTATIONS`, the
> ledger/wire ceiling (`src/lib/automation/agent/agentRunLimits.ts:18`). Stage A caps every task at
> four so Stage B cannot mislabel a suite-design error as an agent failure.

> **DEVIATION (implementation, 2026-08-21):** The Stage A handoff said to edit and immediately
> verify the AGENTS.md directory line before creating the directory. The real documentation check
> is bidirectional and rejected that intermediate state as a documented directory that did not
> exist (`scripts/check-docs.ts:137-151`). The implementation preserved the required edit order and
> verified once the first production module created the directory.

> **DEVIATION (implementation, 2026-08-21):** The Stage A handoff said `npm run build` also ran the
> bundle gate. `package.json:11` defines build as `tsc -b && vite build`; CI invokes the bundle
> script separately. Stage A runs and reports `npx vite-node scripts/check-bundle-budget.ts` as an
> independent acceptance gate.

> **DEVIATION (implementation, 2026-08-21):** The no-screenshot requirement is correct because
> Stage A has no visual evidence, but the checker rationale was overstated. The current check proves
> the canonical screenshots are referenced from approved user-facing docs
> (`scripts/check-docs.ts:328-341`); it does not reject every other Markdown screenshot claim.

> **DEVIATION (implementation, 2026-08-21):** The suggested design treated one designated reference
> machine as chosen, while the same handoff reserved that owner decision for the orchestrator.
> Stage A keeps the schema free of an environment key and documents the recommendation as pending;
> it does not invent owner approval. An optional environment field remains additive.

> **DEVIATION (implementation, 2026-08-21):** The Stage A task shape omitted initial editor state,
> leaving its binding test to invent visibility and foreground outside the suite digest. Every task
> now carries a frozen initial state; the Show task declares its layer hidden, and the isolation
> task declares the foreground its production selector samples.

> **DEVIATION (implementation, 2026-08-21):** The isolation task originally had only a final
> selection-coverage witness, but the real recipe clears the selection before its last mutation.
> It now checkpoints 5,000 bp coverage immediately after mutation 1 on `checker-8` with foreground
> `#181818`, then requires persistent final mask and vignette graph witnesses.

> **DEVIATION (implementation, 2026-08-21):** The suggested scoreboard shape retained only one
> verdict even though M7 requires three per-run verdicts for provider rows. V1 now stores one or
> three `runVerdicts`, treats item zero as the primary verdict, and derives N=3 `runsAgree` from
> those items.

> **DEVIATION (implementation, 2026-08-21):** Accepting any SHA-256-shaped suite digest allowed
> rows from a different task definition. V1 initially pinned the recomputed suite digest
> `c13f0e0941d244f339ba19f6b066143de80e5f6f198685a099c7d972aaddb6e7` exactly; the digest
> includes every rendered fixture pixel digest as well as the task grammar.

> **DEVIATION (implementation, 2026-08-21):** The independently audited Stage A task grammar
> asserted document-target effect sequences inside `graph.layers[0]`, but the production
> adjustment and effect executors append one root adjustment layer per call
> (`agentAdjustmentExecution.ts:134-143`, `agentEffectExecution.ts:49-50`). The repaired
> `graph-adjustment-stack-sequence` predicate exact-matches those single-effect, backdrop-scoped
> layers in stack order and rejects missing, extra, reordered, nested, wrong-target, or collapsed
> output. The canonical suite digest is repinned from
> `c13f0e0941d244f339ba19f6b066143de80e5f6f198685a099c7d972aaddb6e7` to
> `56e336b2c43ea641f15c23fbb7efeb7e559397f441d17b3e24047b6dae6202b3` before any Stage C row.

> **DEVIATION (implementation, 2026-08-21):** The audit follow-up requested every predicate
> family be made positive from an executor-built document graph. A document graph carries no
> rendered after-pixels, selection coverage is a host observation, and a refusal has no executor;
> manufacturing those values in a browser-free Stage A test would reconnect nothing. The binding
> suite instead executes every non-refusal task through its production executors, evaluates every
> task-owned graph and selection predicate from real graph/selector evidence, evaluates refusal
> predicates from the production planner result, and leaves positive rendered image-outcome
> integration to Stage B's already-owned document-space WebGL capture path. Every image-outcome
> task retains that rendered predicate and also owns an exact adjustment-stack witness, so a wrong
> committed operation, target, or order cannot pass this Stage A executor binding.

> **DEVIATION (implementation, 2026-08-21):** The suggested unbounded row count did not fit the
> shared 1,024-node canonical JSON budget. V1 bounds each file to three complete rows; later models
> use another canonical scoreboard file.

> **DEVIATION (implementation, 2026-08-21):** The requested bundle prefix protected entry and boot
> but not dynamically imported on-demand chunks. The final guard scans the sourcemap of every
> source-bearing emitted Rollup chunk and fails closed on a missing, malformed, or ordinary empty
> map or any benchmark source. Rollup's exact generated `_commonjsHelpers-*.js` empty-map shape is
> admitted separately because it has no source module to scan.

> **DEVIATION (implementation, 2026-08-21):** The Stage A ownership list omitted its own spec even
> though the spec-then-falsify rule requires that file to record implementation deviations. The
> spec now explicitly owns itself; no other ownership boundary changed.

## Stage B — browser harness

Stage B extracts reusable drive helpers from `tests/e2e/agent-run.live-gemini.spec.ts` into
`tests/e2e/agent-run-drive.ts`, adds `playwright.benchmark.config.ts` on a fresh port, and adds one
additive `benchmark:agent-tasks` npm script. It must preserve every literal source-text invariant
that `scripts/agent-run-live-browser-eval.test.ts` reads from the raw live-Gemini spec. Validate the
extraction with the default Vitest gate, ESLint, and a keyless Playwright `--list` compile.

The harness re-executes each task through the real consent and review loop. Image evidence comes
from document-space composite snapshots, never the viewport crop helper. Selection coverage comes
from the existing canvas host. The harness records honest `unverifiable` or `not-run` results when
required evidence is unavailable; it never guesses.

## Stage C — deterministic baseline

Stage C first proves the lexicon planner byte-identical across two complete runs, then commits one
`agent-local-planner-v1` row with `runsPerTask: 1`, one `runVerdicts` item, and `runsAgree: null`. It adds report tooling and
widens the exact Stage A documentation-file test for the named scoreboard JSON. Committed files must
parse, name every task exactly once, reproduce the claims/exclusions, and match the canonical suite
digest. Tests may not assert pass rates, passing counts, verdict distributions, or a score threshold.

The selection-coverage task remains visible as `not-run` if Stage B cannot supply real coverage.
Its absence must never be hidden by deleting the task.

## Stage D — provider rows

Stage D adds billed OpenAI/Gemini or other named-provider rows behind explicit environment gates and
the existing owner-key wrapper idiom. It remains local-only; CI stays keyless. Provider rows run each
task three times, retain per-run verdict evidence, and set `runsAgree` from those observations rather
than assuming agreement. Baseline tasks and predicates remain byte-unchanged when a provider fails.

## Stage E — claim-boundary closure

Stage E selects the next-free ADR number at landing time; `0049` is provisional because the M2/M3
ADRs may land first. The ADR is voluntary and documents measurement without gating. It grants no
authority and must not reinterpret rows as evidence-ladder credit. Stage E updates the program docs
and PLAN only after all earlier stages and their browser/provider evidence are verified.

## Open owner decisions

- Confirm one designated reference machine or choose additive per-environment files.
- Set provider-row cadence; the recommendation is before any milestone that raises agent authority.
- Confirm whether the selection-coverage task remains `not-run` until its real evidence path works.
- Assign the next-free ADR number only when Stage E lands.

## Verification contract

Each stage runs lint, typecheck, build, the full default Vitest suite, documentation and automation
contract checks, agent parity, UI contract, and the explicit bundle-budget gate. Browser stages also
run the focused benchmark project and the unchanged Agent Run canaries under the repository E2E
discipline. Reports give actual file/test counts and byte figures; “all green” is not evidence.
