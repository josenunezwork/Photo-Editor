# AX28 — The demonstration compiler: teach by doing

**Written 2026-08-27 by the planning session (Claude), for implementation by Codex.**

The owner's ask for this lane was: hit Record, edit one photo by hand the way you always do, hit
Stop, and get back a reusable artifact — so "now do this to the other forty" becomes
record-once-then-queue instead of a typed goal you have to phrase correctly.

**Two thirds of that already ships, and the missing third is one sentence wide.** There is a History
recorder (`HistoryRecipeRecorderDialog.tsx`, reached from a "Save These Steps as a Recipe…" button at
`HistoryPanel.tsx:365-368`). It takes a range of history commands, previews the recipe, names every
command it cannot express, refuses a partial save, and persists into the device-local custom recipe
library that the project batch runtime replays (`runtime.ts:851`). The honesty requirement this lane
was told to invent is *already the shipped contract* — `historyRecipeRecorder.ts:1-8` states it, and
`mintHistoryRecipeV1` is all-or-nothing with a per-command blocker list (`:104-111`).

**What is missing is that no human gesture ever produces a recordable step.** A command is
recordable only when its producer attached an exact recipe step under a symbol-backed witness
(`historyRecipeMintWitness.ts:62`), and every producer the witness factory will accept is an *agent*
executor: `agent-add-effect`, `agent-add-adjustment`, `agent-layer-properties`, `agent-add-text`,
`agent-resize-canvas`, `agent-portable-look`, `minted-recipe-replay` (`:8-15`, gated at `:52-60`).
The human store actions that add an adjustment layer (`editorStore.ts:4780`) or an effect
(`:4037`) pass no witness at all. So today the flow the owner asked for — edit by hand, open the
recorder — renders "No recipe can be saved until every selected command has an exact reusable form."
(`HistoryRecipeRecorderDialog.tsx:83`) with every one of your edits listed as a blocker. **The
recorder is a machine with no human input port.** This lane builds the port, and nothing else.

## Binding lane rules (these override anything below them)

1. **READ FIRST**, in this order: `AGENTS.md`; then `.codex/north-star-agent-experience.md` §2, §3,
   §4, §7; then `docs/adr/0030-mint-only-recipe-steps.md` **in full** (it is the governing decision
   for every line of this lane); then `.codex/ax3-bundle-runway.md` §3.5 (the per-lane byte
   contract); then `docs/agents/spec-authoring.md`. Where this spec and `AGENTS.md` disagree,
   `AGENTS.md` wins, you stop, and you say so in your report.
2. **Do NOT edit `PLAN.md`.** The orchestrator writes every `PLAN.md` entry. Hand back the paragraph
   you would have written, in your final report.
3. **Do not touch any file outside §4 File ownership.** In particular `AgentRunWorkspace.tsx` and the
   three region files belong to another lane every round, and
   `AgentRunWorkspace.regions.test.ts:41-68` pins an exact owner list over 18 marker strings — a new
   module that merely *quotes* one of those markers **in a comment** turns that suite red. Quote none
   of them.
4. **Spec-then-falsify.** Every `file:line` below was read against the working tree at `main` @
   `102fb644` on 2026-08-27 and is still a hypothesis. When one dies on contact, record it here as a
   dated blockquote — `> **DEVIATION (implementation, 2026-08-27): …**` — with the true `file:line`
   and what you built instead. Do not silently build the specced design anyway, and do not silently
   substitute your own.
5. **Never weaken a fail-closed test to make it pass.** This lane sits directly on top of a security
   boundary (`consumeHistoryRecipeMintWitnessV1`'s revision-and-plan fence at
   `historyRecipeMintWitness.ts:98`). If your design needs that fence relaxed, **stop and escalate**;
   do not edit it.
6. **Never delete an `eslint-disable` comment.** Several in this tree carry hand-written
   justifications.
7. **No new provider tool declarations.** `MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1 = 20`
   (`agentProviderTurn.ts:502`), 18 used. This lane needs none: it adds no provider-reachable
   capability whatsoever. If you conclude otherwise, that is a stop-and-escalate.

---

## 1. Evidence

### 1A — The capture substrate: what a "command" actually is here

The brief pointed at `src/lib/automation/recipe/commandManifest.ts` as "the single source of truth
for the automation command surface". **That is true but it is the wrong surface for this lane.**
Its header (`:1-21`) scopes it to the *bridge*: `AUTOMATION_BROWSER_API_METHODS`,
`AUTOMATION_EVENT_COMMANDS`, `parseAutomationCommand`, the `AutomationBridge` dispatch. It holds
**36 entries** (`grep -c '^  {' commandManifest.ts`) — `window.gimpshopAutomation` methods and DOM
events, not editor menu commands. Nothing a human clicks in the editor appears in it.

The semantic editor-command registry the brief describes is a different pair of files, and the
ideation's numbers for it are **confirmed exactly**:

- `editorCommandCatalogPin.ts` holds **423** pinned rows (`grep -c '^  { group:'`). By `sideEffect`:
  **268 `reversible-edit`**, 75 `view`, 60 `external`, 20 `destructive`. By confirmation: 343 `false`,
  80 `true`. The 423 and 268 figures the brief asked me to confirm-or-correct are **correct**.
- Ids are pinned precisely because a rename would silently re-key a saved artifact. The header at
  `:20-37` is explicit: `id` "is the load-bearing field: changing one silently breaks every stored
  recipe, procedure, and agent transcript that names it", and "DO NOT hand-edit rows to make a
  failing test pass." Regeneration is
  `UPDATE_EDITOR_COMMAND_PIN=1 npx vitest run src/ui/layout/MenuBar.commandCatalogPin.test.tsx`.
