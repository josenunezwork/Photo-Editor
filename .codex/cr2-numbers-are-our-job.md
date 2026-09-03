# cr2-numbers-are-our-job — Direction words become visible shipped values

When a photographer says “make it warmer,” GIMPshop Web should choose a modest value from its own reviewed preset table, show the exact value before approval, and apply it through the same reversible local edit path that already exists. CR2 removes the demand that the photographer invent internal floats; it does not let a model invent them, relax a refusal into guesswork, add provider traffic, or create another execution channel.

## Binding lane rules

The implementation lane that inherits this specification is bound by these rules.

1. **READ FIRST, in order:** `AGENTS.md` (§ Directory layout, § Session hygiene, § Guardrails); `PLAN.md` § Open work; `docs/agents/spec-authoring.md` in full; `.codex/north-star-canvas-reply.md` in full; this specification in full; `.codex/cr1-canvas-reply.md` in full after it exists; `docs/adr/0021-plan-scoped-step-authority.md`; `docs/adr/0027-local-planner-clause-synthesis.md`; `docs/adr/0034-shipped-preset-plan-steps.md`; `docs/adr/0066-centaur-turn-human-step.md`; `docs/agents/bundle-audit.md` §5; and `docs/agents/e2e-discipline.md` §1. Re-read every source and test pin named here before editing.
2. **Do not edit planning indexes.** Do not edit `PLAN.md`, `.codex/README.md`, the Canvas Reply north-star, or any ADR. The orchestrator owns those files and must mint the ADR amendment in §2. This spec may receive dated `DEVIATION (implementation, …)` blockquotes only, as required by the repository's historical-spec contract; no other spec prose may change. Hand back the README row and PLAN paragraph from §13.
3. **Ownership is absolute.** Edit only the Cut 1 positive list in §8. A file absent from that list is out of bounds. The later “Your Usual” delta has separate ownership and is not implementation permission in this lane.
4. **Spec-then-falsify.** Every path, symbol, line number, test count, and measured byte number in this document is a 2026-09-03 planning hypothesis. The design in §3 is suggested until that re-read; deviate only when source requires it, with the justification recorded in the implementation report. If source differs, stop that assumption and record exactly:

   > **DEVIATION (implementation, YYYY-MM-DD): assumed …; source says …; implemented/refused …**

   Do not silently preserve a false premise.
5. **Merge after CR1.** Rebase onto the landed `cr1-canvas-reply` implementation before touching the shared workspace bridge. CR1 owns the agent-agnostic transient canvas slot, phone peek state, and announcement contract. CR2 may feed CR1's public seam; it may not reopen or duplicate CR1's canvas design. If the landed seam cannot accept a preset-backed plan proposal without widening authority, leave the card-and-execution cut working, report the exact mismatch, and return the canvas hookup to the orchestrator.
6. **Keep the authority shape.** Key every new route on `runSource === 'local-planner'`. Preserve provider UI and transport bytes. A plan is inert until `Approve Plan`; a mutation still needs the exact ADR 0021 `approvedPlanStep`, parser admission, mutation checkpoint, commit witness, and native undo entry.
7. **Land and verify the same tree.** Preserve unrelated user changes; never use `git add -A`. Run the targeted gates in §10, the mutation proof in §11, and the byte before/after contract. The orchestrator alone runs the serial integration gate and fast-forwards the gate-swept commit.

## 1. Evidence

Raw-material citations in this section resolve against `/private/tmp/claude-501/-Users-josenunez-Projects-Photo-Editor/69e1b48e-f82e-4252-accf-255cdbf16fcb/scratchpad/magic/`. They are dated hypotheses only; every product claim below is re-checked against the repository source.

### 1.1 The requested product cut is narrow

The Canvas Reply north-star diagnoses the typed-number wall and requires values to remain typed, shipped, or authored by a human gesture (`.codex/north-star-canvas-reply.md:45-56`, `:109-138`). Its CR2 row asks for `incomplete-command` to become a keyless plan carrying a pinned `presetId`, after CR1 only for the on-canvas moment (`.codex/north-star-canvas-reply.md:157-168`). The raw synthesis narrows the visible moment to warmer, cooler, sharper, and a touch of vignette, while keeping “Make it pop somehow.” as a refusal (`fleet-synthesis.md:39-44`). The judged proposals converge on the same first cut: reuse the existing preset and approved-plan path; do not widen to all registry operations or ship the scrub handle here (`fleet-proposals.md:4-13`, `:72-81`).

The seven-reader map independently identifies shipped preset inference as the small, keyless-safe relaxation and identifies “make it warmer” / “sharpen it” as the current typed-number wall (`fleet-maps.md:49-58`, `:120-133`). Source below confirms the mechanism while correcting the map's default-seat and exact-routing assumptions.

Fresh source supports the small cut:

- `AgentLocalPlannerIntentIdV1` has 15 closed intents: five adjustment families, six effects, and four layer-property families (`src/lib/automation/agent/local/agentLocalPlannerLexicon.ts:42-57`, `:228-408`).
- `AgentPlanPresetIdV1` has 23 shipped ids, and `AGENT_PLAN_PRESETS_V1` resolves only exact ids (`src/lib/automation/agent/plan/agentPlanPresets.ts:45-68`, `:140-417`).
- The local planner contains no preset routing today. Its contract is deterministic and provider-free (`src/lib/automation/agent/local/agentLocalPlanner.ts:1-43`).
- The run source is selected explicitly in the workspace; companion builds can default to Gemini, so CR2 must not equate “default” with “keyless” (`src/ui/automation/agentRun/AgentRunWorkspace.tsx:700-755`, `:3940-4009`; `.codex/north-star-canvas-reply.md:71-74`, `:206-217`).

### 1.2 The current refusal and its two funnels

The current user-facing refusal is, verbatim:

> The local planner could not derive one complete bounded command from this goal, so it refuses rather than guessing. State the operation, target, and every value explicitly.

It is centralized at `src/lib/automation/agent/local/agentLocalPlanner.ts:177-211`. Build outcomes deliberately distinguish `incomplete-command`, `target-unavailable`, and `no-op` (`src/lib/automation/agent/local/agentLocalPlannerLexicon.ts:697-712`). Adjustment construction returns `incomplete-command` when a mentioned value is missing or invalid, returns it again when no parameter was bound, and returns `no-op` for an all-zero edit (`src/lib/automation/agent/local/agentLocalPlannerLexicon.ts:714-791`). Effect construction likewise requires its numeric registry parameters and separately detects identity effects (`src/lib/automation/agent/local/agentLocalPlannerLexicon.ts:815-845`).

The two planner funnels currently collapse `incomplete-command` and `no-op` to `no-safe-action`, while retaining a separate `target-unavailable` refusal:

1. Synthesized/stepped plans build their mutation row at `src/lib/automation/agent/local/agentLocalPlanner.ts:670-771`; the collapse is at `:756-760`.
2. The ordinary matched-intent path builds at `src/lib/automation/agent/local/agentLocalPlanner.ts:1037-1055`; the collapse is at `:1051-1055`.

The measurable-bound rejection at `src/lib/automation/agent/local/agentLocalPlanner.ts:1057-1061` is a separate safety refusal and is not part of CR2.

> **DEVIATION (planning, 2026-09-03):** The brief says the existing `agentLocalPlanner.test.ts` “no-value cases” are plural. The current file has one explicit sole-intent no-value fixture, “Add an exposure adjustment to the whole image.”, at `src/lib/automation/agent/local/agentLocalPlanner.test.ts:784-790`. Cut 1 deliberately flips that fixture and adds a table-driven case for every supported route; it does not claim multiple old fixtures already exist.

### 1.3 A plan cannot literally contain only one wire row

The protocol fixes plans at two through eight rows and permits an optional `presetId` on each row (`src/lib/automation/agent/agentRunProtocol.ts:245-249`, `:269`, `:928-940`). The parser rejects a plan with fewer than two rows (`src/lib/automation/agent/run/agentRunPlan.ts:263-268`). The existing single-intent planner consequently proposes a read-only inspect row plus one edit row (`src/lib/automation/agent/local/agentLocalPlanner.ts:957-1017`).

