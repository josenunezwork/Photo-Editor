# AX30 — The critic bench: judge every edit, and finally feed the benchmark

**Written 2026-08-27 by the planning session (Claude), for implementation by Codex.**

Two things here are one step short of useful, and the missing step is the same in both: a
*judgement* exists as machinery but never reaches anyone. The harness computes before/after numeric
inspections and a CIEDE2000 checkpoint diff on every asserted commit, then throws almost all of it
away — the operator sees one pass/fail badge for the assertion the model happened to write, and
nothing at all when it wrote none. And FA7 stage A shipped a 28-task benchmark with a versioned
scoreboard grammar, twelve seeded fixtures, six predicate arms and a production-executor binding
test, then committed **zero rows**. `PLAN.md:9909`, in the entry's own words: *"a working instrument
and zero measurements."*

**Part A/B matters because the review card is where delegation actually costs something.** The
operator is asked to Keep or Undo an edit they did not make, on one sentence of evidence.
Deterministic local critics — clipping introduced, white balance drifted, perceptual change
negligible or enormous, zone contrast collapsed — cost no money, no wire, no vendor, and no provider
tool declaration. They read receipts the harness already holds.

**Part C matters because an instrument with no measurements is indistinguishable from no
instrument.** The binding test already executes 24 of the 28 tasks through the *real* production
executors and evaluates their predicates. Nothing stands between that and a committed first row
except writing the row down and the honesty to mark 13 tasks `unverifiable` because their image
evidence needs a capture path that has not shipped.
`docs/benchmarks/agent-task-success/README.md:57` names the mechanism: *"Stage C will add the
deterministic lexicon baseline only after a byte-identical pretest."*

**And one thing this lane deliberately is not:** a taste engine. Critics measure whether the pixels
moved as claimed; they say nothing about whether the photograph is good. §3.4 makes that a copy
constraint with a test behind it.

## Binding lane rules (these override anything below them)

1. **READ FIRST**: `.codex/north-star-agent-experience.md` (§2, §3, §4, §5, §7 are binding), then
   `AGENTS.md`, then `docs/agents/spec-authoring.md`, then `.codex/ax3-bundle-runway.md` §3.2/§3.5
   (the per-lane byte contract), then `.codex/ax2-region-seam.md`, then
   `.codex/imp61a-fa7-benchmark-landing.md` and `docs/benchmarks/agent-task-success/README.md` +
   `schema.md`. Where this spec and `AGENTS.md` disagree, `AGENTS.md` wins and you stop and say so.
2. **Do NOT edit `PLAN.md`** — the orchestrator writes every entry. Hand back the paragraph you
   would have written, in your final report.
3. **Do not touch any file outside §4.** If you believe one must change, stop and say so.
4. **Spec-then-falsify.** Every `file:line` below was read against the working tree at `102fb644`
   on 2026-08-27 and is still a hypothesis. When one dies on contact, record it *in this file* as a
   dated blockquote — `> **DEVIATION (implementation, 2026-08-27): …**` — with the true `file:line`
   and what you built instead. Do not silently build the specced design anyway.
5. **Never weaken a fail-closed test to make it pass.** This lane sits on top of the FA7 claims
   block, which is a fail-closed contract in string form. It is preserved byte-identically (§3.5).
6. **Never delete an `eslint-disable` comment.** `AgentRunWorkspace.tsx` carries exactly two
   (`:5049`, `:5745`), both with hand-written justifications.
7. **No new provider tool declaration.** `MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1 = 20`
   (`agentProviderTurn.ts:502`), 18 used. This lane needs none; if you conclude otherwise, STOP.
8. **Never raise a bundle fence.** If a budget trips, keep the module off the graph (§3.6).

---

## 1. Evidence

### 1A — The instrument: what FA7 stage A actually is

`src/lib/automation/benchmark/` is **11 files, 2,404 lines** — 6 production modules plus a barrel,
and 5 test files. Verified by `wc -l`.

- **Task count is 28**, across **8 families**. `benchmarkTasks.ts:137-449` declares them; families
  at `:27-35` are `tone-direction` (4), `color-balance` (3), `local-contrast` (3),
  `perceptual-change` (4), `layer-property` (4), `composite-recipe` (4), `multi-clause-synthesis`
  (2), `refusal-honesty` (4). `benchmarkScoreboard.ts:73` corroborates: *"Three complete 28-task
  rows stay within `AUTOMATION_CORE_BUDGETS.parser`'s 1,024-node canonicalization bound."*
- **The predicate vocabulary is a closed 6-arm union**, `benchmarkPredicates.ts:35-53`:
  `image-outcome` (wrapping a parsed `AgentOutcomeExpectationV1`), `graph-layer-property`
  (`opacityBps` | `visible` | `blendMode` | `hasMask`), `graph-adjustment-stack-sequence`,
  `graph-layer-count`, `selection-coverage` (`coverageOfBounds` | `coverageOfDocument`, bp range),
  `planner-refusal` (one closed `AgentLocalPlannerRefusalCodeV1`). Result codes are five, `:65-70`:
  `predicate-pass`, `predicate-fail`, `predicate-unverifiable`, `evidence-missing`,
  `predicate-malformed`, collapsing onto the three-verdict `AgentOutcomeVerdictV1`.
- **The scoreboard schema** is `benchmarkScoreboard.ts:36-69` — board
  `{version, suite{taskCount, maxPlannedMutations, ledgerMutationCeiling}, claims[], exclusions[],
  rows[]}`, row `{modelId, runsPerTask: 1|3, profile: 'interactive-s', budget{…}, suiteDigest,
  results[]}`, result `{taskId, verdict, runVerdicts[], plannedMutations, observedMutations,
  refusalCode, runsAgree}`, verdicts `pass | fail | refused | unverifiable | not-run` (`:27-33`).
  Max 3 rows (`:73`).
- **`parseRow` fails closed on anything that is not the exact closed suite**, `:156-166`: the
  results array must have `length === AGENT_BENCHMARK_TASKS_V1.length`, every `taskId` must resolve
  through `agentBenchmarkTaskById`, and the sorted id set must equal `AGENT_BENCHMARK_TASK_IDS_V1`.
  `:148` pins `suiteDigest` to the literal `AGENT_BENCHMARK_SUITE_DIGEST_V1`
  (`benchmarkTasks.ts:20-21`, `56e336b2…6202b3`). **There is no row shape for an edit that is not
  one of the 28 tasks.**
