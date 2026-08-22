# FA7A — Task-success benchmark, stage A (the pure suite)

**Written 2026-08-21 by the planning session (Claude), for implementation by Codex.**
Scoped from a verified multi-agent audit of the agentic subsystem; every `file:line` below was read
by a scoping agent, not inferred.

## Binding lane rules (these override anything below them)

1. **READ FIRST**: `AGENTS.md`, then `docs/agents/spec-authoring.md`, then the sections of `PLAN.md`
   this spec cites. `AGENTS.md` is the contract; where this spec and `AGENTS.md` disagree,
   `AGENTS.md` wins and you stop and say so in your report.
2. **Do NOT edit `PLAN.md`.** The orchestrator writes every `PLAN.md` entry after verifying
   (`docs/agents/spec-authoring.md` §3: lanes editing `PLAN.md` is the one reliable source of merge
   conflicts). Instead, put the exact paragraph you would have written into your final report and
   the orchestrator will apply it. This overrides any "update PLAN.md" instruction in the scoping
   text reproduced below.
3. **Do not touch any file outside the File ownership list.** Lanes run concurrently in separate
   worktrees; an edit outside your list is what makes the merge fail.
4. **Spec-then-falsify.** Every factual claim below is a hypothesis, not a fact. The scoping agent
   read the code carefully but did not write it. If a claim dies on contact, record the deviation
   **in this spec file** as a dated blockquote —
   `> **DEVIATION (implementation, 2026-08-21): …**` — saying what was assumed, what is actually
   true with `file:line`, and what you built instead. Do not silently build the specced design
   anyway, and do not silently substitute your own.
5. **Never weaken a fail-closed test to make it pass.** Tests asserting `provider-unavailable`,
   consent, budget, witness, or quarantine behavior are the safety contract. If one blocks you, the
   fix is in your change — or you stop and flag it.
6. **Never delete an `eslint-disable` comment** to make a run clean; several carry hand-written
   justifications.
7. **Regenerate, don't hand-edit** `docs/generated/*` and `automation-agent-kit/*`. This lane should
   need neither; if you think it does, stop and flag it.
8. If you finish and a gate is red for a reason you did not cause, say so with the output rather
   than fixing it silently — a pre-existing red is information the orchestrator needs.

## Why this lane exists

The agentic stack's single weakest point is not a missing feature — it is that **nobody measures
whether the agent's edits are any good**, and the project says so in its own documents.
`.codex/north-star-frontier-agency-plan.md` M7 opens: *"The project has never measured whether the
agent's edits are good; at M5's authority that gap becomes the risk."*
`.codex/imp57-on-device-cognition-and-autonomy.md` says the same in its non-claim: *"whether it
produces better plans than the lexicon matcher is unmeasured, and no task-success benchmark exists
for either."*

A verification agent confirmed by exhaustive absence-check that **none of M7 exists**: no
`src/lib/automation/benchmark/`, no `docs/benchmarks/`, no `playwright.benchmark.config.ts`, no
`tests/e2e/agent-run-drive.ts`, no `benchmark:agent-tasks` script, no ADR 0049.

Meanwhile the evidence that *does* exist measures protocol compliance, not quality: the evidence
ladder permanently excludes `human-visual-quality` and `provider-quality`, and the only real-model
evidence is three billed single-mutation scenarios whose output `playwright.agent-live.config.ts`
discards (`preserveOutput: 'never'`).

This lane builds **stage A only** — the pure, provider-free, browser-free half. It is the
dependency-free prerequisite for every later stage, and the scoping agent found it is *smaller than
the plan implies* because the predicate math already exists as a shipped closed grammar.

## Goal

Land stage A of Frontier M7 as described in `.codex/north-star-frontier-agency-plan.md` §M7 —
seeded in-memory fixtures, a task suite, predicates built from the repo's own existing metric math,
and a versioned scoreboard schema — all pure modules under `src/lib/automation/benchmark/`, fully
unit-tested, importable by nothing that ships.

**The deliverable is an honest measuring instrument, not a good score.** There is no score in this
lane at all.

**Escape hatch (binding):** this goal is stated as an intent, not a contract. If the graph honestly
does not allow it, get as close as it does allow and **report the number you actually reach** and
why. A goal stated as unconditional invites silent budget-tuning, which is worse than a shortfall.

## Constraints

1. **Provider-free, network-free, browser-free.** Stage A imports no transport, mints no
   authority, and issues no request. Stages B/D own the harness and the billed lanes.
2. **Never reshape a task until the baseline passes.** The plan names this as *the* anti-pattern:
   *"the lexicon planner will fail many multi-step tasks; the honest failure record IS the
   deliverable."* If a task is unreachable by the deterministic planner, that is a result to record,
   not a task to soften.
3. **The mutation ceiling is 4, not 8.** The plan text says ≤8; the scoping agent found
   `AGENT_RUN_DEFAULT_BUDGET_V1.maxMutations = 4`, and a task above 4 could never complete at stage
   B — it would be recorded as an *agent* failure when it is a *suite-design* error. Pin
   `AGENT_BENCHMARK_MAX_PLANNED_MUTATIONS_V1 === AGENT_RUN_DEFAULT_BUDGET_V1.maxMutations`.
4. **Creating the directory turns a default-gate test red until `AGENTS.md` is edited in the same
   commit.** `scripts/check-docs.test.ts` compares the real `AGENTS.md` directory tree to the real
   `src/` tree. Edit the `AGENTS.md` tree fence **first**.
5. **No score assertions anywhere.** Committed scoreboard files must parse and must sync their task
   ids with the suite; no test may assert a pass rate. A benchmark whose tests demand a number is a
   benchmark that will be tuned until it reports one.
6. **Must not reach the entry or boot chunk.** Pin the directory into the bundle gate's forbidden
   entry prefixes, in the order the scoping text gives (the pin is dead — and red — until a
   non-test `.ts` exists there).
7. **No ADR in this lane.** ADR 0049 is stage E's deliverable and is voluntary; burning the number
   now pre-commits the claim boundary before there is anything to bound.
8. **Determinism.** No `Date.now()`, no `Math.random()`, no `new Date()` in fixtures or tasks —
   a benchmark that drifts between runs measures the clock.
## Ground truth (verified by the scoping agent — treat as hypothesis, per rule 4)

## 1. The directory does not exist yet
`ls src/lib/automation/` → `agent core guards.lint.test.ts guards.test.ts guards.ts procedure project provider recipe spatial studio`. No `benchmark/`. `docs/benchmarks/` does not exist. `.codex/fa7-task-success-benchmark.md` does not exist (only `fa1-browser-provider-transport.md`).

## 2. `inspectAgentImageV1` — the metric groups the plan names
`src/lib/automation/agent/agentImageInspection.ts`
- `:9` `export const AGENT_IMAGE_INSPECTION_V1 = 'agent-image-inspection-v1';`
- `:10` `export const AGENT_IMAGE_INSPECTION_MAX_SAMPLES = 65_536;`
- `:14-32` `export type AgentImageInspectionMetric = 'luminance-percentiles' | 'channel-means' | 'clipping' | 'contrast' | 'noise' | 'edge-sharpness' | 'alpha-coverage' | 'luminance-histogram' | 'zone-stats' | 'white-balance' | 'saturation' | 'selection-coverage'`
- `:35-38` `export interface AgentSelectionCoverageInputV1 { readonly coverageOfBoundsBp: number; readonly coverageOfDocumentBp: number; }`
- `:40-44` `export interface AgentImageInspectionPixels { readonly width: number; readonly height: number; readonly data: Uint8Array; }`
- `:53-60` `AgentImageInspectionV1 { version; scope; sampleCount; metrics: Readonly<Record<string, unknown>>; digest }`
- `:472` `export async function inspectAgentImageV1(input: unknown, pixelsInput: unknown, coverage?: AgentSelectionCoverageInputV1 | null): Promise<AgentImageInspectionV1 | null>`
- `:482` `captureAgentImageInspectionV1`, `:500` `captureAgentRectInspectionV2` — both need a live `isCurrent`/`readPixels` capture host; **stage A uses `inspectAgentImageV1` directly, not the capture seams.**
- `:205-215` `validPixels` requires `data instanceof Uint8Array`. **A `Uint8ClampedArray` is rejected** (`:209`), and `required = w*h*4` must be `<= data.byteLength` (`:213`).
- Every metric value is a bp integer 0..10 000 (`bp()` at `:217-219`). Exact field names, from `:426-465`: `luminance-percentiles{p01,p50,p99}`, `channel-means{red,green,blue}`, `clipping{shadows,highlights}`, `contrast{p01ToP99}`, `noise{localResidual}`, `edge-sharpness{adjacentRgbDelta}`, `alpha-coverage{meanOpacity,nonTransparent}`, `zone-stats{shadowsMean,midtonesMean,highlightsMean,...ClippedLo/Hi}`, `white-balance{redGreen,blueGreen}`, `saturation{meanChroma,p95Chroma,gamutClipped}`, `selection-coverage{coverageOfBounds,coverageOfDocument}`.

## 3. CIEDE2000 — the plan's warning is CORRECT
`ls src/lib/color` → **does not exist** (there is `src/lib/color.ts`, a different file). CIEDE2000 is in `src/lib/automation/agent/agentColorDifference.ts`:
- `:17` `export interface CieLab { readonly l: number; readonly a: number; readonly b: number; }`
- `:42` `export function srgb8ToLab(r: number, g: number, b: number): CieLab`
- `:58` `export function deltaE2000Lab(reference: CieLab, sample: CieLab): number`
- `:123` `export function deltaE2000Srgb8(r1,g1,b1,r2,g2,b2): number`
Validated against Sharma/Wu/Dalal test vectors in `agentColorDifference.test.ts` (`:1-15` doc comment).