> **DEVIATION (planning, 2026-09-03):** The north-star and synthesis call this a “one-step” plan (`.codex/north-star-canvas-reply.md:165`; `fleet-synthesis.md:41`). Source requires at least two wire rows. CR2 defines “one-step” as **exactly one mutating preset-backed step**, preceded by the grammar-required read-only baseline row. It does not weaken the two-row minimum.

Plan proposals are also first-turn-only: `planTurn !== 1` is rejected as `plan-not-first-turn` (`src/lib/automation/agent/run/agentRunPlan.ts:484-499`). The planner's first turn can emit the inert plan at `src/lib/automation/agent/local/agentLocalPlanner.ts:686-717`; after approval it returns to the same deterministic planner to construct the admitted act.

> **DEVIATION (planning, 2026-09-03):** Routing only at the two act-time `no-safe-action` return statements cannot mint the requested plan, because a new plan after an approval turn is inadmissible. Cut 1 resolves the typed `incomplete-command` before the first observe, carries the resulting `presetId` on the initial plan's mutation row, and recomputes the same route at both mutation builders after approval. Both funnels change; neither creates a second-turn plan.

> **DEVIATION (planning, 2026-09-03):** A separable phrase such as `make it warm and sharpen it` is not currently an immediate ambiguity refusal: source emits a three-row preset-free synthesized plan (`src/lib/automation/agent/local/agentLocalPlanner.test.ts:947-982`). Giving both mutation rows presets would exceed CR2's one-mutation authority count. Cut 1 leaves that existing multi-step plan and its later incomplete-command refusal unchanged; it adds no `presetId` and no execution relief to the synthesized run.

### 1.4 The preset value source and admission path already ship

The 23-id table includes the concrete bundles CR2 needs:

- `warm-subtle`: “Warm slightly”, color-temperature `{ temperature: 0.18, tint: 0.04 }` (`src/lib/automation/agent/plan/agentPlanPresets.ts:141-155`).
- `cool-subtle`: “Cool slightly”, `{ temperature: -0.18, tint: -0.04 }` (`:169-183`).
- `brighten-subtle` / `darken-subtle`: modest brightness bundles (`:184-206`).
- `contrast-subtle` / `contrast-punchy` (`:207-226`).
- `saturate-subtle` / `desaturate-subtle` (`:227-248`).
- `exposure-brighten` / `exposure-darken` (`:249-268`).
- `sharpen-crisp`: “Sharpen details”, `{ stdDev: 0.9, scale: 0.8, threshold: 0 }` (`:269-280`).
- `soften-subtle`, `clarity-boost`, and `vignette-subtle`, whose vignette label is “Add a soft dark vignette” (`:281-313`).

`admitAgentPresetPlanStepV1` converts an exact preset reference to the canonical act, display rows, and expectations (`src/ui/automation/agentRun/plan/presetPlanAdmission.ts:55-89`, `:151-217`). The workspace-facing `admitAgentPresetPlanStepsV1` is source-independent and rejects partial resolution (`:220-258`). The final act must match the displayed preset exactly, and plan evaluation remains pinned to those values (`:276-347`). Tests already cover all 23 ids, parser admission, source-independent batches, exact-act matching, and drift (`src/ui/automation/agentRun/plan/presetPlanAdmission.test.ts:48-97`, `:166-178`, `:190-210`, `:235-359`).

The workspace runs that admission for every plan proposal, including local ones, before plan review (`src/ui/automation/agentRun/AgentRunWorkspace.tsx:4149-4215`). It displays the admitted resolution, stores approval state, and restarts the planner turn only after the operator acts (`:4258-4327`). Before execution it rechecks the pending step and preset act for drift (`:4329-4363`).

> **DEVIATION (planning, 2026-09-03):** The north-star describes the preset table as “provider-plan-only” (`.codex/north-star-canvas-reply.md:50-51`, `:96`), and ADR 0034's prose has that scope. Runtime admission is not source-gated: `admitAgentPresetPlanStepsV1` is source-independent and `AgentRunWorkspace` applies it to every proposed plan. The missing delta is local-planner emission of `presetId`, not a new admission or execution authority.

> **DEVIATION (planning, 2026-09-03):** ADR 0034 names `src/lib/automation/agent/agentPlanPresets.ts`; the current module is `src/lib/automation/agent/plan/agentPlanPresets.ts`. The amendment and implementation use the current path.

### 1.5 The card already shows the repository's numbers

`PlanReviewCard` is a labelled, focusable region; it renders plan rows as an ordered list (`src/ui/automation/agentRun/plan/PlanReviewCard.tsx:53-56`, `:116-139`). A resolved preset row already renders the preset label, the exact suffix ` — shipped preset values`, and each concrete parameter value (`:200-225`). Its existing actions are `Approve Plan` and `Decline Plan` (`:320-335`). The component test pins “Warm slightly”, “shipped preset values”, temperature `0.18`, and tint `0.04` (`src/ui/automation/agentRun/plan/PlanReviewCard.test.tsx:492-551`) and separately pins heading focus (`:565-596`). No new card component or alternate copy channel is needed.

> **DEVIATION (planning, 2026-09-03):** The raw moment writes “Warm slightly · temperature 0.18 · tint 0.04 (shipped preset)” and “Sharpen crisp” (`fleet-synthesis.md:39-40`). Source owns the copy: the actual labels are “Warm slightly” and “Sharpen details”, and the card uses `— shipped preset values`. CR2 reuses those strings rather than creating a second presentation vocabulary.

### 1.6 Warm, warmer, and composite precedence are not as described

The color-temperature intent recognizes `warm`, `warmer`, `warmth`, `cool`, and `cooler` (`src/lib/automation/agent/local/agentLocalPlannerLexicon.ts:262-269`). The warm-vintage composite declares the three trigger terms `warm`, `vintage`, and `look` (`:441-461`), and composite matching requires **every** trigger (`:620-645`). Composite matching runs before single-intent matching (`src/lib/automation/agent/local/agentLocalPlanner.ts:893-901`). The current ambiguity pins include “warm sharpen photo” (`src/lib/automation/agent/local/agentLocalPlannerLexicon.test.ts:543-551`; `src/lib/automation/agent/local/agentLocalPlanner.test.ts:711-717`), while full warm-vintage precedence is separately pinned (`src/lib/automation/agent/local/agentLocalPlanner.test.ts:985-1004`).

> **DEVIATION (planning, 2026-09-03):** The critic and north-star say the warm-vintage composite already answers “warm this up” (`fleet-critic.md:51-53`; `.codex/north-star-canvas-reply.md:97`). Source requires `warm` + `vintage` + `look`; “warm this up” is not the composite. Cut 1 keeps the full three-term composite first, routes a standalone uniquely matched `warm` or `warmer` to `warm-subtle`, and keeps `warm` plus another intent ambiguous unless a complete composite matches.

The sharpen intent currently recognizes `sharpen`, `sharpness`, and `unsharp`, but not `sharper` (`src/lib/automation/agent/local/agentLocalPlannerLexicon.ts:272-283`).

> **DEVIATION (planning, 2026-09-03):** The binding product example says `sharper`, but the current lexicon cannot uniquely match that word. Cut 1 adds the exact whole-word term `sharper` to `adjust-sharpen`, then pins its positive route and its collision/negation behavior; it does not add fuzzy or registry-wide matching.

### 1.7 Existing starters teach internal floats

The current local-planner starter copy is:

