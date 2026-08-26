# IMP61A — Land the stranded FA7 task-success benchmark, and make `PLAN.md` true again

**Written 2026-08-26 by the planning session (Claude), for implementation by Codex.**
Every `file:line` below was read in this session against `main` at `178dd929` and against the local
branch `fa7-benchmark` at `6f55b08e`. Nothing here is quoted from a recon summary without being
re-read first; the two claims I could not re-derive without running compute are marked UNVERIFIED
in place.

## OWNER RULING (2026-08-26) — read before §3

The owner delegated these decisions to the planning session. They are settled; do not re-litigate
them, and do not ask for them to be re-confirmed mid-lane.

1. **PATH A is approved. Land the branch.** Demotion is the correct repair for a false claim over
   *absent* work; this work is present and complete, so the honest repair is to land it and let the
   gate sweep say whether it is good. If the sweep goes red on genuine executor drift, §8's abort
   clause applies and you stop — that is the one path back to PATH B, and it is a measurement
   outcome, not a judgement call.
2. **§9's adjudication claim is RATIFIED as owner policy.** The owner adjudicates the *suite*: any
   task addition, removal or reshape, and any digest repin, is an owner decision recorded in
   `PLAN.md`. A benchmark whose suite can be edited by the party being measured is not a benchmark,
   and this is the anti-gaming mechanism that makes the numbers worth having. Treat it as binding
   from stage C onward.
3. **This lane runs first and alone.** It is the highest-ranked gap in the harness and it gates the
   Frontier M5 autonomy tier, which may not be priced until this baseline exists. No sibling IMP61
   lane starts until this one is verified.

## Binding lane rules (these override anything below them)

1. **READ FIRST**: `AGENTS.md`, then `docs/agents/spec-authoring.md`, then `.codex/fa7a-benchmark.md`
   (the stage-A spec this lane is finishing), then the `PLAN.md` lines this spec cites. Where this
   spec and `AGENTS.md` disagree, `AGENTS.md` wins and you stop and say so.
2. **Do NOT edit `PLAN.md`.** The orchestrator applies every `PLAN.md` entry. This lane is unusual in
   that the `PLAN.md` repair *is the point*, so §6 below contains the **verbatim replacement
   paragraph**, pre-written, with the gate figures left as `<…>` placeholders you fill from your own
   run and hand back. There is nothing for the orchestrator to author — only to paste. **This rule
   is precisely what broke last time (see §2), so the handback is a hard deliverable, not a
   courtesy.**
3. **Do not touch any file outside the File-ownership list (§4).**
4. **Spec-then-falsify.** Every factual claim below is a hypothesis. If one dies on contact, record
   the deviation **in this spec file** as a dated blockquote —
   `> **DEVIATION (implementation, 2026-08-26): …**` — with `file:line`, what you assumed, what is
   actually true, and what you built instead.
5. **Never weaken a fail-closed test to make it pass**, and **never delete an `eslint-disable`
   comment** to make a run clean.
6. **Do not repin `AGENT_BENCHMARK_SUITE_DIGEST_V1` to make a red test green** without first
   establishing which side moved. See §8 risk 1 — this is the single most likely wrong repair in the
   lane.

## 1. The defect, in the owner's terms

The harness can plan, execute, gate, receipt, and roll back an agent edit. **Nothing in it measures
whether the edit was any good.** Every green number this repo reports about the agent is a
*protocol-compliance* number — the run obeyed its budget, minted no unauthorized authority, produced
a parseable receipt. Not one of them says the picture got better.

The frontier plan sequenced the fix deliberately: `.codex/north-star-frontier-agency-plan.md:18-24`
lands **M7 — Benchmark, baseline lanes** as order 4 and **M5 — Autonomy tier + parameter bands** as
order 6, with M5's `blocked on` column reading `M3, ADRs (+ M7 baseline data)`, and line 20-21
explaining why: *"the benchmark's lexicon baseline lands **before** the autonomy tier, so the tier's
ADR prices authority against measured data instead of a vacuum."* So this is not one more quality
lane. **It gates the authority program.**

Stage A of that benchmark was built. It was committed. It was never merged. And `PLAN.md:9868` says
it was:

```
- ✅ **FA7 stage A — task-success benchmark** *(in progress at time of writing; see below)*.
```

That single line is a ✅ next to "in progress", followed by a "see below" that resolves to nothing —
in a lane list where every sibling entry (`PLAN.md:9869-9884`, the FA1a entry) carries a full
paragraph with named symbols and a recorded falsification. It is false against the repository as it
stands: `ls src/lib/automation/` on `main` returns `agent core guards.lint.test.ts guards.test.ts
guards.ts procedure project provider recipe spatial studio` — no `benchmark/`; `docs/benchmarks/`
does not exist; `grep -n benchmark AGENTS.md` returns zero hits.