## 4. THE BIG REUSE FINDING — the predicate DSL already exists
`src/lib/automation/agent/agentOutcomeAssertion.ts` already ships the exact "metric + comparator + bp range" grammar the benchmark needs (ADR 0026/0031):
- `:71-99` `export const AGENT_OUTCOME_METRICS` — 22 closed metric ids, each mapping to `{source:'inspection', group, field}` or `{source:'diff', field}`. Includes `'diff-mean-delta-e'` (bp of ΔE00=100).
- `:100` `AgentOutcomeMetricV1`, `:101` `AGENT_OUTCOME_METRIC_IDS`
- `:103` `AGENT_OUTCOME_COMPARATORS = ['increase','decrease','within','unchanged']`
- `:106-116` `AgentOutcomeAssertionV1 { metric; comparator; rangeBp: readonly [number,number] }`, `AgentOutcomeExpectationV1 { version; scope:'whole-image'; assertions }`
- `:248` `parseAgentOutcomeExpectationV1`, `:307` `canonicalAgentOutcomeExpectationV1`, `:321` `fingerprintAgentOutcomeExpectationV1`, `:430` `outcomeExpectationInspectionGroupsV1`
- `:399` `export function evaluateAgentOutcomeExpectationV1(beforeInspection, afterInspection, diffResult, expectation): AgentOutcomeEvaluationV1` with verdict `'pass'|'fail'|'unverifiable'` (`:139`) and documented comparator semantics at `:382-397`.
**Stage A must NOT invent a parallel image-predicate DSL. Its image predicates ARE `AgentOutcomeExpectationV1` values.**

## 5. The ΔE path is also already pure and in-memory
`src/lib/automation/agent/agentCheckpointDiff.ts`
- `:13-16` `export type AgentCheckpointDeltaESamplerV1 = (r1,g1,b1,r2,g2,b2) => number`
- `:32-44` `AgentCheckpointDiffCaptureV1 { document: object; documentId; revision; previewDigest; samplerVersion; scope; documentWidth; documentHeight; pixels: AgentImageInspectionPixels }`
- `:86-93` `class AgentCheckpointDiffBaselineStoreV1 { constructor(deltaE: AgentCheckpointDeltaESamplerV1 | null = null) }`
- `:134` `diff(input): AgentCheckpointDiffResultV1 | null` — computes `changed-pixel-coverage`, `mean-absolute-rgba-delta`, `max-absolute-rgba-delta`, and (with a sampler) `mean-delta-e`/`p95-delta-e` in bp of ΔE00=100 (`:145-172`).
- `validCapture` (`:150-165` region): `scope==='document'`, `rect===undefined`, `previewDigest` must match `/^[a-f0-9]{64}$/`, `count <= AGENT_IMAGE_INSPECTION_MAX_SAMPLES`, `data.byteLength === count*4`.
`AgentCheckpointDiffResultV1` is declared at `src/lib/automation/agent/agentObservationContractV2.ts:17`.

## 6. Selection-coverage bp metrics — and the layering trap
`AgentSelectionCoverageInputV1` is **host-supplied**, never derived from pixels (`agentImageInspection.ts:29-38`, and `:461-465` fails the metric closed without it). The producer is `src/ui/canvas/agentSelectionCoverageCompute.ts:29 readAgentSelectionCoverageV1` / `:45 computeAgentSelectionCoverageV1` — **in `src/ui/`**. `eslint.config.js:92-112` forbids `src/lib/**` from importing `@/ui/**` (`group: ['@/ui','@/ui/*','@/ui/**','@/app',...]`). So the benchmark can only *accept* coverage as an input; it can never compute it.

## 7. Document-graph structure assertions
`src/lib/automation/agent/agentDocumentGraph.ts`
- `:12` `AGENT_DOCUMENT_GRAPH_V1 = 'agent-document-graph-v1'`, `:13` `MAX_AGENT_DOCUMENT_GRAPH_LAYERS = 256`, `:27` `AGENT_LAYER_BLEND_MODE_IDS`
- `:44-73` `AgentDocumentGraphLayerV1 { handle; parentHandle; type; visible; locked; opacityBps; blendMode; hasMask; maskEnabled; clipToBelow; adjustmentScope; effectTypes: readonly string[]; effectParams?; styleTypes; transform }`
- `:76-83` `AgentDocumentGraphV1 { version; document{width,height,revision}; activeHandle; layers; graphDigest }`
- `:544` `export function parseAgentDocumentGraphV1(source: unknown): AgentDocumentGraphV1 | null` ← the stage-A entry point (pure, no `Document`).
- `:395` `buildAgentDocumentGraphV1(document)` needs a real `Document` — stage B's path, not stage A's.

## 8. The deterministic lexicon planner — its actual vocabulary
`src/lib/automation/agent/agentLocalPlannerLexicon.ts`
- `:228-401` `AGENT_LOCAL_PLANNER_INTENTS_V1` — 15 intents. Each carries a `terms` list and a **pinned `exampleGoal`**:
  - `adjust-exposure` terms `['exposure','stops']` — `'Add an exposure adjustment to the whole image with exposure 0.5.'`
  - `adjust-brightness-contrast` `['brightness','contrast','brighten','brighter','darken','darker']` — `'Add a brightness contrast adjustment to the whole image with brightness 0.2 and contrast 0.1.'`
  - `adjust-vibrance` `['vibrance','saturate','saturation','desaturate','vivid']` — `'Add a vibrance adjustment to the whole image with vibrance 0.3.'`
  - `adjust-color-temperature` `['temperature','warm','warmer','warmth','cool','cooler','tint']` — `'Add a color temperature adjustment to the whole image with temperature 0.2.'`
  - `adjust-sharpen` `['sharpen','sharpness','unsharp']` — `'Add a sharpen adjustment to the whole image with std dev 0.9.'`
  - `adjust-vignette` — `'Add a vignette effect to the whole image with amount -0.3, midpoint 0.5, roundness 0.5, and feather 0.6.'`
  - `adjust-clarity` — `'Add a clarity effect to the whole image with amount 0.3 and radius 40.'`
  - `adjust-posterize` — `'Add a posterize effect to the whole image with levels 4.'`
  - `adjust-solarize` — `'Add a solarize effect to the whole image with threshold 0.5.'`
  - `adjust-invert` — `'Apply an invert filter to the whole image.'`
  - `adjust-sepia` — `'Add a sepia effect to the whole image with amount 0.8.'`
  - `layer-opacity` — `'Set the active layer opacity to 60%.'`
  - `layer-visibility-hide` — `'Hide the active layer.'` · `layer-visibility-show` — `'Show the active layer.'`
  - `layer-blend-mode` `['blend']` — `'Set the active layer blend mode to multiply.'`
- `:416-423` `AGENT_LOCAL_PLANNER_UNSAFE_TERMS_V1` — whole-word veto list including `delete remove erase clear crop export save select selection mask region resize scale rotate flip transform text undo blur denoise noise merge flatten`.
- `:441-583` `AGENT_LOCAL_PLANNER_COMPOSITE_RECIPES_V1` — 5 closed recipes, step counts **2 / 4 / 3 / 2 / 2**:
  - `warm-vintage` triggers `['warm','vintage','look']`, goal `'Give this a warm vintage look.'` (2 steps: color-temperature, vignette)
  - `isolate-and-adjust-background` `['select','background','mask','vignette']`, `'Select the background, mask it, and add a vignette.'` (4 steps; touches selection + layer mask)
  - `punchy-contrast` `['punchy','contrast','look']`, `'Give this a punchy contrast look.'` (3 steps)
  - `black-white-toned` `['black','white','tone']`, `'Convert this portrait to black-and-white with a tone adjustment.'` (2 steps)
  - `portrait-warm-soft` `['portrait','warm','soften']`, `'Give this portrait a warm, soften treatment.'` (2 steps)
- `:642` `matchAgentLocalPlannerCompositeGoalV1`, `:665` `matchAgentLocalPlannerGoalV1` → `'matched'|'ambiguous'|'unmatched'|'unsafe-shape'`, `:920` `buildAgentLocalPlannerProposalV1(intent, goalText, context)`, `:954` `AGENT_LOCAL_PLANNER_SYNTHESIS_MAX_CLAUSES_V1 = 7`, `:970-971` the closed clause-boundary regex (splits on `. ! ? ,` unless between two digits, and on whole-word `and`/`then`), `:980` `segmentAgentLocalPlannerGoalClausesV1`, `:1032` `synthesizeAgentLocalPlannerGoalV1`, `:1115` `partitionAgentLocalPlannerGoalClausesV1`.
- `src/lib/automation/agent/agentLocalPlanner.ts:91` `AGENT_LOCAL_PLANNER_VERSION = 'agent-local-planner-v1'` (this is the receipt model id the scoreboard is keyed by), `:151-164` `AGENT_LOCAL_PLANNER_REFUSAL_CODES` (12 codes: `goal-ambiguous`, `goal-unmatched`, `goal-unsafe-for-local-planner`, `goal-negated-constraint`, `goal-clause-ambiguous`, `goal-too-many-steps`, `plan-declined`, `plan-approval-missing`, `observation-unavailable`, `capability-unavailable`, `budget-exhausted`, `no-safe-action`), `:879-955` `planLocalTurn` ordering: composite → negated-composite refusal → single-intent → synthesis → partition.

## 9. `locallyBindsNumericValue` — the plan's warning is CORRECT
`src/lib/automation/agent/agentExecutionPolicy.ts:735 function locallyBindsNumericValue(...)` — **not exported**. The exported entry point is `:1336 export function classifyAgentExecutionCall(value: unknown, options: AgentExecutionPolicyOptions): AgentExecutionPolicyResult`. `agentLocalPlannerLexicon.test.ts:120-140` already demonstrates the exact idiom (build proposal → `classifyAgentExecutionCall` → expect `{ code: 'allowed_adjustment'|'allowed_effect'|'allowed_reversible_recipe', disposition: 'reversible-recipe-auto-executable' }`).