| Intent | Current string, verbatim | Source |
|---|---|---|
| Exposure | `Set exposure to 1 stop.` | `src/ui/automation/agentRun/workspace/keylessLocalPlannerPresentation.ts:16-19` |
| Brightness and Contrast | `Set brightness to 0.1 and contrast to 0.1.` | `:19-21` |
| Vibrance | `Set vibrance to 0.1.` | `:21-23` |
| Color Temperature | `Set temperature to 0.1.` | `:23-25` |
| Sharpen | `Add a sharpen adjustment to the whole image with std dev 0.9.` | `:25-27` |
| Vignette | `Add a vignette effect to the whole image with amount -0.3, midpoint 0.5, roundness 0.5, and feather 0.6.` | `:25-26` |
| Clarity | `Add a clarity effect to the whole image with amount 0.3 and radius 40.` | `:30-32` |

`src/ui/automation/agentRun/workspace/keylessLocalPlannerPresentation.test.ts:18-37` currently proves one starter per intent but does not freeze these sentences. Cut 1 replaces and newly pins only these seven strings. The remaining eight intent starters are unchanged because CR2 supplies no safe direction-only mapping for them.

### 1.8 Refusals that must remain refusals

Two workspace tests submit `Make it pop somehow.` at the exact pins the lane brief names (`src/ui/automation/agentRun/AgentRunWorkspace.localPlanner.test.tsx:690`, `:717`) and assert the local refusal/recovery behavior across `:685-735`. They remain byte-for-byte semantic pins; CR5 owns the later fan behavior. Existing target-unavailable and bounded-goal cases remain refusals (`src/lib/automation/agent/local/agentLocalPlanner.test.ts:792-813`). The unsafe vocabulary and negation vocabulary remain closed (`src/lib/automation/agent/local/agentLocalPlannerLexicon.ts:416-424`, `:611-613`).

### 1.9 Mutation, rollback, and provider boundaries already exist

The local executor captures the exact admitted command and checkpoint before dispatch (`src/lib/automation/agent/local/agentLocalToolExecution.ts:672-715`). Commit evidence is rejected unless the expected document/revision transition is witnessed (`src/lib/automation/agent/execution/agentCommitWitness.ts:5-32`). Mutation checkpoints are minted and reverted by the existing run helpers (`src/lib/automation/agent/run/agentMutationCheckpoint.ts:130-203`). ADR 0021 allows parameter proof only inside an exact matching approved plan step (`docs/adr/0021-plan-scoped-step-authority.md:81-122`); `matchesApprovedPlanStep` compares tool, operation, target, and positive goal context (`src/lib/automation/agent/agentExecutionPolicy.ts:365-383`), and the add-adjustment path consumes that waiver (`:1513-1535`).

CR2 uses these primitives unchanged. It adds neither a direct apply call nor an eager preview mutation.

### 1.10 Phone, assistive technology, and the CR1 seam

The shared north-star contract requires a 375 × 812 form and says CR1 owns the below-900-pixel peek sheet (`.codex/north-star-canvas-reply.md:174-185`). Today the workspace is a full-height sheet below the desktop breakpoint (`src/ui/automation/agentRun/workspace/AgentWorkspaceShell.tsx:511-519`, `:740-766`), and `tests/e2e/touch-agent-run.browser.spec.ts:20-33`, `:368-414` exercises it at 375 × 812. CR2 executes without the CR1 transient canvas surface; after CR1, it supplies a preset-backed derived proposal through CR1's public agent-agnostic seam.

> **DEVIATION (planning, 2026-09-03):** The north-star says CanvasView exposes four live regions (`.codex/north-star-canvas-reply.md:181-185`). Current source exposes five—for guide, comparison, look, effect-solo, and history-scrub announcements—at `src/ui/canvas/CanvasView.tsx:7016-7037`. CR2 adds no sixth region and uses CR1's consolidated agent-agnostic announcement input.

### 1.11 Measured planning evidence and documentation drift

On the untouched 2026-09-03 lane baseline:

- `npx vitest run src/lib/automation/agent/local/agentLocalPlanner.test.ts src/lib/automation/agent/plan/agentPlanPresets.test.ts` passed **2 files / 83 tests**.
- `npx vitest run src/ui/automation/agentRun/plan/PlanReviewCard.test.tsx src/ui/automation/agentRun/AgentRunWorkspace.localPlanner.test.tsx` passed **2 files / 35 tests**.

The manual already says qualitative asks can resolve to local system constants and shows the 23 presets (`docs/manual/agent-run.md:227-280`), but later says starter effects name every setting and only typed values bind (`:310-347`). Runtime does not yet deliver the qualitative single-intent behavior. The implementation updates those paragraphs only after the runtime tests pass.

> **DEVIATION (planning, 2026-09-03):** The north-star's `331.42`/355 kB Agent-family figure is a dated hypothesis (`.codex/north-star-canvas-reply.md:127-133`), not a measurement from this planning lane. Heavy concurrent builds are forbidden here. The implementation lane must record fresh before/after five-number output under §6.

## 2. Authority

CR2 touches these north-star §4 constraints (`.codex/north-star-canvas-reply.md:109-138`):

| Constraint | CR2 treatment |
|---|---|
| 1. Provider seats byte-identical | Route only when the workspace source is `local-planner`. No provider transport, consent, arming, segment, or sharing-chip branch changes. Provider fixture snapshots must stay unchanged. |
| 2. One native undo + checkpoint + witness | The preset becomes the act inside the existing run. `agentLocalToolExecution`, `agentMutationCheckpoint`, `agentCommitWitness`, and the history command remain the sole commit path. |
| 3. The model never authors a number | A model authors neither a number nor an arbitrary preset payload. The deterministic local table selects an existing id; the repository owns its values; admission displays and fingerprints them; parser clamps revalidate them. |
| 4. Restore before autonomy | CR2 does not add autonomy. `Approve Plan` remains mandatory, so the AX21 restore-point precondition is not triggered. |
| 5. No durable authority | No new storage, grant, preference, or policy row. The plan and preset resolution have their existing run lifetime. |
| 6. Regions stay local | Cut 1 is whole-document only. A spatial qualifier refuses before plan emission; CR2 does not substitute the document for a requested region, or produce, persist, or egress a mask. |
| 7. Advice does not decide | No critic/prediction can select a preset. Only the goal's pinned intent/sign rule does; the human still approves. |
| 8. No speech | No speech or recognizer work. |
| 9. Bundle gates | Use the existing Agent Run lazy family, exact-pin the new source, preserve entry/boot/precache, and stop above 2 kB gzip. |
| 10. ADR 0068 | Add one focused routing module; do not split a large file merely for line count. |
| 11. Narrow/count/revoke | The amendment below is explicitly narrowed, counted, and revocable. |
| 12. No gesture resolves consent | No gesture is added. The existing explicit plan approval remains. |

The applicable north-star §5 renegotiation is the first row only: ADR 0027's “no typed value means refusal” and ADR 0034's provider-oriented scope become a repository-authored preset selected by the operator's words and shown before commit (`.codex/north-star-canvas-reply.md:140-155`). No consent, instant-autonomy, rolling-window, regional, canary, or durable-taste row applies to Cut 1.

> **DEVIATION (planning, 2026-09-03):** The judged “Numbers Are Our Job” refinement says the preset cut needs no ADR (`fleet-proposals.md:79-81`). The binding north-star and lane rules require an ADR 0034 amendment because its accepted prose scopes preset references to provider plan steps. CR2 therefore drafts the narrow amendment below and leaves minting to the orchestrator.

ADR 0027 currently requires values to come from the goal and says a value-less clause refuses (`docs/adr/0027-local-planner-clause-synthesis.md:79-97`). ADR 0034 already requires a fixed preset id, exact parameter equality, visible values, parser admission, and the ADR 0021 waiver (`docs/adr/0034-shipped-preset-plan-steps.md:48-118`, `:120-151`). The orchestrator must append the following narrow amendment to ADR 0034 and note that it supersedes ADR 0027 only for this enumerated case. The implementation lane must not mint or edit the ADR.

### ADR draft