- **Headless parameter schemas: exactly 22.** I enumerated `EDITOR_COMMAND_PARAMETERS_V1`
  (`editorCommands.ts:280`) at runtime via `vite-node`. It is 21 photo actions from
  `photoActionCommandParameters()` (`wholeLayerFilterParams.ts:279-287`) plus
  `editor.select.color-range`. The "~22" figure is **exact**, and the 21 are all
  `editor.image.*` whole-layer filters (`adaptive-equalize-clahe`, `dehaze`, `median-filter`,
  `quantize-colors`, `retinex-msrcr`, `surface-blur`, …).

**But the 22-command scope the brief offered as a fallback is the wrong axis and I recommend against
it** (see §3). Those 22 are *dialog-backed whole-layer filters*, i.e. destructive pixel bakes. They
are not what "edit one photo the way you always do" produces, and — decisively — none of them is
expressible as a recipe step at all (§1B).

### 1B — The output format: what a saved artifact can actually express

There are **two** durable artifacts in this repo, and the brief's framing conflates them.

**(i) Reviewed Procedure V2/V3.** `agentProcedureV2.ts:48-51` is the whole tool registry:

```ts
export const AGENT_PROCEDURE_V2_REGISTRY = Object.freeze({
  'gimpshop.get_status': …,
  'gimpshop.inspect_image': …,
  'gimpshop.set_layer_properties': …,
});
```

V3 (`agentProcedureV3.ts`) adds control flow, roles, target sets, assertions and instructions on top
of that same tool set — its header calls it a "Closed, audit-only Procedure V3 import/compiler
boundary" with "no binding, execution, preview, job, or provider authority" (`:1-3`). The
run→procedure recorder states the consequence in one comment, `agentRunProcedureRecorder.ts:63-64`:

```ts
/** The only Agent Run mutation the V3 language can express today. */
const EXPRESSIBLE_TOOL = 'gimpshop.set_layer_properties';
```

with `add_adjustment`, `manage_effect`, `apply_recipe`, `apply_portable_look`, `add_text_layer`,
`manage_selection`, `manage_layer_stack` all listed as `KNOWN_INEXPRESSIBLE_TOOLS` (`:77-85`) and the
spatial classes refused by policy (`:70-76`). **A Procedure can express layer visibility, opacity and
blend mode. That is the entire mutation vocabulary.** A hand edit of a photo — curves, a filter, a
crop, a brush stroke — is 0% expressible as a Procedure. Also note the cap
`MAX_AGENT_RUN_PROCEDURE_V3_MUTATIONS = 4` (`:56`).

**(ii) `AutomationRecipe`.** `recipeTypes.ts:149-161` is far wider: `apply-photo-action`,
`apply-look-preset`, `apply-layer-style-preset`, `apply-text-style-preset`, `add-text-layer`,
`set-foreground-color`, `set-background-color`, `resize-canvas`, `fit-to-window`, `export`,
`operator-note`, plus the three **minted** step types from ADR 0030 (`:144-147`):
`minted-effect-add`, `minted-adjustment-add` (both `{ op, scope, params?, opacityBps? }`), and
`minted-layer-property` (`{ visible?, opacityBps?, blendMode? }`).

**The recipe is the artifact the project batch pipeline consumes** — `runtime.ts:195`
`runProjectBatch(recipe, documents, …)`, called at `:851`, with
`assertMintedStepReplayAuthority(runnableRecipe)` re-asserted at `:590`. Round-trip export/import
through the review door is `docs/AUTOMATION.md:845-850`.

**Falsified premise, stated plainly.** The brief says the recorded artifact "is exactly what the
trust dial's milestone mode and the project batch pipeline already consume." Those are two different
artifacts. The batch pipeline consumes a **recipe**; the trust dial's milestone mode consumes a
**Procedure** — `agentTrustPolicy.ts:201` reads
`if (await procedureMilestoneEligibilityV1(milestoneEvidence)) return available(PROCEDURE_M);`. A
minted history recipe cannot arm milestone mode, and a Procedure cannot carry a hand edit. **This
lane can deliver the batch half and cannot deliver the trust half.** Say so in the product copy.

**Second falsified premise: "with parameter slots."** Recipes do have parameters
(`AutomationRecipeParameter`, `recipeTypes.ts:173-179`) and templating (`PARAMETER_TOKEN_PATTERN`,
`recipeValidation.ts:114`, substituted at `:733`). **Minted steps are excluded from it by design.**
`recipeValidation.ts:365` — "Frozen reviewed values only: bounded, JSON-plain, and never parameter
tokens" — and `:396` errors with "must be a short literal string without parameter tokens". ADR 0030
§Decision states the rationale directly: "Params are frozen reviewed values … They are never
templates." Parameter slots over a demonstrated edit are an **ADR 0030 amendment**, and AX28 has no
ADR assigned in north-star §4. See §2.

### 1C — The history source: how a command is recorded, and why replay is faithful

`Command` (`src/state/history.ts:1-21`) is `{ label, do, undo, icon?, memoryBytes?, coalesceKey?,
dispose?, recipeMintWitness? }`. `do`/`undo` are opaque closures — **there is nothing structural in a
history entry to compile from.** `label` is presentation copy and the recorder header
(`historyRecipeRecorder.ts:3-4`) forbids parsing it: "History labels are presentation copy, never an
instruction grammar."

The only structured channel is `recipeMintWitness` (`history.ts:14-20`): "Local-only exact recipe
data attached by a trusted command producer." Its implementation is a symbol-branded WeakMap
capability (`historyRecipeMintWitness.ts:34-37`, records at `:6`), minted by
`createExactHistoryRecipeMintWitnessV1` (`:62`), plan-bound by
`bindHistoryRecipeMintWitnessPlanV1` (`:77`), and consumed at commit by
`consumeHistoryRecipeMintWitnessV1` (`:96`), whose fence is the security boundary of this whole
mechanism (`:98`):