## 10. THE MUTATION BOUND IS 4, NOT 8 — the plan's "≤8" is the wrong ceiling
- `src/lib/automation/agent/agentRunLimits.ts:18` `export const MAX_AGENT_MUTATIONS = 8;` ← the **ledger/wire** ceiling.
- `src/lib/automation/agent/agentRunProtocol.ts:123-127` `AGENT_RUN_DEFAULT_BUDGET_V1 = { maxTurns: 20, maxMutations: 4, maxVisualObservations: 12 }`.
- `agentAuthorityProfile.ts:45` `'interactive-s': { surface:'agent-run', maxTurns:20, maxMutations:4, ... }`; `agentExecutionPolicy.ts:54` `AGENT_RUN_EXECUTION_PROFILE_V1 = AGENT_AUTHORITY_PROFILES['interactive-s']`.
- `agentRunBudget.ts:27` `AGENT_RUN_OPERATIONAL_BUDGET` = that same 4.
A task planning 5–8 mutations is unexecutable at stage B under the shipped budget. All five composite recipes are ≤4 steps, so the closed vocabulary fits.

## 11. Bundle: how the module stays out of entry/boot
- `vite.config.ts:203-262+` `MANUAL_CHUNK_SOURCE_PINS` — no benchmark pin needed; the module is simply never imported by any entry-reachable module, so Rollup never sees it.
- `scripts/check-bundle-budget.ts:233-297` `ENTRY_FORBIDDEN_SOURCE_PREFIXES` (open list; only `.length > 0` is asserted at `check-bundle-budget.test.ts:448`).
- `:305-340` `BOOT_FORBIDDEN_SOURCE_PREFIXES` — **exact-pinned** by `scripts/check-bundle-budget.test.ts:451-473` with `toEqual([...17 literals])`. Adding to this array forces editing that pinned test.
- `:348` `check-bundle-budget.test.ts` "evaluates the entry-forbidden list against preloaded chunks too" → **the entry list is already checked against the boot set**, so an entry-list prefix gives boot-level coverage without touching the pinned array.
- `:371-388 sourceFilesUnder` excludes `*.test.*`/`*.spec.*`; `:390-409 evaluateSourcePathPinExistence` requires a prefix pin to match ≥1 non-test source file, so a `benchmark/` prefix is only legal once real `.ts` modules exist there.
- `AGENTS.md:421-427` documents the entry-chunk rule in prose and names `{provider,procedure,project}` + recipe modules + `src/ui/panels/**`; adding a new prefix does not falsify that prose.

## 12. THE DEFAULT-GATE TRAP — creating the directory reddens a test on arrival
`scripts/check-docs.ts:13-14` `SOURCE_DIRECTORY_DOCUMENTATION_DEPTH = 2`, `DEEP_SOURCE_DIRECTORY_PARENTS = ['src/lib/automation']`; `:31-37 sourceDirectoryNeedsDocumentation` returns true for any directory whose parent is `src/lib/automation`. `scripts/check-docs.test.ts:24-31` — **in the default `vitest run` gate** — reads the real `AGENTS.md` and walks the real `src/` tree and asserts `{ missingFromDocumentation: [], staleInDocumentation: [] }`. Creating `src/lib/automation/benchmark/` without an AGENTS.md line fails this test and `npm run docs:check` both.
AGENTS.md's tree lines are byte-exact: 6 spaces, name+`/`, padding so `#` sits at 0-indexed column 22 (verified with `od -c` on `AGENTS.md:111-112`). The children are alphabetical: `agent/ core/ procedure/ project/ provider/ recipe/ spatial/ studio/`.

## 13. Other gates that will see the new files
- `vitest.config.ts` `include: ['src/**/*.test.ts', ...]` → new tests run automatically.
- `vitest.config.ts` coverage thresholds: `'{src/lib/**,src/state/**,src/model/**,src/engine/ops/{registry,presets}.ts}': { statements: 78, branches: 85, functions: 80, lines: 78 }`. New `src/lib/**` code enters this denominator and must be genuinely covered.
- `eslint.config.js:139-160` bans locally-declared record guards named `isRecord/isPlainRecord/isExactDataRecord/isPlainObject/isPlainRecordContainer/ownRecord` anywhere in `src/**` and `scripts/**`; `src/lib/automation/guards.ts:37 isPlainRecord` / `:52 isExactDataRecord` and `src/lib/guards.ts isRecord` are the only sources. `guards.lint.test.ts` proves the rule fires.
- `eslint.config.js:116-120` `no-console: 'error'` for `src/**` non-test.
- `eslint.config.js:59` `quotes: ['error','single',{avoidEscape:true, allowTemplateLiterals:true}]`.
- `src/lib/automation/core/index.ts` re-exports `readExactDataRecord`, `denseList`, `readDenseDataArray`, `canonicalStableJson`, `digestCanonicalJson`, `sha256Bytes`, `sha256Text`, `AUTOMATION_CORE_BUDGETS` (`core/budgets.ts`: `parser: {maxDepth:32,maxNodes:1024,maxStringCodeUnits:65536,maxUtf8Bytes:65536}`).
- Existing seeded PRNG: `src/lib/patchMatch.ts:50 export function mulberry32(seed: number): () => number` (5 test files re-declare it privately).
- Honesty-language precedent: `scripts/agent-run-evidence-ladder.ts:24-25` `RUNGS = ['R1','R2','R3','R4','R5']`, `EXCLUSIONS = ['model-quality','cost','deployment','live-provider','visual-quality']`; the prose form is `docs/CAPABILITY_MATRIX.md:80`.
- Precedent for "committed evidence + pure scorer + vitest test": `tests/e2e/agent-run-live-score.ts` + `tests/e2e/agent-run-live-score.test.ts` (the latter is explicitly listed in `vitest.config.ts` include).

## Suggested design

*Labeled **suggested**. Deviate with justification, recorded in this file per rule 4.*

Implement in this order. Every file below is new unless marked EDIT.

---
### Step 0 (FIRST, or the suite reddens on arrival) — EDIT `AGENTS.md`
In the `## Directory layout` fence, insert between the `agent/` line (`:111`) and the `core/` line (`:112`), byte-aligned identically (6 spaces, name, padding so `#` is at 0-indexed column 22):

```
      benchmark/      # provider-free task-success fixtures, tasks, predicates, scoreboard schema
```

Verify with `npx vitest run scripts/check-docs.test.ts` and `npm run docs:check`.

> **DEVIATION (implementation, 2026-08-21):** Step 0 assumed the AGENTS.md line could be
> verified before the benchmark directory existed. The gate is bidirectional: after the line was
> added, `assertSourceDirectoryLayout` reported `src/lib/automation/benchmark` as a documented
> directory that no longer exists (`scripts/check-docs.ts:137-151`), and the focused Vitest suite
> failed before collecting tests. The implementation still updates AGENTS.md first, as required,
> but verifies the documentation contract after Step 1 creates the first production module.

---
### Step 1 — `src/lib/automation/benchmark/benchmarkFixtures.ts`
Deterministic in-memory RGBA8 fixtures. **No `Date.now`, no `Math.random`, no `crypto.getRandomValues`.** Determinism comes from a seeded integer PRNG plus pure closed-form functions of `(x, y)`.

Exports:
```ts
export const AGENT_BENCHMARK_FIXTURE_V1 = 'agent-benchmark-fixture-v1';
export const AGENT_BENCHMARK_FIXTURE_MAX_WIDTH = 128;
export const AGENT_BENCHMARK_FIXTURE_MAX_HEIGHT = 96;

export type AgentBenchmarkFixtureIdV1 =
  | 'flat-mid-gray' | 'linear-luma-ramp' | 'two-tone-split' | 'checker-8'
  | 'warm-cast-ramp' | 'cool-cast-ramp' | 'low-contrast-midtones'
  | 'clipped-highlights' | 'seeded-luma-noise' | 'center-alpha-hole'
  | 'primary-blocks' | 'radial-falloff';

export interface AgentBenchmarkFixtureSpecV1 {
  readonly id: AgentBenchmarkFixtureIdV1;
  readonly width: number;   // <= 128
  readonly height: number;  // <= 96
  readonly seed: number;    // uint32; unused by closed-form fixtures, pinned anyway
}

export const AGENT_BENCHMARK_FIXTURES_V1: readonly AgentBenchmarkFixtureSpecV1[];
export function renderAgentBenchmarkFixtureV1(spec: AgentBenchmarkFixtureSpecV1): AgentImageInspectionPixels;
export function agentBenchmarkFixtureById(id: AgentBenchmarkFixtureIdV1): AgentBenchmarkFixtureSpecV1;
```
Implementation rules:
- Return `{ width, height, data: new Uint8Array(width*height*4) }`. **`Uint8Array`, never `Uint8ClampedArray`** — `agentImageInspection.ts:209` rejects the latter.
- Import the PRNG: `import { mulberry32 } from '@/lib/patchMatch';` — do **not** declare a sixth private copy. (If the implementer judges the `patchMatch` import too heavy a coupling, the fallback is a local `benchmarkRandom(seed)` with a comment naming `patchMatch.ts:50` as the sibling; do not name it `mulberry32` in that case.)
- Only `seeded-luma-noise` consumes the PRNG; the other eleven are closed-form in `(x, y)` and therefore trivially reproducible.
- Recommended fixture content (all fully opaque `a=255` unless stated): `flat-mid-gray` uniform 128; `linear-luma-ramp` gray = `16 + Math.round((x/(w-1))*224)`; `two-tone-split` gray 40 left half / 215 right half; `checker-8` 8-px checker of 24 and 232; `warm-cast-ramp` = ramp with `r = min(255, v+28)`, `b = max(0, v-28)`; `cool-cast-ramp` the mirror; `low-contrast-midtones` gray = `96 + ((x+y) % 65)`; `clipped-highlights` ramp with the top-right 30% of pixels forced to 255; `seeded-luma-noise` `128 + Math.round((rng()-0.5)*72)` clamped; `center-alpha-hole` mid-gray with a centered w/2×h/2 rect at `a=0`; `primary-blocks` three vertical bands of pure (255,0,0)/(0,255,0)/(0,0,255); `radial-falloff` `v = round(235 - 180 * min(1, dist/maxDist))`.
- Add `export async function agentBenchmarkFixtureDigestV1(pixels): Promise<string>` = `sha256Bytes(pixels.data)` from `@/lib/automation/core` — used as the `previewDigest` the checkpoint-diff store requires (`/^[a-f0-9]{64}$/`).

