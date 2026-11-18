# cr2-numbers-are-our-job — Direction words become visible shipped values

When a photographer says “make it warmer,” GIMPshop Web should choose a modest value from its own reviewed preset table, show the exact value before approval, and apply it through the same reversible local edit path that already exists. CR2 removes the demand that the photographer invent internal floats; it does not let a model invent them, relax a refusal into guesswork, add provider traffic, or create another execution channel.

> **REVISION (review, 2026-09-03): CR2 is `L`, not the north-star's `S`, and lands as two commits inside one lane.** The lane-map row sizes CR2 `S` (`.codex/north-star-canvas-reply.md:187`); the falsified design is a new closed-grammar routing module (normalizer reuse, numeric and number-word veto, filler allowlist, spatial deny list, tie resolution, 13 rules × 12 shipped ids), edits to both mutation funnels plus a new pre-funnel plan-emission branch, a lexicon term, six copy strings with new pins, admission-integration tests, one browser scenario, manual and changelog, a three-arm mutation script and a five-number byte measurement. The orchestrator recorded CR2 as `L` at review (`:311-312`, decision 12) with this split: **commit 1** = §§3.1–3.4 and §3.6 (router, plan emission, copy, tests); **commit 2** = §3.5's CR1 canvas hookup and §10 browser item 6, taken post-rebase and skippable when CR1's seam is absent. Neither commit lands without its own targeted gates.

## Binding lane rules

The implementation lane that inherits this specification is bound by these rules.

1. **READ FIRST, in order:** `AGENTS.md` (§ Directory layout, § Session hygiene, § Guardrails); `PLAN.md` § Open work; `docs/agents/spec-authoring.md` in full; `.codex/north-star-canvas-reply.md` in full; this specification in full; `.codex/cr1-canvas-reply.md` in full after it exists; `docs/adr/0021-plan-scoped-step-authority.md`; `docs/adr/0027-local-planner-clause-synthesis.md`; `docs/adr/0034-shipped-preset-plan-steps.md`; `docs/adr/0066-centaur-turn-human-step.md`; `docs/agents/bundle-audit.md` §5; and `docs/agents/e2e-discipline.md` §1. Re-read every source and test pin named here before editing.
2. **Do not edit planning indexes.** Do not edit `PLAN.md`, `.codex/README.md`, the Canvas Reply north-star, or any ADR. The orchestrator owns those files and must mint **both** ADR amendments in §2 — the ADR 0034 amendment and its companion ADR 0027 §3 amendment. This spec may receive dated `DEVIATION (implementation, …)` blockquotes only, as required by the repository's historical-spec contract; no other spec prose may change. Hand back the README row, the PLAN paragraph, and the new-module path list from §13.
3. **Ownership is absolute.** Edit only the Cut 1 positive list in §8. A file absent from that list is out of bounds. The later “Your Usual” delta has separate ownership and is not implementation permission in this lane.

   > **REVISION (review, 2026-09-03): `vite.config.ts` is out of bounds.** North-star §11 decision 7 (`.codex/north-star-canvas-reply.md:276-279`) gives the orchestrator program-wide ownership of that file from CR2 onward: “lanes hand up their new-module path list in §13 and the orchestrator adds the exact pins in one post-merge commit per wave. cr2, cr3 and cr9 drop `vite.config.ts` from their positive lists.” CR2 therefore measures and reports which chunk absorbed its new module (§6) and hands the path up (§13); it never edits the pin array. This also removes the only merge overlap CR2 had with the sibling root-reservation commits.

4. **Spec-then-falsify.** Every path, symbol, line number, test count, and measured byte number in this document is a 2026-09-03 planning hypothesis. The design in §3 is suggested until that re-read; deviate only when source requires it, with the justification recorded in the implementation report. If source differs, stop that assumption and record exactly:

   > **DEVIATION (implementation, YYYY-MM-DD): assumed …; source says …; implemented/refused …**

   Do not silently preserve a false premise.
5. **Merge after CR1.** Rebase onto the landed `cr1-canvas-reply` implementation before touching the shared workspace bridge. CR1 owns the agent-agnostic transient canvas slot, phone peek state, and announcement contract. CR2 may feed CR1's public seam; it may not reopen or duplicate CR1's canvas design. If the landed seam cannot accept a preset-backed plan proposal without widening authority, leave the card-and-execution cut working, report the exact mismatch, and return the canvas hookup to the orchestrator.
6. **Keep the authority shape.** Key every new route on `runSource === 'local-planner'`. Preserve provider UI and transport bytes. A plan is inert until `Approve Plan`; a mutation still needs the exact ADR 0021 `approvedPlanStep`, parser admission, mutation checkpoint, commit witness, and native undo entry.
7. **Land and verify the same tree.** Preserve unrelated user changes; never use `git add -A`. Run the targeted gates in §10, the mutation proof in §11, and the byte before/after contract. The orchestrator alone runs the serial integration gate and fast-forwards the gate-swept commit.

## 1. Evidence

Raw-material citations in this section resolve against `/private/tmp/claude-501/-Users-josenunez-Projects-Photo-Editor/69e1b48e-f82e-4252-accf-255cdbf16fcb/scratchpad/magic/`. They are dated hypotheses only; every product claim below is re-checked against the repository source.

### 1.1 The requested product cut is narrow

The Canvas Reply north-star diagnoses the typed-number wall and requires values to remain typed, shipped, or authored by a human gesture (`.codex/north-star-canvas-reply.md:45-56`, `:109-147`). Its CR2 row asks for `incomplete-command` to become a keyless plan carrying a pinned `presetId`, after CR1 only for the on-canvas moment (`.codex/north-star-canvas-reply.md:187`). The raw synthesis narrows the visible moment to warmer, cooler, sharper, and a touch of vignette, while keeping “Make it pop somehow.” as a refusal (`fleet-synthesis.md:39-44`). The judged proposals converge on the same first cut: reuse the existing preset and approved-plan path; do not widen to all registry operations or ship the scrub handle here (`fleet-proposals.md:4-13`, `:72-81`).

The seven-reader map independently identifies shipped preset inference as the small, keyless-safe relaxation and identifies “make it warmer” / “sharpen it” as the current typed-number wall (`fleet-maps.md:49-58`, `:120-133`). Source below confirms the mechanism while correcting the map's default-seat and exact-routing assumptions.

Fresh source supports the small cut:

- `AgentLocalPlannerIntentIdV1` has 15 closed intents: five adjustment families, six effects, and four layer-property families (`src/lib/automation/agent/local/agentLocalPlannerLexicon.ts:42-57`, `:228-408`).
- `AgentPlanPresetIdV1` has 23 shipped ids, and `AGENT_PLAN_PRESETS_V1` resolves only exact ids (`src/lib/automation/agent/plan/agentPlanPresets.ts:45-68`, `:140-417`).
- The local planner contains no preset routing today. Its contract is deterministic and provider-free (`src/lib/automation/agent/local/agentLocalPlanner.ts:1-43`).
- The run source is selected explicitly in the workspace; companion builds can default to Gemini, so CR2 must not equate “default” with “keyless” (`src/ui/automation/agentRun/AgentRunWorkspace.tsx:700-755`, `:3940-4009`; `.codex/north-star-canvas-reply.md:71-74`).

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

> **DEVIATION (planning, 2026-09-03):** The north-star and synthesis call this a “one-step” plan (`.codex/north-star-canvas-reply.md:187`; `fleet-synthesis.md:41`). Source requires at least two wire rows. CR2 defines “one-step” as **exactly one mutating preset-backed step**, preceded by the grammar-required read-only baseline row. It does not weaken the two-row minimum.

Plan proposals are also first-turn-only: `planTurn !== 1` is rejected as `plan-not-first-turn` (`src/lib/automation/agent/run/agentRunPlan.ts:484-499`). The planner's first turn can emit the inert plan at `src/lib/automation/agent/local/agentLocalPlanner.ts:686-717`; after approval it returns to the same deterministic planner to construct the admitted act.

> **DEVIATION (planning, 2026-09-03):** Routing only at the two act-time `no-safe-action` return statements cannot mint the requested plan, because a new plan after an approval turn is inadmissible. Cut 1 resolves the typed `incomplete-command` before the first observe, carries the resulting `presetId` on the initial plan's mutation row, and recomputes the same route at both mutation builders after approval. Both funnels change; neither creates a second-turn plan.

> **DEVIATION (planning, 2026-09-03):** A separable phrase such as `make it warm and sharpen it` is not currently an immediate ambiguity refusal: source emits a three-row preset-free synthesized plan (`src/lib/automation/agent/local/agentLocalPlanner.test.ts:947-982`). Giving both mutation rows presets would exceed CR2's one-mutation authority count. Cut 1 leaves that existing multi-step plan and its later incomplete-command refusal unchanged; it adds no `presetId` and no execution relief to the synthesized run.

### 1.4 The preset value source and admission path already ship

The 23-id table includes the concrete bundles CR2 needs:

- `warm-subtle`: “Warm slightly”, color-temperature `{ temperature: 0.18, tint: 0.04 }` (`src/lib/automation/agent/plan/agentPlanPresets.ts:141-155`).
- `cool-subtle`: “Cool slightly”, `{ temperature: -0.18, tint: -0.04 }` (`:169-183`).
- `brighten-subtle` / `darken-subtle`: modest brightness bundles (`:184-206`).
- `contrast-subtle` / `contrast-punchy` (`:207-226`).
- `saturate-subtle` / `desaturate-subtle` (`:227-248`) — present in the table but **not routed** by Cut 1; both ship `expectationTemplate: []` by design (§3.2).
- `exposure-brighten` / `exposure-darken` (`:249-268`).
- `sharpen-crisp`: “Sharpen details”, `{ stdDev: 0.9, scale: 0.8, threshold: 0 }` (`:269-280`).
- `soften-subtle`, `clarity-boost`, and `vignette-subtle`, whose vignette label is “Add a soft dark vignette” (`:281-313`).

`admitAgentPresetPlanStepV1` converts an exact preset reference to the canonical act, display rows, and expectations (`src/ui/automation/agentRun/plan/presetPlanAdmission.ts:55-89`, `:151-217`). The workspace-facing `admitAgentPresetPlanStepsV1` is source-independent and rejects partial resolution (`:220-258`). The final act must match the displayed preset exactly, and plan evaluation remains pinned to those values (`:276-347`). Tests already cover all 23 ids, parser admission, source-independent batches, exact-act matching, and drift (`src/ui/automation/agentRun/plan/presetPlanAdmission.test.ts:48-97`, `:166-178`, `:190-210`, `:235-359`).

