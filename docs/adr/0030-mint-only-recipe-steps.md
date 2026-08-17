# ADR 0030: Mint-Only Recipe Steps

## Status

Accepted. Builds on ADR 0028 (the settled-run → Jobs bridge) and resolves its
recorded grammar gap without exercising its revisit clause's forbidden form.

## Context

ADR 0028's mint is all-or-nothing, and the recipe grammar had no step for
non-destructive effects, adjustment layers, or layer properties — so most real
Agent Runs (whose committed edits are precisely those non-destructive classes)
refused to mint. The obvious fix — adding parameterised effect/adjustment step
types to the shared recipe schema — is the exact expansion the contract
forbids: that schema is the wire format provider-authored plans travel in
(`gimpshop.run_project_batch`, the Full Project `batchRecipe`, imported
recipes), and the IMP32-era boundary pins provider plans to a neutral,
structure-only grammar with **no parameter tokens** and no per-pixel parameter
authority. Widening the shared grammar would hand every provider the ability
to author arbitrary effect parameters into a durable batch lane.

## Decision

A **separate, closed, mint-only step namespace** inside the recipe step union:

| Step type | Payload | Minted from |
| --- | --- | --- |
| `minted-effect-add` | `{ op, scope: document\|layer, params?, opacityBps? }` | `gimpshop.manage_effect`, action `add` only |
| `minted-adjustment-add` | `{ op, scope, params?, opacityBps? }` | `gimpshop.add_adjustment` |
| `minted-layer-property` | `{ visible?, opacityBps?, blendMode? }` (≥ 1 set) | `gimpshop.set_layer_properties` |

Effect `update` / `remove` / `toggle` remain non-expressible: they reference an
existing effect index on the reviewed document, which does not exist on an
arbitrary batch target. The mint's refusal list shrinks accordingly; those
edits keep their closed blocker copy.

### Params are frozen reviewed values

Step params are the journal's committed, human-reviewed values, copied into
plain JSON at mint time. They are never templates: the shared validator bans
parameter tokens inside minted strings, bounds every value, and the mint's
existing no-identity rule holds — layer handles are dropped exactly like the
portable-look handle (layer scope replays on the **active layer** of the
materialized single-layer batch source; document scope adds an adjustment
layer).

### Producible only by the local mint; tag required AND path-checked

1. **Only the mint authors them.** `mintAgentRunRecipeV1` emits minted steps
   from a settled run's proven ledger and stamps the existing
   `agent-run-recipe-mint-v1` provenance tag (now owned by the recipe schema
   as `AUTOMATION_MINTED_RECIPE_TAG`).
   An operator may also invoke the local History recorder. It accepts only
   retained history commands whose trusted local producer attached an exact
   pre-existing recipe step under `operator-history-recipe-mint-v1`; it never
   parses labels, guesses values, or accepts provider data. The recorder is
   all-or-nothing: it previews every unmappable command by its human history
   title and reason, and cannot save a partial recipe. Its saved recipe carries
   both the operator-history tag and this mint tag, then enters only the same
   trusted device-local custom-recipe store. This grants no provider authorship
   or new grammar; it is a second trusted *local mint source*, not a second
   ingestion path.
2. **Tag gate (necessary, never sufficient).** `validateAutomationRecipe`
   accepts `minted-*` steps only when the recipe carries the mint tag; the
   runtime re-asserts this before replay (`assertMintedStepReplayAuthority`).
3. **Unconditional structural rejection on every ingestion path.** A forged
   tag changes nothing, because each path that ingests provider output or
   imported plans refuses `minted-*` step types outright with the named code
   `minted-step-not-ingestible` (`automationRecipeMintedStepIngestionErrors`):
   - **The ingestion parse** — `parseAutomationRecipeJson` now refuses minted
     steps before validation. This is the single funnel for: the visible
     Agent Command inbox (`validate-recipe`, `import-recipe-json`,
     `run-recipe-json`(+variants), `create-and-run-recipe-json`(+variants),
     `run-project-batch`), the browser bridge window API and DOM events, the
     hand-paste recipe import panel, provider tool-call recipes
     (`responsesProtocol`), agent `apply_recipe` execution
     (`automationMutationExecutor`), the `automation:validate` CLI
     (`validation.ts`), and the AI-treatment artifact/canary recipe decodes.
   - **Full Project `batchRecipe`** — `compileProjectIntentPlanningDto`
     explicitly refuses minted steps before its tag-gated validation, and the
     published provider schemas (`AUTOMATION_RECIPE_SCHEMA`,
     `PROJECT_INTENT_REPLAYABLE_RECIPE_SCHEMA`) deliberately do not contain
     the minted variants, so schema-driven validation rejects them
     structurally as well.
   - **AI-treatment compile** — `aiTreatmentReplaySafeRecipeErrors`' closed
     step allowlist names and refuses any `minted-*` type, and
     `parseAiTreatmentPlanArtifact` refuses the whole artifact.

   Only two **trusted device-local stores** skip the ingestion refusal, via
   `parseStoredAutomationRecipeJson`: the custom recipe library
   (`loadCustomAutomationRecipes`) and the durable Jobs snapshot decoder
   (`decodeRecipeSnapshot`) — both still enforce the tag gate. A minted
   recipe therefore exists on a device only because the local mint saved it
   there after a human reviewed the run.