> **Amendment — keyless direction-only preset routing (2026-09-03).** For `runSource === 'local-planner'` only, ADR 0034's preset-reference eligibility is **narrowed** to a frozen mapping from one uniquely matched local-planner intent and one unambiguous whole-word direction signal to an existing `AgentPlanPresetIdV1`. When and only when the direct local builder returns `incomplete-command` because the operator supplied no numeric token, the planner may place that existing `presetId` on an inert first-turn plan proposal; `target-unavailable`, `no-op`, malformed or partial numeric text, attempted parameter bindings, missing, reverse, or conflicting direction, unknown content residue, spatially qualified scope, unsafe or negated goals, multi-mutation synthesis, and layer-property goals never use this relief. The allowance is **counted** as exactly one preset-backed mutation step, plus the plan grammar's non-mutating baseline read, and remains **revocable** by Decline before execution, Stop or Start Over, goal or document invalidation, policy or parser refusal, plan-drift teardown, and native Undo after the checkpointed, witnessed commit. Before `Approve Plan`, the card shows the repository-authored preset label and every shipped value; the local planner and every model may author only the preset id, never a number. Execution still requires the matching ADR 0021 `approvedPlanStep`, existing parser clamps, mutation checkpoint, and commit witness; no provider request, tool, operation, target, budget, durable grant, or parallel execution channel is added.

This wording follows ADR 0066's rule that a decision may be narrowed, counted, and revoked but not silently deleted (`docs/adr/0066-centaur-turn-human-step.md:72-77`).

## 3. The decision

### 3.1 Cut 1 — resolve only a typed `incomplete-command`

Create `src/lib/automation/agent/local/agentLocalPlannerPresetRouting.ts`, a pure, provider-free routing module. It owns the frozen intent × sign-word table, numeric-presence veto, tie handling, and conversion from an existing preset id to the exact local-planner act. It imports the preset source of truth; it never copies parameter literals.

Reuse the lexicon's existing NFKC/lowercase/hyphen normalization at `src/lib/automation/agent/local/agentLocalPlannerLexicon.ts:714-721` by exporting one named helper and continuing to use it inside the lexicon; do not fork a nearly identical normalizer. The current bound-value grammar recognizes signed decimal digits at `:728-739`. CR2's fallback veto is deliberately more conservative than successful binding: it also treats percentage/fraction notation and explicit number words (`zero` through `ten`, `half`, `quarter`) as numeric attempts, so text that tried and failed to state a value never receives a substitute preset.

The route is a closed sentence grammar, not “find one sign word anywhere.” After normalization, every content token must be consumed by the one matched route, its intent words, a whole-document target phrase, or a small frozen filler set needed by the shipped starters (`make`, `it`, `this`, `the`, `photo`, `image`, `whole`, `document`, `a`, `an`, `bit`, `little`, `slight`, `slightly`, `touch`, `please`, `up`, `down`, `to`, `of`). Unknown residue refuses. An assignment cue next to any operation parameter (`is`, `=`, `:`, `at`, `to`, or imperative `set`/`change`) is an attempted binding and refuses when the direct builder did not succeed. This catches `temperature is`, `temperature banana`, `std dev:`, a dangling sign, and incomplete fractions instead of laundering them into a preset; the tests pin those exact shapes.

Finally, the route has a conservative whole-document scope veto matching or exceeding the existing deny-only policy vocabulary at `src/lib/automation/agent/agentExecutionPolicy.ts:385-403`: `only`, `background`, `foreground`, `logo`, `text`, `subject`, `region`, `selection`, `watermark`, `face`, `person`/`people`, `object`, `area`, `corner`, `edge`, `sky`, `skin`, `hair`, `eye`, `teeth`, and `layer` (including normal plurals) make CR2 ineligible. The new module owns and tests this deny list; it does not export authority or alter the policy module.

A representative internal shape is:

```ts
type AgentLocalPlannerPresetRouteRefusalV1 =
  | 'not-incomplete-command'
  | 'numeric-present'
  | 'attempted-binding'
  | 'negated'
  | 'reverse-qualified'
  | 'spatial-qualified'
  | 'unknown-residue'
  | 'no-route'
  | 'conflicting-route'
  | 'preset-mismatch'

type AgentLocalPlannerPresetRouteOutcomeV1 =
  | {
      kind: 'preset'
      intentId: AgentLocalPlannerIntentIdV1
      presetId: AgentPlanPresetIdV1
      act: Readonly<{
        tool: AgentLocalPlannerToolV1
        args: Readonly<Record<string, unknown>>
      }>
    }
  | {
      kind: 'refusal'
      reason: AgentLocalPlannerPresetRouteRefusalV1
    }
```

The public resolver receives the uniquely matched intent, normalized clause/goal, and original build result. It returns a preset only when **all** of these predicates hold:

1. The normal lexicon, composite, unsafe-term, target, and ambiguity rules have already run.
2. The direct builder returned exactly `incomplete-command`.
3. The original text contains no numeric token—digits, signed decimals, percentages, fractions, or the conservative number words above. A malformed, partial, or out-of-range attempted value is not silently replaced.
4. The text is not negated.
5. No reverse qualifier (`less`, `reduce`, `decrease`, `lower`, `remove`, `without`) governs a positive-only term such as `warm`, `warmer`, `sharpen`, `sharper`, `vivid`, or `vignette`. A phrase such as `less vivid` is conflicting even if another matched word points to the same preset.
6. The closed sentence grammar has no unknown residue and no spatial qualifier.
7. At least one pinned rule matches, and all matched rules resolve to one distinct preset id. Duplicate unqualified signals for the same id are allowed; conflicting ids refuse.
8. The preset's tool, operation, and document target match the intended command family. Any table/preset drift fails closed.

Direct construction always has precedence. A complete typed command behaves exactly as it does now, even if it also contains a sign word. `target-unavailable`, `no-op`, bounded-goal rejection, unsafe text, ambiguity, and unrecognized text never enter preset routing.

### 3.2 The pinned route table

Cut 1 supports seven whole-document numeric intents with 17 route rules selecting 14 of the existing 23 preset ids:

| Intent | Required whole-word signal | Preset id | Tie/exclusion rule |
|---|---|---|---|
| `adjust-color-temperature` | `warm`, `warmth`, `warmer` | `warm-subtle` | Full `warm` + `vintage` + `look` composite wins before this table. |
| `adjust-color-temperature` | `cool`, `cooler` | `cool-subtle` | Warm and cool together conflict and refuse. |
| `adjust-brightness-contrast` | `brighten`, `brighter` | `brighten-subtle` | A typed brightness/contrast value wins. |
| `adjust-brightness-contrast` | `darken`, `darker` | `darken-subtle` | Bright and dark together conflict and refuse. |
| `adjust-brightness-contrast` | `contrast` plus `punchy` or `punchier` | `contrast-punchy` | The punchy rule outranks the generic contrast-increase rule. |
| `adjust-brightness-contrast` | `contrast` plus `add`, `increase`, `boost`, or `more` | `contrast-subtle` | Does not match when `punchy`/`punchier` is present. |
| `adjust-vibrance` | `saturate` or `vivid` | `saturate-subtle` | Conflicts with desaturation signals. |
| `adjust-vibrance` | `desaturate` | `desaturate-subtle` | Exact whole word; no substring match against `saturate`. |
| `adjust-vibrance` | `vibrance` or `saturation`, plus `add`, `increase`, `boost`, or `more` | `saturate-subtle` | Requires the intent noun and direction. |
| `adjust-vibrance` | `vibrance` or `saturation`, plus `decrease`, `lower`, `reduce`, `less`, `mute`, or `muted` | `desaturate-subtle` | Requires the intent noun and direction. |
| `adjust-exposure` | `exposure` or `stops`, plus `brighten`, `brighter`, `increase`, `raise`, `lift`, `boost`, or `more` | `exposure-brighten` | Bare `exposure` remains incomplete and refuses. |
| `adjust-exposure` | `exposure` or `stops`, plus `darken`, `darker`, `decrease`, `lower`, `reduce`, `drop`, or `less` | `exposure-darken` | Conflicting direction refuses. |
| `adjust-sharpen` | `sharpen`, `sharper`, or `unsharp` | `sharpen-crisp` | Add `sharper` to the intent lexicon; a second matched intent remains ambiguous. |
| `adjust-sharpen` | `sharpness` plus `add`, `increase`, `boost`, or `more` | `sharpen-crisp` | Bare `sharpness` refuses. |
| `adjust-vignette` | `vignette` plus `add`, `apply`, `touch`, `subtle`, `slight`, `little`, `soft`, or `dark` | `vignette-subtle` | Bare `vignette` refuses rather than assuming add/remove. |
| `adjust-clarity` | `clarity` plus `add`, `increase`, `boost`, or `more` | `clarity-boost` | Conflicts with clarity-reduction signals. |
| `adjust-clarity` | `clarity` plus `decrease`, `lower`, `reduce`, or `less` | `soften-subtle` | This is a shipped negative-clarity preset, not a new value. |