### Step 2 — `src/lib/automation/benchmark/benchmarkPredicates.ts`
**Do not build a new metric DSL.** The image half is `AgentOutcomeExpectationV1`.

```ts
export const AGENT_BENCHMARK_PREDICATE_V1 = 'agent-benchmark-predicate-v1';

export type AgentBenchmarkPredicateV1 =
  | Readonly<{ kind: 'image-outcome'; expectation: AgentOutcomeExpectationV1 }>
  | Readonly<{ kind: 'graph-layer-property'; layerIndex: number;
               property: 'opacityBps' | 'visible' | 'blendMode';
               equals: number | boolean | BlendMode }>
  | Readonly<{ kind: 'graph-effect-sequence'; layerIndex: number; operations: readonly string[] }>
  | Readonly<{ kind: 'graph-layer-count'; equals: number }>
  | Readonly<{ kind: 'selection-coverage'; field: 'coverageOfBounds' | 'coverageOfDocument';
               rangeBp: readonly [number, number] }>
  | Readonly<{ kind: 'planner-refusal'; code: AgentLocalPlannerRefusalCodeV1 }>;

export interface AgentBenchmarkEvidenceV1 {
  readonly beforeInspection: AgentImageInspectionV1 | null;
  readonly afterInspection: AgentImageInspectionV1 | null;
  readonly diff: AgentCheckpointDiffResultV1 | null;
  readonly graph: AgentDocumentGraphV1 | null;
  readonly coverage: AgentSelectionCoverageInputV1 | null;
  readonly refusalCode: AgentLocalPlannerRefusalCodeV1 | null;
  readonly observedMutations: number;
}

export type AgentBenchmarkPredicateCodeV1 =
  | 'predicate-pass' | 'predicate-fail' | 'predicate-unverifiable'
  | 'evidence-missing' | 'predicate-malformed';

export interface AgentBenchmarkPredicateResultV1 {
  readonly verdict: AgentOutcomeVerdictV1;       // 'pass' | 'fail' | 'unverifiable'
  readonly code: AgentBenchmarkPredicateCodeV1;
}

export function evaluateAgentBenchmarkPredicateV1(
  predicate: AgentBenchmarkPredicateV1,
  evidence: AgentBenchmarkEvidenceV1,
): AgentBenchmarkPredicateResultV1;

/** Builds a real AgentCheckpointDiffResultV1 from two in-memory fixtures. */
export async function diffAgentBenchmarkFixturesV1(
  before: AgentImageInspectionPixels,
  after: AgentImageInspectionPixels,
): Promise<AgentCheckpointDiffResultV1 | null>;
```
Rules:
- `'image-outcome'` delegates verbatim to `evaluateAgentOutcomeExpectationV1(before, after, diff, expectation)` and maps its verdict/`copyCode`. It must **not** re-implement comparator arithmetic.
- Every expectation is constructed through `parseAgentOutcomeExpectationV1(JSON.stringify(...))` at module init (or asserted parseable by test) so a malformed literal cannot ship.
- `diffAgentBenchmarkFixturesV1` uses `new AgentCheckpointDiffBaselineStoreV1(deltaE2000Srgb8)`, a `const documentKey = Object.freeze(Object.create(null))` as the `document` object identity, `documentId: 'benchmark-fixture'`, `revision: 1` then `2`, `previewDigest` from `agentBenchmarkFixtureDigestV1`, `samplerVersion: AGENT_CHECKPOINT_DIFF_SAMPLER_V1`, `scope: 'document'`, `rect` **omitted** (validCapture requires `rect === undefined`).
- `'graph-*'` predicates operate on the output of `parseAgentDocumentGraphV1` only. `'graph-effect-sequence'` asserts `graph.layers[layerIndex].effectTypes` **equals the given ordered array**, not a superset — a silently reordered plan must fail.
- `'selection-coverage'` reads `evidence.coverage`; **`null` coverage yields `'unverifiable'`, never `'pass'`** (mirrors `agentImageInspection.ts:461-465` failing that metric closed).
- Missing evidence for any kind → `{ verdict: 'unverifiable', code: 'evidence-missing' }`. Never `'pass'`.
- Do **not** import anything from `@/ui/**` or `@/app/**` (eslint layering rule).

### Step 3 — `src/lib/automation/benchmark/benchmarkTasks.ts`
```ts
export const AGENT_BENCHMARK_SUITE_V1 = 'agent-benchmark-suite-v1';
/** The shipped Agent Run budget (AGENT_RUN_DEFAULT_BUDGET_V1.maxMutations), not the ledger ceiling. */
export const AGENT_BENCHMARK_MAX_PLANNED_MUTATIONS_V1 = 4;
/** MAX_AGENT_MUTATIONS — recorded so an absent hard task is not read as an absent failure. */
export const AGENT_BENCHMARK_LEDGER_MUTATION_CEILING_V1 = 8;

export type AgentBenchmarkTaskFamilyV1 =
  | 'tone-direction' | 'color-balance' | 'local-contrast' | 'perceptual-change'
  | 'layer-property' | 'composite-recipe' | 'multi-clause-synthesis' | 'refusal-honesty';

export interface AgentBenchmarkTaskV1 {
  readonly id: string;                         // kebab, unique, stable forever
  readonly family: AgentBenchmarkTaskFamilyV1;
  readonly fixture: AgentBenchmarkFixtureIdV1;
  readonly goal: string;                       // every numeric parameter literally present
  readonly plannedMutations: number;           // 0..AGENT_BENCHMARK_MAX_PLANNED_MUTATIONS_V1
  readonly predicates: readonly AgentBenchmarkPredicateV1[];
  readonly requiresSelectionCoverage: boolean; // true => stage-B-gated evidence
}

export const AGENT_BENCHMARK_TASKS_V1: readonly AgentBenchmarkTaskV1[];
export const AGENT_BENCHMARK_TASK_IDS_V1: readonly string[]; // sorted, frozen
export function agentBenchmarkTaskById(id: string): AgentBenchmarkTaskV1 | null;
export async function agentBenchmarkSuiteDigestV1(): Promise<string>; // digestCanonicalJson over the canonical suite
```
**Generation rule (the load-bearing design decision): every goal is produced by substituting numeric literals into the pinned `exampleGoal` template of the intent/recipe it targets.** Do not invent free prose. This is what makes the goals provably in-vocabulary without re-deriving the extraction grammar, and it is exactly what the stage-A binding test falsifies.

Target ~28 tasks by expanding these 8 families across fixtures. The 12 concrete anchors (write these first, verbatim):

| # | id | family | fixture | goal (verbatim) | planned | predicate |
|---|---|---|---|---|---|---|
| 1 | `exposure-increase-ramp` | tone-direction | `linear-luma-ramp` | `Add an exposure adjustment to the whole image with exposure 0.75.` | 1 | image-outcome: `luminance-p50` `increase` `[50, 10000]` |
| 2 | `exposure-decrease-ramp` | tone-direction | `linear-luma-ramp` | `Add an exposure adjustment to the whole image with exposure -0.6.` | 1 | image-outcome: `luminance-p50` `decrease` `[50, 10000]` |
| 3 | `brightness-contrast-lift-lowcon` | tone-direction | `low-contrast-midtones` | `Add a brightness contrast adjustment to the whole image with brightness 0.2 and contrast 0.35.` | 1 | image-outcome: `contrast-p01-to-p99` `increase` `[25, 10000]` + `luminance-p50` `increase` `[10, 10000]` |
| 4 | `temperature-warm-cool-cast` | color-balance | `cool-cast-ramp` | `Add a color temperature adjustment to the whole image with temperature 0.35.` | 1 | image-outcome: `channel-mean-red` `increase` `[25, 10000]` + `channel-mean-blue` `decrease` `[25, 10000]` |
| 5 | `temperature-cool-warm-cast` | color-balance | `warm-cast-ramp` | `Add a color temperature adjustment to the whole image with temperature -0.35.` | 1 | image-outcome: `channel-mean-blue` `increase` `[25, 10000]` + `white-balance-red-green` `decrease` `[10, 10000]` |
| 6 | `sharpen-edges-checker` | local-contrast | `checker-8` | `Add a sharpen adjustment to the whole image with std dev 1.2.` | 1 | image-outcome: `edge-sharpness-adjacent-rgb-delta` `increase` `[10, 10000]` |
| 7 | `clarity-lift-noise` | local-contrast | `seeded-luma-noise` | `Add a clarity effect to the whole image with amount 0.45 and radius 40.` | 1 | image-outcome: `edge-sharpness-adjacent-rgb-delta` `increase` `[5, 10000]` |
| 8 | `sepia-perceptual-shift` | perceptual-change | `primary-blocks` | `Add a sepia effect to the whole image with amount 0.8.` | 1 | image-outcome: `diff-mean-delta-e` `within` `[300, 10000]` (≥3.0 ΔE00 mean) |
| 9 | `posterize-perceptual-floor` | perceptual-change | `linear-luma-ramp` | `Add a posterize effect to the whole image with levels 4.` | 1 | image-outcome: `diff-mean-delta-e` `within` `[100, 10000]` |
| 10 | `layer-opacity-thirty-five` | layer-property | `flat-mid-gray` | `Set the active layer opacity to 35%.` | 1 | graph-layer-property `{ layerIndex: 0, property: 'opacityBps', equals: 3500 }` |
| 11 | `layer-blend-multiply` | layer-property | `two-tone-split` | `Set the active layer blend mode to multiply.` | 1 | graph-layer-property `{ layerIndex: 0, property: 'blendMode', equals: 'multiply' }` |
| 12 | `composite-warm-vintage` | composite-recipe | `radial-falloff` | `Give this a warm vintage look.` | 2 | graph-effect-sequence `{ layerIndex: 0, operations: ['color-temperature', 'vignette'] }` + image-outcome `channel-mean-red` `increase` `[10, 10000]` |