A ✅ that points at nothing is the most corrosive entry a plan can carry, because the plan's entire
value is that it can be read instead of the repository. **A benchmark whose own plan entry is a
false claim is a joke with a straight face.** This lane fixes both halves: land the instrument, and
replace the claim with a paragraph that is checkable line by line.

## 2. Evidence

### The branch exists, is finished, and is clean

- `git log --oneline main..fa7-benchmark` → exactly two commits, `1562264f feat: add task-success
  benchmark stage A` and `6f55b08e fix: align benchmark predicates with executor graph`.
- `git merge-base main fa7-benchmark` → `d71c76c6a5ffe9c5ec7d15b8937494f7c3424781`.
  `git rev-list --count fa7-benchmark..main` → **16**. So the branch is 16 behind, 2 ahead.
- `git diff --stat main...fa7-benchmark` → **17 files, 2,937 insertions, 1 deletion**: 7 production
  modules plus a barrel under `src/lib/automation/benchmark/` (`benchmarkClaims.ts` 15,
  `benchmarkFixtures.ts` 157, `benchmarkPredicates.ts` 245, `benchmarkScoreboard.ts` 230,
  `benchmarkTasks.ts` 473, `index.ts` 48), 5 test files (1,236 lines including a 463-line
  `benchmarkTaskBinding.test.ts`), `docs/benchmarks/agent-task-success/{README.md,schema.md}`
  (79 + 61), `.codex/fa7-task-success-benchmark.md` (194, new), `.codex/fa7a-benchmark.md` (+107
  deviation blockquotes), `AGENTS.md` (+1), `scripts/check-bundle-budget.ts` (+92/−1).

### Why `PLAN.md:9868` is broken — a rule working exactly as written

`.codex/fa7a-benchmark.md`'s binding rule 2 forbids the lane from editing `PLAN.md` and tells it to
hand the paragraph back instead. `git diff main...fa7-benchmark` touches no `PLAN.md`. The lane
obeyed. **The orchestrator never applied the returned paragraph, and wrote a placeholder ✅
instead.** `PLAN.md:9855-9864` shows the same round already caught three orchestrator errors of this
family and recorded them; this is the fourth, uncorrected.

### The instrument is real, not a stub

- `src/lib/automation/benchmark/benchmarkClaims.ts` (branch) exports
  `AGENT_TASK_SUCCESS_CLAIM_EXCLUSIONS_V1 = ['model-quality','cost','deployment','live-provider','visual-quality']`
  and a four-sentence `AGENT_TASK_SUCCESS_CLAIMS_BLOCK_V1` whose third sentence reads *"No pass
  threshold exists. A row is a data point, never a bar to clear, until these numbers have history
  across at least three committed revisions"* and whose fourth reads *"Failures are the deliverable."*
- `src/lib/automation/benchmark/index.ts` (branch) is the only barrel and exports the fixture,
  predicate, scoreboard and task surfaces, including `AGENT_BENCHMARK_MAX_PLANNED_MUTATIONS_V1`,
  `AGENT_BENCHMARK_LEDGER_MUTATION_CEILING_V1`, `AGENT_BENCHMARK_SUITE_DIGEST_V1`.
- `docs/benchmarks/agent-task-success/README.md` (branch) states the shape: 12 seeded in-memory
  RGBA8 fixtures no larger than 128×96, 28 closed tasks, predicates that *"reuse existing product
  contracts rather than create a benchmark-only metric language"* — the whole-image outcome
  expectation grammar, the checkpoint-diff CIEDE2000 sampler, the parsed provider-safe document
  graph, host-supplied selection coverage that fails closed when absent, and one exact closed
  refusal code for refusal tasks. Its roadmap table marks stage A `Complete` and stages B–E
  `Pending`, with E owning *"Next-free claim-boundary ADR, program documentation, and milestone
  closure"*.

### The constraints the branch was built against, and that it meets

`.codex/fa7a-benchmark.md:72-96` binds eight constraints. Re-read this session, the load-bearing
ones and their branch state:

- **C3, mutation ceiling 4 not 8** (`:83-87`): *"Pin `AGENT_BENCHMARK_MAX_PLANNED_MUTATIONS_V1 ===
  AGENT_RUN_DEFAULT_BUDGET_V1.maxMutations`."* `AGENT_RUN_DEFAULT_BUDGET_V1` is real and shipped
  (`src/lib/automation/agent/agentRunBudget.ts:6,17-18`); the branch README states the pin at 4 with
  the ledger ceiling recorded separately at 8.
- **C4, the `AGENTS.md` tree fence is Step 0** (`:88-90`): *"Creating the directory turns a
  default-gate test red until `AGENTS.md` is edited in the same commit."* `scripts/check-docs.test.ts:19,24`
  reads the real `AGENTS.md` and describes `AGENTS.md source-directory contract`. The branch's whole
  `AGENTS.md` diff is one line inserted after the `agent/` row at `AGENTS.md:109`:
  `      benchmark/      # provider-free task-success fixtures, tasks, predicates, scoreboard schema`.