- **Nothing that ships may import any of it.** `scripts/check-bundle-budget.ts:233-238` declares
  `SHIPPED_FORBIDDEN_SOURCE_PREFIXES = ['src/lib/automation/benchmark/']` — comment: *"Scan every
  emitted Rollup chunk so an accidental lazy import cannot ship the benchmark while still satisfying
  the narrower entry/boot guards."* Spliced into `ENTRY_FORBIDDEN_SOURCE_PREFIXES` at `:246`,
  scanned whole-dist at `:1273`.
- **The claims block is a source constant, not prose.** `benchmarkClaims.ts:10-15` holds four
  sentences; `:2-8` holds the five exclusions `model-quality`, `cost`, `deployment`,
  `live-provider`, `visual-quality`. `benchmarkScoreboard.ts:199-200` rejects any board whose
  `claims`/`exclusions` are not string-for-string identical to those constants.
  `docs/benchmarks/agent-task-success/README.md:12-13` states they *"must remain byte-identical to
  the source contract"*, and `schema.md:60-61` adds: *"No parser or test asserts a pass rate,
  passing task count, verdict distribution, or score threshold."*
- **The binding test already executes real production code.**
  `benchmarkTaskBinding.test.ts:1-24` imports the five real executors (`executeAgentAddAdjustmentV1`
  … `executeAgentManageSelectionV1`), the real `useEditorStore` and `selectByColor`, and the
  unchanged `classifyAgentExecutionCall`. `:352-380` runs every non-refusal task, builds a real
  `buildAgentDocumentGraphV1`, and asserts every non-image predicate PASSes. The one gap is stated
  in the file itself, `:359-362`:
  > Positive image evidence needs the real document-space WebGL capture owned by Stage B. Every
  > current image task also owns an exact graph witness, so this executor binding can never pass on
  > commit status alone.
- **13 of 28 tasks carry an `image-outcome` predicate** — the 12 built by `imageAdjustmentOutcome`
  (`benchmarkTasks.ts:89-96`, tasks `exposure-*`, `brightness-contrast-*`, `temperature-*`,
  `sharpen-edges-checker`, `clarity-*`, `sepia-*`, `posterize-*`) plus `composite-warm-vintage`
  (`:346-348`). *(Hypothesis: count them yourself and report the number you measure.)*

### 1B — The critic inputs, all of which exist

- **`agentColorDifference.ts` is 128 lines and is CIEDE2000.** Header `:5-8` cites Sharma, Wu &
  Dalal and claims validation *"against the paper's published test vectors, including the
  hue-boundary"* cases. Exports `srgb8ToLab` (`:42`), `deltaE2000Lab` (`:58`), `deltaE2000Srgb8`
  (`:123`). **Confirm that claim by locating the actual vectors in its test file and report where
  they live** — the header is a claim, not a proof.
- **`agentCheckpointDiff.ts` is 250 lines**; `AgentCheckpointDiffBaselineStoreV1` (`:86`) holds
  baselines in a `WeakMap` keyed by document identity and takes an injected ΔE sampler (`:13`).
- **ΔE on the receipt is OPTIONAL.** `agentObservationContractV2.ts:17`:
  `metrics: Readonly<{ 'changed-pixel-coverage': number; 'mean-absolute-rgba-delta': number;
  'max-absolute-rgba-delta': number; 'mean-delta-e'?: number; 'p95-delta-e'?: number }>`, and `:60`
  parses the ΔE pair as an all-or-nothing extension. **A ΔE critic must fail closed to
  `unverifiable` when the pair is absent**, never treat missing as zero.
- **The 12-metric inspect vocabulary** is `agentToolSurface.ts:102-105` — `luminance-percentiles`,
  `channel-means`, `clipping`, `contrast`, `noise`, `edge-sharpness`, `alpha-coverage`,
  `luminance-histogram`, `zone-stats`, `white-balance`, `saturation`, `selection-coverage` —
  declared under ADR 0032 on the one inspection door. `channel-means` over an arbitrary rect is the
  shipped patch probe (north-star §2 row 6).
- **`saturation` emits exactly the chroma percentiles.** `agentImageInspection.ts:460`:
  `{ gamutClipped, meanChroma, p95Chroma: chromaPercentile(9500) }`, from a 256-bin chroma histogram
  accumulated at `:303-336`. `luminance-histogram` at `:437`, `zone-stats` at `:451`,
  `white-balance` at `:459` (`ratioBpOfTwo`, so 5,000 bp = balanced).
- **The verdict badge and its render site.** `AgentRunDecisionRegion.tsx:44` imports
  `OutcomeVerdictBadge`; `:151` declares `readonly resultVerdict: AgentOutcomeEvaluationV1 | null;`
  in the (unexported) props interface; `:223` destructures it; `:372-374` renders
  `{resultVerdict ? <OutcomeVerdictBadge evaluation={resultVerdict} /> : null}` immediately after
  the result-review thread inside `<AgentRunDeferredSurface>` (`:359-376`).
  `OutcomeVerdictBadge.tsx` is 146 lines and carries the three-voice grammar rationale at `:20-23`:
  *"the prediction is the agent's; the measurement against it is made on this device."*
- **`resultVerdict` is the exact wiring template.** State `AgentRunWorkspace.tsx:789`; call sites
  `:7991` (`AgentRunDecisionRegion`) and `:8054` (`AgentRunAuxiliaryRegions`) — the five-edit
  transaction north-star §3.3 describes.
- **A local inspection at a safe boundary costs no budget, and that is written down.**
  `AgentRunWorkspace.tsx:4506-4508`:
  > ADR 0009 assertion baseline: a local, numeric-only whole-image read captured immediately before
  > the approved mutation. It is never sent anywhere and consumes no provider, mutation, or visual
  > budget.
  The baseline is taken at `:4520-4538` with `metrics: expectationGroups`; the after-read at
  `:4757-4771` with the same groups; the evaluation at `:4772-4777`. `setVisuals` increments in
  exactly one place on the observe path, `:2107`. **This is the precedent AX30 rides.**
- **Grading is expectation-gated.** `:4754` `if (expectationForEvaluation && committedDocument)`,
  and `expectationForEvaluation` is null when the proposal was swapped or carried no expectation
  (`:4511-4515`). North-star §2 row 1: *"Unasserted steps are never graded."* AX22 (Round 5) owns
  closing that; AX30 must not depend on its exact shape (§8.3).

### 1C — The grading-vocabulary constraint, and why a critic is on the other side of it