```ts
if (!record || record.consumedBy || record.before !== before || record.revisionBefore !== before.revision
  || !record.plannedAfter || after.revision !== before.revision + 1
  || !committedSuccessorMatchesPlan(record.plannedAfter, after)) return null;
```

The design note above `bindHistoryRecipeMintWitnessPlanV1` (`:74-76`) is the rule that kills the
obvious naive design: "This is intentionally identity based: **re-inference from a subset of
user-visible fields cannot prove a compound successor.**" So a recorder that diffs before/after
documents to guess a step is architecturally forbidden here, not merely discouraged.

**Do non-destructive adjustment nodes carry their exact parameters? Yes — but not at the moment they
are created, and that is the crux of this lane.**

- `addAdjustmentLayer` (`editorStore.ts:4780-4809`) builds `createAdjustmentNode(type)` with
  **default** params, inserts a new adjustment layer via `insertLayer` and publishes through raw
  `executeCommand({ label, do, undo })` — **no options object, no witness.**
- `addEffectToActiveLayer` (`:4037-4063`) is the same shape onto `layer.effects`.
- The user then *tunes* the node. `setEffectParam` (`:4869-4873`) is a **per-parameter**
  `runDocumentCommand`. So one hand-authored Curves adjustment is `Add Curves adjustment layer`
  followed by N separate `Set …` history commands.
- A `minted-adjustment-add` step carries the **whole param record at once**. So a mechanical
  one-command-to-one-step recorder would emit "add Curves with factory defaults" and then a wall of
  blockers — an artifact that is *worse than useless*, because it looks like it recorded your edit
  and did not. **Coalescing an add plus its subsequent tunes into one final-valued step is the
  feature.** Everything else in this lane is plumbing around it.

Two facts that make the plumbing tractable:

- `commitDocumentChange` (`editorStore.ts:2560`) and `commitCompletedDocumentResourceCommand`
  (`:2589`) already accept and consume a witness (`:2582`, `:2612`); `executeCommand`
  (`:1466`) does not.
- The `+1` revision fence is satisfiable on the human path: `insertLayer`
  (`layerStateHelpers.ts:65-70`) returns `replaceLayers(...)`, and `replaceLayers`
  (`model/Document.ts:150-162`) ends in `pruneUnreferencedLutAssets(bumpRevision({…}))`. *Hypothesis
  to confirm:* `updateLayer` (`Document.ts:167`) does the same for the effect path.

### 1D — Existing tests and the bundle position

- `historyRecipeRecorder.test.ts` and `HistoryRecipeRecorderDialog.test.tsx` both already exercise
  the mint by hand-constructing an agent witness (`historyRecipeRecorder.test.ts:25-33`), including
  the negative that a compound successor is refused (`:56-61`). These are the files your mutations
  must turn red.
- **Bundle position — and this contradicts `.codex/ax3-bundle-runway.md`.** AX3's §3.2 table assigns
  AX28 to `agent-learn-lazy/`, charged to the 300 kB Agent budget. **That is wrong for this lane and
  you should not follow it.** AX28's surface is the History panel, not the Agent Run workspace. The
  dialog already has its own root: `vite.config.ts:387-388` emits
  `chunk.name === 'history-recipe-recorder'` to `history-recorder-lazy/`, which
  `check-bundle-budget.ts:506` charges to `NON_AGENT_ON_DEMAND_JS_GZIP_BUDGET_BYTES` (220 kB, with
  **5.74 kB** headroom per AX3 §1B). And the store-side edits land in `editorStore.ts`, which is
  **boot-critical**, where headroom is **0.92 kB** (`check-bundle-budget.ts:186`,
  `BOOT_GZIP_BUDGET_BYTES = 522 * KB`). *The tightest fence this lane can trip is boot, not agent.*
  `historyRecipeMintWitness.ts` is already statically imported by `editorStore.ts:2`, so extending it
  costs bytes but adds no new boot module.

---

## 2. Authority

**No new ADR. This lane is in charter under ADR 0030, and the charter is explicit.**
`0030-mint-only-recipe-steps.md` §Decision, "Producible only by the local mint", item 1:

> An operator may also invoke the local History recorder. It accepts only retained history commands
> whose **trusted local producer** attached an exact pre-existing recipe step under
> `operator-history-recipe-mint-v1`; it never parses labels, guesses values, or accepts provider
> data. … This grants no provider authorship or new grammar; it is a second trusted *local mint
> source*, not a second ingestion path.

The editor store's own adjustment/effect executors are trusted local producers in exactly the sense
ADR 0030 means. They are not provider-reachable, they author no grammar, and the values they attach
are literally the ones a human chose in the UI — which is a *stronger* form of "human-reviewed" than
the agent path's accept-the-proposal review. ADR 0030's whole stated worry (§Context) is "hand[ing]
every provider the ability to author arbitrary effect parameters into a durable batch lane"; a human
dragging a Curves control point is the opposite of that. No step type is added, no tag is added, no
ingestion path is opened, and `parseAutomationRecipeJson`'s unconditional `minted-step-not-ingestible`
refusal (ADR 0030 §Decision item 3) is untouched.

**Three things in this area are NOT in charter. If you find you need one, STOP and escalate to the
orchestrator; do not mint an ADR number yourself.** North-star §4 assigns AX28 no ADR, and
`0047-0053` are RESERVED for Frontier M2-M7.