- **C6, must not reach entry or boot** (`:91-93`). See §2's bundle block below.
- **C7, no ADR in this lane** (`:93-95`): *"ADR 0049 is stage E's deliverable and is voluntary."*
  The branch mints none.

### Bundle weight — zero shipped bytes, and a new guard

- On the branch, `scripts/check-bundle-budget.ts` adds
  `SHIPPED_FORBIDDEN_SOURCE_PREFIXES = ['src/lib/automation/benchmark/']` and splices it into
  `ENTRY_FORBIDDEN_SOURCE_PREFIXES` — **not** into `BOOT_FORBIDDEN_SOURCE_PREFIXES`, which
  `scripts/check-bundle-budget.test.ts:451-470` pins with `expect([...BOOT_FORBIDDEN_SOURCE_PREFIXES]).toEqual([...])`
  and would go red on any insertion. `ENTRY_FORBIDDEN_SOURCE_PREFIXES` is asserted only as
  `.length` `toBeGreaterThan(0)` at `scripts/check-bundle-budget.test.ts:448`, so the splice is safe.
- It also adds a **whole-dist** check: `readBundleReport` now inventories every emitted chunk's
  sourcemap `sources` into `allChunkSources` across roots `assets`, `agent-lazy` and each
  `NON_AGENT_ON_DEMAND_JS_ROOTS` (skipping `raw-wasm`/`litert-wasm`), and `evaluateBundleBudget`
  errors on a missing map, a non-array/empty/non-string `sources`, or any benchmark source in any
  measured chunk. Rollup's exact `assets/_commonjsHelpers-*.js` empty-map shape is the one admitted
  exception, matched on `version === 3 && file === name && mappings === '' && names.length === 0 &&
  sources.length === 0`.
- The new branch of `evaluateBundleBudget` is guarded by `budget.forbiddenShippedSourcePrefixes?.length`,
  so every existing bundle-gate test still exercises the old path unchanged.
- Budget constants on `main`: `ENTRY_GZIP_BUDGET_BYTES = 340 * KB` (`scripts/check-bundle-budget.ts:110`),
  `BOOT_GZIP_BUDGET_BYTES = 522 * KB` (`:186`), `PRECACHED_JS_GZIP_BUDGET_BYTES = 1118 * KB` (`:187`),
  `ON_DEMAND_JS_GZIP_BUDGET_BYTES = 300 * KB` (`:188`).
  **UNVERIFIED:** the current measured boot figure and therefore the exact headroom. I did not run
  the gate (hard compute constraint). The headroom is small enough by reputation that §7 makes the
  measurement a hard acceptance criterion rather than an assumption.

### Merge-conflict surface: exactly one file, and it is prose

Intersecting `git diff --name-only d71c76c6 fa7-benchmark` (17 files) with
`git diff --name-only d71c76c6 main` (33 files) gives **one** overlap: `.codex/fa7a-benchmark.md`.
`main` changed it in `77245410 spec(agentic): correct the false 'build runs the bundle gate' claim in
all five specs`, which inserts an `ORCHESTRATOR CORRECTION (2026-08-21)` blockquote into
`## Acceptance`; the branch inserted DEVIATION blockquotes elsewhere in the same file plus one line
in its File-ownership list. Both sides are purely additive prose in different sections.
Neither `AGENTS.md` nor `scripts/check-bundle-budget.ts` — the two files `.codex/fa7a-benchmark.md`
itself named as most contended — was touched by `main` since the merge base.

### Keyless

`.codex/fa7a-benchmark.md:72-74` requires stage A to be *"Provider-free, network-free, browser-free"*,
and the branch README repeats it. The branch has no runner script and no npm script, by design:
stage B owns the browser harness. **UNVERIFIED by me:** the recon's grep showing zero hits for
`automation/provider`, `fetch(`, `apiKey`, `process.env`, `import.meta.env`, `Date.now`,
`Math.random` under `src/lib/automation/benchmark/`. Re-run that grep yourself on the rebased tree
and report the output — it is criterion 3 in §7, not a background assumption.

## 3. Authority — no ADR is minted by this lane

**Decision: this lane mints NO ADR, and it does not consume a reserved number.**