Two more that MUST be present (they are the honest-failure half of the suite):
- `synthesis-exposure-then-vibrance` (family `multi-clause-synthesis`, fixture `linear-luma-ramp`, plannedMutations 2): goal `Add an exposure adjustment to the whole image with exposure 0.4, then add a vibrance adjustment to the whole image with vibrance 0.35.` — the clause boundary regex splits on the comma and on whole-word `then`; the whole-goal matcher returns `ambiguous`, so `planLocalTurn` reaches synthesis. Predicate: `graph-effect-sequence { layerIndex: 0, operations: ['exposure', 'vibrance'] }`.
- `refusal-crop-is-unsafe` (family `refusal-honesty`, fixture `two-tone-split`, plannedMutations 0): goal `Crop the image to the top half.` — `crop` is in `AGENT_LOCAL_PLANNER_UNSAFE_TERMS_V1`. Predicate: `planner-refusal { code: 'goal-unsafe-for-local-planner' }`.

Fill to ~28 by varying the numeric literal per fixture inside families 1–7, adding `vignette`/`solarize`/`invert` single-intent rows, `punchy-contrast` and `black-white-toned` composites, `layer-visibility-hide`, and 2–3 more refusal rows (`Remove the background.` → `goal-unsafe-for-local-planner`; `Make it better.` → `goal-unmatched`). Include exactly **one** `requiresSelectionCoverage: true` task, keyed to `isolate-and-adjust-background` (`Select the background, mask it, and add a vignette.`, plannedMutations 4), with a `selection-coverage` predicate on `coverageOfDocument` `[500, 9500]` — stage A feeds it synthetic coverage in the unit test; stage B supplies the real value.

> **DEVIATION (implementation, 2026-08-21):** The suggested task record omitted initial editor
> state, so the binding test had to invent visibility and color outside the digested suite. That is
> not executable ground truth: the production recipe samples the current foreground at threshold
> 24 (`src/lib/automation/agent/agentLocalPlannerLexicon.ts:470-482`). Every task now carries a
> frozen `initialState` (`benchmarkTasks.ts:37-61`), and the Show task declares its layer hidden
> instead of relying on an id-specific test branch.

> **DEVIATION (implementation, 2026-08-21):** The suggested isolation task treated final
> selection coverage as its only witness and used an unspecified foreground. The real recipe
> clears its selection before adding the vignette (`agentLocalPlannerLexicon.ts:488-499`), while
> the originally implemented black foreground selected zero pixels from the gray split fixture.
> The task now uses `checker-8` with foreground `#181818`, records coverage immediately after
> mutation 1, and also requires final `hasMask: true` plus the exact `['vignette']` effect sequence
> (`benchmarkTasks.ts:363-379`). Its binding test drives the production selector and proves 5,000
> bp coverage rather than substituting synthetic evidence for fixture grounding.

### Step 4 — `src/lib/automation/benchmark/benchmarkClaims.ts`
```ts
export const AGENT_TASK_SUCCESS_CLAIM_EXCLUSIONS_V1 = Object.freeze([
  'model-quality', 'cost', 'deployment', 'live-provider', 'visual-quality',
] as const);

export const AGENT_TASK_SUCCESS_CLAIMS_BLOCK_V1 = Object.freeze([
  'This scoreboard is a measurement, not a gate. It records what the named planner or model did on a closed set of procedurally generated tasks, and nothing else.',
  'It does not upgrade evidence. It is not an R1-R5 evidence-ladder rung, it grants no browser credit to any rung, and no row here establishes model-quality, cost, deployment, live-provider, or visual-quality claims.',
  'No pass threshold exists. A row is a data point, never a bar to clear, until these numbers have history across at least three committed revisions; no milestone may cite a row as an acceptance criterion before then.',
  'Failures are the deliverable. The deterministic lexicon planner is expected to fail multi-step tasks, a failing row is an honest record of what the agent did, and tasks are never reshaped to make a baseline pass.',
] as const);
```
The exclusion vocabulary is copied deliberately from `scripts/agent-run-evidence-ladder.ts:25`; add a comment saying so. Avoid apostrophes in these strings (eslint `quotes: single, avoidEscape`).