1. **Parameter slots / template tokens inside minted steps** — banned at `recipeValidation.ts:365`
   and by ADR 0030 §Decision ("never templates"). Delivering the brief's "parameter slots" requires
   amending 0030. Out of scope (§5.1).
2. **Any relaxation of `consumeHistoryRecipeMintWitnessV1`'s fence** (`:98`) or of
   `committedSuccessorMatchesPlan` (`:86-95`). These are the proof that a witness describes the
   commit it rode in on.
3. **Re-inferring a step from a document diff.** Forbidden by the design note at `:74-76`. If the
   supersession design in §3 cannot be built without diffing, the answer is to ship less, not to
   diff.

---

## 3. The decision

**Ship the smallest thing that makes "record a hand edit, replay it on forty photos" genuinely
work: three human producers plus node-keyed supersession.** Not a general demonstration compiler
over 423 commands — that artifact cannot exist, because 401 of those 423 commands have no recipe step
to be compiled into.

### 3.1 Add three operator producers to the witness factory

Extend `HistoryRecipeMintProducerV1` (`historyRecipeMintWitness.ts:8-15`) with exactly three members
and add the matching rows to `producerAllowsStep` (`:52-60`):

| new producer | admits step type | minted by |
| --- | --- | --- |
| `operator-add-adjustment` | `minted-adjustment-add` | `editorStore.addAdjustmentLayer` (`:4780`), scope `'document'` |
| `operator-add-effect` | `minted-effect-add` | `editorStore.addEffectToActiveLayer` (`:4037`), scope `'layer'` |
| `operator-layer-properties` | `minted-layer-property` | `setLayerVisibility` (`:3394`), `setLayerOpacity` (`:3783`), `setLayerBlendMode` (`:3882`) |

Each store action builds the step literal inline from values it already holds (`node.type`,
`node.params`, the requested visibility/opacity/blend value), JSON-cloned, and passes the witness
through the same consume-at-commit path the agent uses. `addAdjustmentLayer` and
`addEffectToActiveLayer` publish via raw `executeCommand`, which does not consume a witness —
*suggested*: consume in the action (you hold `before` and `after` there) and attach to the `Command`
object before handing it to `executeCommand`, mirroring `commitDocumentChange:2582`. If the
publication shape makes that impossible, **record a deviation and report it rather than teaching
`executeCommand` a new mutation path.**

### 3.2 Node-keyed supersession — the load-bearing piece

Add one nullable field to `HistoryRecipeMintLineageV1` (`:17-22`), *suggested* name
`supersedesKey: string | null`. Operator producers set it to the effect node's local id; agent
producers pass `null` and behave exactly as today.

- `setEffectParam` (`:4869`) — and the settle path `commitEffectParamChange` (`:899`) — mints a
  **fresh full-valued** `minted-adjustment-add` / `minted-effect-add` for that node, carrying the
  node's complete post-edit param record and the same `supersedesKey`. Nothing is re-inferred: the
  action already holds the node and the exact new value.
- `mintHistoryRecipeV1` (`historyRecipeRecorder.ts:81`), when the selected range contains several
  witnesses sharing a non-null `supersedesKey`, keeps **only the last** and emits **no**
  `duplicate-exact-step` blocker for the earlier ones. The recorder's existing all-or-nothing posture
  and per-command blocker list are otherwise unchanged.
- **The key must never leave the recorder.** It is a local node id — precisely the class of identity
  every boundary in this tree strips. It lives on lineage, not on the step; and note
  `historyRecipeRecorder.ts:119` folds lineage into recipe **tags** as
  `'history-parent:' + parentRecipeId` — the supersession key must not join it. Acceptance criterion
  6 pins this.

The visible consequence: adding Curves and dragging its curve records as **one** step carrying your
final curve, not one useless step plus a wall of blockers.

### 3.3 Say what was not recorded, in the dialog, in product copy

The dialog already lists blockers (`HistoryRecipeRecorderDialog.tsx:86-93`) and already refuses a
partial save. Two copy additions, and no new mechanism:

1. When a selected range contains **no** recordable command, replace the current
   "No recipe can be saved…" line with one that names what *is* recordable — adjustments, effects and
   layer properties — so an operator learns the boundary at the moment of refusal rather than
   guessing. (This is the IMP61F "make the refusal teach" pattern.)
2. State that the saved recipe replays on the **active layer** of each batch target (ADR 0030
   §Decision: layer scope replays on the active layer of the materialized single-layer batch source;
   document scope adds an adjustment layer). An operator who demonstrated on layer 3 of a stack must
   not be surprised.

### 3.4 What is deliberately NOT done

- **No brush, paint, crop, transform, selection, or mask recording.** No recipe step exists for any
  of them, and minting one is an ADR 0030 grammar change. They stay named blockers — which is the
  honest outcome the brief asked for, and it already works.
- **No whole-layer photo-action recording**, despite `apply-photo-action` existing as a step type and
  those being exactly the 22 parameterised commands. The step type carries `action` only
  (`recipeTypes.ts:150`), with **no params field** — so recording `median-filter(radius: 9)` would
  silently replay it at whatever the default is. A step that silently drops the number you chose is
  the trap this lane exists to avoid. Follow-up, with evidence, not this lane.
- **No parameter slots** (§2, §5.1).
- **No trust-dial / milestone integration** (§1B — wrong artifact).
- **No new Record/Stop transport control.** The existing range picker over `history.undoStack`
  (`HistoryRecipeRecorderDialog.tsx:66-68`) already answers "which part of what I just did", is
  retroactive (you need not have decided to record beforehand), and costs zero new state. A
  Record/Stop pair would be *more* UI for *less* capability. If the owner still wants the literal
  affordance, that is a separate, cheap follow-up over the same mint.