The workspace runs that admission for every plan proposal, including local ones, before plan review (`src/ui/automation/agentRun/AgentRunWorkspace.tsx:4149-4215`). It displays the admitted resolution, stores approval state, and restarts the planner turn only after the operator acts (`:4258-4327`). Before execution it rechecks the pending step and preset act for drift (`:4329-4363`).

> **DEVIATION (planning, 2026-09-03):** The north-star describes the preset table as “provider-plan-only” (`.codex/north-star-canvas-reply.md:50-51`, `:96`), and ADR 0034's prose has that scope. Runtime admission is not source-gated: `admitAgentPresetPlanStepsV1` is source-independent and `AgentRunWorkspace` applies it to every proposed plan. The missing delta is local-planner emission of `presetId`, not a new admission or execution authority.

> **DEVIATION (planning, 2026-09-03):** ADR 0034 names `src/lib/automation/agent/agentPlanPresets.ts`; the current module is `src/lib/automation/agent/plan/agentPlanPresets.ts`. The amendment and implementation use the current path.

### 1.5 The card already shows the repository's numbers

`PlanReviewCard` is a labelled, focusable region — the `<section aria-label="Agent Run plan review">` wrapper plus the focusable “Review This Plan” heading and the authority sentence (`src/ui/automation/agentRun/plan/PlanReviewCard.tsx:53-56`, `:116-139`) — and it renders plan rows as an ordered list, `<ol>` at `:160` and `<li>` at `:166` (`:160-230`). A resolved preset row already renders the preset label, the exact suffix ` — shipped preset values`, and each concrete parameter value (`:207-225`, under the ADR 0034 comment at `:200-206`). Its existing actions are `Approve Plan` and `Decline Plan` (`:320-335`), preceded by the standing preview-consent checkbox at `:299-319` (§5).

> **REVISION (review, 2026-09-03):** the earlier text cited `:116-139` for the ordered list. That range is the section wrapper, heading and authority sentence; the list itself opens at `:160`. The claim survived only through the doc comment at `:53-56`, which states it in prose rather than code. The component test pins “Warm slightly”, “shipped preset values”, temperature `0.18`, and tint `0.04` (`src/ui/automation/agentRun/plan/PlanReviewCard.test.tsx:492-551`) and separately pins heading focus (`:565-596`). No new card component or alternate copy channel is needed.

> **DEVIATION (planning, 2026-09-03):** The raw moment writes “Warm slightly · temperature 0.18 · tint 0.04 (shipped preset)” and “Sharpen crisp” (`fleet-synthesis.md:39-40`). Source owns the copy: the actual labels are “Warm slightly” and “Sharpen details”, and the card uses `— shipped preset values`. CR2 reuses those strings rather than creating a second presentation vocabulary.

### 1.6 Warm, warmer, and composite precedence are not as described

The color-temperature intent recognizes `warm`, `warmer`, `warmth`, `cool`, and `cooler` (`src/lib/automation/agent/local/agentLocalPlannerLexicon.ts:262-269`). The warm-vintage composite declares the three trigger terms `warm`, `vintage`, and `look` (`:441-461`), and composite matching requires **every** trigger (`:620-645`). Composite matching runs before single-intent matching (`src/lib/automation/agent/local/agentLocalPlanner.ts:893-901`). The current ambiguity pins include “warm sharpen photo” (`src/lib/automation/agent/local/agentLocalPlannerLexicon.test.ts:543-551`; `src/lib/automation/agent/local/agentLocalPlanner.test.ts:711-717`), while full warm-vintage precedence is separately pinned (`src/lib/automation/agent/local/agentLocalPlanner.test.ts:985-1004`).

> **DEVIATION (planning, 2026-09-03):** The critic and north-star say the warm-vintage composite already answers “warm this up” (`fleet-critic.md:51-53`; `.codex/north-star-canvas-reply.md:97`). Source requires `warm` + `vintage` + `look`; “warm this up” is not the composite. Cut 1 keeps the full three-term composite first, routes a standalone uniquely matched `warm` or `warmer` to `warm-subtle`, and keeps `warm` plus another intent ambiguous unless a complete composite matches.

The sharpen intent currently recognizes `sharpen`, `sharpness`, and `unsharp`, but not `sharper` (`src/lib/automation/agent/local/agentLocalPlannerLexicon.ts:272-283`).

> **DEVIATION (planning, 2026-09-03):** The binding product example says `sharper`, but the current lexicon cannot uniquely match that word. Cut 1 adds the exact whole-word term `sharper` to `adjust-sharpen`, then pins its positive route and its collision/negation behavior; it does not add fuzzy or registry-wide matching.

### 1.7 Existing starters teach internal floats

The current local-planner starter copy is:

| Intent | Current string, verbatim | Source | Cut 1 |
|---|---|---|---|
| Exposure | `Set exposure to 1 stop.` | `src/ui/automation/agentRun/workspace/keylessLocalPlannerPresentation.ts:18` | replaced |
| Brightness and Contrast | `Set brightness to 0.1 and contrast to 0.1.` | `:19` | replaced |
| Vibrance | `Set vibrance to 0.1.` | `:20` | **kept** |
| Color Temperature | `Set temperature to 0.1.` | `:21` | replaced |
| Sharpen | `Add a sharpen adjustment to the whole image with std dev 0.9.` | `:22` | replaced |
| Vignette | `Add a vignette effect to the whole image with amount -0.3, midpoint 0.5, roundness 0.5, and feather 0.6.` | `:25-26` | replaced |
| Clarity | `Add a clarity effect to the whole image with amount 0.3 and radius 40.` | `:27-28` | replaced |

> **REVISION (review, 2026-09-03): the seven per-row line pins were wrong and are corrected above.** Four of them pointed at other intents' entries — the old `:25-27` Sharpen range landed on the vignette key and `:30-32` landed on solarize/invert/sepia, three of the starters this section says must not change. Verbatim source: exposure `:18`, brightness-contrast `:19`, vibrance `:20`, color-temperature `:21`, sharpen `:22`, vignette `:25-26`, clarity `:27-28`. The quoted strings themselves were all exact.

> **REVISION (review, 2026-09-03): six strings change, not seven.** The vibrance starter is kept verbatim because §3.3 drops the four vibrance routes from Cut 1; advertising “Boost the vibrance a little.” for a route that refuses would be a worse affordance than the float it replaces.

`src/ui/automation/agentRun/workspace/keylessLocalPlannerPresentation.test.ts:18-37` currently proves one starter per intent but does not freeze these sentences. Cut 1 replaces and newly pins only the six strings marked *replaced*. The vibrance starter and the eight remaining intent starters (`keylessLocalPlannerPresentation.ts:29-36`: posterize, solarize, invert, sepia, layer opacity, hide, show, blend mode) are unchanged because CR2 supplies no safe direction-only mapping for them.

### 1.8 Refusals that must remain refusals

Two workspace tests submit `Make it pop somehow.` at the exact pins the lane brief names (`src/ui/automation/agentRun/AgentRunWorkspace.localPlanner.test.tsx:690`, `:717`) and assert the local refusal/recovery behavior across `:685-735`. They remain byte-for-byte semantic pins; CR5 owns the later fan behavior. Existing target-unavailable and bounded-goal cases remain refusals (`src/lib/automation/agent/local/agentLocalPlanner.test.ts:792-813`). The unsafe vocabulary and negation vocabulary remain closed (`src/lib/automation/agent/local/agentLocalPlannerLexicon.ts:416-424`, `:611-613`).

### 1.9 Mutation, rollback, and provider boundaries already exist

The local executor captures the exact admitted command and checkpoint before dispatch (`git show 78a583dfa:src/lib/automation/agent/local/agentLocalToolExecution.ts` (lines 672-715)). Commit evidence is rejected unless the expected document/revision transition is witnessed (`src/lib/automation/agent/execution/agentCommitWitness.ts:5-32`). Mutation checkpoints are minted and reverted by the existing run helpers (`src/lib/automation/agent/run/agentMutationCheckpoint.ts:130-203`). ADR 0021 allows parameter proof only inside an exact matching approved plan step (`docs/adr/0021-plan-scoped-step-authority.md:81-122`); `approvedPlanStepMatches` compares tool, operation, target kind, and a non-null `normalizedPositiveGoal` (`src/lib/automation/agent/agentExecutionPolicy.ts:371-383`), and the add-adjustment path consumes that waiver through `planProvesAdjustment` (`:1521`, inside `:1513-1535`).

> **REVISION (review, 2026-09-03):** the symbol named here was `matchesApprovedPlanStep` at `:365-383`. No such symbol exists anywhere in `src/`, `tests/`, `docs/` or `.codex/`; the real function is `approvedPlanStepMatches` at `:371-383`, and `:365` sits inside `goalRequiresLocalRegionReview`. The described behaviour was accurate; only the name and range were wrong, and a lane grepping the old name would have found nothing.

The **effect half** of the route consumes the same waiver at a different site: `planProvesEffect` in `classifyManageEffectCall` (`src/lib/automation/agent/agentExecutionPolicy.ts:1418`, waiver at `:1427-1432`). That is what lets a two-parameter shipped preset execute where an unplanned effect add would refuse `effect_goal_unproven` (`:1440-1442`) — the local builder's own doc records the same rule, that every registry parameter must be numerically bound in goal text for an unplanned add (`src/lib/automation/agent/local/agentLocalPlannerLexicon.ts:807-814`). Three of CR2's routes (`vignette-subtle`, `clarity-boost`, `soften-subtle`) run `gimpshop.manage_effect` and therefore land on this site, not the adjustment one.

> **REVISION (review, 2026-09-03):** the evidence previously proved the ADR 0021 route only for the adjustment half; the effect half was asserted and never cited. The site exists, so this was a citation gap rather than a design hole, but §10 now carries a matching acceptance bullet for a routed effect run.

CR2 uses these primitives unchanged. It adds neither a direct apply call nor an eager preview mutation.

### 1.10 Phone, assistive technology, and the CR1 seam

The shared north-star contract requires a 375 × 812 form and says CR1 owns the below-900-pixel peek sheet (`.codex/north-star-canvas-reply.md:198-202`). Today the workspace is a full-height sheet below the desktop breakpoint (`src/ui/automation/agentRun/workspace/AgentWorkspaceShell.tsx:511-519`, `:740-766`), and `tests/e2e/touch-agent-run.browser.spec.ts:20-33`, `:368-414` exercises it at 375 × 812. CR2 executes without the CR1 transient canvas surface; after CR1, it supplies a preset-backed derived proposal through CR1's public agent-agnostic seam.

The north-star's five-live-region count (`.codex/north-star-canvas-reply.md:206-208`) matches source at `src/ui/canvas/CanvasView.tsx:7016-7037` — guide, before/after comparison, look preview, effect solo, history scrub. CR2 adds no sixth region and consumes CR1's consolidated agent-agnostic announcer.