The route module's test compiles every row against `AGENT_PLAN_PRESETS_V1` and proves its preset tool/op/target family. No row may name an id outside the 23-id union. `warm-strong` is deliberately unused: “a bit,” “slightly,” and “noticeably” are not yet a complete, shared intensity grammar. Posterize, solarize, invert, sepia, and the layer presets are not direction-only magnitude fallbacks and remain explicit/composite paths.

> **DEVIATION (planning, 2026-09-03):** The judged refinement says “5 numeric adjustment intents” (`fleet-proposals.md:81`), while the binding synthesis explicitly includes vignette and the source has a direction-bearing clarity effect. Cut 1 covers the five adjustments plus vignette and clarity—seven intents—because each has an existing modest preset and a non-destructive whole-document act. It does not treat all 23 presets as eligible or widen to all effect/registry vocabulary.

### 3.3 Put the preset on the first inert plan

Extend the planner's internal `LocalPlanStepSpecV1.planStep` with the already-protocol-compatible optional `presetId` (`src/lib/automation/agent/local/agentLocalPlanner.ts:586-599`). For a uniquely routed single intent, call the existing stepped-plan construction before the ordinary observe-only return so turn 1 yields:

1. one read-only `inspect_image` baseline row; and
2. one mutation row with the existing tool/op/target plus `presetId`.

This routed qualitative case **auto-offers its inert plan even when `input.planArmed` is false**. That is intentional: the local workspace already admits local plan proposals with `armed: true` because no request leaves the device and the card remains the only approval (`src/ui/automation/agentRun/AgentRunWorkspace.tsx:4187-4200`); the manual already documents automatic local plan offers as not requiring Plan Mode for fixed recipes (`docs/manual/agent-run.md:227-249`). The implementation extends that existing local-only offer precedent to exactly the enumerated CR2 routes. It does not auto-offer arbitrary explicit single-intent plans, change the provider arming requirement, pre-expand Plan Mode, or execute before approval.

Cut 1 does **not** apply fallback independently across synthesized clauses. A route is eligible only when the entire run has exactly one matched intent and therefore exactly one proposed mutation. A two-clause request such as `make it warm and sharpen it`, or one direct clause plus one value-less clause, retains its existing preset-free synthesized plan and eventual incomplete-command refusal; it cannot become two preset mutations under a one-mutation ADR count. Existing exact composites remain on their own already-reviewed multi-step path. This retains current clause order and all-or-nothing behavior (`src/lib/automation/agent/local/agentLocalPlanner.ts:793-824`, `:915-954`).

For every turn of an eligible routed goal, construct the same one-element `LocalPlanStepSpecV1` and enter `planSteppedLocalTurn` **before** the ordinary single-intent funnel. That function's existing `localPlanDecision(journal)` gate owns approval and decline (`src/lib/automation/agent/local/agentLocalPlanner.ts:670-723`): a turn-2 decline returns `plan-declined`, and only an approved journal can reach the preset act builder. The ordinary builder at `:1051-1055` may call the shared resolver only as defense in depth and must require a matching approved plan decision; it must never turn a declined or never-offered route into a direct proposal. Pin both refusal sites, but keep routed lifecycle inside the stepped driver.

For presets with an expectation descriptor, reuse it to choose the existing baseline observation group. Where a shipped preset intentionally has no prediction descriptor, use the existing `luminance-percentiles` inspect group as an honest cost/baseline read but make no unsupported “Agent predicts” claim. The read does not authorize the edit.

After `Approve Plan`, both mutation funnels recompute direct-build-first/preset-fallback from the unchanged goal and emit the canonical act derived from the same preset table. `presetPlanAdmission.ts` compares that act with the values displayed during approval. A mismatch is plan drift and executes nothing.

### 3.4 Reuse the current plan review, policy, and mutation lifecycle

Do not change `PlanReviewCard.tsx`. The existing flow already:

- shows the preset label and every value;
- focuses the “Review This Plan” region;
- waits for `Approve Plan` or `Decline Plan`;
- stores the admitted preset resolution;
- supplies the approved plan step to policy; and
- tears down on refusal or drift.

State remains run-local. A new goal, document change, Start Over, Stop, Decline, parser failure, policy failure, or plan drift clears the pending proposal through existing workspace lifecycle code. Approval starts the existing next turn; only the exact plan step is waived under ADR 0021. A successful commit creates one existing history command and one mutation checkpoint/witness. Native Undo reverses it.

The only change permitted in `presetPlanAdmission.ts` is to correct provider-only commentary and to expose/reuse a small source-neutral helper if tests demonstrate it is necessary. Do not relax any equality check.

### 3.5 CR1 supplies the canvas moment

After rebasing onto CR1, `AgentRunWorkspace.tsx` may feed the admitted, single-mutation preset proposal into CR1's public agent-agnostic transient-preview input. The input is the same canonical after-document/proposal shape CR1 accepts; CR2 does not teach `CanvasView` about agents or presets. Preview state begins only after successful preset admission, remains store/history neutral, and clears on approval, decline, edit, stop, run reset, document/revision mismatch, parser/policy refusal, or unmount according to CR1's lifecycle.

If CR1 has not landed, or its seam cannot represent this admitted proposal, all plan/card/approval/execution behavior in §§3.1–3.4 still ships. The implementation report must name the missing CR1 symbol instead of introducing a second preview slot.

### 3.6 Replace seven number-homework starters

Change the seven starter sentences from §1.7 to:

| Intent | Final sentence |
|---|---|
| Exposure | `Raise exposure a little.` |
| Brightness and Contrast | `Make it a little brighter.` |
| Vibrance | `Boost the vibrance a little.` |
| Color Temperature | `Make it a little warmer.` |
| Sharpen | `Make it sharper.` |
| Vignette | `Add a touch of vignette.` |
| Clarity | `Add a little clarity.` |

These are discovery affordances for the exact route table, not hidden values or special execution paths. Tests import the exported projection and pin the final strings; render tests do not duplicate them. The “Show What It Can Do” surface stays available for unsupported/refused intents.

### 3.7 Later delta — “Your Usual” is not Cut 1

The raw “Your Usual” proposal asks for a per-operation personal median after five keeps (`fleet-proposals.md:346-355`). Existing taste memory cannot supply it: `agentTasteLedger.ts` stores only class-level kept/undone/50/100/150 counters, enforces a five-sample threshold, and explicitly withholds rather than plans (`src/lib/automation/agent/operation/agentTasteLedger.ts:1-17`, `:25-67`, `:216-247`). Its store is local and privacy-minimized (`src/lib/automation/agent/operation/agentTasteLedgerStore.ts:1-34`, `:51-52`). Proposal outcomes currently expose `afterValue` without a durable before-value vector (`src/ui/automation/agentRun/proposal/proposalReview.ts:182-220`), and AX27 itself assigns per-parameter preference to a separate future lane (`.codex/ax27-taste-ledger.md:443-445`).