---

## 4. Scope — file ownership

An implementer lane may create or edit **only** these:

- `src/lib/automation/recipe/historyRecipeMintWitness.ts`
- `src/lib/automation/recipe/historyRecipeRecorder.ts`
- `src/lib/automation/recipe/historyRecipeRecorder.test.ts`
- `src/state/editorStore.ts`
- `src/ui/panels/HistoryRecipeRecorderDialog.tsx`
- `src/ui/panels/HistoryRecipeRecorderDialog.test.tsx`
- `docs/AUTOMATION.md` *(the History-recorder section only)*
- `CHANGELOG.md` *(`[Unreleased]`)*
- `.codex/ax28-demonstration-compiler.md` *(deviation blockquotes only)*

Everything else is out of bounds — explicitly including `PLAN.md`, `docs/adr/0030-*`,
`recipeTypes.ts`, `recipeValidation.ts`, `mintedSteps.ts`, `runtime.ts`, every `agent*Execution.ts`,
`AgentRunWorkspace.tsx` and its three region files, `check-bundle-budget.ts`, and `vite.config.ts`.
If you believe one must change, stop and say so in the report.

## 5. Out of scope — with reasons

1. **Parameter slots on a recorded artifact.** `recipeValidation.ts:365,396` and ADR 0030's "never
   templates" forbid it; amending 0030 needs an ADR this lane was not assigned (north-star §4).
2. **Anything Procedure V2/V3.** `agentProcedureV2.ts:48-51` admits three tools and one mutation;
   `agentRunProcedureRecorder.ts:64` names it. A hand photo edit is not expressible there, and
   `SaveRunAsProcedure.tsx` is the Agent-Run lane's file.
3. **Milestone mode / the trust dial.** `agentTrustPolicy.ts:201` gates on
   `procedureMilestoneEligibilityV1`, i.e. Procedure evidence. Wrong artifact (§1B).
4. **`apply-photo-action` recording** (§3.4) — the step type has no params field.
5. **Selection, mask, crop, transform, brush.** No step types; ADR 0030 grammar change.
6. **`3d-lut` effects.** `addLutEffect` (`editorStore.ts:4064`) writes `params.assetId` / `digest`
   pointing at a *document-local* LUT asset that a batch target will not have. Do not mint a witness
   for it; if the generic effect path would, refuse it explicitly and let it appear as a named
   blocker.
7. **Extending `executeCommand` into a new mutation publication path** (§3.1). Consume in the action.
8. **Any change to `consumeHistoryRecipeMintWitnessV1`'s fence or `committedSuccessorMatchesPlan`**
   (§2.2). Security boundary.
9. **A Record/Stop transport control** (§3.4) — the retroactive range picker is strictly better.
10. **Correcting `.codex/ax3-bundle-runway.md`'s root assignment for AX28** (§1D). Real and needed;
    AX3 is another lane's file. Put it in your report.
11. **`PLAN.md`.** Lane rule 2.

## 6. Acceptance criteria

1. `HistoryRecipeMintProducerV1` gains exactly three `operator-*` members and no more, and
   `producerAllowsStep` admits each for exactly one step type. *Check:*
   `grep -n "operator-add-adjustment\|operator-add-effect\|operator-layer-properties" src/lib/automation/recipe/historyRecipeMintWitness.ts`
   returns the union members and their `producerAllowsStep` rows, and nothing else in `src/`
   references them except `editorStore.ts`.
2. Adding an adjustment layer by hand, then changing one of its params, then opening the recorder
   over that range yields a **one-step** recipe whose params are the tuned values, with **zero**
   blockers. *Check:* a new `historyRecipeRecorder.test.ts` case asserting `stepCount === 1`,
   `blockers.length === 0`, and the tuned param value on `recipe.steps[0]`.
3. A command with no operator producer (e.g. a crop) still appears as a `missing-exact-step` blocker
   and still blocks the save. *Check:* an existing or new test asserting `recipe === null` when the
   range mixes a witnessed and an unwitnessed command.
4. The recorder's all-or-nothing contract is unchanged for agent-produced witnesses. *Check:* the
   pre-existing cases in `historyRecipeRecorder.test.ts:25-61` pass **unmodified** — if you had to
   edit one, say so loudly and explain why in the report.
5. Superseded earlier witnesses produce **no** `duplicate-exact-step` blocker, and a genuine
   duplicate (the same `Command` object selected twice) still does. *Check:* two tests, one each way.
6. No local node id reaches the emitted recipe. *Check:* a test asserting that
   `JSON.stringify(mint.recipe)` contains neither the effect node's id nor the layer's id, over a
   supersession chain — and specifically that `recipe.tags` gained no entry from the new field.
7. `3d-lut` effects are refused at mint (§5.6). *Check:* a test adding a 3D LUT effect and asserting
   it surfaces as a blocker rather than a step.
8. **Bundle: measured, twice, and reported.** *Check:* `npm run build` then
   `npx vite-node scripts/check-bundle-budget.ts` before the first edit and after the last; report
   all five numbers and the delta on each. The clean implementation baseline at `62eeddc3` measured
   **boot 521.23/524.00 kB and install-precache 1118.26/1122.00 kB** in the same build; both fences
   charge `assets/toolRegistry-*.js`, and boot has the smaller headroom. Per AX3 §3.5 item 2, a lane
   measuring **> 2 kB** on any fence stops and escalates. **Do not raise a fence, and do not add a
   `*-lazy` root** — `vite.config.ts` and `check-bundle-budget.ts` are out of bounds (§4).