> **REVISION (review, 2026-09-03):** this paragraph was a DEVIATION correcting a claim the north-star does not make — it already says five and already records that its first draft said four. A deviation against a binding document that agrees with source reads to the implementation lane as a live disagreement, so it is deleted rather than restated.

### 1.11 Measured planning evidence and documentation drift

On the untouched 2026-09-03 lane baseline:

- `npx vitest run src/lib/automation/agent/local/agentLocalPlanner.test.ts src/lib/automation/agent/plan/agentPlanPresets.test.ts` passed **2 files / 83 tests**.
- `npx vitest run src/ui/automation/agentRun/plan/PlanReviewCard.test.tsx src/ui/automation/agentRun/AgentRunWorkspace.localPlanner.test.tsx` passed **2 files / 35 tests**.

The manual already describes shipped presets as fixed audited constants for qualitative asks and shows one illustrative row — “Color temperature — temperature 0.18 · tint 0.04” (`docs/manual/agent-run.md:265-272`) — but later says every effect starter names all of its settings “because the planner only proposes values you typed yourself” and that values still come only from what you typed (`:321-326`, `:341-347`). Runtime does not yet deliver the qualitative single-intent behavior. The implementation updates those paragraphs only after the runtime tests pass, and it does **not** add a preset enumeration: CR2's manual edit rewrites the typed-values-only sentences and names the direction-only route in prose, leaving the 23-id table undocumented exactly as today.

> **REVISION (review, 2026-09-03):** this paragraph claimed the manual “shows the 23 presets” at `:227-280`. It does not. `grep -n preset docs/manual/agent-run.md` returns `:265-268` plus one unrelated hit at `:1374`; the shipped-preset prose names no table and lists no ids. Since §8 grants the manual edit and §3.6/§10 budget it, the assumed contents are corrected here and the scope of the edit is stated.

> **DEVIATION (planning, 2026-09-03):** The north-star's `331.42`/355 kB Agent-family figure is a dated hypothesis (`.codex/north-star-canvas-reply.md:127-142`, constraint 9 / §4.9), not a measurement from this planning lane. Heavy concurrent builds are forbidden here. The implementation lane must record fresh before/after five-number output under §6.

## 2. Authority

CR2 touches these north-star §4 constraints (`.codex/north-star-canvas-reply.md:109-147`):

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
| 9. Bundle gates | §4.9 (`:127-142`) is the only byte rule CR2 obeys. Use the existing Agent Run lazy family; hand the new module's path up in §13 for the orchestrator's exact pin; keep every fence green, the boot shape guard and precache root set unchanged; measure and state any delta and stop above bundle-audit §5's 2 kB gzip escalation threshold. |
| 10. ADR 0068 | Add one focused routing module; do not split a large file merely for line count. |
| 11. Narrow/count/revoke | Both amendments below are explicitly narrowed, counted, and revocable, and each is appended to the ADR whose rule it narrows. |
| 12. No gesture resolves consent | No gesture is added. The existing explicit plan approval remains. |

The applicable north-star §5 renegotiation is the first row only: ADR 0027's “no typed value means refusal” and ADR 0034's provider-oriented scope become a repository-authored preset selected by the operator's words and shown before commit (`.codex/north-star-canvas-reply.md:149-153`). No consent, instant-autonomy, rolling-window, regional, canary, or durable-taste row applies to Cut 1.

> **DEVIATION (planning, 2026-09-03):** The judged “Numbers Are Our Job” refinement says the preset cut needs no ADR (`fleet-proposals.md:79-81`). The binding north-star and lane rules require an ADR 0034 amendment because its accepted prose scopes preset references to provider plan steps, and a companion ADR 0027 §3 amendment because that is where the value-less-clause refusal is written. CR2 therefore drafts both narrow amendments below and leaves minting to the orchestrator.

ADR 0027 §3 currently requires values to come from the goal and says, verbatim, that “A clause that states no value still refuses `no-safe-action` at its step — approval of the plan's shape never invents a number” (`docs/adr/0027-local-planner-clause-synthesis.md:79-97`, the sentence at `:87-91`). ADR 0034 already requires a fixed preset id, exact parameter equality, visible values, parser admission, and the ADR 0021 waiver (`docs/adr/0034-shipped-preset-plan-steps.md:48-118`, `:120-151`). The orchestrator must append **two** dated blockquotes — one to ADR 0034 and its companion to ADR 0027 — and CR2's ADR 0034 amendment must be minted **before** CR3's second ADR 0034 amendment, because CR3 operates on the preset-bearing card CR2 creates (north-star §11 decision 9, `.codex/north-star-canvas-reply.md:286-294`). The implementation lane must not mint or edit either ADR.

> **REVISION (review, 2026-09-03): the amendment was drafted only for ADR 0034, and the rule CR2 actually bends lives in ADR 0027 §3.** The north-star lists 0027 §3 and 0034 as separate files that each receive a dated blockquote (`:176-177`), and constraint 11 / ADR 0066 (`:145-146`; `docs/adr/0066-centaur-turn-human-step.md:72-77`) require the narrowing to be recorded on the decision being narrowed. As drafted, a reader of `docs/adr/0027` would find a rule the runtime no longer honours with no amendment and no cross-reference, and “supersedes” read as deletion rather than the required narrow/count/revoke shape. The companion blockquote below fixes that, and “supersedes ADR 0027” is replaced by “narrows ADR 0027 §3 for this enumerated keyless case.”

### ADR draft — ADR 0034

> **Amendment — keyless direction-only preset routing (2026-09-03).** For `runSource === 'local-planner'` only, ADR 0034's preset-reference eligibility is **narrowed** to a frozen mapping from one uniquely matched local-planner intent and one unambiguous whole-word direction signal to an existing `AgentPlanPresetIdV1`. When and only when the direct local builder returns `incomplete-command` because the operator supplied no numeric token, the planner may place that existing `presetId` on an inert first-turn plan proposal; `target-unavailable`, `no-op`, malformed or partial numeric text, attempted parameter bindings, missing, reverse, or conflicting direction, unknown content residue, spatially qualified scope, unsafe or negated goals, multi-mutation synthesis, and layer-property goals never use this relief. The allowance is **counted** as exactly one preset-backed mutation step, plus the plan grammar's non-mutating baseline read, and remains **revocable** by Decline before execution, Stop or Start Over, goal or document invalidation, policy or parser refusal, plan-drift teardown, and native Undo after the checkpointed, witnessed commit. Before `Approve Plan`, the card shows the repository-authored preset label and every shipped value; the local planner and every model may author only the preset id, never a number. Execution still requires the matching ADR 0021 `approvedPlanStep`, existing parser clamps, mutation checkpoint, and commit witness; no provider request, tool, operation, target, budget, durable grant, or parallel execution channel is added. This amendment narrows ADR 0027 §3 for the same enumerated keyless case; see the companion blockquote appended to ADR 0027.

### ADR draft — ADR 0027 §3

> **Amendment — a value-less clause may select a shipped preset on the keyless seat (2026-09-03).** ADR 0027 §3's rule that “a clause that states no value still refuses `no-safe-action` at its step — approval of the plan's shape never invents a number” is **narrowed**, not deleted, and only for `runSource === 'local-planner'`. Where the goal is a single uniquely matched intent whose direct builder returns exactly `incomplete-command` because the operator supplied no numeric token, and where one unambiguous whole-word direction signal resolves through the frozen table to an existing `AgentPlanPresetIdV1`, the planner may propose that preset id on an inert first-turn plan. **Nothing invents a number:** the value is a repository-authored shipped constant the operator reads in full on the plan card before approving, so the sentence's purpose — that no number enters a run unseen and unauthored — is preserved, and only its *typed-by-the-operator* clause is narrowed. Multi-clause synthesis is untouched: §3's clause-by-clause `no-safe-action` still fires for every synthesized plan, and a value-less clause inside one still refuses whole-goal, so no partial plan can masquerade as the full goal. The relief is **counted** as exactly one preset-backed mutation step per run, beside the grammar-required non-mutating baseline read, and is **revocable** by Decline before execution, by Stop or Start Over, by any goal, document, revision or run-source change, by parser or policy refusal, by plan-drift teardown, and by native Undo after the checkpointed, witnessed commit. Every other ADR 0027 rule — the closed intent table, the unsafe-term veto before synthesis, clause order, the cap, and the byte-unchanged `agentExecutionPolicy.ts` — stands. Provider seats are unaffected.

Both blockquotes follow ADR 0066's rule that a decision may be narrowed, counted, and revoked but not silently deleted (`docs/adr/0066-centaur-turn-human-step.md:72-77`), which north-star constraint 11 makes binding on every CR bend (`.codex/north-star-canvas-reply.md:145-146`).

## 3. The decision

### 3.1 Cut 1 — resolve only a typed `incomplete-command`

Create `src/lib/automation/agent/local/agentLocalPlannerPresetRouting.ts`, a pure, provider-free routing module. It owns the frozen intent × sign-word table, numeric-presence veto, tie handling, and conversion from an existing preset id to the exact local-planner act. It imports the preset source of truth; it never copies parameter literals.

> **REVISION (review, 2026-09-03): the preset → act seam is now decided, because §3.3's whole drift-equality proof rests on it.** The repository already has exactly one canonical preset→act builder — `buildResolution` behind `admitAgentPresetPlanStepV1` (`src/ui/automation/agentRun/plan/presetPlanAdmission.ts:151-183`, contract at `:71-84`) — and it sits on the UI side of the layer boundary. `lint:imports` is only the parent-relative codemod (`package.json:31`), so no layering rule decides this; the spec must.
>
> **The decision is (a): `agentLocalPlannerPresetRouting.ts` imports only from `src/lib/automation/agent/plan/agentPlanPresets.ts`** (`AGENT_PLAN_PRESETS_V1` / `resolveAgentPlanPresetV1`) and re-derives the act shape `{ action: 'add', target: 'document', op, params }` — the same shape the local builders already hand-build (`src/lib/automation/agent/local/agentLocalPlannerLexicon.ts:834-844` for effects, `:781-791` for adjustments). No `src/lib` → `src/ui` import is introduced, and `presetPlanAdmission.ts` is not hoisted. Two guards make the duplication safe rather than divergent: the routing test asserts **deep equality against `admitAgentPresetPlanStepV1(step, goal).act` for all routed ids**, so the two derivations can never drift silently; and every routed preset is a `document`-target `add_adjustment`/`manage_effect` id, so the `set_layer_properties` no-`layer`-key rule (`presetPlanAdmission.ts:74-83`, `:157-168`) is never exercised — the routing module refuses any preset whose `tool` is `gimpshop.set_layer_properties` or whose `targetKind` is not `document`, as predicate 8 already requires. Option (b), hoisting the builder into `agentPlanPresets.ts`, is explicitly **not** taken: it would move a negative-list file into the positive list for no behavioural gain.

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
5. No reverse qualifier (`less`, `reduce`, `decrease`, `lower`, `remove`, `without`) governs a positive-only term such as `warm`, `warmer`, `sharpen`, `sharper`, or `vignette`. A phrase such as `a little less vignette` is conflicting even if another matched word points to the same preset. (`vivid` left this list at review with the vibrance rules — §3.2. `less vivid` now refuses one step earlier, as `no-route`.)
6. The closed sentence grammar has no unknown residue and no spatial qualifier.
7. At least one pinned rule matches, and all matched rules resolve to one distinct preset id. Duplicate unqualified signals for the same id are allowed; conflicting ids refuse.
8. The preset's tool, operation, and document target match the intended command family. Any table/preset drift fails closed.