A later, separately approved lane may create a versioned local-only per-operation magnitude record, capture only explicit kept parameter vectors, and return a bounded median after at least five samples when the operator explicitly types “my usual” or “as usual.” It must define quantization, saturation/decay, deletion, import/export exclusion, and whether AX28 witnessed hand edits count; amend AX27/ADR authority before using memory as a planning input; and preserve shipped-preset fallback when the sample is withheld. It must not mint a named editor preset, send the record to a provider, reorder defaults, or land in the CR2 Cut 1 files by implication.

#### Follow-on ownership — not Cut 1 permission

The later lane should own these proposed paths as one separately reviewed slice:

- create `src/lib/automation/agent/operation/agentPersonalMagnitude.ts` and `agentPersonalMagnitude.test.ts` for the versioned sample shape, quantization, minimum-five median, withholding, and bounded decay;
- create `src/lib/automation/agent/operation/agentPersonalMagnitudeStore.ts` and `agentPersonalMagnitudeStore.test.ts` for device-local persistence, deletion, migration, and fail-closed decoding;
- edit `src/ui/automation/agentRun/AgentRunWorkspace.tsx` and `src/ui/automation/agentRun/AgentRunWorkspace.feedback.test.tsx` to capture only explicit kept results;
- edit `src/lib/automation/agent/local/agentLocalPlannerPresetRouting.ts` and its test to recognize the explicit “my usual” / “as usual” modifier and fall back to the shipped preset when the record is withheld;
- carry its own ADR-amendment draft for the orchestrator, and own `docs/manual/agent-run.md`, `CHANGELOG.md`, and exact lazy source pins only after its bundle graph is measured.

That lane must not repurpose `agentTasteLedger.ts`, inject the record into any provider prompt/transport, count passive session exit as Keep, or infer a name. AX28 capture files are deliberately unassigned until the owner answers §14.1.

## 4. Phone form

At 375 × 812, the preset plan uses the existing full-width Agent Run sheet. The plan heading, both ordered rows, the preset label, all parameter values, `Approve Plan`, and `Decline Plan` must remain reachable without horizontal scrolling; long value rows wrap rather than clip. No CR2-only hover, swipe, wheel, drag, or long-press exists.

After CR1 lands, successful admission puts the canvas into CR1's peek form: the sheet shrinks to CR1's bottom strip while the preset-derived photo is visible, and CR1's documented Enter/Esc affordances remain present. Reopening plan review restores the full sheet. Decline/Esc clears the speculative frame without a revision or history change. CR2 adds one 375 × 812 assertion to its Agent Run browser scenario but does not edit `tests/e2e/touch-agent-run.browser.spec.ts`, which CR1 owns for the canonical phone contract.

Without CR1, the card-and-execution cut is still usable at 375 × 812 and must be reported as such; the on-canvas peek is the only deferred moment.

## 5. Keyboard and screen-reader form

The keyboard path is the existing plan path:

1. The submitted direction-only goal produces a plan and moves focus to the “Review This Plan” region.
2. The semantic ordered list announces the baseline row, then the preset-backed mutation row.
3. The mutation row announces the repository label, “shipped preset values,” and each name/value pair in source order.
4. Tab reaches `Approve Plan` and `Decline Plan`; Enter or Space activates the focused button.
5. Decline returns without mutation. Approval runs the ordinary next turn and existing review flow.

No new focus trap or live region is added. With CR1, CR2 sends one concise status through CR1's existing agent-agnostic announcement input—for example, `Showing Warm slightly on the canvas. No edit has been applied.` It does not announce on every render. CR1 owns Escape/Enter peek behavior and duplicate suppression. The card remains the durable semantic source for exact values; the canvas announcement is not authority.

## 6. Byte contract

Per `docs/agents/bundle-audit.md:77-125`, this code is fetched only after Agent Run opens and belongs to the existing **`agent-lazy/` logical root**, emitted under the existing `agent-run` manual chunk. No new root is requested.

The new local routing module sits outside the current `src/ui/automation/agentRun/` prefix, so when that file exists the implementation lane must add one exact `MANUAL_CHUNK_SOURCE_PINS` entry in `vite.config.ts` mapping `src/lib/automation/agent/local/agentLocalPlannerPresetRouting.ts` to `agent-run`. Existing Agent pins and their ordering are at `vite.config.ts:276-286`. This is an exact source pin inside a reserved root, not root registration. No edits to `scripts/chunk-policy.ts`, `scripts/sw-build.ts`, or `scripts/check-bundle-budget.ts` are permitted.

Estimated cost is **0.6–1.2 kB gzip** in the Agent on-demand family: a compact data table, token predicates, and glue, with no component, icon, asset, decoder, model, or dependency. The implementation lane must measure before and after using:

```sh
npm run build
npx vite-node scripts/check-bundle-budget.ts
```

It reports all five numbers—entry, boot, install-precache, on-demand Agent Run, and non-Agent on-demand—before→after. Entry, boot, and install-precache must be byte-identical; non-Agent on-demand must not grow; only the Agent family may move. More than 2 kB gzip stops the lane and escalates. Do not raise a fence or split into an unregistered chunk. There is no icon or precache hazard because the design adds neither.

## 7. Parity

**None.** CR2 does not add a command id, change a command's parity tier, widen tool authority, or change manual/recipe/provider eligibility. It selects an existing preset act and runs the already-catalogued tool under an exact approved plan step. Therefore no row in `src/lib/automation/agent/agentCommandParityDecisions.ts` changes. If implementation discovers that a command must be re-tiered, stop and return to the orchestrator rather than editing parity under this spec.

## 8. Scope — file ownership

### Cut 1 positive list

The implementation lane may create or edit only these files:

- **Edit only for dated deviation blockquotes** `.codex/cr2-numbers-are-our-job.md` — preserve the spec as the implementation record; no other prose changes.
- **Create** `src/lib/automation/agent/local/agentLocalPlannerPresetRouting.ts` — pure route table and resolver.
- **Create** `src/lib/automation/agent/local/agentLocalPlannerPresetRouting.test.ts` — table completeness, precedence, refusal, and drift tests.
- **Edit** `src/lib/automation/agent/local/agentLocalPlanner.ts` — first-turn plan emission and both deterministic mutation funnels.
- **Edit** `src/lib/automation/agent/local/agentLocalPlanner.test.ts` — re-pin the no-value case, table-driven plan/act cases, and retained refusals.
- **Edit** `src/lib/automation/agent/local/agentLocalPlannerLexicon.ts` — add the exact `sharper` term if still absent and export/reuse its existing goal normalizer for the routing module; no matcher broadening.
- **Edit** `src/lib/automation/agent/local/agentLocalPlannerLexicon.test.ts` — warm/composite/ambiguity and `sharper` pins.
- **Edit** `src/ui/automation/agentRun/workspace/keylessLocalPlannerPresentation.ts` — the seven final starter sentences.
- **Edit** `src/ui/automation/agentRun/workspace/keylessLocalPlannerPresentation.test.ts` — exact starter-copy pins.
- **Edit** `src/ui/automation/agentRun/plan/presetPlanAdmission.ts` — source-neutral comment correction or the smallest helper exposure only; no admission relaxation.
- **Edit** `src/ui/automation/agentRun/plan/presetPlanAdmission.test.ts` — local route/admission/exact-act integration pins.
- **Edit after CR1 rebase only** `src/ui/automation/agentRun/AgentRunWorkspace.tsx` — local-source preset routing glue and one call into CR1's public transient-preview seam.
- **Edit** `src/ui/automation/agentRun/AgentRunWorkspace.localPlanner.test.tsx` — qualitative preset flow and unchanged “Make it pop somehow.” refusal.
- **Edit** `tests/e2e/agent-run.browser.spec.ts` — one CR2 scenario; do not modify `prepareAndRunAgentGoal`.
- **Edit** `docs/manual/agent-run.md` — describe direction-only shipped values and replace the obsolete typed-number-only guidance.
- **Edit** `CHANGELOG.md` — one `[Unreleased]` user-visible behavior entry.
- **Edit** `vite.config.ts` — one exact source pin for the newly created routing module, after the file exists.