9. Dialog copy names what is recordable and states the active-layer replay rule (§3.3). *Check:* the
   two strings exist in `HistoryRecipeRecorderDialog.tsx` and are asserted in its test.
10. `docs/AUTOMATION.md`'s History-recorder section describes the human path, and `CHANGELOG.md`
    carries an `[Unreleased]` entry. *Check:* `npm run docs:check` green; the diff shows both.
11. The full gate sweep is green: `npm run lint` (**0 errors, ≤33 warnings — the ceiling must not
    grow**), `npm run typecheck`, `npm run build`, `npx vitest run --no-file-parallelism`
    (baseline 871 files / ~11,158 tests / 1 skip), `npx vite-node scripts/check-bundle-budget.ts`,
    `npm run docs:check`, `npm run automation:check`, `npm run automation:artifacts:check`,
    `npm run agent:parity:check`, `npm run ui:contract:check`, `npm run test:e2e:agent-run`.
    **Never run `test:e2e:agent-run:live` — it is billed.**
12. **Agent parity:** this lane adds, removes, and re-keys **no** editor command, so
    `editorCommandCatalogPin.ts` must be byte-identical and no
    `agentCommandParityDecisions.ts` row changes. *Check:* `git diff --stat` shows neither file, and
    `npm run agent:parity:check` is green. If the pin test goes red, **do not regenerate it** — that
    means you changed a command surface you were not scoped to change.

## 7. Verification

Run the targeted tests during development and the full sweep once at the end, serially. Then produce
this mutation script — **a new assertion that has never been red is not trusted here.** For each:
apply, run the named command, quote the failing assertion text, then restore **byte-identically**
and record the file's `sha256` before and after.

- **M1 — the operator producer is not admitted.** In `producerAllowsStep`
  (`historyRecipeMintWitness.ts:52-60`), delete the `operator-add-adjustment` row.
  **Expected red:** criterion 2's test — `createExactHistoryRecipeMintWitnessV1` throws
  "History recipe witness producer cannot mint this step type." (`:70`). If it does not go red, the
  new producer is not actually gating anything.
- **M2 — supersession keeps the wrong end of the chain.** In the recorder's collapse, keep the
  **first** witness of a `supersedesKey` group instead of the last. **Expected red:** criterion 2's
  assertion on the tuned param value — it reads the factory default. This is the mutation that
  proves the feature, not just the plumbing.
- **M3 — supersession swallows a real duplicate.** Make the collapse ignore `supersedesKey` and
  dedupe by producer alone. **Expected red:** criterion 5's second test — the same `Command` selected
  twice no longer reports `duplicate-exact-step`. This proves the new path did not weaken the
  existing `consumedCommands` guard at `historyRecipeRecorder.ts:92-96`.
- **M4 — the node key leaks.** Add the `supersedesKey` to the emitted recipe's `tags` beside the
  `history-parent:` entries (`historyRecipeRecorder.ts:119`). **Expected red:** criterion 6.
- **M5 — the all-or-nothing posture is broken.** In `mintHistoryRecipeV1` (`:112`), change
  `blockers.length === 0 && steps.length > 0` to `steps.length > 0`. **Expected red:** criterion 3,
  and at least one pre-existing case in `historyRecipeRecorder.test.ts`. **If no pre-existing test
  goes red, say so in the report** — that would mean the shipped all-or-nothing contract is protected
  only by the case you just wrote.
- **M6 — the commit fence still bites.** Do **not** edit
  `consumeHistoryRecipeMintWitnessV1`. Instead, in the operator mint path, bind the plan to a
  *different* successor document than the one committed. **Expected red:** the witness is `null` at
  commit, so the command carries none and the recorder reports `missing-exact-step`. Add a test that
  asserts exactly this if none exists. This is the proof that the human path did not sneak around
  the fence the agent path is held to.

**What this proof does NOT establish — restate each of these as a non-claim in your report:**

- It does not show that a recorded recipe *produces a good edit* on the other forty photos. Nothing
  in this lane measures output quality; layer scope replays on the active layer of a materialized
  single-layer batch source (ADR 0030), which may not be the layer the operator demonstrated on.
- It does not establish that the recorded params are replayable for **every** op. Params are
  re-parsed at execution through the closed agent grammars (`parseAgentAddAdjustmentV1` et al., ADR
  0030 §Execution), which **refuse rather than clamp**. An op whose UI admits values that grammar
  rejects will mint fine and fail at replay unless `validateAutomationRecipe` catches it at mint. Name
  in your report every op you actually exercised, and do not generalise beyond them.
- It does not prove the boot-bundle delta is safe on any machine but the one you measured on; quote
  the numbers, not an impression.
- The vitest and `test:e2e:agent-run` suites being green says nothing about the `shipped`, `live`, or
  `agentic` Playwright configs, which are separate and were not run.
- Nothing here touches the Agent Run workspace, the provider tool surface, or any ingestion path, so
  no claim is made about them in either direction.

## 8. Risks / known failure modes

1. **Boot budget.** 0.92 kB gzip of headroom (`check-bundle-budget.ts:186`) and the edits land in
   `editorStore.ts`. Keep step literals inline and small; do not import a new module into the store.
   This is the most likely way this lane goes red, and the fix is fewer bytes, never a bigger fence
   (`AGENTS.md` names fence-raising as the anti-pattern).