Direct construction always has precedence. A complete typed command behaves exactly as it does now, even if it also contains a sign word. `target-unavailable`, `no-op`, bounded-goal rejection, unsafe text, ambiguity, and unrecognized text never enter preset routing.

### 3.2 The pinned route table

Cut 1 supports six whole-document numeric intents with 13 route rules selecting 12 of the existing 23 preset ids:

| Intent | Required whole-word signal | Preset id | Tie/exclusion rule |
|---|---|---|---|
| `adjust-color-temperature` | `warm`, `warmth`, `warmer` | `warm-subtle` | Full `warm` + `vintage` + `look` composite wins before this table. |
| `adjust-color-temperature` | `cool`, `cooler` | `cool-subtle` | Warm and cool together conflict and refuse. |
| `adjust-brightness-contrast` | `brighten`, `brighter` | `brighten-subtle` | A typed brightness/contrast value wins. |
| `adjust-brightness-contrast` | `darken`, `darker` | `darken-subtle` | Bright and dark together conflict and refuse. |
| `adjust-brightness-contrast` | `contrast` plus `punchy` or `punchier` | `contrast-punchy` | The punchy rule outranks the generic contrast-increase rule. |
| `adjust-brightness-contrast` | `contrast` plus `add`, `increase`, `boost`, or `more` | `contrast-subtle` | Does not match when `punchy`/`punchier` is present. |
| `adjust-exposure` | `exposure` or `stops`, plus `brighten`, `brighter`, `increase`, `raise`, `lift`, `boost`, or `more` | `exposure-brighten` | Bare `exposure` remains incomplete and refuses. |
| `adjust-exposure` | `exposure` or `stops`, plus `darken`, `darker`, `decrease`, `lower`, `reduce`, `drop`, or `less` | `exposure-darken` | Conflicting direction refuses. |
| `adjust-sharpen` | `sharpen`, `sharper`, or `unsharp` | `sharpen-crisp` | Add `sharper` to the intent lexicon; a second matched intent remains ambiguous. |
| `adjust-sharpen` | `sharpness` plus `add`, `increase`, `boost`, or `more` | `sharpen-crisp` | Bare `sharpness` refuses. |
| `adjust-vignette` | `vignette` plus `add`, `apply`, `touch`, `subtle`, `slight`, `little`, `soft`, or `dark` | `vignette-subtle` | Bare `vignette` refuses rather than assuming add/remove. |
| `adjust-clarity` | `clarity` plus `add`, `increase`, `boost`, or `more` | `clarity-boost` | Conflicts with clarity-reduction signals. |
| `adjust-clarity` | `clarity` plus `decrease`, `lower`, `reduce`, or `less` | `soften-subtle` | This is a shipped negative-clarity preset, not a new value. |

> **REVISION (review, 2026-09-03): the four `adjust-vibrance` rules are dropped, taking the table from 17 rules / seven intents / 14 ids to 13 / six / 12.** The reason is §3.3's baseline-read arm, not taste: `saturate-subtle` and `desaturate-subtle` both ship `expectationTemplate: []` with a written justification — “The closed metric vocabulary has no chroma scalar …, so an empty template is the honest answer” (`src/lib/automation/agent/plan/agentPlanPresets.ts:227-248`) — and the intent itself ships `inspectionGroups: []` for the same stated reason (`src/lib/automation/agent/local/agentLocalPlannerLexicon.ts:249-260`). With no honest observe group, `planSteppedLocalTurn` emits no baseline row (`src/lib/automation/agent/local/agentLocalPlanner.ts:688`, `:700-702`), the plan is one step, and one step is below `AGENT_PLAN_MIN_STEPS_V1 = 2` (`agentRunProtocol.ts:245`, `agentRunPlan.ts:267`) — inadmissible. The only way to keep vibrance was to manufacture a read the repository deliberately declined, which is the opposite of this spec's thesis. A later lane that adds an honest chroma scalar to `AGENT_OUTCOME_METRICS` may restore all four rows unchanged.

The route module's test compiles every row against `AGENT_PLAN_PRESETS_V1` and proves its preset tool/op/target family. No row may name an id outside the 23-id union. `warm-strong` is deliberately unused: “a bit,” “slightly,” and “noticeably” are not yet a complete, shared intensity grammar. `saturate-subtle` and `desaturate-subtle` are excluded for the metric reason above. Posterize, solarize, invert, sepia, and the layer presets are not direction-only magnitude fallbacks and remain explicit/composite paths.

> **DEVIATION (planning, 2026-09-03, amended at review 2026-09-03):** The judged refinement says “5 numeric adjustment intents” (`fleet-proposals.md:81`), while the binding synthesis explicitly includes vignette and the source has a direction-bearing clarity effect. Cut 1 covers **four** of the five numeric adjustment intents — color temperature, brightness/contrast, exposure and sharpen — plus vignette and clarity: six intents. Vibrance is the fifth adjustment and is dropped for the reason in the revision above. Cut 1 does not treat all 23 presets as eligible or widen to all effect/registry vocabulary.

### 3.3 Put the preset on the first inert plan

Extend the planner's internal `LocalPlanStepSpecV1.planStep` with the already-protocol-compatible optional `presetId` (`src/lib/automation/agent/local/agentLocalPlanner.ts:586-599`). For a uniquely routed single intent, call the existing stepped-plan construction before the ordinary observe-only return so turn 1 yields:

1. one read-only `inspect_image` baseline row; and
2. one mutation row with the existing tool/op/target plus `presetId`.

This routed qualitative case **auto-offers its inert plan even when `input.planArmed` is false**. That is intentional: the local workspace already admits local plan proposals with `armed: true` because no request leaves the device and the card remains the only approval (`src/ui/automation/agentRun/AgentRunWorkspace.tsx:4187-4200`); the manual already documents automatic local plan offers as not requiring Plan Mode for fixed recipes (`docs/manual/agent-run.md:227-249`). The implementation extends that existing local-only offer precedent to exactly the enumerated CR2 routes. It does not auto-offer arbitrary explicit single-intent plans, change the provider arming requirement, pre-expand Plan Mode, or execute before approval.

Cut 1 does **not** apply fallback independently across synthesized clauses. A route is eligible only when the entire run has exactly one matched intent and therefore exactly one proposed mutation. A two-clause request such as `make it warm and sharpen it`, or one direct clause plus one value-less clause, retains its existing preset-free synthesized plan and eventual incomplete-command refusal; it cannot become two preset mutations under a one-mutation ADR count. Existing exact composites remain on their own already-reviewed multi-step path. This retains current clause order and all-or-nothing behavior (`src/lib/automation/agent/local/agentLocalPlanner.ts:793-824`, `:915-954`).

For every turn of an eligible routed goal, construct the same one-element `LocalPlanStepSpecV1` and enter `planSteppedLocalTurn` **before** the ordinary single-intent funnel. That function's existing `localPlanDecision(journal)` gate owns approval and decline (`src/lib/automation/agent/local/agentLocalPlanner.ts:670-723`): a turn-2 decline returns `plan-declined`, and only an approved journal can reach the preset act builder. The ordinary builder at `:1051-1055` may call the shared resolver only as defense in depth and must require a matching approved plan decision; it must never turn a declined or never-offered route into a direct proposal. Pin both refusal sites, but keep routed lifecycle inside the stepped driver.

Derive the baseline observation groups **only** from the routed preset's own `expectationTemplate`, through the planner's existing `predictionInspectionGroups` helper (`src/lib/automation/agent/local/agentLocalPlanner.ts:651-662`), which maps each `{ metric, sign }` to the one inspection group its metric spec names (`src/lib/automation/agent/agentOutcomeAssertion.ts:71-95`; `luminance-p50` → `luminance-percentiles` at `:73`). Never substitute an unrelated metric, and never fall back to the intent's own `inspectionGroups` when the preset's template is empty. All twelve routed presets carry a non-empty template whose metrics are `source: 'inspection'`, so every retained route yields at least one group and therefore the grammar-required baseline row: `channel-means` for warm/cool, `luminance-percentiles` (+ `contrast`) for brightness/contrast and exposure, `edge-sharpness` for sharpen and clarity, and `luminance-percentiles` for `vignette-subtle` — whose template is `luminance-p50` even though the `adjust-vignette` intent's own groups are pinned empty (`agentPlanPresets.ts:302-313`). Make no “Agent predicts” claim beyond that template. The read is cost, never authority; it does not authorize the edit.

> **REVISION (review, 2026-09-03): the earlier rule — “where a shipped preset intentionally has no prediction descriptor, use the existing `luminance-percentiles` inspect group” — is deleted.** For the vibrance routes that fallback would have measured brightness for a chroma edit purely to satisfy the two-row plan minimum, manufacturing a read the repository declined in writing at `agentLocalPlannerLexicon.ts:255-256` (“No closed inspection metric predicts saturation reliably, so this intent observes nothing and emits no expectation (never a fake one)”) and `agentPlanPresets.ts:235-236` (“The closed metric vocabulary has no chroma scalar …, so an empty template is the honest answer”). Those routes are dropped instead (§3.2). Vignette is recoverable and is kept, because its **preset** carries a real `luminance-p50` template even though its intent does not — the group comes from the template, not from the substitution.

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

> **REVISION (review, 2026-09-03):** CR2's frame is the **transient proposal document** occupant of CR1 §3.2's render-precedence matrix (north-star §11 decision 5, `.codex/north-star-canvas-reply.md:268-271`) — the same single speculative source that later carries CR4's run-checkpoint comparison, the history scrub, and the canvas-pointer-down revocation CR8 relies on. CR2 publishes into that one occupant and adds no second slot, no overlay layer, and no precedence rule of its own.

If CR1 has not landed, or its seam cannot represent this admitted proposal, all plan/card/approval/execution behavior in §§3.1–3.4 still ships. The implementation report must name the missing CR1 symbol instead of introducing a second preview slot.