### Negative list and sibling ownership

- Do not edit `PLAN.md`, `.codex/README.md`, `.codex/north-star-canvas-reply.md`, or `docs/adr/*.md`; the orchestrator owns them. This spec has only the deviation-block exception in the positive list.
- Do not edit `.codex/cr1-canvas-reply.md`, `src/ui/canvas/CanvasView.tsx`, `src/ui/canvas/CanvasActionsContext.tsx`, CR1's canvas mapper/slot/overlay modules, `src/state/effectStateHelpers.ts`, `src/ui/automation/agentRun/workspace/AgentWorkspaceShell.tsx`, or `tests/e2e/touch-agent-run.browser.spec.ts`; CR1 owns the canvas, announcement, phone-peek, and touch contract.
- Do not edit `src/lib/automation/agent/plan/agentPlanPresets.ts`; its 23 ids and values are the source of truth, not CR2 data to tune.
- Do not edit `src/ui/automation/agentRun/plan/PlanReviewCard.tsx` or its test; the required label/value display already ships.
- Do not edit `src/lib/automation/agent/agentExecutionPolicy.ts`, `agentRunProtocol.ts`, `run/agentRunPlan.ts`, `local/agentLocalToolExecution.ts`, `execution/agentCommitWitness.ts`, or `run/agentMutationCheckpoint.ts`; their invariants are reused unchanged.
- Do not edit provider, hosted, BYO-key, consent, trust, budget, restore-point, or policy files. CR4 owns the later keyless posture changes.
- Do not edit Compare Options/strength derivation or add a scrub control. CR3 owns the handle.
- Do not add fan candidates or route “Make it pop somehow.” CR5 owns that refusal follow-on.
- Do not edit selection/segmentation/region files. CR7 owns regional interpretation.
- Do not edit `agentTasteLedger.ts`, `agentTasteLedgerStore.ts`, project memory, proposal outcome schemas, or create `agentPersonalMagnitude*`; “Your Usual” is a later separately authorized lane.

## 9. Out of scope — with reasons

- **No registry-wide vocabulary.** The 61-op widening was rejected by the judges: defaults are not automatically meaningful direction-only magnitudes, and it would reopen ADR 0009/0024/0027 matching scope.
- **No continuous strength scrub.** A gesture-authored value needs its own ADR and is CR3. CR2 selects only shipped constants.
- **No `warm-strong` intensity inference.** Words such as “very,” “bit,” and “noticeably” need a pinned, cross-operation intensity grammar. Guessing one here would violate the thesis.
- **No unsupported effect fallback.** Sepia, posterize, solarize, invert, and layer properties are categorical or target-bearing commands, not signed magnitudes.
- **No automatic commit.** CR2 keeps `Approve Plan`; CR4 owns any keyless consent/autonomy renegotiation and restore-point requirement.
- **No taste-derived value.** Current taste data has no safe parameter vector. The later delta needs a schema, privacy lifecycle, and authority amendment.
- **No new prediction.** An empty preset expectation stays empty; the baseline read cannot manufacture an outcome claim.
- **No provider parity expansion.** Provider plans may already reference shipped ids. CR2 is a local-planner language route only.
- **No rewrite of the generic refusal.** Unsupported, ambiguous, unsafe, and malformed requests still need its honest recovery path.
- **No changes to canonical consent E2E helpers.** The north-star reserves their broad rewrite for CR4 (`.codex/north-star-canvas-reply.md:190-193`).

## 10. Acceptance criteria

### Routing and refusal behavior

- Each of the 17 route rules resolves to the stated existing preset id, and a static/table-driven assertion proves its tool/op/document target matches the intent.
- A single routed goal emits exactly two plan rows without requiring Plan Mode to be armed: one read-only baseline and one mutation row carrying `presetId`. No mutation, revision, or history entry exists before approval.
- Approval recomputes an act byte/deep-equal to the admitted preset values and executes exactly once through `approvedPlanStep`; revision and undo/history depth advance exactly once.
- Direct valid numbers retain precedence and their current values. Invalid, out-of-range, and partially specified numeric goals do not fall back to a preset.
- `target-unavailable` and `no-op` do not fall back. Unsafe, negated, ambiguous, conflicting-sign, bounded, unmatched, and unsupported intent requests still refuse.
- Full `warm vintage look` retains composite precedence. Standalone `warm` and `warmer` route to `warm-subtle`. `warm sharpen photo` stays ambiguous. `sharper` routes only to `sharpen-crisp` when uniquely matched.
- `make it warm and sharpen it` and every other multi-mutation synthesis receive no CR2 `presetId` or execution relief; no run receives more than one preset-backed mutation.
- `temperature is`, `temperature banana`, `std dev:`, dangling signs, and incomplete fractions refuse as attempted bindings. Unknown content residue does not disappear.
- `warmer but less warm`, `less vivid`, and `a little less vignette` refuse as reverse/conflicting direction; same-id deduplication cannot hide the qualifier.
- `warm only the background`, `sharpen the face`, and `clarity on the subject` refuse before plan emission; the document target is never substituted for requested regional scope.
- After a routed plan is declined, the next planner turn returns `plan-declined` and emits no inspect or mutation proposal. The ordinary funnel cannot revive it.
- Both existing `Make it pop somehow.` component cases remain refusals.
- All seven starter strings equal the final copy in §3.6; the other starter strings do not change.
- Provider run-source snapshots, consent text, arming, counters, and transport calls are unchanged. A local routed run produces zero provider requests.

### Targeted unit/component gates

Run these separately or in small related groups:

```sh
npx vitest run src/lib/automation/agent/local/agentLocalPlannerPresetRouting.test.ts
npx vitest run src/lib/automation/agent/local/agentLocalPlannerLexicon.test.ts src/lib/automation/agent/local/agentLocalPlanner.test.ts
npx vitest run src/lib/automation/agent/plan/agentPlanPresets.test.ts src/ui/automation/agentRun/plan/presetPlanAdmission.test.ts
npx vitest run src/ui/automation/agentRun/plan/PlanReviewCard.test.tsx src/ui/automation/agentRun/workspace/keylessLocalPlannerPresentation.test.ts
npx vitest run src/ui/automation/agentRun/AgentRunWorkspace.localPlanner.test.tsx
```

Expected: every named file passes; the planner suite explicitly covers all 17 rules/14 selected ids/seven intents; the 23-id preset suite stays green; the plan-card suite needs no product-code change.

### Static, documentation, and byte gates

```sh
npm run docs:source-pins -- src/lib/automation/agent/local/agentLocalPlannerPresetRouting.ts
npm run lint:imports
npm run typecheck
npm run lint
npm run build
npx vite-node scripts/check-bundle-budget.ts
npm run docs:check
```

Expected: the source-pin inventory names the new helper under `agent-run`; there is no parent-relative import; zero TypeScript, lint errors, or lint warnings; build and docs pass; entry/boot/precache are byte-identical; Agent on-demand grows no more than 2 kB gzip.

### Browser pin

Add one scenario near the existing plan tests in `tests/e2e/agent-run.browser.spec.ts:5891-6000`; leave `prepareAndRunAgentGoal` at `:442-454` unchanged. The scenario explicitly selects the local planner, leaves Plan Mode unarmed, submits `Make it a little warmer.`, and proves:

1. a two-row inert plan appears;
2. its mutation row says “Warm slightly — shipped preset values” and shows temperature `0.18` and tint `0.04`;
3. no refusal, provider request, revision, or history change occurs before approval;
4. focus reaches the labelled plan region and both actions are keyboard-operable;
5. at 375 × 812 values wrap without horizontal overflow;
6. with CR1, the transient canvas frame appears and clears according to CR1's contract;
7. after approval, the exact preset act executes once and revision/history advance once; and
8. native Undo restores the original revision/document pixels under the existing witness path.

Run the narrow project command documented by the rebased E2E discipline file for that one spec/case. Do not run Playwright concurrently with another suite.

### One serial integration gate