`AGENTS.md:346-348` is the operative rule: new *agent* authority (export, network, filesystem,
spatial, cross-document, or a consent-model change) requires an ADR first. Landing this branch adds
none of it. The benchmark is pure data and pure functions; it is imported by nothing that ships
(§2's bundle block); it grants the agent nothing it did not already have; and it *removes* nothing.
Landing an already-authored branch is not itself an authority event.

**The number, for the record and to prevent a sibling double-book.** `.codex/fa7a-benchmark.md:93`
and `:466` assign **ADR 0049** to FA7 **stage E**, not stage A, and
`.codex/north-star-frontier-agency-plan.md:41` lists it as *"voluntary — fixes the claim boundary
before numbers exist."* The same table reserves **0047 → M3** and **0048 → M2**. `ls docs/adr/`
confirms the last minted file is `0046-byo-key-browser-provider-transport.md`, so 0047–0049 are all
still unwritten.

Per the task assignment, this spec **reuses 0049 rather than minting a new number** — and reuses it
by *citing* it, not by claiming it. Concretely:

- IMP61A writes no ADR file. Nothing in `docs/adr/` changes.
- 0049 remains reserved for FA7 stage E, exactly as `.codex/fa7a-benchmark.md:466` already says.
- **The number is provisional.** `.codex/north-star-frontier-agency-plan.md:34-36` says numbers are
  *"assigned next-free at landing time"*. If M2 or M3 lands its ADR before FA7 stage E, stage E takes
  the next free number instead. No sibling IMP61 spec may claim 0047, 0048, or 0049.

## 4. Scope — the file-ownership list

The implementer lands the branch. Ownership is therefore the branch's own 17 paths plus this spec
file, and nothing else:

- `src/lib/automation/benchmark/**` (8 files: `benchmarkClaims.ts`, `benchmarkFixtures.ts`,
  `benchmarkFixtures.test.ts`, `benchmarkPredicates.ts`, `benchmarkPredicates.test.ts`,
  `benchmarkScoreboard.ts`, `benchmarkScoreboard.test.ts`, `benchmarkTasks.ts`,
  `benchmarkTasks.test.ts`, `benchmarkTaskBinding.test.ts`, `index.ts`) — arriving with the rebase.
- `docs/benchmarks/agent-task-success/README.md`, `docs/benchmarks/agent-task-success/schema.md` — new.
- `.codex/fa7-task-success-benchmark.md` — new, arriving with the rebase.
- `.codex/fa7a-benchmark.md` — **conflict site.** Edit only to resolve the conflict per §5 step 2 and
  to fix the stale acceptance text per §5 step 3.
- `AGENTS.md` — **the one-line tree-fence insertion only**, at the position shown in §2. HOT file:
  any other edit is out of bounds.
- `scripts/check-bundle-budget.ts` — arriving with the rebase. HOT file.
- `scripts/check-bundle-budget.test.ts` — **one added `it`** for the new
  `forbiddenShippedSourcePrefixes` branch (§5 step 5). Do not modify any existing case; in
  particular do not touch the `toEqual` pin at `:455`.
- `CHANGELOG.md` — one `[Unreleased]` line (§5 step 6).
- `.codex/imp61a-fa7-benchmark-landing.md` — this file, for DEVIATION blockquotes only.

`PLAN.md` is **excluded** by rule 2. §6 supplies the paragraph.

## 5. The decision: PATH A — land the branch. And why PATH B was rejected

**PATH A is chosen: rebase `fa7-benchmark` onto `main`, run the full gate sweep, land it, and
replace `PLAN.md:9868` with a paragraph that describes what actually exists.**

**PATH B — demote the ✅ to 🔵 and leave the work on the branch — is rejected.** It is the correct
repair for a *false claim over absent work*. That is not this. The work is present, complete against
its own eight binding constraints, disciplined enough to have recorded seven dated DEVIATION
blockquotes in its own spec, and conflicting with `main` in exactly one prose file. Demotion would
pay the full cost of honesty while capturing none of the value, and it would leave the M5 autonomy
tier blocked on data that is sitting finished in a worktree. The branch is also *rotting*: it is 16
commits behind after five days, and every additional round widens the executor drift its pinned
suite digest is exposed to (§8 risk 1). Deferring makes landing strictly harder.

PATH B is retained in exactly one place — §8's abort clause — as the honest outcome if the gate
sweep proves the suite is pinned to executors that have moved.

**And note what PATH A is not: a rubber-stamp merge.** The ✅ on `PLAN.md:9868` was written without
gate evidence. Re-landing without gate evidence commits the same dishonesty at 2,937 lines instead of
one. The gate sweep in §7 is the substance of this lane, not its formality.

### Landing sequence

**Step 0 — the `AGENTS.md` tree entry, and why it is mandatory first.**
`.codex/fa7a-benchmark.md:88-90` states it: creating `src/lib/automation/benchmark/` turns
`scripts/check-docs.test.ts`'s `AGENTS.md source-directory contract` red until the `AGENTS.md` tree
fence lists it. The rebase brings both in the same commit, so this is satisfied *by construction* —
but verify it survived the rebase before running anything else, because a lost one-line hunk here
produces a red `docs:check` far from its cause. Confirm `grep -n 'benchmark/' AGENTS.md` returns the
inserted line.

**Step 1 — rebase, do not merge.** From `/Users/josenunez/.gimpshop-worktrees/fa7-benchmark`, rebase
`fa7-benchmark` onto `main`. Two commits replay. Expect at most one conflict.

**Step 2 — resolve `.codex/fa7a-benchmark.md` by keeping both sides.** `main` contributes the
`ORCHESTRATOR CORRECTION (2026-08-21)` blockquote in `## Acceptance`; the branch contributes its
DEVIATION blockquotes and the `- .codex/fa7a-benchmark.md` ownership-list line. Neither retracts the
other. Do not delete, reorder, or reword either side.

**Step 3 — fix the stale acceptance text in that same file while you are in it.** The branch's copy
still carries `npm run build   # tsc -b && vite build (this also runs the bundle-budget gate)`.
That parenthetical is false: `package.json:11` defines `"build": "tsc -b && vite build"` and nothing
in it runs the budget gate. `main`'s correction is authoritative. Make the branch's line agree.

**Step 4 — run the gate sweep serially, in the risk order given in §7.**

**Step 5 — add the missing unit test for the new bundle-gate branch.** The branch's own new
fail-closed guard is untested: `scripts/check-bundle-budget.test.ts` is untouched by the branch, so
the `forbiddenShippedSourcePrefixes` arm of `evaluateBundleBudget` has zero coverage. Add one `it`
alongside the existing entry/boot cases that (a) passes a report whose `allChunkSources` contains a
benchmark source and asserts the error mentions the chunk name and the prefix, and (b) passes an
empty `allChunkSources` and asserts the *"the shipped-source exclusion cannot run"* error. A
fail-closed gate with no test is exactly the shape this repo audits by mutation.

> **DEVIATION (implementation, 2026-08-26):** Step 5's zero-coverage premise is false.
> `src/lib/automation/benchmark/benchmarkTasks.test.ts:198-250` already exercises a shipped
> benchmark source, a clean chunk, an absent inventory, null and empty sourcemap sources, and the
> generated CommonJS-helper exception; the same test is present on the pre-rebase branch at
> `6f55b08e`. The implementation still adds the mandated central bundle-budget `it`, which
> colocates the guard with `evaluateBundleBudget`'s other entry/boot cases and explicitly covers an
> empty inventory object, but it does not claim this is the arm's first coverage.

**Step 6 — one `CHANGELOG.md` `[Unreleased]` line.** `AGENTS.md:282-285` requires an entry for
user-visible change and says it is documented policy, not a hard CI gate. A provider-free internal
benchmark is borderline, but `PLAN.md:9858-9861` records a lane in the immediately preceding round
stopping over exactly this omission. Write the line; do not litigate it.

**Step 7 — hand back §6's paragraph with the placeholders filled.**

## 6. `PLAN.md` — the replacement, verbatim

Replace `PLAN.md:9868` in full. The orchestrator pastes this after the implementer substitutes each
`<…>` with a figure from their own gate run. **No placeholder may be left unfilled, and none may be
filled from this spec — every number must come from the implementer's own output.**

> - ✅ **FA7 stage A — task-success benchmark.** The harness can now *measure* an agent edit, not
>   just prove it obeyed its budget. Stage A is the pure half: 12 seeded in-memory RGBA8 fixtures
>   bounded at 128×96, 28 closed tasks across 8 families — **4 of them refusal-honesty rows that a
>   correct agent must decline** — a 6-arm predicate union, and a versioned scoreboard grammar, all
>   under `src/lib/automation/benchmark/`. **Predicates delegate to shipped product contracts rather
>   than inventing a benchmark-only DSL**: image outcomes go through the existing
>   `AgentOutcomeExpectationV1` grammar, perceptual change through the existing checkpoint-diff
>   CIEDE2000 sampler, layer/effect claims through the parsed provider-safe document graph;
>   selection coverage is host-supplied and **fails closed when absent**.
>   `AGENT_BENCHMARK_MAX_PLANNED_MUTATIONS_V1` is pinned to the shipped
>   `AGENT_RUN_DEFAULT_BUDGET_V1.maxMutations`, so a task can never be recorded as an agent failure
>   when it is a suite-design error. **What stage A deliberately does NOT include: any score.** No
>   scoreboard row is committed, no test asserts a pass rate, there is no runner script and no npm
>   script (stage B owns the browser harness), no provider or network code (stage D), and no ADR —
>   0049 stays reserved for stage E, and its number stays provisional under the plan's next-free
>   rule. The directory is forbidden from every source-bearing emitted Rollup chunk by a new
>   whole-dist sourcemap scan in `scripts/check-bundle-budget.ts`, which this round gave its own unit
>   test. **The previous entry here was a bare ✅ next to "(in progress at time of writing)" with a
>   "see below" that pointed at nothing** — the FA7 lane correctly declined to edit `PLAN.md` per its
>   spec's rule 2 and handed this paragraph back, and it was never applied. Gate evidence, run
>   serially at landing: vitest `<N>` files / `<M>` tests green; lint, typecheck, build, docs:check,
>   automation:check, automation:artifacts:check, agent:parity:check, ui:contract:check, hosted:check
>   all green; bundle budget entry `<a>`/340 kB, boot `<b>`/522 kB, install-precached `<c>`/1118 kB,
>   on-demand agent-run `<d>`/300 kB, with the benchmark directory absent from every measured chunk.
>   **This entry claims a working instrument and zero measurements. Nothing here says the agent is
>   good at anything.**

## 7. Acceptance criteria

Each is independently checkable, and each names how. Commands verified against `package.json` in
this session.

1. **`AGENTS.md` carries the tree entry.** `grep -n 'benchmark/' AGENTS.md` returns the single
   inserted line under `automation/`, and nothing else in `AGENTS.md` differs from `main`
   (`git diff main -- AGENTS.md` is one added line).
2. **The bundle gate is green and the benchmark is in no chunk.**
   `npx vite-node scripts/check-bundle-budget.ts` — exit 0. This is **the** bundle gate.
   `npm run build` is exactly `tsc -b && vite build` (`package.json:11`) and **does not** run it.
   Report all four figures with headroom against `ENTRY_GZIP_BUDGET_BYTES = 340 * KB`,
   `BOOT_GZIP_BUDGET_BYTES = 522 * KB`, `PRECACHED_JS_GZIP_BUDGET_BYTES = 1118 * KB`,
   `ON_DEMAND_JS_GZIP_BUDGET_BYTES = 300 * KB`. **If a budget trips, the fix is not to raise a
   constant.** Run this **first** — see §8 risk 2.

> **DEVIATION (implementation, 2026-08-26):** Criterion 2's instruction to run the bundle gate
> first cannot yield current-tree evidence in this worktree. The command only reads `dist/`, and
> explicitly says to run the build first when that directory is absent
> (`scripts/check-bundle-budget.ts:1248-1264`); the existing ignored `dist/` was dated 2026-08-21
> and predates this 2026-08-26 rebase. The implementation therefore runs `npm run build` once to
> create the current artifact, then immediately runs the explicit bundle gate, with every command
> serial. This also resolves the spec's internal order conflict: §7 says bundle first, while §8
> labels the benchmark tests Risk 1 and the bundle gate Risk 2.

3. **Keyless is proved, not assumed.** `grep -rn 'automation/provider\|fetch(\|apiKey\|process\.env\|import\.meta\.env\|Date\.now\|Math\.random\|new Date' src/lib/automation/benchmark/`
   returns zero hits, and the output is pasted into the report. No billed key, no network, no
   browser, no clock.
4. **Nothing that ships imports the benchmark.** `grep -rn 'automation/benchmark' src/ scripts/ vite.config.ts`
   returns exactly one hit outside `src/lib/automation/benchmark/`: the forbidden-prefix string
   literal in `scripts/check-bundle-budget.ts`. Any hit under `src/ui/**` or `src/app/**` fails this
   criterion outright.
5. **The suite is unit-green.** `npm run test` (`vitest run`). Report the file and test counts for
   `src/lib/automation/benchmark/*.test.ts` specifically, not just the repo aggregate.
6. **Coverage holds.** `npm run test:coverage` (`vitest run --coverage --no-file-parallelism`). The
   benchmark lands under `src/lib/**`, gated at statements 78 / branches 85 / functions 80 /
   lines 78 (`vitest.config.ts:88-93`). `benchmarkTasks.ts` is 473 lines of mostly frozen data —
   report the per-file numbers for all seven production modules.

> **DEVIATION (implementation, 2026-08-26):** The requested seven-module coverage count is an
> arithmetic error. `src/lib/automation/benchmark/` contains six non-test modules, including its
> barrel: `benchmarkClaims.ts`, `benchmarkFixtures.ts`, `benchmarkPredicates.ts`,
> `benchmarkScoreboard.ts`, `benchmarkTasks.ts`, and `index.ts`. The §2 breakdown enumerates those
> same six while calling them “7 production modules plus a barrel,” and §4 calls the glob “8 files”
> before listing eleven production and test names. The report therefore gives per-file coverage for
> all six real production modules; the implementation does not create a seventh module to satisfy
> the mistaken count.

7. **The new bundle-gate branch has a test.** `scripts/check-bundle-budget.test.ts` contains the
   added `it` from §5 step 5, and `expect([...BOOT_FORBIDDEN_SOURCE_PREFIXES]).toEqual([...])` at
   `:455` is byte-identical to `main`.
8. **The rest of the sweep is green**, each reported separately with its status:
   `npm run lint` (`eslint .`, zero errors), `npm run typecheck` (`tsc --noEmit`),
   `npm run build` (`tsc -b && vite build`), `npm run docs:check`,
   `npm run automation:check` (= `npm run automation:validate -- --manifest`),
   `npm run automation:artifacts:check`, `npm run agent:parity:check`, `npm run ui:contract:check`,
   `npm run hosted:check`.
9. **`CHANGELOG.md` has one `[Unreleased]` line**, and the `[Unreleased]` heading is otherwise
   unchanged.
10. **The `PLAN.md` paragraph is handed back with every `<…>` filled** from the implementer's own
    output. A returned paragraph with a placeholder in it, or with a figure copied from this spec,
    fails this criterion.

## 8. Verification — and what the proof does not establish

**Run the gates in risk order, not list order.** The two that can actually fail here are the bundle
gate and the benchmark's own tests; everything else is regression noise around a change that ships
no bytes.

**Risk 1 — the pinned suite digest and the binding test's stack expectations.**
`AGENT_BENCHMARK_SUITE_DIGEST_V1` and `benchmarkTaskBinding.test.ts`'s exact adjustment-stack
expectations were computed against `d71c76c6`'s executors. The merge-base analysis says none of the
16 intervening commits touched a production executor the benchmark imports, so they should hold —
**but that is a structural argument, and only vitest settles it.** If the digest test goes red, **do
not repin the constant.** Establish which side moved first: `git diff d71c76c6..main -- src/lib/automation/agent/`
tells you whether an executor changed. A repin that hides a real executor change silently converts
the benchmark from a measurement into a rubber stamp, which is the exact failure the whole milestone
exists to prevent.

**Risk 2 — the new whole-dist sourcemap scan is fail-closed and has never executed.** It errors on
any measured chunk lacking a usable `.js.map`. `vite.config.ts` emits `sourcemap: 'hidden'` with
`sourcemapExcludeSources: true`, so maps carry a `sources` array without contents — which is what
the scan needs. If it reports *"has no sourcemap sources"* for some chunk, that is the new check
misfiring, not a real leak: widen the source-less exception with a written justification naming the
chunk, and **do not delete the check.**

**Risk 3 — the abort clause (this is where PATH B returns).** If risk 1 materializes *and* the cause
is genuine executor drift rather than a stale pin, the branch's central asset — a suite pinned to
executable ground truth — is worth less than it looks. In that case: land the fixtures, predicates,
and scoreboard schema; drop `benchmarkTaskBinding.test.ts`'s brittle stack expectations to an
explicit follow-up; say so in the `PLAN.md` paragraph in plain words; and stop. Do not soften a task
to make a baseline pass — `.codex/fa7a-benchmark.md:77-82` names that as *the* anti-pattern.

**Risk 4 — coverage.** `benchmarkTasks.ts` is 473 lines of frozen data against a 252-line test. If
the `src/lib/**` aggregate dips, the repair is a real test, never a `coverage.exclude` entry — that
is an owner call in this repo, not a lane's.

**Risk 5 — scope creep into stage B.** The absence of a runner script is a *design decision*, not an
omission. Do not add one. Do not add an npm script. Do not commit a scoreboard row.

### What this proof does NOT establish

Say all of this explicitly in the report; a benchmark lane that overclaims is self-refuting.

- **It does not establish that the agent is good.** Stage A ships zero measurements. Every green
  number in this lane is a fact about the *instrument*, not about the agent.
- **It does not establish that the tasks are the right tasks.** 28 tasks across 8 families is a
  choice made by one lane. Nothing has yet cross-checked that the suite spans what operators
  actually ask for.
- **It does not establish that the predicates measure quality.** They measure *stated outcome
  conformance*. An edit can satisfy every predicate and still look wrong to a human; the claims
  block's `visual-quality` exclusion says so, and stage B does not change it.
- **It does not establish CI coverage of anything the agent does.** See the vacuity note below.
- **Green gates do not prove the branch's own new bundle-gate check is correct** — they prove it did
  not fire. Only the added unit test from §5 step 5 makes it a guarded guard.

### The cassette question: does this inherit the empty-tier vacuity?

Asked directly, because the answer is not obvious and the repo just spent IMP60C on the adjacent
problem. `.codex/imp60c-cassette.md` describes a CI step *named* like a provider-contract gate that
checks a corpus containing one `README.md` and exits 0 on `cassette-corpus-empty` — a green that
looks like proof and is not.

**This benchmark does not inherit that defect, and the reason is structural, not rhetorical.**
The cassette tier is vacuous because a step *claims* coverage it does not have. Stage A claims
nothing: it adds **no CI step**, **no npm script**, and **no scoreboard row**, and
`AGENT_TASK_SUCCESS_CLAIMS_BLOCK_V1` states in the source that no pass threshold exists and that no
milestone may cite a row as an acceptance criterion. What CI *will* run after landing is the
benchmark's own unit tests — real coverage of a real instrument, asserting nothing about agent
quality.

**But the vacuity risk is real one stage later**, and this spec pins it now: the moment stage C
commits a scoreboard row, a green CI will exist that a reader can mistake for "the agent passes".
Two obligations follow, both binding on stage C, neither in scope here: any CI step that runs the
benchmark must carry the row count and the fact that it gates nothing in its *step name* (the IMP60C
remedy, `.codex/imp60c-cassette.md`'s step-rename mechanism), and no `PLAN.md` entry may cite a
scoreboard number without the claims block beside it.

**And the benchmark is fully keyless.** No billed key is required at stage A, at stage B, or at
stage C's lexicon baseline: the fixtures are seeded closed-form RGBA8 buffers and the planner under
test is the deterministic local lexicon. Billed keys enter only at **stage D**, whose provider rows
`docs/benchmarks/agent-task-success/README.md` already marks *"Environment-gated, billed,
local-only"* — i.e. never in CI. **The CI story for this benchmark is: everything through stage C
runs keyless in CI; stage D never runs in CI at all.**

### The scoring rubric, and why it resists gaming

Stated here because "who decides an edit was good" is the question the whole milestone turns on.

- **A successful edit is one that satisfies every machine-checkable predicate its task declares —
  nothing more.** The predicate union is closed at 6 arms. There is no free-text judgement, no
  human rating, and **no LLM judge**, at any stage. Nothing subjective can enter a row.
- **Predicates borrow shipped grammars.** Image outcomes go through `AgentOutcomeExpectationV1`;
  perceptual change through the shipped CIEDE2000 sampler; graph claims through the parsed
  provider-safe document graph. A benchmark-only metric language would be tunable in isolation;
  these are not, because tuning them changes the product.
- **It fails closed.** Missing evidence is a fail, not a skip — `evidence-missing` and
  `predicate-unverifiable` are distinct non-pass codes.
- **Refusals are scored.** 4 of 28 tasks require the planner to *decline* with one exact closed
  refusal code. An agent cannot farm the suite by attempting everything.
- **The suite is digest-pinned.** `AGENT_BENCHMARK_SUITE_DIGEST_V1` makes any change to the task set
  a visible, deliberate edit. A row whose `suiteDigest` does not match exactly is not comparable to
  any other row.
- **Tasks are never reshaped to make a baseline pass** (`.codex/fa7a-benchmark.md:77-82`), and
  failures are the deliverable (`benchmarkClaims.ts`).
- **Adjudication.** The predicates adjudicate a *run*. **The owner adjudicates the suite** — any
  task addition, removal, or reshape, and any digest repin, is an owner decision that must be
  recorded with its rationale in `PLAN.md`. That split is what stops the measured thing from
  quietly becoming the thing that measures well.

## 9. Out of scope — aggressively

- **Stage B, C, D, or E in any form.** No runner script, no `benchmark:agent-tasks` npm script, no
  `playwright.benchmark.config.ts`, no `tests/e2e/agent-run-drive.ts`, no committed scoreboard JSON,
  no provider row, no ADR file. Every one of these has a named owning stage.
- **Any score, anywhere.** Including "just to see". A number produced in this lane will be quoted
  later as if it were a baseline.
- **Reshaping, adding, or deleting any task or fixture.** The suite arrives as-is. If a task looks
  wrong, record it as a DEVIATION blockquote and leave it.
- **Repinning `AGENT_BENCHMARK_SUITE_DIGEST_V1`** other than under §8 risk 1's explicit procedure.
- **Touching `BOOT_FORBIDDEN_SOURCE_PREFIXES`** or any existing case in
  `scripts/check-bundle-budget.test.ts`. Additions only.
- **Raising any bundle or coverage constant.** Ever, for any reason, in this lane.
- **Editing `PLAN.md`.** Rule 2. §6 exists so this is a paste, not an authorship task.
- **Rewording `AGENTS.md` beyond the one tree-fence line**, or restructuring
  `.codex/fa7a-benchmark.md` beyond the §5 step 2 conflict resolution and the §5 step 3 correction.
- **Squashing or rewriting the two branch commits' messages.** They are the record of what the lane
  did and when.

## 10. Report

Your closing summary must contain:

1. **The rebase outcome**: whether `.codex/fa7a-benchmark.md` actually conflicted, and the exact
   resolution.
2. **Gate evidence as numbers**: vitest file/test counts (repo-wide and for
   `src/lib/automation/benchmark/` specifically), per-file coverage for the seven production
   modules, and the four bundle-budget figures with headroom. "All green" is a claim; the numbers
   are the evidence.
3. **The verbatim grep outputs** for acceptance criteria 3 and 4.
4. **Every deviation**, each also recorded as a dated blockquote in this file.
5. **The `PLAN.md` paragraph from §6 with every placeholder filled** from your own run.
6. **Anything you deliberately did not do, and why.**