### 3.6 Replace six number-homework starters

Change these six starter sentences from §1.7 to:

| Intent | Final sentence |
|---|---|
| Exposure | `Raise exposure a little.` |
| Brightness and Contrast | `Make it a little brighter.` |
| Color Temperature | `Make it a little warmer.` |
| Sharpen | `Make it sharper.` |
| Vignette | `Add a touch of vignette.` |
| Clarity | `Add a little clarity.` |

> **REVISION (review, 2026-09-03): the Vibrance starter is no longer replaced.** With the vibrance routes dropped (§3.2), `Boost the vibrance a little.` would have advertised a sentence the planner refuses. `Set vibrance to 0.1.` stays verbatim at `keylessLocalPlannerPresentation.ts:20`, and one starter of the fifteen keeps teaching a float — the honest cost of not manufacturing a chroma metric.

These are discovery affordances for the exact route table, not hidden values or special execution paths. Every replaced sentence must resolve through the §3.2 table; a starter with no route is a bug, and the starter test asserts that pairing. Tests import the exported projection and pin the final strings; render tests do not duplicate them. The “Show What It Can Do” surface stays available for unsupported/refused intents.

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

After CR1 lands, successful admission puts the canvas into CR1's peek form: the sheet shrinks to CR1's bottom strip while the preset-derived photo is visible.

> **REVISION (review, 2026-09-03): the peek strip is a composition contract, and CR2 is one of its callers** (north-star §11 decisions 3 and 4, `.codex/north-star-canvas-reply.md:258-267`). CR2 supplies: the identity/summary slot (the preset label and its values, e.g. “Warm slightly · temperature 0.18 · tint 0.04”), the label for the one primary commit control — for CR2 that is **`Approve Plan`**, the same gesture as on the full card, never a new verb — and nothing else; the secondary return control's label is CR1's fixed **Back to Review**. CR2 claims no fixed strip height and reads CR1's published measured inset. Peek is **non-modal**: in effective peek the sheet drops `role=dialog`, `aria-modal` and the focus trap, and focus on peek entry lands on CR1's peek host region, never on `Approve Plan`. CR2 asserts that, and adds no modality of its own.

Reopening plan review restores the full sheet. Decline/Esc clears the speculative frame without a revision or history change. CR2 adds one 375 × 812 assertion to its Agent Run browser scenario but does not edit `tests/e2e/touch-agent-run.browser.spec.ts`, which CR1 owns for the canonical phone contract.

Without CR1, the card-and-execution cut is still usable at 375 × 812 and must be reported as such; the on-canvas peek is the only deferred moment.

## 5. Keyboard and screen-reader form

The keyboard path is the existing plan path:

1. The submitted direction-only goal produces a plan and moves focus to the “Review This Plan” region.
2. The semantic ordered list announces the baseline row, then the preset-backed mutation row.
3. The mutation row announces the repository label, “shipped preset values,” and each name/value pair in source order.
4. Tab reaches the standing preview-consent checkbox that the card already renders between the step list and the buttons — unchanged from today, carrying the local-planner copy `AGENT_PLAN_LOCAL_PREVIEW_CONSENT_COPY` on this seat, and **not an approval gate** (`src/ui/automation/agentRun/plan/PlanReviewCard.tsx:299-319`).
5. Tab then reaches `Approve Plan` and `Decline Plan` (`:320-335`); Enter or Space activates the focused button. `Approve Plan` is operable with the checkbox left unticked.
6. Decline returns without mutation. Approval runs the ordinary next turn and existing review flow.

> **REVISION (review, 2026-09-03):** the stated tab order skipped the preview-consent checkbox, which the card renders unconditionally ahead of both buttons. An e2e author following the old §5 would have written an assertion that does not match the DOM — and the control's presence, untouched and un-gating, is part of CR2's “no consent change” story on the keyless seat, so it is asserted rather than ignored.

No new focus trap or live region is added. With CR1, CR2 sends one concise status through CR1's existing agent-agnostic announcement input—for example, `Showing Warm slightly on the canvas. No edit has been applied.` It does not announce on every render. CR1 owns Escape/Enter peek behavior and duplicate suppression. The card remains the durable semantic source for exact values; the canvas announcement is not authority.

## 6. Byte contract

Per `docs/agents/bundle-audit.md:77-125`, this code is fetched only after Agent Run opens and belongs to the existing **`agent-lazy/` logical root**, emitted under the existing `agent-run` manual chunk. No new root is requested.

The new local routing module sits outside the current `src/ui/automation/agentRun/` prefix, so it needs one exact `MANUAL_CHUNK_SOURCE_PINS` entry mapping `src/lib/automation/agent/local/agentLocalPlannerPresetRouting.ts` to `agent-run`, appended after the existing `agent-run` exact pins and before the generic `src/ui/automation/agentRun/` prefix row — the array is order-sensitive and says so (`vite.config.ts:276-286`, ordering comment at `:276-278`).

> **REVISION (review, 2026-09-03): the lane does not write that pin.** North-star §11 decision 7 (`.codex/north-star-canvas-reply.md:276-279`) gives the orchestrator program-wide ownership of `vite.config.ts` from CR2 onward. The lane instead (a) reports which chunk actually absorbed the new module in its five-number measurement, and (b) hands the module path up in §13 for the orchestrator's post-merge pin commit. This is also what removes CR2's second merge overlap: the sibling root-reservation commits for `agent-look` and `editor-coach` edit the same array, and two lanes appending near the same block would have conflicted. The repository precedent for splitting pin-writing from module-creation is recorded in the file itself: a pin cannot be written before the module exists, because the budget gate fails a dead pin (`vite.config.ts:287-292`, `:293-300`). No edits to `scripts/chunk-policy.ts`, `scripts/sw-build.ts`, or `scripts/check-bundle-budget.ts` are permitted either.

Estimated cost is **0.6–1.2 kB gzip** in the Agent on-demand family: a compact data table, token predicates, and glue, with no component, icon, asset, decoder, model, or dependency. The implementation lane must measure before and after using:

```sh
npm run build
npx vite-node scripts/check-bundle-budget.ts
```

It reports all five numbers—entry, boot, install-precache, on-demand Agent Run, and non-Agent on-demand—before→after, plus the chunk that absorbed the new module. CR2 adds no eager module, so entry, boot and install-precache are *expected* to be byte-identical and non-Agent on-demand is expected not to grow; only the Agent family should move. North-star §4.9 (`.codex/north-star-canvas-reply.md:127-142`) is the governing rule if any of them does move: every fence stays green, the boot shape guard and precache root set are unchanged, and the delta is measured, stated, and capped by bundle-audit §5's 2 kB gzip escalation threshold. More than 2 kB gzip stops the lane and escalates. Do not raise a fence or split into an unregistered chunk. There is no icon or precache hazard because the design adds neither.

> **REVISION (review, 2026-09-03):** the old wording made literal entry/boot/precache byte-identity a private landing gate. North-star §11 decision 1 makes §4.9's measured rule the only byte rule and deletes every private one; byte-identity is CR2's expectation and its first-line evidence, not a separate fence.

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
- **Edit** `src/ui/automation/agentRun/workspace/keylessLocalPlannerPresentation.ts` — the six final starter sentences (`:18`, `:19`, `:21`, `:22`, `:25-26`, `:27-28`); the vibrance entry at `:20` and the eight entries at `:29-36` are untouched.
- **Edit** `src/ui/automation/agentRun/workspace/keylessLocalPlannerPresentation.test.ts` — exact starter-copy pins.
- **Edit** `src/ui/automation/agentRun/plan/presetPlanAdmission.ts` — source-neutral comment correction or the smallest helper exposure only; no admission relaxation.
- **Edit** `src/ui/automation/agentRun/plan/presetPlanAdmission.test.ts` — local route/admission/exact-act integration pins.
- **Edit after CR1 rebase only** `src/ui/automation/agentRun/AgentRunWorkspace.tsx` — local-source preset routing glue and one call into CR1's public transient-preview seam.
- **Edit** `src/ui/automation/agentRun/AgentRunWorkspace.localPlanner.test.tsx` — qualitative preset flow and unchanged “Make it pop somehow.” refusal.
- **Edit** `tests/e2e/agent-run.browser.spec.ts` — one CR2 scenario; do not modify `prepareAndRunAgentGoal`.
- **Edit** `docs/manual/agent-run.md` — describe direction-only shipped values and replace the obsolete typed-number-only guidance.
- **Edit** `CHANGELOG.md` — one `[Unreleased]` user-visible behavior entry.

> **REVISION (review, 2026-09-03):** `vite.config.ts` was the seventeenth entry on this list and is removed. It is now on the negative list, and its pin is handed up in §13 (north-star §11 decision 7). The list is sixteen files; commit 1 owns all of them except `AgentRunWorkspace.tsx`'s CR1 call site, which is commit 2.

### Negative list and sibling ownership

- Do not edit `PLAN.md`, `.codex/README.md`, `.codex/north-star-canvas-reply.md`, or `docs/adr/*.md`; the orchestrator owns them. This spec has only the deviation-block exception in the positive list.
- Do not edit `vite.config.ts`, `scripts/chunk-policy.ts`, `scripts/sw-build.ts`, or `scripts/check-bundle-budget.ts`. From CR2 onward the orchestrator owns the chunk-pin array and adds every exact pin in one post-merge commit per wave; the lane hands its module path up in §13 (§6).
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
- **No vibrance route.** *(Added at review, 2026-09-03.)* `saturate-subtle` and `desaturate-subtle` ship an empty `expectationTemplate`, and `adjust-vibrance` ships empty `inspectionGroups`, both with written justifications that no closed metric predicts saturation. Without a group there is no baseline row, and a one-row plan is inadmissible — so a vibrance route could exist only by manufacturing a brightness read for a chroma edit. §3.2 drops it; a later lane that adds an honest chroma scalar restores it unchanged.
- **No automatic commit.** CR2 keeps `Approve Plan`; CR4 owns any keyless consent/autonomy renegotiation and restore-point requirement.
- **No taste-derived value.** Current taste data has no safe parameter vector. The later delta needs a schema, privacy lifecycle, and authority amendment.
- **No new prediction.** An empty preset expectation stays empty; the baseline read cannot manufacture an outcome claim.
- **No provider parity expansion.** Provider plans may already reference shipped ids. CR2 is a local-planner language route only.
- **No rewrite of the generic refusal.** Unsupported, ambiguous, unsafe, and malformed requests still need its honest recovery path.
- **No changes to canonical consent E2E helpers.** The north-star reserves their broad rewrite for CR4 (`.codex/north-star-canvas-reply.md:215-217`), and §11 decision 10 (`:295-305`) puts the `prepareAndRunAgentGoal` → `prepareAndRunProviderGoal` rename lane *after* CR2, so CR2 calls the existing helper by its existing name.