`agentOutcomeAssertion.ts:88-92`, verbatim:

```ts
// ADR 0031 additions — only the honestly verifiable scalars from the new
// observation metrics: per-zone means, gray-world white-balance ratios (bp
// of 2.0, 5,000 = balanced), and the perceptual checkpoint delta (bp of
// ΔE00 = 100). Histogram bins, clip shares, and chroma percentiles stay out
// on purpose: they are diagnosis surfaces, not outcome targets.
```

North-star §2 row 4 and §3.5 both treat widening `AGENT_OUTCOME_METRICS` as an ADR amendment.
**AX30 does not widen it.** The distinction the lane rests on has to be argued, not assumed:

An **outcome target** is an authority object. The model writes it *before* the mutation; the harness
grades the commit against it at `AgentRunWorkspace.tsx:4772`; and that verdict is the single input
to the ADR 0026 repair driver below it and to the milestone-posture auto-revert-and-retry at
`:4850-4977`. A metric admitted there becomes something a model can *aim at* and something that can
*drive execution*. Histogram bins and chroma percentiles were excluded because they are gameable and
shape-dependent: a model targeting "fewer empty bins" has been handed a proxy, not a goal.

A **critic verdict** is the opposite object in every one of those respects. It is computed *after*
the commit, by the harness, from local receipts; the model never sees it, never writes it, and
cannot aim at it (no critic code crosses the wire — §5.4); and it drives nothing (§2.2). It is
rendered beside a human's Keep/Undo as one more thing to look at. That is exactly the role `:92`
names when it calls these metrics *diagnosis surfaces* — not a loophole around the exclusion, but
the use its own wording contemplates.

**The line, stated so it can be tested:** no critic code may ever be constructible as an
`AgentOutcomeAssertionV1`, appear in `AGENT_OUTCOME_METRICS`, or be reachable from
`evaluateAgentOutcomeExpectationV1`. §6.6 and §7 M5 make that mechanical.

### 1D — Contention, measured

- **The `REGION_MEMBERSHIP` matrix lives at `src/ui/automation/AgentRunWorkspace.regions.test.ts:42-68`**
  — *not* under `runWorkspace/`, as north-star §3.3/§3.4 imply. It builds its universe from
  `productionTsxFiles(REGION_ROOT)` (`:33-38`) plus the workspace itself (`:41`), so **a new
  production `.tsx` in `runWorkspace/` that merely quotes a marker string in a comment turns it
  red.** I count **18** marker strings, not the 19 north-star §3.4 claims: intake 5, stream 3,
  decision 8 (`'{pendingPlanReview ? ('`, `'{pendingProposalReview ? ('`,
  `'<AgentConversationThread'`, `'<DeferredMilestoneReview'`, `'<AgentRepairOfferCard'`,
  `'<RunRollbackControl'`, `'<RunCheckpointList'`, `'<SaveRunAsProcedure'`), receipt 1, history 1.
  **Count them yourself and report the number.**
- **`<OutcomeVerdictBadge` is NOT a marker string.** The precedent is therefore exact: a sibling
  advisory badge mounted next to the result card does not disturb the matrix. AX30's badge must
  stay equally invisible to it.
- **Round 6 has no declared workspace owner.** North-star §5 marks `[workspace lane]` on AX9, AX19
  and AX23 only; Round 6's AX27 (taste ledger, re-ranks proposals), AX30 (this lane) and AX31
  (centaur turn) all reach the decision surface. **This is an unresolved contention and §8.1 says
  what to do about it.**
- **AX27 owns Keep/Undo history.** North-star §5: *"Keep/Undo history becomes a bounded local prior
  that re-ranks proposals."* AX30 therefore ships **no store and no persistence** (§5.3).

### 1E — Bundle position

`.codex/ax3-bundle-runway.md:331` assigns AX30 to **`agent-learn-lazy/`**, one of four roots AX3
reserves (`:328-331`) and charges to the 300 kB Agent budget rather than the 220 kB non-Agent
aggregate, which has only 5.74 kB of headroom (`:27-31`). AX3 `:413` states the contract this lane
inherits: *"The first lane to emit into a root adds its own pins — that is part of the byte
contract."* Current measurements (`ax3-bundle-runway.md:93-95`, and north-star §3.1): Agent
on-demand 280.40/300 kB (**19.6 kB for the whole program**), install-precached 1117.30/1118 kB
(0.34 kB), boot 521.09/522 kB (0.92 kB).

**Hypothesis to falsify before you build:** `PRECACHE_ON_DEMAND_PATH_SEGMENTS`
(`check-bundle-budget.ts:471-492`) already excludes `agent-lazy/` from install precache, and after
AX3 both roots charge the same 300 kB budget — so `agent-learn-lazy/` buys *deferral*, not budget.
It is only honest if the critic is genuinely deferred (§3.6).

---

## 2. Authority

**No ADR. This lane mints none and takes none.** North-star §4 assigns 0058-0065 to specific lanes
and AX30 is not among them, which is itself the expected posture. `0047-0053` are RESERVED for
Frontier M2-M7 — do not take one. The in-charter argument, and the boundary it must not cross:

1. **The critic adds no capability.** It computes over `AgentImageInspectionV1` and
   `AgentCheckpointDiffResultV1` values the harness already produces at
   `AgentRunWorkspace.tsx:4520-4538` / `:4757-4771` / `checkpointDiffResultsRef`. No new tool
   declaration (§1 rule 7), no new wire field, no new provider request shape, no policy-code change,
   no new operation class, no new consent object. It is a pure function over local receipts.
2. **An advisory critic verdict must not auto-keep or auto-undo anything in v1.** Doing so would be
   new agent authority by the tree's own written position — `AgentRunWorkspace.tsx:5135-5144` says
   *deleting a human decision point is new agent authority that needs its own ADR*, and north-star
   §3.5 lists it. AX30's badge therefore receives **no** `onKeepResult`, `onUndo`, `onStop`, or
   resolver callback, renders **no** control, and its output is read by **no** branch of the repair
   driver, the deferred-milestone path, or the checkpoint path. §6.6 and §7 M5 enforce this
   mechanically rather than by assertion.
3. **The critic never crosses the wire.** No critic code, magnitude, or copy string enters an
   `AgentTurnRequestV1`, the conversation projection, `agentPolicyFeedback.ts`'s ADR 0031 closed
   hint vocabulary, or a receipt field that is provider-visible. If you find a path where it would,
   STOP — that is a wire change and a different lane.