2. **The `+1` revision fence on the human path.** §1C argues `insertLayer` → `replaceLayers` →
   `bumpRevision` satisfies it, and flags `updateLayer` as unconfirmed. If a human path publishes at
   an unbumped revision, `consumeHistoryRecipeMintWitnessV1` returns `null` and the witness silently
   vanishes — you get a green build and a feature that does nothing. **Assert the witness survives
   the commit in a test (M6's positive counterpart), do not assume it.**
3. **`committedSuccessorMatchesPlan` and non-document state.** `addAdjustmentLayer`'s `do` also sets
   `effectSoloTarget` and `selectedEffectId` (`:4805`). Those are store state, not document fields,
   so the JSON comparison at `:86-95` should be unaffected — *confirm it, because if the committed
   document differs from the plan in any field the witness dies silently, per risk 2.*
4. **Param records that the closed grammar refuses.** Curves control points, gradient stops, and
   channel-mixer matrices may not fit `AutomationMintedStepParamValue` (`recipeTypes.ts:113-118`) or
   the caps at `recipeValidation.ts:60-61` (≤32 keys, ≤256-char strings). This fails closed as
   `invalid-exact-step`, which is correct — but it means some hand edits still will not record.
   Enumerate which ops you verified and say plainly which you did not.
5. **Supersession across an undo.** If the operator adds Curves, tunes it, undoes the tune, then
   records, the range holds two witnesses and the *later* one has been undone off the stack. The
   recorder reads `history.undoStack` (`HistoryPanel.tsx:508`), so this should be self-correcting —
   verify it, and if it is not, refuse rather than record a value the operator undid.
6. **The dialog's own honesty.** Collapsing steps means the preview list is shorter than the range
   the operator selected. Without copy explaining why, that looks like silent dropping — the exact
   trap this lane exists to close. The preview must make supersession legible.
7. **Scope creep into `apply-photo-action`.** It will look like a cheap win once the mint is open. It
   is §3.4's silent-parameter-drop trap. Leave it.
8. **`docs/AUTOMATION.md` and the generated docs.** `docs/generated/*` and `automation-agent-kit/*`
   are regenerated, never hand-edited
   (`npm run automation:manifest && npm run automation:agent-kit`). They are not in §4; if
   `docs:check` demands a regeneration, stop and report rather than editing generated files.

## 9. Report

Return, in this order: the diff summary per file; the six mutation results with the quoted failing
assertion text and the before/after `sha256` for each restored file (or, for M5, the explicit
statement that no pre-existing test went red, and why); all five bundle numbers before and after with
the delta on each; the exact list of adjustment/effect ops you actually exercised end-to-end and the
ones you did not; every deviation you recorded as a dated blockquote in this file; every non-claim
from §7 restated in your own words; the correction the orchestrator should apply to
`.codex/ax3-bundle-runway.md` §3.2 (AX28 belongs to `history-recorder-lazy/` and boot, not
`agent-learn-lazy/`); and the `PLAN.md` paragraph the orchestrator should apply — including the plain
statement that the brief's "reviewed Procedure with parameter slots" and "arms milestone mode"
outcomes were **not** delivered, because ADR 0030 forbids template tokens in minted steps and the
milestone gate reads Procedure evidence, not recipes.

---

> **ORCHESTRATOR AMENDMENT (2026-08-27) — binding. THIS LANE IS BLOCKED. Do not start it.**
>
> A forecast pass measured this lane **red across its entire band on install-precache**: low **+0.63 kB**,
> expected **+0.89 kB**, against **0.18 kB of headroom** — and, unlike every other blocked lane, **no
> chunking decision can move those bytes.** `editorStore.ts` and the mint witness share
> `assets/toolRegistry-*.js`, which is both a modulepreload **and** precached, and the mint must run
> **synchronously at command commit inside the store**. There is no lazy boundary to hide behind.
>
> **Two corrections to the spec while it waits.** Acceptance criterion 8 names only **boot**; the real
> and larger overrun is **install-precache**, and its quoted 0.92 figure is stale. Rewrite AC-8 to name
> install-precache with a measured number before this lane is ever handed out.
>
> **Also record what a sibling already found, because it shrinks the lane substantially:** a
> History→recipe recorder with honest per-command blockers and all-or-nothing refusal **already ships**
> (`historyRecipeRecorder.ts`, `HistoryRecipeRecorderDialog.tsx`, and its button in the History panel).
> The only real gap is that **every witness producer is an agent executor, so no hand gesture is
> recordable**. Two of the lane's stated goals are additionally **impossible as written**: ADR 0030 and
> `recipeValidation.ts` ban template tokens in minted steps, so "a Procedure with parameter slots"
> cannot exist; and milestone mode and project batch consume **different artifacts**, not the same one.
>
> **The honest options, none of which a lane may choose for itself:**
> 1. **Its own measured install-precache reprice**, with AX28's number as the justification — a separate
>    deliberate act, argued the way the 300→355 Agent reprice was, and against the budget
>    `check-bundle-budget.ts` calls the one to defend hardest.
> 2. **Cut to ~3 mint sites (~0.45 kB)** — still over 0.18, and it drops supersession, which is the
>    lane's load-bearing piece.
> 3. **Do not run it.**
>
> Until the owner rules, this lane stays unstarted. That is the correct outcome: shipping it would mean
> either a silent precache overrun or a fence raised to fit a feature, which `AGENTS.md` names as the
> anti-pattern.

---

> **OWNER RULING (2026-08-28) — this lane is UNBLOCKED. It supersedes the 2026-08-27 amendment above,
> which stands only as the record of why it waited.**
>
> **The budget was raised for this lane, deliberately.** Boot is repriced **522 → 524 kB** and
> install-precache **1120 → 1122 kB** (`scripts/check-bundle-budget.ts`, with the measured argument in
> the constant's own comment). Measured headroom at the time of writing: **boot 2.75 kB, precache
> 3.65 kB** against boot 521.25 / precache 1118.35. Your forecast band of **+0.63 to +0.89 kB** fits
> both, with room left for AX31 and the AX15a decision.
>
> **Correction to the previous amendment, and it matters for how you measure.** It called
> install-precache "the real and larger overrun". That is true of magnitude and **false about which
> fence breaks first.** `assets/toolRegistry-*.js` is **both a modulepreload and an install-precached
> chunk** — verified in `dist/index.html` and `dist/precache-manifest.json` — so every byte you add
> there is **charged to boot AND to precache**. At the old fences your expected +0.89 kB reddened
> **boot** at 522.14 while precache, with 1.65 kB free, would have passed. **Measure and report both
> axes as a same-HEAD pair, and treat boot as the one that will catch you.**
>
> **DECISION 1 — scope: build the FULL mint coverage, and keep supersession.** Add mint witnesses at
> the real hand-gesture sites (`editorStore.addAdjustmentLayer` `:4780` scope `'document'`,
> `editorStore.addEffectToActiveLayer` `:4037` scope `'layer'`, and the layer-property path), so a
> person's own edits become recordable. **The ~3-site cut is explicitly rejected**: it drops
> supersession, which this spec itself calls the load-bearing piece, and the budget to keep it now
> exists. Do not trade a real capability for bytes that have been paid for.
>
> **DECISION 2 — wiring: mint synchronously in `editorStore`, following the existing pattern.**
> `historyRecipeMintWitness.ts` is already statically imported by `editorStore.ts:2`, so you are
> extending a module that is already resident, not adding one. A split "sync capture, lazy compile"
> design was considered and **not** chosen: it might have cost near-zero boot, but it is unproven and
> the simpler path is affordable now. Do not invent that split on your own initiative.
>
> **DECISION 3 — the two goals that are impossible as written are CUT from this lane. Do not attempt
> either, and do not treat their absence as incomplete work.**
> 1. **"A Procedure with parameter slots" cannot exist.** ADR 0030 and `recipeValidation.ts:365` ban
>    template tokens inside minted steps.
> 2. **Milestone mode and project batch consume different artifacts**, not the same one, so a single
>    minted artifact cannot arm both.
> Record both as dated deviation blockquotes citing this ruling, and say plainly in your report that
> they were cut by decision rather than missed.
>
> **DECISION 4 — most of what this spec describes ALREADY SHIPS. Do not rebuild it.** The
> History→recipe recorder, its honest per-command blocker list, and its all-or-nothing refusal already
> exist (`historyRecipeRecorder.ts`, `HistoryRecipeRecorderDialog.tsx`, and the History-panel button).
> **The one real gap is that every witness producer is an agent executor, so no hand gesture is
> recordable.** Closing that gap is the entire lane. If you find yourself writing a recorder, a dialog,
> or a blocker list, stop — it is already there and you are duplicating it.
>
> **Rewrite acceptance criterion 8** as the previous amendment required: name **both** boot and
> install-precache, with measured same-HEAD numbers, replacing the stale 0.92 figure.
>
> **No new ADR.** This lane is in charter under ADR 0030 §Decision, "Producible only by the local
> mint", item 1. Do not mint an ADR number.

> **ADDENDUM TO THE OWNER RULING (2026-08-28) — the fences do not move again for this lane.**
>
> The reprice above was granted once. **There is no third fence move.** Measured headroom after
> AX15a and AX18 landed: **boot 1.97 kB, install-precache 2.85 kB**, against your forecast band of
> +0.63 to +0.89 kB. That fits with margin, and the margin is not yours to spend either — AX31 is
> still running.
>
> **If your measurement comes in over that, the answer is lazy or wait — never a raised fence.** Do
> not propose a reprice, do not argue for one in your report, and do not treat the budget's recent
> movement as precedent that it will move again. See the new rule in `AGENTS.md` ("Dormant code does
> not get boot bytes"): a fence raised to fit a feature is the named anti-pattern, and this program
> has now done it once and written down why it should not have.
>
> This lane is the strong case for spending the bytes — it makes a person's own edits recordable,
> which is a reachable, user-visible capability, not dormant substrate. Keep it that way: **if any
> part of what you build cannot be reached by a person through the shipped UI, that part must be
> lazy or must not land.**
> **DEVIATION (implementation, 2026-08-28):** The requested “Procedure with parameter slots” outcome
> is cut by the 2026-08-28 OWNER RULING, Decision 3(1), rather than missed. ADR 0030’s frozen-value
> decision and `recipeValidation.ts:365` forbid template tokens inside minted steps, so AX28 keeps the
> existing device-local recipe artifact and adds no Procedure or parameter grammar.

> **DEVIATION (implementation, 2026-08-28):** The requested single artifact that also arms milestone
> mode is cut by the 2026-08-28 OWNER RULING, Decision 3(2), rather than missed. Project batch consumes
> a recipe while milestone mode consumes Procedure evidence, so AX28 changes neither milestone mode
> nor the trust dial.

> **DEVIATION (implementation, 2026-08-28):** §3.1 names `setLayerOpacity` as the layer-opacity mint
> site, but the real Layers-panel gesture is `beginLayerOpacityChange` → `previewLayerOpacity` →
> `commitLayerOpacityChange` (`LayersPanel.tsx:1537-1571`), and repeated previews leave a successor
> more than one revision past the gesture predecessor. AX28 covers both the direct setter and the real
> settle path; the settle path publishes the exact final preview at `draft.before.revision + 1` before
> consuming its witness, preserving ADR 0030’s commit fence.

> **DEVIATION (implementation, 2026-08-28):** Acceptance criterion 10 refers to an existing
> History-recorder section in `docs/AUTOMATION.md`, but the live file has no such section or History
> recorder text. AX28 adds the scoped subsection under `## Recipe Contract` instead of pretending an
> absent section was updated.