## 10. Acceptance criteria

### Routing and refusal behavior

- Each of the 13 route rules resolves to the stated existing preset id, and a static/table-driven assertion proves its tool/op/document target matches the intent. The same test asserts each routed act is deep-equal to `admitAgentPresetPlanStepV1(step, goal).act` for all 12 routed ids (§3.1).
- No route names `saturate-subtle`, `desaturate-subtle`, or any `adjust-vibrance` intent; a vibrance goal with no typed value still refuses (§3.2).
- Every routed preset yields at least one baseline observation group derived from its own `expectationTemplate`, and no route ever observes a group absent from that template. A routed `vignette-subtle` goal observes `luminance-percentiles` because its preset template names `luminance-p50`, not because the intent's pinned-empty groups were substituted.
- A single routed goal emits exactly two plan rows without requiring Plan Mode to be armed: one read-only baseline and one mutation row carrying `presetId`. No mutation, revision, or history entry exists before approval.
- A routed effect goal (`vignette-subtle`, `clarity-boost`, `soften-subtle`) executes through `classifyManageEffectCall`'s `planProvesEffect` waiver and would otherwise refuse `effect_goal_unproven`; the test proves both the approved-plan pass and the unplanned refusal (§1.9).
- Approval recomputes an act byte/deep-equal to the admitted preset values and executes exactly once through `approvedPlanStep`; revision and undo/history depth advance exactly once.
- Direct valid numbers retain precedence and their current values. Invalid, out-of-range, and partially specified numeric goals do not fall back to a preset.
- `target-unavailable` and `no-op` do not fall back. Unsafe, negated, ambiguous, conflicting-sign, bounded, unmatched, and unsupported intent requests still refuse.
- Full `warm vintage look` retains composite precedence. Standalone `warm` and `warmer` route to `warm-subtle`. `warm sharpen photo` stays ambiguous. `sharper` routes only to `sharpen-crisp` when uniquely matched.
- `make it warm and sharpen it` and every other multi-mutation synthesis receive no CR2 `presetId` or execution relief; no run receives more than one preset-backed mutation.
- `temperature is`, `temperature banana`, `std dev:`, dangling signs, and incomplete fractions refuse as attempted bindings. Unknown content residue does not disappear.
- `warmer but less warm` and `a little less vignette` refuse as reverse/conflicting direction; same-id deduplication cannot hide the qualifier. `less vivid` refuses one step earlier, as `no-route`, since the vibrance rules are dropped.
- `warm only the background`, `sharpen the face`, and `clarity on the subject` refuse before plan emission; the document target is never substituted for requested regional scope.
- After a routed plan is declined, the next planner turn returns `plan-declined` and emits no inspect or mutation proposal. The ordinary funnel cannot revive it.
- Both existing `Make it pop somehow.` component cases remain refusals.
- All six replaced starter strings equal the final copy in §3.6, and each one resolves through the §3.2 route table. The vibrance starter and the other eight starter strings do not change.
- Provider run-source snapshots, consent text, arming, counters, and transport calls are unchanged. A local routed run produces zero provider requests. The plan card's preview-consent checkbox still renders with its existing local-planner copy and still gates nothing; `Approve Plan` is operable with it unticked.

### Targeted unit/component gates

Run these separately or in small related groups:

```sh
npx vitest run src/lib/automation/agent/local/agentLocalPlannerPresetRouting.test.ts
npx vitest run src/lib/automation/agent/local/agentLocalPlannerLexicon.test.ts src/lib/automation/agent/local/agentLocalPlanner.test.ts
npx vitest run src/lib/automation/agent/plan/agentPlanPresets.test.ts src/ui/automation/agentRun/plan/presetPlanAdmission.test.ts
npx vitest run src/ui/automation/agentRun/plan/PlanReviewCard.test.tsx src/ui/automation/agentRun/workspace/keylessLocalPlannerPresentation.test.ts
npx vitest run src/ui/automation/agentRun/AgentRunWorkspace.localPlanner.test.tsx
```

Expected: every named file passes; the planner suite explicitly covers all 13 rules/12 selected ids/six intents; the 23-id preset suite stays green; the plan-card suite needs no product-code change.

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

Expected: there is no parent-relative import; zero TypeScript, lint errors, or lint warnings; build and docs pass; entry/boot/precache measure byte-identical (§6 governs if they do not); Agent on-demand grows no more than 2 kB gzip.

> **REVISION (review, 2026-09-03):** the expectation “the source-pin inventory names the new helper under `agent-run`” is removed from the lane's gate. The lane no longer writes that pin (§6). `npm run docs:source-pins` is still run — its output *is* the evidence of which chunk absorbed the module, and that output is what §13 hands to the orchestrator.

### Browser pin

Add one scenario near the existing plan tests in `tests/e2e/agent-run.browser.spec.ts:5891-6000`, titled exactly:

> `routes a direction-only keyless goal to a shipped preset plan`

Leave `prepareAndRunAgentGoal` at `:442-454` unchanged. The scenario explicitly selects the local planner, leaves Plan Mode unarmed, submits `Make it a little warmer.`, and proves:

1. a two-row inert plan appears;
2. its mutation row says “Warm slightly — shipped preset values” and shows temperature `0.18` and tint `0.04`;
3. no refusal, provider request, revision, or history change occurs before approval;
4. focus reaches the labelled plan region; the preview-consent checkbox is present with its existing local-planner copy between the step list and the buttons; and `Approve Plan` and `Decline Plan` are keyboard-operable with that checkbox left unticked;
5. at 375 × 812 values wrap without horizontal overflow;
6. with CR1, the transient canvas frame appears and clears according to CR1's contract;
7. after approval, the exact preset act executes once and revision/history advance once; and
8. native Undo restores the original revision/document pixels under the existing witness path.

Run exactly:

```sh
npx playwright test --config=playwright.agent.config.ts --project=chromium-agent-run -g "routes a direction-only keyless goal to a shipped preset plan"
```

`chromium-agent-run` is the only project that config declares (`docs/agents/e2e-discipline.md:8-14`; `package.json:22`). Do not run Playwright concurrently with another suite.

> **REVISION (review, 2026-09-03):** this was a pointer to the discipline file rather than a command, and it named neither a project nor a title. That file opens by warning that invented project names (`--project=default`, `--project=agent`) are the common failure mode, so a deferred command was exactly where this lane would have burned a cycle. The literal command and a fixed title are pinned here and repeated in §13.

### One serial integration gate

The orchestrator, not an implementation lane running beside siblings, runs the final tree strictly serially:

```sh
npm run verify
npx vitest run --no-file-parallelism
npm run test:e2e
npm run test:e2e:agent-run
npm run test:e2e:agent-run:shipped
```

Expected: all five complete green in order on the exact commit that will fast-forward. Never overlap them (`.codex/north-star-canvas-reply.md:227-228`). The final shipped-artifact suite is mandatory because CR2 changes Agent Run and chunk pinning; it alone proves standalone zero-egress, absent companion/provider bytes, Agent chunks outside install precache, and offline operation (`docs/agents/e2e-discipline.md:11-30`). No billed/live-provider suite is authorized.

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
6. **Displayed-act equality arm:** in **`src/lib/automation/agent/local/agentLocalPlannerPresetRouting.ts`** only, perturb the act the router returns — `params: { ...preset.params, temperature: preset.params.temperature + 0.01 }` — leaving `presetId`, the card display, and the preset source unchanged. Run `npx vitest run src/ui/automation/agentRun/plan/presetPlanAdmission.test.ts src/ui/automation/agentRun/AgentRunWorkspace.localPlanner.test.tsx`. The required test `rejects a locally routed act that differs from displayed shipped values` must go red and prove no mutation executes.

   > **REVISION (review, 2026-09-03):** this arm read “alter the executed warm act from `0.18` to `0.19`”, which cannot be applied. §3.1 forbids the router from copying parameter literals and §8 negative-lists `agentPlanPresets.ts`, so after implementation the only `0.18` in the repository is `agentPlanPresets.ts:148` — a file the script does not hash and the lane may not touch. A perturbation of the derived value, in a named file, is the equivalent mutation that is actually reachable.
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
- **Lazy-chunk leakage.** Because the new file lives in `src/lib`, a missing exact pin can let it land in a shared or precached chunk even though the UI remains lazy. The lane cannot fix that itself — `vite.config.ts` is orchestrator-owned from CR2 onward — so a measurement showing the module outside the Agent family is a **report-and-stop**, not a self-serve pin. *(Revised at review, 2026-09-03.)*
- **A second act derivation drifts.** The router re-derives the act shape rather than importing the UI-side builder (§3.1). The deep-equality assertion against `admitAgentPresetPlanStepV1(...).act` for every routed id is the only thing keeping the two in step; deleting or weakening it is how this design fails silently. *(Added at review, 2026-09-03.)*
- **A metric gets manufactured to satisfy the plan minimum.** The two-row grammar creates constant pressure to invent a baseline read for a preset whose template is deliberately empty. Groups come from the routed preset's `expectationTemplate` and nowhere else; a route with no group is dropped, not padded. *(Added at review, 2026-09-03.)*
- **Copy drift.** The manual presently promises more than runtime. Runtime tests land first, then manual and changelog; copy constants remain the source for rendering tests.
- **CR1 shared-file conflict.** `AgentRunWorkspace.tsx` is the only intended overlap, and after the review it is the only overlap at all: `vite.config.ts` was a second one until §11 decision 7 moved it to the orchestrator, which also removes the ordering conflict with the sibling `agent-look` / `editor-coach` root-reservation commits. Rebase after CR1 and make the smallest call-site addition; do not resolve by overwriting CR1 lifecycle code. *(Revised at review, 2026-09-03.)*
- **Taste scope creep.** Existing kept counters do not justify a personal median. No “usual” trigger or parameter persistence belongs in Cut 1.

## 13. Report

The implementation lane's final message must include:

- outcome and **both** commit SHAs (commit 1: router, plan emission, copy, tests; commit 2: the CR1 canvas hookup — or the stated reason it was skipped);
- exact files created/edited, with explicit confirmation that no negative-list file changed — naming `vite.config.ts`, `agentPlanPresets.ts`, `PlanReviewCard.tsx` and `touch-agent-run.browser.spec.ts` specifically;
- the implemented count: 13 route rules, six intents, 12 selected ids out of the unchanged 23-id table, or a deviation explaining any different verified count;
- targeted unit/component results and test counts;
- the CR2 browser scenario result for the title `routes a direction-only keyless goal to a shipped preset plan`, run under `--config=playwright.agent.config.ts --project=chromium-agent-run`, including 375 × 812, focus/announcement, the untouched preview-consent checkbox, zero-provider-traffic, pre-approval inertness, one commit, and Undo evidence;
- mutation-script red results plus restored SHA-256 values, naming `agentLocalPlannerPresetRouting.ts` as arm 3's mutated file;
- all five bundle numbers before→after, the exact bundle-gate line, and the `npm run docs:source-pins` output showing which chunk absorbed the new module;
- ADR amendment status for **both** drafts (ADR 0034 and its companion ADR 0027 §3) and any implementation deviation/refusal;
- CR1 on-canvas hookup evidence or the exact unresolved sibling symbol/contract.