The orchestrator, not an implementation lane running beside siblings, runs the final tree strictly serially:

```sh
npm run verify
npx vitest run --no-file-parallelism
npm run test:e2e
npm run test:e2e:agent-run
npm run test:e2e:agent-run:shipped
```

Expected: all five complete green in order on the exact commit that will fast-forward. Never overlap them (`.codex/north-star-canvas-reply.md:195-204`). The final shipped-artifact suite is mandatory because CR2 changes Agent Run and chunk pinning; it alone proves standalone zero-egress, absent companion/provider bytes, Agent chunks outside install precache, and offline operation (`docs/agents/e2e-discipline.md:11-30`). No billed/live-provider suite is authorized.

## 11. Verification — the mutation script

The most load-bearing new guard is layered: **fallback is eligible only for an exact `incomplete-command` with no numeric attempt, and the emitted act must equal the preset values shown at approval.** Prove both arms fail closed.

1. Save the original SHA-256 hashes and private temporary copies of:
   - `src/lib/automation/agent/local/agentLocalPlannerPresetRouting.ts`
   - `src/lib/automation/agent/local/agentLocalPlannerPresetRouting.test.ts`
   - `src/ui/automation/agentRun/plan/presetPlanAdmission.ts`
   - `src/ui/automation/agentRun/plan/presetPlanAdmission.test.ts`
2. **Eligibility/reason arm:** change the resolver's exact `build.reason === 'incomplete-command'` predicate to accept every failed build. Run `npx vitest run src/lib/automation/agent/local/agentLocalPlannerPresetRouting.test.ts src/lib/automation/agent/local/agentLocalPlanner.test.ts`. The required test `refuses no-op and target-unavailable build reasons before routing` must go red; the planner file is run beside it to expose any accidental real-path widening.
3. Restore the routing module from its temporary copy and verify its SHA-256 equals the saved hash.
4. **Numeric-attempt arm:** neutralize only the numeric-presence veto. Run the same two files. The required test `refuses any text that attempts a numeric magnitude` must go red across its malformed, partial, and out-of-range cases because they now receive presets.
5. Restore and verify SHA-256 again.
6. **Displayed-act equality arm:** alter only the executed warm act after plan admission from temperature `0.18` to `0.19`, leaving `presetId`, card display, and preset source unchanged. Run `npx vitest run src/ui/automation/agentRun/plan/presetPlanAdmission.test.ts src/ui/automation/agentRun/AgentRunWorkspace.localPlanner.test.tsx`. The required test `rejects a locally routed act that differs from displayed shipped values` must go red and prove no mutation executes.
7. Restore all four files from their temporary copies, compare every final SHA-256 with its saved value, rerun the four targeted files green, and delete only the temporary copies.

The implementation report includes a three-row mutation table with mutation, expected red test, observed failure, and restored hash. A mutation that stays green is a missing guard, not a successful verification.

## 12. Risks / known failure modes

- **Reason collapse reappears.** Refactoring may accidentally admit `no-op` or `target-unavailable`; the resolver must inspect the typed reason, not the user-facing refusal code.
- **A malformed number gets “helpfully” replaced.** Numeric presence must veto fallback even when parsing failed. Otherwise an attempted `500` could silently become `0.18`.
- **Plan timing is wrong.** Waiting until the post-observe act builder to discover the preset produces an inadmissible second-turn plan. Resolution belongs before the first plan proposal and is recomputed only for drift proof.
- **Preset table drift.** A future preset may change tool/op/target or parameter shape. Compile/test the route against the live table and let admission fail closed; do not copy literals.
- **Sign collisions.** “Warmer but less warm,” “brighten and darken,” or two intent families must refuse, not rely on rule order.
- **Scope laundering.** An approved-plan waiver would make a whole-document preset executable even when the prose named a face/background. Route eligibility must reject spatial qualifiers before the waiver exists.
- **Decline resurrection.** If a routed turn falls into the ordinary funnel after `Decline Plan`, it could offer or execute work the operator rejected. Every routed turn stays behind `localPlanDecision`.
- **Composite regression.** Adding `warm` fallback before composite matching would steal `warm vintage look`; adding fuzzy `sharper` matching could steal unrelated words.
- **Prediction overclaim.** Some preset descriptors are empty. A required baseline read is not permission to invent a promised outcome.
- **Preview/approval mismatch.** CR1's speculative document must be derived from the exact admitted act; any document revision or fingerprint change clears it and the pending plan.
- **Provider leakage.** An unguarded workspace branch could alter companion behavior or import local routing into a provider path. Explicit local-source tests and bundle inspection are required.
- **Lazy-chunk leakage.** Because the new file lives in `src/lib`, omitting the exact pin can create a shared or precached chunk even though the UI remains lazy.
- **Copy drift.** The manual presently promises more than runtime. Runtime tests land first, then manual and changelog; copy constants remain the source for rendering tests.
- **CR1 shared-file conflict.** `AgentRunWorkspace.tsx` is the only intended overlap. Rebase after CR1 and make the smallest call-site addition; do not resolve by overwriting CR1 lifecycle code.
- **Taste scope creep.** Existing kept counters do not justify a personal median. No “usual” trigger or parameter persistence belongs in Cut 1.

## 13. Report

The implementation lane's final message must include:

- outcome and commit SHA;
- exact files created/edited, with explicit confirmation that no negative-list file changed;
- the implemented count: 17 route rules, seven intents, 14 selected ids out of the unchanged 23-id table, or a deviation explaining any different verified count;
- targeted unit/component results and test counts;
- the CR2 browser scenario result, including 375 × 812, focus/announcement, zero-provider-traffic, pre-approval inertness, one commit, and Undo evidence;
- mutation-script red results plus restored SHA-256 values;
- all five bundle numbers before→after and the exact bundle-gate line;
- ADR amendment status and any implementation deviation/refusal;
- CR1 on-canvas hookup evidence or the exact unresolved sibling symbol/contract.

Use this README row verbatim:

```md
| [`cr2-numbers-are-our-job.md`](cr2-numbers-are-our-job.md) | CR2 — Numbers are our job: direction words become visible shipped values |
```

Hand back the following PLAN paragraph, replacing every `<…>` placeholder with evidence. The orchestrator places it beneath a PLAN-compliant heading of the form `## Canvas Reply — cr2-numbers-are-our-job: Numbers are our job (<YYYY-MM-DD>) <status marker>`:

```md
CR2 routes keyless, direction-only goals through the existing shipped-preset plan path: `<route-rule count>` frozen intent/sign rules over `<intent count>` existing intents select `<preset count>` of the existing 23 preset ids, and the plan card shows the repository-authored label and concrete values before approval. Direct numeric goals still win; ambiguous, unmatched, negated, conflicting, target-unavailable, no-op, and malformed or partial-number cases still refuse, including “Make it pop somehow.” Each accepted change remains one native undo command through ADR 0021 `approvedPlanStep`, existing parsers, checkpoint, and witness; provider seats are unchanged. Verification: `<targeted unit/component results>`, `<CR2 browser result>`, and `<entry / boot / install-precache / Agent on-demand / non-Agent on-demand before→after>`; `<mutation name>` went red and restored to `<sha256>`. CR1 supplies `<on-canvas and 375 × 812 peek evidence, or the exact remaining sibling blocker>`.
```

## 14. Open questions for the owner

1. **Later “Your Usual” authority:** should its separately versioned sample set accept only explicit Agent Run `Keep` outcomes, or also AX28 human-witnessed hand edits? This affects provenance and the ADR amendment and is not a Cut 1 choice.
2. **Later “Your Usual” storage:** should per-operation vectors live in a new privacy-minimized local store or a versioned extension of project memory? The current class ledger cannot represent them, and this spec does not choose a durable schema.
3. **Intensity vocabulary follow-on:** should words such as “very,” “slightly,” and “a bit” choose strong versus subtle presets across operations? Cut 1 intentionally maps only direction and keeps `warm-strong` unavailable until the owner approves one consistent grammar.