### Execution: the same lane, the same executors, no new bridge authority

The batch runner replays minted steps in the recipe runtime
(`recipe/mintedSteps.ts`) through `executeExactAgentDocumentCommand` — the
exact store command path the agent lane (`agentEffectExecution`,
`agentAdjustmentExecution`, `agentLayerExecution`) and the adaptive batch
executor already use: one pure build over the current document, a
fingerprint-checked single publication, an exact `+1` revision witness. The
runtime already holds the automation execution gate at every step
(`withAutomationRuntimeSession` or the Jobs-owned exclusive lane), so the
already-exclusive capability it passes is truthful. Step values are re-parsed
at execution through the **same closed agent grammars** that admitted them at
accept time (`parseAgentManageEffectV1`, `parseAgentAddAdjustmentV1`,
`parseAgentSetLayerPropertiesV1`) against the current registry — out-of-range
values refuse, never clamp. A layer-property replay whose desired state
already holds reports `no-op` and earns no revision witness (the adaptive
lane's rule); the batch's fail-closed no-op/export gates apply unchanged. No
new adapter method, editor command, or bridge surface was added — which is
why no step type had to be stopped.

## What is granted, and what is not

**Granted:** minted steps replay committed, human-reviewed, frozen values
through the existing human-consented batch lane — project review, target
selection, test-photo canary, explicit queue gesture, and every enqueue
validator unchanged. The ADR 0028 offer now expresses effect-add, adjustment,
and layer-property journals instead of refusing them.

**Not granted:**

- **No provider authorship.** Provider plans and hand imports cannot carry
  `minted-*` steps — per-path rejections above, each with a test, and the
  refusal never depends on the tag alone.
- **No parameter authority widening.** The provider-facing grammar
  (`AUTOMATION_RECIPE_SCHEMA` and everything derived from it) is unchanged;
  IMP32's "no parameter tokens" pin holds, and minted params refuse template
  tokens outright.
- **No new executor authority.** Replay uses the existing exact-store command
  path under the existing execution gate; effect update/remove/toggle and all
  ADR 0028 non-expressible classes still refuse at mint.
- **No auto-enqueue, no budget change.** ADR 0028's consent and ADR
  0020/0022/0025 economics are untouched.

## Why a separate namespace

Because the boundary is *who may author parameters*, not *what the executor
can do*. One shared step type with a "minted" flag would make the distinction
data; a separate closed type namespace makes it structure: provider schemas
simply do not contain these types, ingestion paths reject them by type before
any validation, and the shared validator demands mint provenance. The IMP32
rule survives verbatim — provider plans remain structure-only with closed
enums — while reviewed local runs replay their exact values.

## Evidence

- `agentRunRecipeMint.test.ts` — effect/adjustment/layer-property journals
  mint (handles dropped, validators pass); effect update and malformed
  entries still refuse with named blockers; minted drafts refuse the
  ingestion parse even with their genuine tag and round-trip the stored parse.
- `recipes.test.ts` — tag-gated validation, structural bounds (closed keys,
  finite params, no tokens), named-code ingestion refusal under a forged tag,
  minted types absent from the published JSON schema, library round-trip.
- `mintedSteps.test.ts` — each step type executes with an exact `+1` revision
  against the real store; closed-grammar and locked-target refusals; the
  no-op rule; the replay tag belt.
- `runtime.projectBatch.test.ts` — the batch runner executes a minted recipe
  end-to-end at the unit level (transient document, witnessed revisions,
  export) and refuses a tag-stripped minted recipe.
- `projectIntentPlanningContract.test.ts` — the provider `batchRecipe` path
  refuses a forged-tag minted plan with the named code; provider schemas
  contain no `minted-` text.
- `aiTreatmentPlan.test.ts` — the AI-treatment compile path refuses minted
  steps despite a forged tag.
- `jobs/types.test.ts` — the durable snapshot decoder round-trips a tagged
  minted recipe and refuses an untagged one.