4. **Part C mints no claim.** The committed row is a measurement under the *existing* claims block,
   which is preserved byte-identically. The claims block is what makes committing a row safe: a row
   is explicitly *"a data point, never a bar to clear"* (`benchmarkClaims.ts:13`). AX30 does not
   amend, extend, soften, or add to those four sentences or the five exclusions.
5. **Escalate if any of the above bends.** If the implementation finds it cannot render the critic
   without touching the repair driver, or cannot commit a row without editing the claims block,
   STOP and report. Do not proceed under a self-granted exception.

---

## 3. The decision

### 3.1 Part A — deterministic local critics as pure functions

New module `src/lib/automation/agent/agentEditCritic.ts` (existing directory, so no `AGENTS.md`
source-directory entry is required; `scripts/check-docs.ts` only polices directories whose parent is
`src/lib/automation` — creating a new one is the trap `.codex/fa7a-benchmark.md:571` calls "THE
TRAP").

*Suggested* shape — deviate with justification:

```ts
export const AGENT_EDIT_CRITIC_V1 = 'agent-edit-critic-v1';
export const AGENT_EDIT_CRITIC_CODES_V1 = Object.freeze([
  'highlight-clipping-introduced', 'shadow-clipping-introduced', 'white-balance-drifted',
  'perceptual-change-negligible', 'perceptual-change-large', 'zone-contrast-collapsed',
  'chroma-gamut-clipped', 'tone-banding-suspected',
] as const);
export type AgentEditCriticCodeV1 = typeof AGENT_EDIT_CRITIC_CODES_V1[number];

export interface AgentEditCriticFindingV1 {
  readonly code: AgentEditCriticCodeV1;
  /** 'note' and 'caution' only. There is no blocking severity, by design (§2.2). */
  readonly severity: 'note' | 'caution';
  /** Basis points, same resolution as every other measurement in this tree. */
  readonly magnitudeBp: number;
}
export interface AgentEditCriticReportV1 {
  readonly version: typeof AGENT_EDIT_CRITIC_V1;
  readonly findings: readonly AgentEditCriticFindingV1[];
  /** Critics whose evidence was absent. Fail-closed, never silently clean. */
  readonly unverifiable: readonly AgentEditCriticCodeV1[];
}
export function evaluateAgentEditCriticsV1(
  before: AgentImageInspectionV1 | null,
  after: AgentImageInspectionV1 | null,
  diff: AgentCheckpointDiffResultV1 | null,
): AgentEditCriticReportV1;
```

Each critic is its own exported pure function so it can be unit-tested and mutated independently.
*Suggested* thresholds, every one a named constant carrying a one-line rationale in a comment:

| critic | reads | suggested trigger |
| --- | --- | --- |
| `highlight-clipping-introduced` | `clipping.highlights` | after − before ≥ 100 bp (1% of pixels newly clipped) |
| `shadow-clipping-introduced` | `clipping.shadows` | after − before ≥ 100 bp |
| `white-balance-drifted` | `white-balance.redGreen`/`.blueGreen` | \|Δ\| ≥ 250 bp on either axis (5,000 bp = balanced) |
| `perceptual-change-negligible` | diff `mean-delta-e` | present and < 100 bp (ΔE00 < 1.0 — below a just-noticeable difference) |
| `perceptual-change-large` | diff `mean-delta-e` | present and > 1,000 bp (ΔE00 > 10) |
| `zone-contrast-collapsed` | `zone-stats.highlightsMean − .shadowsMean` | spread drops ≥ 1,000 bp |
| `chroma-gamut-clipped` | `saturation.gamutClipped` | after − before ≥ 100 bp |
| `tone-banding-suspected` | `luminance-histogram` bins | count of empty interior bins rises ≥ a named constant |

The last two are the deliberate use of the `:88-92` diagnosis metrics, argued in §1C. **You must
restate that argument in the module's header comment** — a future reader who finds chroma
percentiles in a grading-adjacent module and no explanation will assume the exclusion was violated.

**Fail-closed rules, all testable:** a null `before` or `after` puts every inspection-sourced critic
in `unverifiable`; an absent `mean-delta-e` puts both ΔE critics in `unverifiable`; a metric group
missing from an inspection puts only its own critics in `unverifiable`. **Missing evidence is never
a clean report.** No critic ever throws; malformed input yields `unverifiable`, not an exception.

### 3.2 Part B — advisory rendering on the Keep/Undo card

New component `src/ui/automation/runWorkspace/AgentEditCriticBadge.tsx`, mounted in
`AgentRunDecisionRegion.tsx` immediately after the `<OutcomeVerdictBadge>` at `:372-374`, inside the
same `renderedResultConversation && !pendingProposalReview` branch. Wiring mirrors `resultVerdict`
exactly: state in `AgentRunWorkspace.tsx` (~`:789`), a `readonly criticReport:
AgentEditCriticReportV1 | null;` on the props interface (~`:151`), the destructure (~`:223`), the
JSX (~`:373`), and the one call site (~`:7991`). **Do not thread it to
`AgentRunAuxiliaryRegions` (~`:8054`)** — that surface renders no result card.

**Evidence capture.** Widen the two existing `inspectImage` calls rather than adding readbacks:
`inspectAgentImageV1` accumulates once and emits per requested metric (`agentImageInspection.ts:301-460`),
so the union of `expectationGroups` and a new `AGENT_EDIT_CRITIC_INSPECTION_GROUPS_V1` costs one
pass, not two. *Suggested*: compute `const inspectionGroups = union(expectationGroups,
AGENT_EDIT_CRITIC_INSPECTION_GROUPS_V1)` and take the baseline whenever
`actions?.inspectImage && proposalConsumesMutationV1(approvedProposal)` — dropping only the
`expectationForEvaluation &&` guard from the *inspection*, never from
`evaluateAgentOutcomeExpectationV1`, whose inputs and behaviour must not change. **This does add one
GPU readback per approved mutating proposal that carried no expectation. Measure it and report the
cost; the ADR 0009 rationale at `:4506-4508` covers the budget question, not the latency question.**

**Copy.** System voice, measurement only, per `OutcomeVerdictBadge.tsx:20-23`. Percent for humans,
bp in every `data-*` attribute. Each finding reads as an observation with a number —
*"Highlight clipping increased 2.4%"* — never as an evaluation. `unverifiable` critics are stated,
not hidden: *"Perceptual change: not measured (no diff receipt)."* The card carries one standing
line, exact wording yours: **the critics measure the pixels, not the photograph.** No emoji
(`AGENTS.md`), Unicode `…` if you ellipse anything, no `rounded-md`, no opacity modifier on a
semantic token (`scripts/check-ui-contract.ts:11-27`).

### 3.3 Part C — the FA7 feed, done the only way that is honest

**The lane goal as briefed — "every verdict becomes a row in the FA7 scoreboard" — is impossible,
and I am falsifying it here rather than letting the implementation discover it.** Three independent
walls:

1. **Runtime code cannot reach the scoreboard module at all.**
   `SHIPPED_FORBIDDEN_SOURCE_PREFIXES` (§1A) is a whole-dist sourcemap scan over
   `src/lib/automation/benchmark/`. An import from `AgentRunWorkspace.tsx` fails the gate.
2. **V1 has no row shape for a real edit.** `parseRow` requires exactly 28 results whose ids equal
   the closed suite (`benchmarkScoreboard.ts:156-166`) and a `suiteDigest` equal to a pinned literal
   (`:148`). A user's photo is not a task. `schema.md:59` — *"V1 changes are additive only… A
   breaking change requires a new schema version"* — so inventing an open row shape is a V2.
3. **It would smuggle back the excluded claim.** `visual-quality` and `model-quality` are two of the
   five exclusions (`benchmarkClaims.ts:2-8`); rows accumulated from real use are exactly a
   model-quality claim wearing a measurement's clothes.

**What AX30 delivers instead, and it is the thing that actually fixes "zero measurements": the
first committed scoreboard row for the deterministic local planner.**

- New pure module `src/lib/automation/benchmark/benchmarkBaselineRow.ts`: given per-task executed
  outcomes, derive an `AgentTaskSuccessRowV1` with `modelId: 'agent-local-planner-v1'`,
  `runsPerTask: 1`, `runVerdicts: [verdict]`, `runsAgree: null`, `profile: 'interactive-s'`.
- **The verdict derivation is the measurement's semantics — write it in the module header:** a
  `refusal-honesty` task whose `planner-refusal` predicate passes is `refused` with its exact code;
  otherwise evaluate every predicate and take `fail` if **any** fails (a wrong result is a failure
  even when another witness is missing), else `unverifiable` if any is `predicate-unverifiable` /
  `evidence-missing`, else `pass`. `not-run` is reserved for tasks that never executed
  (`benchmarkScoreboard.ts:125` requires `observedMutations === 0`) — none, under this harness.
> **DEVIATION (implementation, 2026-08-27): committing `scoreboard.v1.json` reddens a pin
> outside §4.** `benchmarkScoreboard.test.ts:148-150` pins the documentation directory to exactly
> `['README.md', 'schema.md']` — a file this spec's §4 does not own and its §1A did not cite. The
> same test's very next loop (`:153-158`) parses every `.json` file in that directory through the
> fail-closed scoreboard parser, a branch that was dead under the two-file pin and was plainly
> written for the row's arrival. Resolution: extended the exact-set pin to
> `['README.md', 'schema.md', 'scoreboard.v1.json']` with a dated comment. The pin remains exact
> and fail-closed (any further file still reddens it), and the previously dead JSON-validation
> branch is now live, independently parsing the committed artifact. No assertion was deleted or
> loosened; flagged for the orchestrator's audit as an out-of-§4 edit of one expected-value line.

> **DEVIATION (implementation, 2026-08-27): the §3.3 harness extraction was declined, as the spec
> itself pre-authorises.** `benchmarkTaskBinding.test.ts`'s shared helper `executePlannerCall`
> carries an in-harness `expect(code).toBe('committed')` (`:265`); extracting it into a non-test
> `benchmarkTaskExecution.ts` could not leave that assertion behaviourally identical (a production
> module cannot import vitest's `expect`). Per §3.3's own rule and Risk 5, the harness is
> duplicated into `benchmarkBaselineRow.test.ts` (~200 lines) and `benchmarkTaskExecution.ts` is
> not created. `benchmarkTaskBinding.test.ts` is untouched.

- New test `benchmarkBaselineRow.test.ts` executes the 28 tasks and asserts
  `canonicalAgentTaskSuccessScoreboardV1(board)` is **byte-identical** to the committed
  `docs/benchmarks/agent-task-success/scoreboard.v1.json`, read with `readFileSync` — never
  imported, since an import would put JSON on a bundling path.
- **Reuse, do not duplicate, the execution harness** — *suggested*: extract
  `benchmarkTaskBinding.test.ts:106-286` (`benchmarkDocument`, `plannerCallsForTask`,
  `executePlannerCall`, `executeBenchmarkTask`, `coverageForDocument`) into
  `benchmarkTaskExecution.ts`. **If that cannot leave every existing assertion in
  `benchmarkTaskBinding.test.ts` behaviourally identical, do NOT extract — duplicate it and record
  the deviation.** A landed lane's proof outranks deduplication.
- **The expected shape, stated so you can falsify it:** 13 `unverifiable` (their `image-outcome`
  predicate returns `evidence-missing` — no document-space capture), 11 `pass`, 4 `refused`, 0
  `fail`. **Report what you measure, not this.** A different distribution is a finding, not a bug to
  tune away — `benchmarkClaims.ts:14`: *"Failures are the deliverable… tasks are never reshaped to
  make a baseline pass."*
- **The pretest asserts byte-identity, never a distribution.** `schema.md:60-61` forbids asserting a
  pass rate, passing task count, verdict distribution, or threshold. Byte-identity of a committed
  artifact is the `docs/generated/*` pattern, not a score assertion — say so in the test's header
  comment so the next reader does not mistake it for one. When the planner legitimately improves,
  the file is regenerated **with an explicit note in the commit message**, never silently.

### 3.4 The honest limit, as a product constraint

Deterministic critics measure whether the pixels moved as claimed. **They do not measure whether the
photograph looks good, and the UI must not imply that they do.** No critic string may contain a
taste word — `better`, `worse`, `good`, `bad`, `improved`, `degraded`, `quality`, `beautiful`,
`ugly`, `looks` — and §7 M4 makes that a red test rather than a review note. North-star §9 already
binds the program: *"Nothing in AX measures whether a frontier model produces good photo edits."*

### 3.5 A cross-model critic: recommended AGAINST for v1

The ideation proposed using a second BYO-key provider as a judge. **Do not build it**, on four
independent grounds, any one of which is disqualifying:

1. **The spend is invisible by contract.** ADR 0025 forbids a figure and two guard tests enforce it
   — `agentRunBurndown.test.ts:508` `expect(serialized).not.toMatch(/price|token|quota|usd|\$/i)`
   and `:512-515` allow the bare word `"cost"` only as an axis *kind*. Doubling per-turn spend on a
   surface that cannot show the operator a number is not a consent design, it is a hidden charge.
   AX8 owns cost disclosure under ADR 0059; nothing may precede it.
2. **It sends the user's pixels to a second vendor.** The BYO-key consent surface is per-provider.
   There is no second-vendor consent object anywhere in the tree, and minting one is an ADR — none
   of the eight in north-star §4 covers it.
3. **A model judge is non-deterministic**, so its verdict cannot be a stable ledger row, cannot be
   mutation-audited, and would contaminate FA7's `live-provider` and `model-quality` exclusions the
   moment anyone tabulated it.
4. **It needs a dispatch path this program cannot pay for.** Either a new provider tool declaration
   (headroom 2, Frontier M6 owns the raise, north-star §3.2) or a second turn shape — both out of
   AX's charter.

**If a future round wants it, the minimum concrete consent design is:** an explicit second-vendor
grant, distinct from the run's provider grant, naming the vendor and stating that image data will be
sent to it; a visible second-dispatch indicator; and ADR 0059 landed first so the doubled cost is at
least *disclosable*. That is three lanes of prerequisite. **Default to local-only.**

### 3.6 Bundle placement

Follow `.codex/ax3-bundle-runway.md:331`: `agentEditCritic.ts` and `AgentEditCriticBadge.tsx` land
in **`agent-learn-lazy/`**, pinned by this lane in the manualChunks source-path list
(`vite.config.ts:201`, "Single source of truth for every production-source path that manualChunks…")
per AX3 `:413`. To make the root honest rather than cosmetic (§1E), reach the critic by dynamic
`import()` from the commit path and mount the badge inside the existing `<AgentRunDeferredSurface>`
pattern (`AgentRunDecisionRegion.tsx:361`); a failed import yields no findings and no badge, never a
thrown error or a blocked Keep/Undo.

> **Deviation explicitly permitted, with evidence:** if the measured deferral is under 1 kB gzip,
> leaving both modules in `agent-lazy/` is the better engineering call — both roots charge the same
> 300 kB Agent budget after AX3, and both are excluded from install precache
> (`check-bundle-budget.ts:471-492`). Record it as a DEVIATION with the two measurements.
> **What is never permitted is raising a fence.**

**If AX3 has not landed on the branch you rebase onto, STOP and escalate.** Do not create a
`*-lazy/` root yourself — `readBundleReport` rejects an unknown `*-lazy/` directory by design.

### 3.7 Deliberately NOT done

Real-use verdicts do not become scoreboard rows (§3.3), and no V2 schema is drafted. No persistence
of any kind ships (§5.3, AX27). The critic never gates, blocks, auto-keeps, auto-undoes, re-ranks, or
re-enters a provider turn. `AGENT_OUTCOME_METRICS` is untouched. No Stage B browser harness, no npm
script, no provider row. No new e2e spec is added unless §6.13's existing suite demands one.

---

## 4. Scope — file ownership

An implementer lane may create or edit **only** these:

- `src/lib/automation/agent/agentEditCritic.ts` *(new)*
- `src/lib/automation/agent/agentEditCritic.test.ts` *(new)*
- `src/ui/automation/runWorkspace/AgentEditCriticBadge.tsx` *(new)*
- `src/ui/automation/runWorkspace/AgentEditCriticBadge.test.tsx` *(new)*
- `src/ui/automation/runWorkspace/AgentRunDecisionRegion.tsx`
- `src/ui/automation/AgentRunWorkspace.tsx`
- `src/lib/automation/benchmark/benchmarkBaselineRow.ts` *(new)*
- `src/lib/automation/benchmark/benchmarkBaselineRow.test.ts` *(new)*
- `src/lib/automation/benchmark/benchmarkTaskExecution.ts` *(new; only if §3.3's extraction is taken)*
- `src/lib/automation/benchmark/benchmarkTaskBinding.test.ts` *(only to re-point imports at the
  extracted harness; no assertion may change)*
- `src/lib/automation/benchmark/index.ts` *(barrel export for the new benchmark module only)*
- `docs/benchmarks/agent-task-success/scoreboard.v1.json` *(new; the committed row)*
- `docs/benchmarks/agent-task-success/README.md` *(append only: the row's existence and its
  derivation rule; do not edit the four claim quotations at `:15-21`)*
- `vite.config.ts` *(manualChunks path pins only, per AX3 `:413`)*
- `docs/AUTOMATION.md` *(append only, and only if `automation:check` demands a surface entry)*
- `CHANGELOG.md` *(`[Unreleased]`)*
- `.codex/ax30-critic-bench.md` *(deviation blockquotes only)*

Everything else is out of bounds, and these in particular: `PLAN.md`; `benchmarkClaims.ts`;
`benchmarkTasks.ts`; `benchmarkPredicates.ts`; `benchmarkScoreboard.ts`;
`agentOutcomeAssertion.ts`; `agentToolSurface.ts`; `agentProviderTurn.ts`;
`agentExecutionPolicy.ts`; `agentPolicyFeedback.ts`; `scripts/check-bundle-budget.ts`;
`src/ui/automation/AgentRunWorkspace.regions.test.ts`; `docs/adr/*`.

---

## 5. Out of scope — with reasons

1. **Any ADR.** North-star §4 assigns none to AX30, and §2 argues the lane is in charter. Minting
   one would double-book a number a sibling may hold.
2. **Real-use rows, a V2 scoreboard schema, or an open row shape.** Three independent walls, §3.3.
3. **Persistence of critic verdicts.** AX27 owns the Keep/Undo prior (north-star §5). Two lanes
   inventing a local store in one round is the merge conflict the file-ownership rule exists to
   prevent. AX30 emits; AX27 may later record.
4. **Any wire-visible critic field**, including an `agentPolicyFeedback.ts` hint id — that file is
   ADR 0031's closed vocabulary and its header states no free text ever crosses the wire.
5. **Widening `AGENT_OUTCOME_METRICS`** (`agentOutcomeAssertion.ts:88-92`). North-star §2 row 4 and
   §3.5: an ADR amendment, not a lane.
6. **A cross-model / LLM judge.** §3.5, four grounds.
7. **FA7 Stage B (browser harness, document-space capture), Stage C tooling, Stage D provider rows,
   Stage E ADR.** `docs/benchmarks/agent-task-success/README.md:68-74` owns that roadmap. AX30
   commits one row using machinery that already exists; it does not open Stage B.
8. **Making unasserted steps gradeable.** AX22 owns it (north-star §5, §2 row 1). AX30 captures its
   own critic evidence and must not depend on AX22's shape.
9. **`test:e2e:agent-run:live`.** Billed. Never prescribed, never run.
10. **Any change to the repair driver, the deferred-milestone path, or the checkpoint path.**
    Touching them to consume a critic verdict is exactly the authority §2.2 refuses.

---

## 6. Acceptance criteria

1. `evaluateAgentEditCriticsV1` is pure and total. *Check:*
   `grep -n "Math.random\|Date.now\|new Date\|fetch(\|localStorage\|import.meta.env" src/lib/automation/agent/agentEditCritic.ts`
   returns nothing, and a unit test passes `(null, null, null)` and asserts a report whose
   `findings` is empty and whose `unverifiable` lists every inspection-sourced code.
2. Missing ΔE is `unverifiable`, never clean. *Check:* a test builds a diff receipt without
   `mean-delta-e` and asserts both ΔE codes appear in `unverifiable` and neither in `findings`.
3. Every critic code is exercised in at least one positive and one negative test case. *Check:* the
   test file asserts `new Set(coveredCodes)` equals `new Set(AGENT_EDIT_CRITIC_CODES_V1)`.
4. The badge renders one line per finding and one line per `unverifiable` critic. *Check:*
   `AgentEditCriticBadge.test.tsx` renders a mixed report and asserts both counts.
5. The badge is inert. *Check:* the rendered subtree contains **no** `button`, `a`, `input`, or
   element with an `onClick`; the component's props interface accepts no callback of any kind.
   `grep -n "onKeep\|onUndo\|onStop\|resolve" src/ui/automation/runWorkspace/AgentEditCriticBadge.tsx`
   returns nothing.
6. No critic identifier is reachable from the outcome vocabulary. *Check:*
   `grep -rn "agentEditCritic" src/lib/automation/agent/agentOutcomeAssertion.ts src/lib/automation/agent/agentToolSurface.ts src/lib/automation/agent/agentProviderTurn.ts src/lib/automation/agent/agentExecutionPolicy.ts`
   returns nothing, and `AGENT_OUTCOME_METRICS` is byte-identical to base (`git diff --stat` shows
   `agentOutcomeAssertion.ts` unmodified — it is not in §4).
7. No taste word appears in any critic-facing string. *Check:* a test greps the compiled copy table
   for `/\b(better|worse|good|bad|improved|degraded|quality|beautiful|ugly|looks)\b/i` and asserts
   zero matches; §7 M4 proves the test is binding.
8. `REGION_MEMBERSHIP` is undisturbed. *Check:*
   `npx vitest run src/ui/automation/AgentRunWorkspace.regions.test.ts` is green **without editing
   that file**, and `grep -c "<AgentConversationThread\|<DeferredMilestoneReview\|<AgentRepairOfferCard\|<RunRollbackControl\|<RunCheckpointList\|<SaveRunAsProcedure\|<RunReceiptTail\|<RunHistoryDisclosure\|<GoalComposer\|<PlanModeToggle\|<AgentRunSourceSelector\|<AgentRunBudgetHud\|<AgentRunStatusPanel" src/ui/automation/runWorkspace/AgentEditCriticBadge.tsx`
   is `0`.
9. `docs/benchmarks/agent-task-success/scoreboard.v1.json` exists, parses through
   `parseAgentTaskSuccessScoreboardV1` to a non-null board with exactly one row, and is
   byte-identical to `canonicalAgentTaskSuccessScoreboardV1` of the regenerated board. *Check:*
   `npx vitest run src/lib/automation/benchmark/benchmarkBaselineRow.test.ts`.
10. The claims block and exclusions are unchanged. *Check:*
    `git diff --stat src/lib/automation/benchmark/benchmarkClaims.ts` is empty, and the committed
    JSON's `claims`/`exclusions` arrays equal the source constants (enforced by `parseRow` itself).
11. No test asserts a pass rate, passing count, distribution, or threshold. *Check:* read the new
    test file and confirm; report the sentence from `schema.md:60-61` you checked it against.
12. `benchmarkTaskBinding.test.ts`'s assertions are unchanged, and nothing that ships imports the
    benchmark. *Check:* `git diff` on that file shows import lines only (or it is untouched), and
    `grep -rn "automation/benchmark" src/ scripts/ vite.config.ts` returns exactly the one
    forbidden-prefix constant at `check-bundle-budget.ts:237` — the invariant
    `.codex/imp61a-fa7-benchmark-landing.md:368-369` asserts.
13. Full sweep green, with measured numbers: `npm run lint` (0 errors, **≤ 33 warnings**),
    `typecheck`, `build`, `npx vitest run --no-file-parallelism`,
    `npx vite-node scripts/check-bundle-budget.ts` (run **before your first edit and after your
    last**, reporting the per-budget delta and the `agent-learn-lazy/` figure), `docs:check`,
    `automation:check`, `automation:artifacts:check`, `agent:parity:check`, `ui:contract:check`,
    `npm run test:e2e:agent-run`. Baseline 871 files / ~11,158 tests / 1 skip; report the exact
    counts you observe. **Never `test:e2e:agent-run:live` — it is billed.**

## 7. Verification

**A new assertion that has never been red is not trusted here.** Perform each mutation, record the
exact failing assertion text, then restore **byte-identically** and record the `sha256` of the
restored file.

- **M1 — critic threshold neutralised.** Raise `HIGHLIGHT_CLIPPING_TRIGGER_BP` above the value the
  positive fixture produces. **Expected red:** the `highlight-clipping-introduced` positive case in
  `agentEditCritic.test.ts`. If nothing goes red, the positive case is not exercising the threshold.
- **M2 — ΔE fail-open.** In the ΔE critics, treat an absent `mean-delta-e` as `0` instead of
  `unverifiable`. **Expected red:** the acceptance-2 test — `perceptual-change-negligible` would
  now appear in `findings` for a receipt that carries no ΔE at all. This is the single most likely
  real defect in the module (`agentObservationContractV2.ts:17` makes the pair optional).
- **M3 — badge unmounted.** Delete `<AgentEditCriticBadge …/>` from
  `AgentRunDecisionRegion.tsx`. **Expected red:** the decision-region render test.
  **Negative control, and report it explicitly:** `AgentRunWorkspace.regions.test.ts` must stay
  **green** through M3 — if it goes red, AX30 has entangled itself with the `REGION_MEMBERSHIP`
  matrix and §1D's design premise is wrong.
- **M4 — taste copy.** Change one critic line to `'This edit looks worse than the original.'`
  **Expected red:** the acceptance-7 lexicon test. If it does not go red, the test greps the wrong
  strings and §3.4 is unprotected.
- **M5 — authority leak.** Make the badge call `keepReviewedResult()` when `findings` is empty (an
  auto-keep). **Expected red:** the acceptance-5 inertness test. **If nothing goes red, say so and
  do not paper over it** — it means §2.2 is proven only by reading, and that is a reportable gap,
  not a licence to invent a test that passes trivially.
- **M6 — scoreboard row falsified.** In `scoreboard.v1.json`, flip one `unverifiable` verdict to
  `pass` (and its `runVerdicts[0]` to match, so `parseRow` does not reject it at
  `benchmarkScoreboard.ts:123` for an unrelated reason — the mutation must test the *measurement*,
  not the parser). **Expected red:** the byte-identity pretest.
- **M7 — evidence-missing misclassified.** In `benchmarkBaselineRow.ts`, classify
  `evidence-missing` as `pass` instead of `unverifiable`. **Expected red:** both the derivation unit
  test and the byte-identity pretest. This is the mutation that proves the row is honest rather than
  flattering.
- **M8 — chunk fence.** Add a static import of `agentEditCritic.ts` from a module in the boot graph.
  **Expected red:** `npx vite-node scripts/check-bundle-budget.ts` boot/entry shape guard.
  *(Skip only if §3.6's deviation was taken and the module stayed in `agent-lazy/`; say which.)*

**What this proof does NOT establish — restate every line in your report, in your own words:**

- **It does not establish that any edit is good.** Every critic measures pixel movement; no test,
  threshold, or copy string here touches aesthetic quality, and none can.
- **The thresholds are asserted, not validated.** No human-judgement study, labelled corpus, or
  calibration exists. A `caution` means "this number moved more than a constant somebody chose".
- **Nothing proves an operator behaves differently.** No telemetry, usability test, or e2e measures
  a decision change. The badge's *presence* is proven; its *usefulness* is not.
- **The committed row measures the deterministic lexicon planner only** — nothing about any frontier
  model. That is the `model-quality` / `live-provider` exclusion (`benchmarkClaims.ts:2-8`).
- **The unverifiable tasks carry no image evidence.** That is an honest absence, not a near-pass.
  Never describe the row as "11 of 28 passing"; give all three counts and name the reason.
- **Byte-identity proves stability, not correctness.** If the derivation rule is wrong, the pretest
  pins the wrong answer.
- **The sweep says nothing about the `shipped`, `live`, or `agentic` Playwright configs.** Separate
  configs; not run.

## 8. Risks / known failure modes

1. **Round 6 workspace contention is unresolved.** North-star §5 names no `[workspace lane]` for
   Round 6, yet AX27, AX30 and AX31 all reach the decision surface. **Before editing
   `AgentRunWorkspace.tsx`, confirm no sibling Round-6 lane is live in a concurrent worktree; if one
   is, STOP and ask the orchestrator for a Round-6 workspace-owner ruling.** Rebase onto post-AX0
   and post-AX2 `main` and use AX2's seam if it landed; if it did not, say so and use the
   `resultVerdict` five-edit pattern verbatim.
2. **The `REGION_MEMBERSHIP` comment trap.** A marker string quoted in a *comment* in the new badge
   file turns `AgentRunWorkspace.regions.test.ts` red for a correct app (north-star §3.4). Do not
   name sibling components in the new file's prose. M3's negative control is the check.
3. **AX22 dependency creep.** Riding the expectation baseline scopes the critic to asserted steps
   only (`AgentRunWorkspace.tsx:4511-4515`) and hands AX22 a hidden dependent. Capture the critic's
   own metric groups.
4. **The extra readback.** Budget-free by `:4506-4508`, not latency-free. Measure it on a real
   image; if material, gating the critic capture behind an existing condition is a legitimate
   deviation.
5. **The harness extraction breaks a landed proof.** `benchmarkTaskBinding.test.ts` is a verified,
   mutation-audited deliverable. Extraction is convenience; declining it costs ~200 duplicated lines
   and risks nothing. When in doubt, duplicate.
6. **Regenerating the row to make it look better** — the failure mode the claims block names
   directly (`benchmarkClaims.ts:14`). If a verdict surprises you, that is the measurement. Do not
   touch `benchmarkTasks.ts`: editing it changes `AGENT_BENCHMARK_SUITE_DIGEST_V1` and invalidates
   every future row.
7. **Bundle: `agent-learn-lazy/` may be theatre.** §1E/§3.6. Measure both placements; the deviation
   is pre-authorised and a fence raise never is.
8. **Advisory drift.** The next round will want the critic to gate something. It is one `if` away
   and an ADR away. Leave the §2.2 argument in the module header so the next reader finds the reason
   before they find the `if`.
9. **`automation:check` / `docs:check` surprises.** A new UI surface or `docs/benchmarks/` file may
   pull a manifest regeneration: `npm run automation:manifest && npm run automation:agent-kit` —
   **never hand-edit** `docs/generated/*` or `automation-agent-kit/*` (north-star §7).

## 9. Report

Return: the diff summary per file; the eight mutation results with the quoted failing assertion text
(and for M3 the negative-control result, for M5 an explicit statement if nothing went red); the
measured bundle numbers before and after, per budget, plus the `agent-learn-lazy/` figure and which
placement you chose; the **real** scoreboard distribution with the reason each `unverifiable` task
is unverifiable; the marker-string count you measured in `REGION_MEMBERSHIP` against north-star
§3.4's claim of 19; whether `agentColorDifference`'s Sharma test vectors are actually present and
where; the full gate sweep with exact test-file/test counts and the lint warning count; every
deviation you recorded as a blockquote in this file; every non-claim from §7 restated in your own
words; and the exact `PLAN.md` paragraph the orchestrator should apply, using the
`## Agent-experience AX30 — <title> (<date>) <emoji>` heading form. Do not claim any suite is green
that you did not run, and never run `test:e2e:agent-run:live`.