### New-module path list for the orchestrator's chunk-pin commit

Per north-star §11 decision 7 the lane hands these up instead of editing `vite.config.ts`. CR2 creates exactly one production module outside the `src/ui/automation/agentRun/` prefix:

```
src/lib/automation/agent/local/agentLocalPlannerPresetRouting.ts   → chunk 'agent-run', match 'exact'
```

Append it after the existing `agent-run` exact pins and before the generic `{ chunk: 'agent-run', match: 'prefix', path: 'src/ui/automation/agentRun/' }` row (`vite.config.ts:276-286`). The lane's report states whether the measured build already routed the module to `agent-run` without the pin; if it did not, the pin is required before the wave's bundle gate is trusted. The test file `agentLocalPlannerPresetRouting.test.ts` is not pinned.

Use this README row verbatim:

```md
| [`cr2-numbers-are-our-job.md`](cr2-numbers-are-our-job.md) | CR2 — Numbers are our job: direction words become visible shipped values |
```

Hand back the following PLAN paragraph, replacing every `<…>` placeholder with evidence. The orchestrator places it beneath a PLAN-compliant heading of the form `## Canvas Reply — cr2-numbers-are-our-job: Numbers are our job (<YYYY-MM-DD>) <status marker>`:

```md
CR2 routes keyless, direction-only goals through the existing shipped-preset plan path: `<route-rule count>` frozen intent/sign rules over `<intent count>` existing intents select `<preset count>` of the existing 23 preset ids (13 / six / 12 as specified — vibrance is excluded because its intent and both its presets ship deliberately empty metric templates, so no honest baseline row exists), and the plan card shows the repository-authored label and concrete values before approval. Direct numeric goals still win; ambiguous, unmatched, negated, conflicting, target-unavailable, no-op, and malformed or partial-number cases still refuse, including “Make it pop somehow.” Each accepted change remains one native undo command through ADR 0021 `approvedPlanStep`, existing parsers, checkpoint, and witness; provider seats and the plan card's preview-consent checkbox are unchanged. Two ADR amendments are drafted for the orchestrator to mint — ADR 0034 (preset eligibility narrowed to the keyless direction-only case) and its companion ADR 0027 §3 (the value-less-clause refusal narrowed, counted and revocable, never deleted) — with 0034's minted before CR3's second 0034 amendment. Sized `L`, not the north-star's `S`, and landed as two commits: router/plan/copy, then the CR1 canvas hookup. Verification: `<targeted unit/component results>`, `<CR2 browser result for "routes a direction-only keyless goal to a shipped preset plan">`, and `<entry / boot / install-precache / Agent on-demand / non-Agent on-demand before→after>`; `<mutation name>` went red and restored to `<sha256>`. The exact chunk pin for `src/lib/automation/agent/local/agentLocalPlannerPresetRouting.ts` is handed to the orchestrator, not written by the lane. CR1 supplies `<on-canvas and 375 × 812 peek evidence, or the exact remaining sibling blocker>`.
```

## 14. Open questions for the owner

1. **Later “Your Usual” authority:** should its separately versioned sample set accept only explicit Agent Run `Keep` outcomes, or also AX28 human-witnessed hand edits? This affects provenance and the ADR amendment and is not a Cut 1 choice.
2. **Later “Your Usual” storage:** should per-operation vectors live in a new privacy-minimized local store or a versioned extension of project memory? The current class ledger cannot represent them, and this spec does not choose a durable schema.
3. **Intensity vocabulary follow-on:** should words such as “very,” “slightly,” and “a bit” choose strong versus subtle presets across operations? Cut 1 intentionally maps only direction and keeps `warm-strong` unavailable until the owner approves one consistent grammar.
4. **A chroma scalar for the closed metric vocabulary** *(added at review, 2026-09-03)*: “make it more vivid” is one of the most natural direction-only asks and is the one Cut 1 cannot serve, because `AGENT_OUTCOME_METRICS` has no chroma scalar and the repository has twice written down that it will not fake one. Is adding an honest chroma metric worth its own lane? Doing so would restore all four vibrance rows unchanged and would also give the AX30 critics a saturation voice; not doing so leaves one of the fifteen starters teaching a float forever. CR2 does not decide this.

## Implementation record (2026-09-03)

The deviations below were appended by the CR2 implementation lane under Binding
lane rule 4. No other spec prose was changed.

> **DEVIATION (implementation, 2026-09-03): the §1.2 no-value fixture is NOT flipped; it stays a refusal.** §1.2's planning deviation says "Cut 1 deliberately flips that fixture" — the sole-intent no-value case `Add an exposure adjustment to the whole image.` at `src/lib/automation/agent/local/agentLocalPlanner.test.ts:784-790`. §3.2's own route table contradicts it in the same document: the `adjust-exposure` rows require `exposure`/`stops` **plus** a direction word, and the table's tie/exclusion column states "Bare `exposure` remains incomplete and refuses." Source agrees with §3.2: that goal names no direction, so `resolveAgentLocalPlannerPresetRouteV1` returns `no-route` and the existing `no-safe-action` refusal stands byte-identical. Implemented §3.2. The fixture is left untouched and is now re-pinned deliberately in the new `keeps every existing refusal a refusal` case, which names the reason in a comment so a future lane cannot read the pass as an oversight.

> **DEVIATION (implementation, 2026-09-03): the attempted-binding predicate reads the intent's REGISTRY parameter labels, not the chosen preset's params, and runs before rule matching.** §3.1 describes "an assignment cue next to any operation parameter". Two facts from source forced the shape. (a) A preset sets only *some* of its op's parameters — `darken-subtle` ships `{ brightness: -0.2 }` and never mentions `contrast` (`src/lib/automation/agent/plan/agentPlanPresets.ts:195-205`) — so preset params are not "any operation parameter"; the labels are read from `getOpDefinition(intent.adjustmentOp ?? intent.effectOp).params`, exactly the labels `buildAdjustment` / `buildEffectAdd` read (`agentLocalPlannerLexicon.ts:749-760`, `:812-820`). (b) The check must precede rule matching, or §10's `temperature is` would refuse `no-route` (no direction word) rather than `attempted-binding`. Implemented order: `not-incomplete-command` → `numeric-present` → `attempted-binding` → `negated` → `spatial-qualified` → `reverse-qualified` → `no-route` / `conflicting-route` → `unknown-residue` → `preset-mismatch`.

> **DEVIATION (implementation, 2026-09-03): `temperature banana` refuses as `no-route`, not `attempted-binding`.** §10 groups it with `temperature is` and `std dev:`. Source distinguishes them honestly: `temperature banana` carries no assignment cue and no direction word, so the first predicate it fails is rule matching. It refuses, no preset is emitted, and the outcome §10 asks for holds — only the code differs. The residue arm is pinned separately with a goal that *does* route but carries unknown content (`Make it warmer, temperature banana.` → `unknown-residue`), which is the case §10's "unknown content residue does not disappear" sentence is actually about. Likewise `std dev:` alone never reaches the router (it matches no intent), so its pin is `Make it sharper with std dev:`.

> **DEVIATION (implementation, 2026-09-03): the closed-grammar residue check runs AFTER rule matching, and spends the matched intent's whole rule family.** §3.1's predicate 6 is listed before predicate 7, but "consumed by the one matched route" cannot be evaluated before the route is known. Two further facts: a rule's exclusion can disqualify it after its words matched (`Add punchy contrast.` matches rule 5 and would otherwise leave `add` — a rule-6 signal — as residue), and a goal naming two of the family's signals is already caught one step earlier as `conflicting-route`. The consumed set is therefore filler ∪ the matched intent's own lexicon terms ∪ every signal word of every route rule for that intent.

> **DEVIATION (implementation, 2026-09-03): commit 2 — the CR1 canvas hookup — is REFUSED as out of ownership, and is returned to the orchestrator.** §3.5 asks CR2 to feed the admitted preset proposal into CR1's public transient-preview seam. CR1's landed seam cannot carry a *plan-card* proposal without edits outside §8's positive list. The exact facts: `canvasReplyOffer` derives solely from `pendingProposalReview` and needs its `previewRequest`, `document`, `actionId` and `details` (`src/ui/automation/agentRun/AgentRunWorkspace.tsx:7193-7207`); `PendingPlanReview` carries none of those — it is `{ view, resolve, sharePreviews, unservedClauses }` (`:593-599`); and, decisively, `AgentCanvasReplyControls` — the frame-group host that owns the identity slot, the caller-supplied primary control, the frame listbox and the peek strip §4 requires CR2 to compose with — is rendered **inside the `pendingProposalReview` branch** of `src/ui/automation/agentRun/run/AgentRunDecisionRegion.tsx:378-407`, a file §8 does not grant. It is also the only render site (`grep -rl AgentCanvasReplyControls src/`). Publishing the frame from `AgentRunWorkspace.tsx` alone would put uncommitted pixels on the canvas with no focusable twin, no frame listbox, no `Back to Review`, and no phone-peek registration — a worse surface than CR1's contract, and exactly the "second preview slot" §3.5 forbids. Note also that a routed CR2 run never reaches CR1's existing proposal-review moment: after `Approve Plan` the single mutating step merges click-free under the plan's re-timing relief (proved by the new browser scenario, which approves the baseline read and then observes the commit with no second approval). §§3.1–3.4 ship complete and usable at 375 × 812 through the plan card; the on-canvas peek is the one deferred moment.

> **DEVIATION (implementation, 2026-09-03): no change was needed in `AgentRunWorkspace.tsx`, and none was made.** §8 lists it for commit 2's CR1 call site and for "local-source preset routing glue". No glue proved necessary: `admitAgentPresetPlanStepsV1` is source-independent and the workspace already runs it over every proposed plan's steps before admission (`AgentRunWorkspace.tsx:4249-4266`), already admits local plans `armed: true` (`:4283-4287`), and already pins preset-born acts to the displayed values through `pinAgentPresetPlanEvaluationV1` (`:4435`, `:4650`). A locally routed `presetId` therefore flows through the identical path a provider-proposed one does, which is the honest version of §1.4's finding. The file is unmodified; its behaviour is covered by two new cases in `AgentRunWorkspace.localPlanner.test.tsx` and by the browser scenario.