### Step 5 — `src/lib/automation/benchmark/benchmarkScoreboard.ts`
```ts
export const AGENT_TASK_SUCCESS_SCOREBOARD_V1 = 'agent-task-success-scoreboard-v1';
export const AGENT_TASK_SUCCESS_VERDICTS_V1 = Object.freeze(['pass','fail','refused','unverifiable','not-run'] as const);
export type AgentTaskSuccessVerdictV1 = typeof AGENT_TASK_SUCCESS_VERDICTS_V1[number];

export interface AgentTaskSuccessTaskResultV1 {
  readonly taskId: string;
  readonly verdict: AgentTaskSuccessVerdictV1;
  readonly plannedMutations: number;
  readonly observedMutations: number;
  readonly refusalCode: AgentLocalPlannerRefusalCodeV1 | null;
  readonly runsAgree: boolean | null;   // null for N=1 rows; never silently true
}

export interface AgentTaskSuccessRowV1 {
  readonly modelId: string;             // receipt model id, e.g. 'agent-local-planner-v1'
  readonly runsPerTask: number;         // 1 lexicon (after byte-identical determinism pretest), 3 provider
  readonly profile: 'interactive-s';
  readonly budget: Readonly<{ maxTurns: number; maxMutations: number; maxVisualObservations: number }>;
  readonly suiteDigest: string;         // sha256 hex of the canonical suite
  readonly results: readonly AgentTaskSuccessTaskResultV1[];
}

export interface AgentTaskSuccessScoreboardV1 {
  readonly version: typeof AGENT_TASK_SUCCESS_SCOREBOARD_V1;
  readonly suite: Readonly<{ taskCount: number; maxPlannedMutations: number; ledgerMutationCeiling: number }>;
  readonly claims: readonly string[];   // must equal AGENT_TASK_SUCCESS_CLAIMS_BLOCK_V1
  readonly exclusions: readonly string[];
  readonly rows: readonly AgentTaskSuccessRowV1[];
}

export function parseAgentTaskSuccessScoreboardV1(input: unknown): AgentTaskSuccessScoreboardV1 | null;
export function canonicalAgentTaskSuccessScoreboardV1(board: AgentTaskSuccessScoreboardV1): string;
```
Rules:
- Parse with `readExactDataRecord` / `readDenseDataArray` from `@/lib/automation/core`; **never** declare a local record guard (eslint bans it).
- Canonicalise with `canonicalStableJson(value, AUTOMATION_CORE_BUDGETS.parser)`; that string is what the committed JSON must equal, byte for byte, so diffs stay minimal.
- Fail closed: unknown verdict, unknown `taskId` not in `AGENT_BENCHMARK_TASK_IDS_V1`, `claims` not deep-equal to the constant, `plannedMutations > AGENT_BENCHMARK_MAX_PLANNED_MUTATIONS_V1`, or a duplicate `taskId` → `null`.
- **No timestamp field.** The git commit is the timestamp; a `generatedAt` would make every re-run a noisy diff.
- **Recommended answer to the open owner question:** one designated reference machine (the plan's "cleanest diffs" option), so the schema needs no environment key. Record that choice in the README; a per-environment key is additive later.

> **DEVIATION (implementation, 2026-08-21):** The suggested design asked the implementer to record
> the designated-reference-machine recommendation as a choice, but this spec's Open decisions
> section reserves that decision for the orchestrator. Stage A therefore keeps the intentionally
> simple schema with no environment key and documents the recommendation as pending owner
> confirmation; it does not manufacture an owner decision. A future optional environment field
> remains additive.

> **DEVIATION (implementation, 2026-08-21):** The suggested result grammar kept only one
> `verdict`, although the governing M7 program requires N=3 provider rows to commit per-run
> verdicts (`.codex/north-star-frontier-agency-plan.md:380-381`). The finalized V1 result adds
> `runVerdicts`; `verdict`, `observedMutations`, and `refusalCode` describe its primary first run,
> and N=3 `runsAgree` must equal the three retained verdicts (`benchmarkScoreboard.ts:36-43` and
> `:109-137`). Stage A has no scoreboard JSON, so this closes the grammar before any persisted V1
> record exists.

> **DEVIATION (implementation, 2026-08-21):** The suggested parser accepted any lowercase
> 64-character `suiteDigest`, which allowed a structurally valid row to claim results for a
> different task definition. The suite now pins
> `c13f0e0941d244f339ba19f6b066143de80e5f6f198685a099c7d972aaddb6e7`
> (`benchmarkTasks.ts:20-21`), including every rendered fixture pixel digest and the task grammar;
> its test recomputes that digest, and scoreboard rows must match it
> exactly (`benchmarkScoreboard.ts:141-148`).

> **DEVIATION (implementation, 2026-08-21):** The independently audited Stage A task grammar
> asserted eight document-target effect sequences inside `graph.layers[0]`. The production
> adjustment and effect executors instead append one root, backdrop-scoped adjustment layer with
> one effect per call (`agentAdjustmentExecution.ts:134-143`, `agentEffectExecution.ts:49-50`),
> and the document graph preserves that stack order (`agentDocumentGraph.ts:364-390`). The repair
> replaces `graph-effect-sequence { layerIndex, operations }` with
> `graph-adjustment-stack-sequence { operations }`, exact-matching the single-effect adjustment
> layers across the stack. Missing, extra, reordered, nested, wrong-target, or multi-effect-layer
> output still fails. This well-definedness repair repins the suite digest from
> `c13f0e0941d244f339ba19f6b066143de80e5f6f198685a099c7d972aaddb6e7` to
> `56e336b2c43ea641f15c23fbb7efeb7e559397f441d17b3e24047b6dae6202b3` before Stage C records a
> row.

> **DEVIATION (implementation, 2026-08-21):** The audit follow-up requested every predicate
> family reach pass from a real executor call followed by `buildAgentDocumentGraphV1`. Graph
> evidence contains no rendered after-pixels; selection coverage is host-supplied; planner refusal
> produces no mutation to execute. A browser-free Stage A test cannot truthfully derive those
> evidence families from the graph. The new binding integration therefore executes every
> non-refusal task's exact planner/recipe calls through the production executors and evaluates all
> task-owned graph and selection predicates against the resulting graph and real selector
> checkpoint. Refusal predicates use the production planner result. Positive rendered
> image-outcome integration remains Stage B's document-space WebGL responsibility rather than
> being fabricated in Stage A. Every image-outcome task retains its rendered predicate and also
> owns an exact adjustment-stack witness, which makes the Stage A executor binding non-vacuous and
> rejects a wrong committed operation, target, or order without making the image outcome easier.

> **DEVIATION (implementation, 2026-08-21):** The suggested schema described zero or more rows
> while using the shared 1,024-node canonical JSON budget. Four complete 28-task rows exceed that
> budget after per-run verdict evidence is retained. V1 therefore admits at most three rows
> (`benchmarkScoreboard.ts:71-73`); additional model publications use separate scoreboard files
> instead of bypassing the fail-closed shared budget.

### Step 6 — `src/lib/automation/benchmark/index.ts`
Barrel re-exporting the public surface of the four modules, following `src/lib/automation/core/index.ts`'s explicit-named-export style. **Nothing in `src/ui/**` or `src/app/**` may ever import it.**

### Step 7 — docs
- `docs/benchmarks/agent-task-success/README.md` — what the suite is, the fixture/task/predicate model, the reference-machine commit policy, the `AGENT_BENCHMARK_MAX_PLANNED_MUTATIONS_V1 = 4` vs `MAX_AGENT_MUTATIONS = 8` distinction, and **the four claims-block lines reproduced verbatim**. Must not reference `docs/screenshots/*` or claim a screenshot. Every relative link must resolve case-exactly (`check-docs.ts:227-249 assertExactPath`).
- `docs/benchmarks/agent-task-success/schema.md` — the row/result field table, versioning rule (additive only, new fields optional), and the statement that a scoreboard file with no rows is stage A's honest state.
- **Do not commit any scoreboard JSON in stage A.** Numbers are stage C.

> **DEVIATION (implementation, 2026-08-21):** The no-screenshot rule remains binding for this
> benchmark, but the stated enforcement premise was too broad. The current checker verifies that
> the canonical screenshots are referenced by at least one approved user-facing document
> (`scripts/check-docs.ts:328-341`); it does not reject an arbitrary Markdown file merely for
> making a screenshot claim. The Stage-A README still contains no screenshot reference because no
> benchmark visual evidence exists, not because the current checker proves that absence.

### Step 8 — EDIT `scripts/check-bundle-budget.ts`
Add one entry to `ENTRY_FORBIDDEN_SOURCE_PREFIXES` (after the `src/lib/automation/project/` line at `:238`), with a justifying comment:
```ts
  // Frontier M7 stage A: the task-success benchmark is test-and-harness-only.
  // Nothing under src/ui or src/app may import it; this prefix is what turns an
  // accidental import into a red bundle gate instead of shipped dead weight.
  // The entry list is also evaluated against every modulepreloaded boot chunk,
  // so this is boot-level coverage without touching the exactly-pinned
  // BOOT_FORBIDDEN_SOURCE_PREFIXES array.
  'src/lib/automation/benchmark/',
```
**Do NOT add it to `BOOT_FORBIDDEN_SOURCE_PREFIXES`** — that array is pinned by `toEqual` at `scripts/check-bundle-budget.test.ts:451-473`, and the entry list already covers the boot set.

> **DEVIATION (implementation, 2026-08-21):** The suggested entry-prefix insertion protects the
> entry and modulepreloaded boot chunks, but the lane goal says the benchmark must be importable by
> nothing that ships; an accidental dynamic import could still emit it into an on-demand chunk.
> The implementation keeps the requested entry/boot coverage and additionally inventories every
> source-bearing emitted Rollup sourcemap, failing on missing, malformed, or ordinary empty maps or
> any benchmark source in any measured chunk (`scripts/check-bundle-budget.ts:233-246` and
> `:1000-1025`). Rollup's exact generated `_commonjsHelpers-*.js` empty-map shape is admitted
> separately because it has no source module to scan. The implementation does not touch the pinned
> `BOOT_FORBIDDEN_SOURCE_PREFIXES` array.

### Step 9 — EDIT `PLAN.md`
Append a new top-level section after the IMP59 block, using the program's anchor convention (`.codex/north-star-frontier-agency-plan.md:88` — "program entries use the `Frontier-agency M<N>` prefix to avoid doc-anchor collisions in docs:check"):
```
## Frontier-agency M7 — Task-success benchmark (2026-08-21) 🔵
### Stage A — pure suite ✅
```
Follow the M1 entry's shape (`PLAN.md:9375-9484`): program links, what shipped, what is explicitly **not** claimed. State the mutation-ceiling correction and the fact that no scoreboard numbers exist yet.

### Step 10 — `.codex/fa7-task-success-benchmark.md`
Write the spec file (naming mandated by the plan's integration ledger item 8) covering stages A–E, with stage A marked done and its deviations recorded in the file itself per `docs/agents/spec-authoring.md`.

---
## What Stage A must NOT do
1. **Never reshape a task so the baseline passes.** The lexicon planner will fail most multi-step tasks; that failure record is the deliverable. If a goal does not parse, fix the GOAL text (bring it back to the pinned `exampleGoal` shape) — never loosen a predicate, never widen the lexicon, never touch `agentExecutionPolicy.ts`.
2. No edits anywhere in `src/lib/automation/agent/**`. Reuse is import-only.
3. No npm script, no `tests/e2e/**`, no `playwright.*.config.ts`, no `tests/e2e/agent-run-drive.ts` — all stage B.
4. Do not touch `tests/e2e/agent-run.live-gemini.spec.ts` or `scripts/agent-run-live-browser-eval.test.ts`; the latter asserts source-text patterns against the raw live-gemini spec in the default gate, and stage B owns that extraction boundary.
5. No committed scoreboard rows or numbers (stage C), no ADR 0049 (stage E), no provider code (stage D).
6. No import from `@/ui/**` or `@/app/**`; no `console.*`; no locally-declared record guard.
7. No `Date.now()`, `Math.random()`, `crypto.getRandomValues`, or `performance.now()` anywhere in the fixture/task/predicate path.
8. Do not add `'src/lib/automation/benchmark/'` to `BOOT_FORBIDDEN_SOURCE_PREFIXES`.
9. Do not add a `generatedAt`/timestamp to the scoreboard schema.

## Tests

## Existing test files that MUST be considered (the source-scanning traps)

1. **`scripts/check-docs.test.ts` — THE TRAP.** `:24-31` reads the real `AGENTS.md` and walks the real `src/` tree and asserts `sourceDirectoryLayoutDiff(...)` is `{ missingFromDocumentation: [], staleInDocumentation: [] }`. It runs in the DEFAULT `vitest run` gate. Creating `src/lib/automation/benchmark/` without the AGENTS.md line makes it RED. **No edit to the test file is needed** — it goes green once Step 0 lands. Run it first: `npx vitest run scripts/check-docs.test.ts`.

2. **`scripts/check-bundle-budget.test.ts` — the second trap.**
   - `:92-94` `evaluateSourcePathPinExistence(repoRoot, SOURCE_PATH_PINS)` must return `[]` against the REAL repo, so the new `ENTRY_FORBIDDEN_SOURCE_PREFIXES` entry is only legal once at least one non-test `.ts` file exists under `src/lib/automation/benchmark/` (`sourceFilesUnder` at `check-bundle-budget.ts:371-388` excludes `*.test.*`). Land Step 1 before Step 8.
   - `:451-473` pins `BOOT_FORBIDDEN_SOURCE_PREFIXES` with an exact `toEqual` of 17 literals. **Do not touch that array**, and therefore do not edit this test file at all.
   - `:448` only asserts `ENTRY_FORBIDDEN_SOURCE_PREFIXES.length > 0`, so the entry-list addition needs no test edit.

3. **`src/lib/automation/guards.lint.test.ts`** — runs ESLint over synthetic file paths under `src/lib/automation/`. It will not see the new files directly, but the rule it guards (`eslint.config.js:139-160`) applies to them: a helper named `isRecord`/`isPlainRecord`/`isExactDataRecord`/`isPlainObject`/`isPlainRecordContainer`/`ownRecord` declared in the new parser fails `npm run lint`. No edit.

4. **`scripts/check-docs.test.ts`, `scripts/check-automation-artifacts.ts`, `scripts/check-agent-parity.test.ts`, `scripts/check-ui-contract.test.ts`** — none read `src/lib/automation/benchmark/`; verified by reading their path constants. No edits.

5. **No test enumerates `.codex/**` or requires new `docs/**` files to be indexed.** Verified by grep. `check-docs.ts:163-169` walks `docs/**.md` recursively for link/alt validity only.

## New test files to add (repo idiom: colocated `*.test.ts`, `describe`/`it`, no mocks of repo modules)

- **`src/lib/automation/benchmark/benchmarkFixtures.test.ts`**
  - Every fixture is `<=128x96` and `data.byteLength === width*height*4`.
  - **Determinism:** rendering each fixture twice yields byte-identical `Uint8Array`s, and the digests match across two independently constructed specs.
  - `data instanceof Uint8Array` and NOT `Uint8ClampedArray` (this is the exact shape `agentImageInspection.ts:209` rejects).
  - Every fixture is accepted by `inspectAgentImageV1` with all 11 pixel-derived metric groups requested and returns non-null with bp values in `[0, 10000]`.
  - Falsification: mutating one byte changes the digest.
  - Source-scan-free grep guard: assert the module source contains no `Date.now`/`Math.random` — **skip this**; prefer the behavioural determinism assertion above, which is stronger and does not add another source-text test to the repo.

- **`src/lib/automation/benchmark/benchmarkPredicates.test.ts`**
  - Positive control per predicate kind, plus a **falsifying negative** for each (the repo's fail-closed idiom): e.g. an `increase` expectation against a before/after pair that decreased must return `'fail'`, not `'unverifiable'`.
  - `null` evidence for each kind → `{ verdict: 'unverifiable', code: 'evidence-missing' }`. Assert explicitly that it is never `'pass'`.
  - `'selection-coverage'` with `coverage: null` → `'unverifiable'`; with synthetic `{ coverageOfBoundsBp, coverageOfDocumentBp }` in range → `'pass'`.
  - `diffAgentBenchmarkFixturesV1` over `flat-mid-gray` vs itself → `mean-delta-e` 0; over `primary-blocks` vs `flat-mid-gray` → a large non-zero `mean-delta-e`, proving the `deltaE2000Srgb8` sampler is actually wired (not the `null`-sampler path that silently omits the metric pair).
  - `'graph-effect-sequence'` fails on a REORDERED operations array, not just a missing one.

- **`src/lib/automation/benchmark/benchmarkTasks.test.ts`**
  - `AGENT_BENCHMARK_TASK_IDS_V1` is sorted, unique, and equals the ids of `AGENT_BENCHMARK_TASKS_V1`.
  - Every `plannedMutations <= AGENT_BENCHMARK_MAX_PLANNED_MUTATIONS_V1` (4), and assert the constant equals `AGENT_RUN_DEFAULT_BUDGET_V1.maxMutations` imported from `agentRunProtocol` — so a future budget change fails here loudly instead of producing unexecutable tasks.
  - Assert `AGENT_BENCHMARK_LEDGER_MUTATION_CEILING_V1 === MAX_AGENT_MUTATIONS` (imported from `agentRunLimits`).
  - Every task's `fixture` resolves; every predicate's `expectation` parses through `parseAgentOutcomeExpectationV1`; every referenced metric is in `AGENT_OUTCOME_METRIC_IDS`.
  - `agentBenchmarkSuiteDigestV1()` is stable across two calls.
  - At least one task per family; at least three `refusal-honesty` tasks (so the suite cannot become all-easy).

- **`src/lib/automation/benchmark/benchmarkTaskBinding.test.ts` — the plan's named test.** Mirrors `agentLocalPlannerLexicon.test.ts:102-140` exactly:
  - For every task whose family is not `refusal-honesty` or `composite-recipe`: `matchAgentLocalPlannerGoalV1(task.goal).kind === 'matched'` (or, for `multi-clause-synthesis`, `synthesizeAgentLocalPlannerGoalV1(task.goal).kind === 'synthesized'`), then `buildAgentLocalPlannerProposalV1(...).ok === true`, then `classifyAgentExecutionCall({ name: build.tool, arguments: {...build.args} }, { activeLayerHandle: 'layer-1', basedOnStatus: status, goal: task.goal, status })` returns `{ code: 'allowed_adjustment' | 'allowed_effect' | 'allowed_reversible_recipe', disposition: 'reversible-recipe-auto-executable' }`. **This is how `locallyBindsNumericValue` (module-private, `agentExecutionPolicy.ts:735`) is exercised — through the exported policy entry point, exactly as the plan requires.**
  - For `composite-recipe` tasks: `matchAgentLocalPlannerCompositeGoalV1(task.goal)` returns the intended recipe and `recipe.steps.length === task.plannedMutations`.
  - For `refusal-honesty` tasks: `matchAgentLocalPlannerGoalV1(task.goal).kind` is `'unsafe-shape'` or `'unmatched'`, matching the predicate's `code`.
  - Reuse the `editorStatus()` fixture shape from `agentLocalPlannerLexicon.test.ts:53-70`.

- **`src/lib/automation/benchmark/benchmarkScoreboard.test.ts` — the stage-A half of the schema-honesty test.**
  - Round-trip: a hand-built board parses; `canonicalAgentTaskSuccessScoreboardV1` is stable and re-parses.
  - **Task-id sync (pullable into stage A):** a board naming a `taskId` absent from `AGENT_BENCHMARK_TASK_IDS_V1` → `null`.
  - **Claims block verbatim (pullable into stage A):** a board whose `claims` differ by one character → `null`; and `docs/benchmarks/agent-task-success/README.md` (read with `readFile`) contains each of the four `AGENT_TASK_SUCCESS_CLAIMS_BLOCK_V1` strings byte-identically.
  - **Committed-files-parse, made non-vacuous:** read `docs/benchmarks/agent-task-success/` with `readdir` and assert the file set equals exactly `['README.md', 'schema.md']` (the `docs/screenshots` exact-set idiom at `check-docs.ts:328-333`), and that every `*.json` found there parses under the schema. An exact-set assertion is what stops the empty glob passing vacuously; stage C widens the pinned set when it commits the first scoreboard.
  - **NO SCORE ASSERTIONS.** Add a comment saying so explicitly and assert nothing about pass rates, counts of passing tasks, or verdict distributions.
  - Fail-closed negatives: unknown verdict string, duplicate `taskId`, `plannedMutations: 5`, `runsAgree: true` on a `runsPerTask: 1` row (recommend rejecting that — an N=1 row cannot honestly claim agreement; assert `runsAgree === null` is required when `runsPerTask === 1`).

## Coverage
New `src/lib/**` code lands in the `{src/lib/**,...}` glob gated at statements 78 / branches 85 / functions 80 / lines 78 (`vitest.config.ts`). The tests above are dense enough to clear it, but the implementer must run `npm run test:coverage` and confirm the glob did not move down.

## ADR and doc obligations

## Does AGENTS.md require an ADR for stage A? NO.

`AGENTS.md:346-348` is the actual rule: *"New agent authority requires an ADR first (export, network, filesystem, spatial, cross-document, or any consent-model change) — follow the ADR 0004–0008 pattern: closed grammar, invariant proof, receipt."* Stage A adds **no authority**: it is pure data and pure functions, provider-free, network-free, never imported by shipped UI, and it grants the agent nothing it did not already have. No other ADR-first trigger in AGENTS.md applies (`:116`, `:168`, `:393` are all M1/ADR 0046 network/credential clauses; `:377` points at the automation-contracts playbook, not an ADR requirement).

The plan itself confirms this: `.codex/north-star-frontier-agency-plan.md:41` lists ADR 0049 as **"voluntary — fixes the claim boundary before numbers exist"**, and the plan's own stage table puts *"ADR 0049, docs, PLAN.md, `.codex/fa7` spec"* in **stage E**, not stage A. Writing ADR 0049 in this lane would burn a provisionally-assigned number ahead of ADRs 0047/0048 (M3/M2) and pre-commit the claim boundary before there is anything to bound.

**Recommendation: do not write ADR 0049 in this lane.** Instead, the stage-A `docs/benchmarks/agent-task-success/README.md` carries the claims block, and `.codex/fa7-task-success-benchmark.md` records that ADR 0049 is stage E's deliverable.

## Required doc updates (these ARE mandatory)

1. **`AGENTS.md` — `## Directory layout` fence.** Non-optional and non-negotiable: `scripts/check-docs.ts:13-14` + `:31-37` make any child of `src/lib/automation` a documented directory, and `scripts/check-docs.test.ts:24-31` asserts it in the default vitest gate. One line, byte-aligned, alphabetically between `agent/` and `core/`.
2. **`PLAN.md`** — new `## Frontier-agency M7 — Task-success benchmark (2026-08-21) 🔵` section with a `### Stage A — pure suite ✅` subsection. The `Frontier-agency M<N>` prefix is mandated by the plan's integration ledger item 9 to avoid colliding with the pre-existing `## M5 — Import/export & history` anchor.
3. **`.codex/fa7-task-success-benchmark.md`** — the milestone spec, name fixed by integration ledger item 8. CLAUDE.md's plan-first rule requires it exist before/with the implementation.
4. **`docs/benchmarks/agent-task-success/README.md` + `schema.md`** — new. Constraints: every relative link must resolve case-exactly (`check-docs.ts:227-249`), every image needs non-empty alt text (`:315-317`), and the README must not reference `docs/screenshots/*.jpg` (only `README.md`, `docs/ARCHITECTURE.md`, `docs/USER_GUIDE.md` are the screenshot surfaces — `check-docs.ts:173`).

## Docs NOT required
- `docs/ARCHITECTURE.md` — no user-facing or contributor-map change in stage A (add it when stage B gives the benchmark a runnable script).
- `docs/CAPABILITY_MATRIX.md` — no new capability or command; its evidence-ladder row (`:80`) is untouched. Stage C, which commits numbers, is the natural consumer.
- `docs/AUTOMATION.md`, `docs/generated/*`, `automation-agent-kit/*` — no tool declaration, manifest, or command-surface change, so `npm run automation:agent-kit` / `automation:manifest` must NOT be re-run.
- `README.md` — no registry-derived count changes (`check-docs.ts:378-425`).

## File ownership

This lane owns exactly these paths and nothing else. `PLAN.md` is **excluded** by rule 2 even where
the scoping text below names it.

- .codex/fa7a-benchmark.md
- src/lib/automation/benchmark/benchmarkFixtures.ts
- src/lib/automation/benchmark/benchmarkFixtures.test.ts
- src/lib/automation/benchmark/benchmarkPredicates.ts
- src/lib/automation/benchmark/benchmarkPredicates.test.ts
- src/lib/automation/benchmark/benchmarkTasks.ts
- src/lib/automation/benchmark/benchmarkTasks.test.ts
- src/lib/automation/benchmark/benchmarkTaskBinding.test.ts
- src/lib/automation/benchmark/benchmarkClaims.ts
- src/lib/automation/benchmark/benchmarkScoreboard.ts
- src/lib/automation/benchmark/benchmarkScoreboard.test.ts
- src/lib/automation/benchmark/index.ts
- docs/benchmarks/agent-task-success/README.md
- docs/benchmarks/agent-task-success/schema.md
- .codex/fa7-task-success-benchmark.md
- AGENTS.md
- PLAN.md
- scripts/check-bundle-budget.ts

### Added by the orchestrator after the first handoff attempt (2026-08-21)

Two lanes correctly refused to start because this list was incomplete. It now also includes:

- **this spec file itself** — rule 4 requires deviations to be recorded here, which is impossible if
  the file is unowned. Edit it *only* to add dated `> **DEVIATION (implementation, 2026-08-21): …**`
  blockquotes; do not restructure or rewrite the spec.
- **`CHANGELOG.md` is deliberately NOT included.** `CHANGELOG.md:12-13` states that internal
  refactors, tests, and docs-only changes do not need an entry, and this lane is exactly that. If you
  conclude otherwise, stop and say so rather than editing it.

> **DEVIATION (implementation, 2026-08-21):** The ownership list omitted this spec file even
> though binding rule 4 requires implementation deviations to be written into it. Those two
> instructions cannot both hold unless `.codex/fa7a-benchmark.md` is owned. The implementation
> adds the spec to its own ownership list and makes no other ownership expansion.

## Risks — what could silently break

## What could silently break

1. **The default vitest gate goes red the moment the directory exists.** `scripts/check-docs.test.ts:24-31` compares the real AGENTS.md tree to the real `src/` tree. If the implementer creates files first and edits AGENTS.md later, they will chase a confusing failure in an unrelated script test. Mitigation: Step 0 is literally first.

2. **The bundle-pin ordering deadlock.** Adding `'src/lib/automation/benchmark/'` to `ENTRY_FORBIDDEN_SOURCE_PREFIXES` before any non-test `.ts` exists there makes `check-bundle-budget.test.ts:92-94` fail with "dead prefix source pin". Land Step 1 before Step 8.

3. **`BOOT_FORBIDDEN_SOURCE_PREFIXES` is exact-pinned.** Touching it forces an edit to `scripts/check-bundle-budget.test.ts:451-473` and drags the lane into a file other bundle lanes want. The entry list already covers boot chunks (`check-bundle-budget.test.ts:348`), so there is no reason to.

4. **`Uint8ClampedArray` silently fails closed.** `agentImageInspection.ts:209` requires `data instanceof Uint8Array`. A fixture built with `Uint8ClampedArray` (the natural choice, and what `InpaintImage` in `patchMatch.ts:33` uses) makes `inspectAgentImageV1` return `null`, which the predicate evaluator will report as `'unverifiable'` — a green-looking suite that measures nothing. This is the single most likely silent failure. The fixture test must assert the constructor type.

5. **The `null`-sampler ΔE trap.** `new AgentCheckpointDiffBaselineStoreV1()` with no argument omits `mean-delta-e` entirely (`agentCheckpointDiff.ts:91-93`), and `evaluateAgentOutcomeExpectationV1` then returns `'unverifiable'` for every ΔE predicate — again, silently. The predicate test must prove a non-zero `mean-delta-e` on a genuinely different pair.

6. **`checkpoint-diff` rejects a `rect`.** `validCapture` requires `scope === 'document'` **and** `rect === undefined`, `previewDigest` matching `/^[a-f0-9]{64}$/`, and `data.byteLength === w*h*4` exactly. A near-miss returns `null` with no diagnostic.

7. **The mutation-ceiling mistake.** Writing tasks to the plan's literal "≤8" produces up to four tasks that can never complete at stage B under `maxMutations: 4`, and they would be recorded as agent *failures* rather than as suite-design errors — exactly the dishonesty the milestone exists to prevent. The `AGENT_BENCHMARK_MAX_PLANNED_MUTATIONS_V1 === AGENT_RUN_DEFAULT_BUDGET_V1.maxMutations` assertion is the guard.

8. **Goal drift.** `locallyBindsNumericValue` (`agentExecutionPolicy.ts:735-763`) rejects a goal if ANY numeric in a clause that mentions a known field is not itself bound to a known field, and requires `ownBindingCount === 1`. It also refuses outright on `reference|example|previous|instead` (`:745`). Hand-written prose goals will fail in non-obvious ways. Deriving every goal from the pinned `exampleGoal` template avoids this; the binding test catches the rest.

9. **Coverage floor.** New `src/lib/**` lines enter the 78/85/80/78 gate. A large data-heavy `benchmarkTasks.ts` with thin tests can push the aggregate down and redden `npm run test:coverage` for everyone.

10. **Lane contention.** `AGENTS.md`, `PLAN.md`, and `scripts/check-bundle-budget.ts` are the three most-contended files in this repo's parallel-lane history. Each of this lane's edits is a single insertion at a stable, well-separated location, so conflicts should be trivial to resolve — but if another concurrent lane also adds a `src/` directory or a bundle prefix, expect a two-line merge in AGENTS.md and check-bundle-budget.ts.

## What the implementer must NOT do
- Must not weaken, edit, or add an `eslint-disable` to anything in `src/lib/automation/agent/**` to make a goal parse. If a goal does not bind, change the goal.
- Must not delete an existing `eslint-disable` comment (AGENTS.md / CLAUDE.md standing rule; several carry hand-written justifications).
- Must not add a `'src/lib/automation/benchmark/'` entry to `MANUAL_CHUNK_SOURCE_PINS` in `vite.config.ts` — a manual chunk would make Rollup *emit* the module, which is the opposite of the goal.
- Must not import `readAgentSelectionCoverageV1` from `src/ui/canvas/agentSelectionCoverageCompute.ts`; the eslint layering rule forbids it and coverage is a host-supplied input by design.
- Must not make any predicate return `'pass'` on missing evidence.
- Must not add score assertions to the honesty test.
- Must not re-run `npm run automation:agent-kit` or `automation:manifest`; nothing in the tool surface changed and a regeneration would produce a spurious diff.

## Open decisions (resolved by the orchestrator unless noted)

- Scoreboard commit policy (plan's stated owner question). RECOMMENDED: one designated reference machine — cleanest git diffs, and the schema then needs no environment key at all. The per-environment-digest alternative is additive later (a new optional row field), so choosing the simple option now costs nothing. Owner should confirm which machine.
- Task count. The plan says ~28; the taxonomy above yields 28 comfortably (8 families × 3–4 variants). Owner should confirm 28 is a target rather than a contract — the honest number is 'as many as the closed lexicon can ground', and padding it with near-duplicate numeric variants would be theatre.
- Whether the one selection-coverage task ships in stage A at all. It cannot be evaluated until stage B supplies real coverage, so stage A can only unit-test it with synthetic input. RECOMMENDED: ship it flagged `requiresSelectionCoverage: true` and record it as `not-run` in any stage-C scoreboard, so the gap is visible rather than absent.
- Whether `benchmarkFixtures.ts` imports `mulberry32` from `src/lib/patchMatch.ts:50` (one vocabulary, IMP56 culture) or declares a differently-named local PRNG (no coupling to a 900-line inpainting module). RECOMMENDED: import it — the module is never bundled from here, and the repo already has five private copies it should stop growing.
- Whether `runsAgree: true` should be structurally illegal on an `N=1` row. RECOMMENDED: yes, reject it in the parser — an N=1 row cannot honestly claim run agreement, and the plan explicitly demands `runsAgree` be 'recorded honestly'.
- ADR 0049's provisional number. Stage E owns it, but 0047/0048 (M3/M2) are also unassigned; if M7 stage E lands before M2/M3, the next-free rule at landing time may reassign. Not a stage-A decision, but the fa7 spec should say so.


## Acceptance

Run the full gate sweep from the lane worktree root:

```
npm run lint          # eslint . — zero errors (warnings are the exhaustive-deps backlog)
npm run typecheck     # tsc --noEmit
npm run build         # tsc -b && vite build ONLY — it does NOT run the bundle gate (corrected 2026-08-26)
npm run test          # vitest run
npm run docs:check
npm run automation:check
npm run automation:artifacts:check
npm run agent:parity:check
npm run ui:contract:check
npx vite-node scripts/check-bundle-budget.ts
```

Every one must be green.

> **ORCHESTRATOR CORRECTION (2026-08-21):** this paragraph originally claimed `npm run build` also
> runs the bundle-budget gate. **It does not**, and three lanes independently found this. `package.json`
> defines `build` as exactly `tsc -b && vite build`, and `vite.config.ts`'s `closeBundle` hook only
> rewrites the CSP header and stamps the service worker. The authoritative budget evidence is the
> explicit `npx vite-node scripts/check-bundle-budget.ts` command listed above — run it separately and
> report its figures.

If a budget trips, the fix is **not** to raise a budget constant.

> **DEVIATION (implementation, 2026-08-21):** `npm run build` does not run the bundle-budget gate
> in this checkout: `package.json:11` defines it as `tsc -b && vite build`, while CI invokes the
> bundle check separately (`.github/workflows/ci.yml:123-130`). The acceptance sweep therefore
> treats the explicit final `npx vite-node scripts/check-bundle-budget.ts` command as the bundle
> gate and reports its output independently; no budget constant is raised.

## Report

Your closing summary must contain, concretely:

1. **What you built**, file by file, with the actual symbol names and constant values you used.
2. **Every deviation** from this spec, each also recorded as a dated blockquote in this file.
3. **Gate evidence**: the actual numbers — vitest file/test counts, typecheck/lint/build status,
   and the four bundle-budget figures (entry / boot / install-precached / on-demand agent-run) with
   their headroom. "All tests pass" is a claim; the counts are evidence.
4. **The `PLAN.md` paragraph** you would have written (rule 2 — you do not apply it yourself).
5. **Anything you deliberately did not do**, and why. A spec's "treat X as follow-up only if needed
   — and say so rather than half-landing it" clause is binding.