> **DEVIATION (implementation, 2026-09-03): the §1.7 starter table's Layer Opacity row is not part of this lane, and the shipped string is `Set the active layer opacity to 80%.`** §1.11 and §1.7 do not claim otherwise, but §1.2's neighbouring citation of `Set the active layer opacity to 60%.` (a test fixture, not a starter) is easy to misread. Recorded here so the untouched-starters assertion in `keylessLocalPlannerPresentation.test.ts` is not read as a change.

> **DEVIATION (implementation, 2026-09-03): §11's arm 2 goes red on the refusal CODE, and a fourth arm was run to prove the behaviour.** §11 says neutralising the numeric-presence veto must turn `refuses any text that attempts a numeric magnitude` red "because they now receive presets". Measured: with only the numeric veto neutralised, `Make it warmer 0.5.` refuses `unknown-residue` instead — the closed-grammar check independently rejects a bare numeral as unknown content — so the test goes red on the exact reason it pins, but no preset leaks. Rather than weaken the second guard to make the specced mutation literal (which would have removed real protection to satisfy a script), the lane ran the extra arm the layered case calls for: neutralising the numeric veto **and** the residue check together does emit `warm-subtle` for `Make it warmer 0.5.`, turning five tests red across both files, including the planner-level `keeps every existing refusal a refusal`. Neither guard is an equivalent mutant, and the pair is what stops a stated-but-unusable value from becoming a shipped one.

> **DEVIATION (implementation, 2026-09-03): the measured Agent on-demand delta is +1.76 kB gzip, above §6's 0.6–1.2 kB estimate; and the install-precache fence went red on 0.02 kB of chunk-hash churn the lane cannot fix.** Measured on this worktree, before → after (`npm run build; npx vite-node scripts/check-bundle-budget.ts`): entry 297.77 → 297.76, boot 523.79 → 523.79, install-precached **1125.97 → 1126.02 (budget 1126.00 — RED by 0.02 kB)**, on-demand Agent Run 337.03 → 338.78 (budget 355.00), non-Agent on-demand 214.87 → 214.92 (budget 220.00). The new module landed in `dist/agent-lazy/agentRunReplay-*.js` — inside the existing Agent lazy family, never install-precached, never boot; the precache root-set and boot shape guards stayed clean. A per-chunk diff of the two build logs attributes the whole real delta to `agent-lazy/agentRunReplay` (+1.77 kB) less `agent-lazy/agent-run` (−0.03 kB, the six shorter starter sentences); **every other moved chunk moved by exactly ±0.01 kB**, which is the pure chunk-hash cascade AGENTS.md already records as the way this fence erodes — my new module changed `agentRunReplay`'s hash, every chunk that names it in a dynamic import changed by a few bytes, and seven of those are install-precached. CR2 adds no eager module and no precached byte. The lane may not reprice (`scripts/check-bundle-budget.ts` and `vite.config.ts` are orchestrator-owned from CR2 onward), so this is a **report-and-stop**, per §9 and §12: the orchestrator needs either the byte-runway lane's headroom or a justified reprice before this wave's gate can be trusted. Entered with 0.03 kB of headroom on that fence; the wave's other lanes will move it again.

## CR2b implementation record (2026-09-03) — §3.5's canvas hookup, taken as its own lane

> **DEVIATION (implementation, 2026-09-03): §3.5's hookup is BUILT, and CR2's refusal deviation above is superseded — but not because that refusal was wrong.** The refusal's three facts were all true and are all still true: `canvasReplyOffer` derived solely from `pendingProposalReview` (`AgentRunWorkspace.tsx:7193-7207` at that time), a `PendingPlanReview` carried none of what that offer needs, and `AgentCanvasReplyControls` was rendered only inside the `pendingProposalReview` branch of `AgentRunDecisionRegion.tsx` — a file CR2's §8 did not grant. CR2b is a separate lane whose ownership includes that file, so the honest version of §3.5 is buildable here and was: the offer became an explicit two-shape discriminated union (`CanvasReplyOfferV1`), the plan card carries a `canvas` staging field, and the frame-group host mounts beside the plan card exactly as it mounts beside the proposal card. There is still one offer, one lease, one host, and one occupant of CR1 §3.2's single speculative source. Nothing about CR2's own §§3.1–3.4 changed.

> **DEVIATION (implementation, 2026-09-03): the frame group is the STAGED WHOLE only — no per-step frames.** The brief offered "one frame per mutating step plus the staged whole, or just the staged whole if the spec's authority reads narrower". It reads narrower, for a reason that is a fact rather than a taste: §3.2's route table emits **exactly one** mutating preset-backed step per routed goal, and the canvas frame is keyless-only, so a plan with two stageable steps is unreachable at this checkpoint. Per-step frames would therefore be either a duplicate of the staged whole (one step) or unreachable code (two), and AGENTS.md's dormant-code rule says unreachable code does not ship. The *fold* is written generically (`deriveAgentPlanPreviewDocumentV1` applies the mapper step by step in plan order and unions the affected node ids) so a later multi-step lane adds frames, not correctness; the UI shows one.

> **DEVIATION (implementation, 2026-09-03): the plan's group is labelled `Plan` and carries `Committed canvas` itself.** CR1's own group label is `This proposal` (`copy.ts:1049`), which names something that does not exist while a plan card is pending, and CR1's group is not registered on that card at all — so there is no "CR1's group is always first" ordering to honour there. The plan group therefore carries both its staged frame (`Planned result — not applied`) and CR1's fixed `Committed canvas` release option, because the host renders one listbox and the committed document must stay reachable from it. Two new copy constants plus the plan's commit verb (`Approve Plan`, the card's own word, never a new one) are the only additions to `workspace/copy.ts`; CR1's trigger, busy, detail, failure and cleared sentences are reused unchanged.

> **DEVIATION (implementation, 2026-09-03): only DOCUMENT-target preset acts stage; the four `set_layer_properties` presets are excluded, and one unstageable mutating step refuses the whole frame.** All twelve ids in §3.2's route table are `targetKind: 'document'` on `add_adjustment` or `manage_effect` (`agentPlanPresets.ts:142-311`) — exactly CR1's Cut 1 coverage — so the routed cases all stage. The layer presets set `actArgsNeedActiveLayer` (`presetPlanAdmission.ts:88-90`): their act must name the OBSERVED active-layer handle, which is run-time observation state and not a shipped constant, so there is no reviewable act at plan time and they are refused. A mutating step with no shipped-preset resolution (every composite-recipe plan, whose steps carry literal args and no `presetId`) refuses the frame the same way. The refusal is all-or-nothing on purpose: staging only the steps that happen to resolve would show the operator fewer edits than `Approve Plan` grants.

> **DEVIATION (implementation, 2026-09-03): the plan resolver clears the frame through a render-assigned ref, not by moving CR1's lifecycle.** `resolvePendingPlanReview` is declared above the lease it must end (the proposal resolver depends on it), and hoisting CR1's derive/admit/clear block to satisfy a call order would have been the lifecycle rewrite the brief forbids. `clearCanvasReplyFrameRef` is assigned at render where `clearCanvasReplyFrame` is defined, in the same idiom as the file's existing `actionsRef` and `canvasReplyStateRef` mirrors. The effect is CR1's §3.7 clear on **every** plan teardown — Approve Plan, Decline Plan, Stop, abort, document switch, trust-dial change — not just the two buttons.

> **DEVIATION (implementation, 2026-09-03): `PendingPlanReview` gained one field and `awaitPlanReview` one parameter.** The plan card previously carried no document, no action id, and no act — only a view model — so the canvas had nothing to fence a lease against. `canvas: PendingPlanCanvasStagingV1 | null` carries the observed source document, the turn's action id, the ordered previewable requests, and the closed local title/target. It is data the card holds, never a second approval path, and it is built at the one plan-review call site from the same admitted resolutions the card renders, through the same `proposalPreviewableRequest` the review card uses. Provider seats are gated out twice — at that call site (`runSourceRef.current === 'local-planner'`) and at the workspace's keyless fork — and their plan card is unchanged.

> **DEVIATION (implementation, 2026-09-03): the peek-exit focus target gained `planReviewHeading`.** CR1's ordered exit hands focus to `['proposalDetailsHeading', 'decisionHeading']`. A plan card has neither of the first two headings mounted, so a phone peek exit from a plan frame would have landed on the region heading rather than the card the person was reading. `focusHandoff` focuses the first mounted candidate, so inserting `planReviewHeading` between them leaves every proposal exit byte-identical.

> **DEVIATION (implementation, 2026-09-03): the mutation audit found TWO sentinel-degenerate pins, one of them CR1's, and two layered guards whose single-arm removal survives.** (a) CR1's `never falls back into the disposable branch when derivation refuses` sliced from a literal that CR2b's two-branch derivation no longer contains; `indexOf` returned `-1`, the slice was empty, and the guard passed on nothing. It is widened to the assignment, asserted non-empty, and required to contain both derivations. (b) The new `clears the exact plan frame before the unchanged plan resolver answers` had the same shape in the other direction — deleting the clear entirely made `indexOf` return `-1`, which is less than every real index, so the mutation stayed green. Both needles are now proven present before the ordering is asserted. (c) Neutralising only the staging builder's per-step refusal, or only the staging call site's run-source gate, is survived: the empty-request refusal and the keyless fork respectively cover for them. Both pairs were neutralised together and go red; neither is an equivalent mutant, and the pairing is reported rather than hidden.

> **DEVIATION (implementation, 2026-09-03): the provider-seat pin had to be a PROVIDER plan that names a shipped preset.** The first attempt asserted the absence of a frame host on the existing eight-step provider plan card. That test cannot fail: those steps carry no `presetId`, so the staging builder refuses them regardless of run source. ADR 0034 explicitly allows a provider plan step to name a preset id and `admitAgentPresetPlanStepsV1` is deliberately source-independent (`presetPlanAdmission.ts:9-17`), so the only case where the keyless gates are load-bearing is a provider plan naming `warm-subtle`. That is now the pinned case: the card resolves the shipped values as it always did, and the canvas is never touched.

> **NOTE (orchestrator RENAME lane, 2026-09-04): the canonical e2e helper this spec calls by its pre-rename name no longer exists — `prepareAndRunAgentGoal` is now `prepareAndRunProviderGoal` (provider seats, unchanged body and assertions), and the keyless seat has `runInstantLocalGoal` in `tests/e2e/instant-local.agent-run.browser.spec.ts`. This spec landed before the rename and its `file:line` citations are correct for the tree it landed on; a lane rebasing onto main today calls the new names.**
