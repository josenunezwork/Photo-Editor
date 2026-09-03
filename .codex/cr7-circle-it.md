# cr7-circle-it — Circle It: reviewed regions become masked local adjustments

Circle It makes a plain-language local adjustment feel spatial without giving the agent a paintbrush: the person first draws or accepts an exact region, GIMPshop Web previews that same region in the shared Canvas Reply slot, and one explicit approval produces a masked duplicate with the requested non-destructive adjustment as three ordinary, independently undoable History steps. The first cut works with the Lasso, Wand, and shipped local Subject/Background selection flow; later cuts add an optional ring-to-local-mask assist and honest subject, background, and sky-estimate nouns, while face remains a refusal until the product has a real face candidate.

## Binding lane rules

These rules bind every implementation lane inheriting this spec.

1. **READ FIRST, in this order:** `AGENTS.md` (Directory layout, Session hygiene, Guardrails, copy conventions, and Verification), `PLAN.md` § Open work, `docs/agents/spec-authoring.md` in full, `.codex/north-star-canvas-reply.md` in full, this spec in full, then the merged CR1 and CR2 specs and implementations. Read `docs/adr/0004-agent-runs.md`, `docs/adr/0008-graduated-agent-authority.md`, `docs/adr/0018-agent-layer-mask-authoring.md`, `docs/adr/0027-local-planner-clause-synthesis.md`, `docs/adr/0032-stable-goal-independent-tool-declarations.md`, `docs/adr/0034-shipped-preset-plan-steps.md`, and `docs/adr/0066-centaur-turn-human-step.md` before changing authority-bearing code. The orchestrator must mint the amendment in § 2 before implementation starts.
2. **Do not edit planning indexes.** Implementation lanes must not edit `PLAN.md`, `.codex/README.md`, this spec, the Canvas Reply north-star, or an ADR. Return the README row and PLAN paragraph from § 13 to the orchestrator.
3. **Ownership is absolute.** A cut may edit only the files assigned to it in § 8. One implementation lane owns each existing shared file at a time. If the required behavior cannot be built inside that list, stop and report the missing file; do not widen the diff by convenience.
4. **Spec-then-falsify.** Every source pointer below is a 2026-09-03 planning hypothesis. Re-read every pointer used by the implementation against its rebased tree before editing. If source disagrees, record the correction in the implementation report in this exact form:

   > **DEVIATION (implementation, 2026-09-03): assumed …; source now shows … at `file:line`; implemented/refused … instead.**

   Never weaken an authority fence to make a stale design pass.
5. **Rebase and merge order:** CR1 owns the shared non-modal Canvas Reply slot and phone peek; CR2 owns preset-born values. Rebase Cut 1 after both CR1 and CR2 have landed, with CR1 first and CR2 second when resolving semantic conflicts. Cut 1 then lands before Cut 2, and Cut 2 before Cut 3. If CR1 exposes only a document-only ghost and no transient resource-mask plane, stop at the blocker in § 3.2; do not fake a masked preview. If CR2 changes the value/preset contract, adapt the compiler to its public contract rather than copying its tables.
6. **Keep the three commands literal and counted.** The approved sequence is duplicate active raster layer → add a pixel-backed mask from the reviewed selection → add the adjustment to that duplicate. Each is one native History command, revision, checkpoint, and witness. No compound command, history discount, silent cleanup, or ambient approval is allowed.
7. **Keep provider seats byte-identical.** Circle It is a keyless local-planner capability. Do not add a provider tool, provider schema field, browser-provider request, command-manifest entry, generic `duplicate` transport verb, or durable authority grant. Existing provider payload snapshots must remain byte-identical.
8. **Human region, human acceptance.** Pointer-up may stage a ring; it may not accept it. Local segmentation may propose an outline; it may not mutate the selection or document. A labelled button or equivalent explicit keyboard activation accepts the exact candidate. There is no speech input.
9. **Measure before promising latency.** Run the protocol in § 3.8 before using “a beat,” “instant,” or an automatic pre-warm policy in product copy. The raw ring is the immediate fallback; model inference is not presumed fast.
10. **Targeted work only until integration.** Run the single-file tests and static checks in § 10 while developing. The orchestrator alone runs the serial integration gate. Never run concurrent heavy suites beside sibling lanes.
11. **Bundle registration remains orchestrator-owned.** Cut 2 enters the already registered `segmentation-lazy` root through its existing exact-pinned host. It may update the segmentation boundary allowlist/test for its new source members, but it must not edit `vite.config.ts`, `scripts/chunk-policy.ts`, `scripts/sw-build.ts`, `scripts/check-bundle-budget.ts`, or their root-registration tests. If emitted output proves another exact Vite membership pin is necessary, stop and hand that one-file request to the orchestrator.

## 1. Evidence

### 1.1 The program boundary is narrower than “AI masking”

The product moment in the Canvas Reply north-star is “a ring plus a word becomes a masked adjustment layer” (`.codex/north-star-canvas-reply.md:83`); §§ 1.4–1.5 preserve the visible moment while correcting the source-level noun and resource semantics. The north-star requires provider artifacts to remain byte-identical, each mutation to be a native undo/checkpoint/witness unit, all values to come from a human or a repository preset, a restore point before mutation, no durable authority, human-drawn or human-accepted regions, no speech, explicit bundle accounting, narrow/count/revoke authority, and no ambient consent (`.codex/north-star-canvas-reply.md:109-138`). Its CR7 renegotiation row permits only a non-destructive adjustment class and names the literal duplicate → mask → adjustment composite as three undo units; it explicitly leaves the destructive mask cap in place (`.codex/north-star-canvas-reply.md:140-150`). The same document assigns CR7 after CR1 and CR2 and states all three CR7 cuts, parity, and latency measurement in one row (`.codex/north-star-canvas-reply.md:164-170`), defines phone, assistive-technology, byte, parity, and e2e obligations (`.codex/north-star-canvas-reply.md:174-193`), and requires a mutation proof plus targeted-before-serial verification (`.codex/north-star-canvas-reply.md:195-204`). Those are acceptance constraints, not suggestions.

ADR 0004 admits only closed, typed, bounded mutation surfaces, requires proof after each mutation, and diverts spatial ambiguity rather than inventing geometry (`docs/adr/0004-agent-runs.md:67-80`, `docs/adr/0004-agent-runs.md:87-107`, `docs/adr/0004-agent-runs.md:145-190`). ADR 0018 already permits adding a mask from an existing selection as a reversible operation, but it grants no pixel-targeting authority (`docs/adr/0018-agent-layer-mask-authoring.md:7-15`). ADR 0008's destructive authority remains limited to its approved Regional Blur path and its coverage cap (`docs/adr/0008-graduated-agent-authority.md:63-75`). ADR 0032 separates declaring a capability from admitting a command and freezes provider negotiation (`docs/adr/0032-stable-goal-independent-tool-declarations.md:20-48`, `docs/adr/0032-stable-goal-independent-tool-declarations.md:62-73`, `docs/adr/0032-stable-goal-independent-tool-declarations.md:90-98`). ADR 0066 requires every widening to be narrow, counted, and revocable (`docs/adr/0066-centaur-turn-human-step.md:74-110`, `docs/adr/0066-centaur-turn-human-step.md:145-174`).

### 1.2 The existing “composite” is not the requested composite

The local planner's current visual-treatment composite selects a color range, adds that selection as a mask, clears the selection, and adds a document vignette (`src/lib/automation/agent/local/agentLocalPlannerLexicon.ts:470-503`). Its tests pin that recipe id and order (`src/lib/automation/agent/local/agentLocalPlannerLexicon.test.ts:164-180`, `src/lib/automation/agent/local/agentLocalPlannerLexicon.test.ts:192-195`, `src/lib/automation/agent/local/agentLocalPlannerLexicon.test.ts:286-301`). There is no duplicate action in the local planner's tool union (`src/lib/automation/agent/local/agentLocalPlannerLexicon.ts:67-70`) or composite-step shape (`src/lib/automation/agent/local/agentLocalPlannerLexicon.ts:92-117`). The shared layer-stack grammar likewise exposes add-group, reorder, move, and remove—but no duplicate (`src/lib/automation/agent/layer/agentLayerStack.ts:14-18`, `src/lib/automation/agent/layer/agentLayerStack.ts:57-75`).

> **DEVIATION (planning, 2026-09-03): the north-star and raw synthesis assumed the shipped isolate-and-adjust-background composite already chains duplicate → mask → adjustment; source shows select-color-range → add-mask-from-selection → clear-selection → document-vignette at `src/lib/automation/agent/local/agentLocalPlannerLexicon.ts:470-503`. This spec designs a new keyless-only, typed three-stage local composite and does not reuse or rename the existing recipe.**

The local planner accepts editor status and a goal (`src/lib/automation/agent/local/agentLocalPlanner.ts:242-258`), builds a baseline document inspection (`src/lib/automation/agent/local/agentLocalPlanner.ts:741-754`), synthesizes plan specs (`src/lib/automation/agent/local/agentLocalPlanner.ts:793-824`), and then plans them (`src/lib/automation/agent/local/agentLocalPlanner.ts:879-939`). Its adjustment builder already refuses a missing numeric value instead of guessing (`src/lib/automation/agent/local/agentLocalPlannerLexicon.ts:748-790`). ADR 0027 makes that human-value rule binding (`docs/adr/0027-local-planner-clause-synthesis.md:20-116`); ADR 0034 permits only shipped, compile-locked presets (`docs/adr/0034-shipped-preset-plan-steps.md:20-105`). Therefore CR7 accepts either a value-bearing clause or CR2's preset-born value contract and no third source.

### 1.3 The current policy deliberately rejects the requested case

The deny-only spatial qualifier treats subjects, backgrounds, selections, faces, objects, areas, corners, edges, and “only” as reasons for Local Region Review (`src/lib/automation/agent/agentExecutionPolicy.ts:385-404`). The direct adjustment gate refuses every live selection because an ordinary effect has no immutable selection scope (`src/lib/automation/agent/agentExecutionPolicy.ts:825-836`). The effect gate independently refuses an active selection (`src/lib/automation/agent/agentExecutionPolicy.ts:1110-1119`). Layer-mask proposals are diverted before normal plan-proof admission (`src/lib/automation/agent/agentExecutionPolicy.ts:1485-1502`). Existing policy tests intentionally pin regional mutation refusals (`src/lib/automation/agent/agentExecutionPolicy.test.ts:122-195`, `src/lib/automation/agent/agentExecutionPolicy.test.ts:971-1006`).

The exact adjustment executor repeats the live-selection fence after acquisition, so changing only the parser would still be unsafe (`src/lib/automation/agent/layer/agentAdjustmentExecution.ts:177-207`). Its test covers both document and layer targets (`src/lib/automation/agent/layer/agentAdjustmentExecution.test.ts:65-78`). Circle It must therefore add one opaque reviewed-region proof that is required at policy admission **and** at the new local stage-3 acquired fence. The generic executor and its no-proof refusal stay byte- and behavior-unchanged.

### 1.4 A metadata mask is not a rendered mask

The current agent layer-mask executor passes no resource hooks and updates only document metadata (`src/lib/automation/agent/layer/agentLayerMaskExecution.ts:19-35`). The exact store command takes the resource-backed commit path only when both resource hooks exist (`src/lib/automation/agent/execution/agentExactStoreCommand.ts:270-310`). The manual store path demonstrates the missing semantics: capture the live selection, create and upload the mask resource, and supply exact undo/redo resource hooks (`src/state/editorStore.ts:5173-5249`). The compositor treats a missing mask resource as no usable mask (`src/engine/Compositor.ts:2090-2099`, `src/engine/Compositor.ts:2640-2650`). Existing agent tests and browser coverage establish metadata presence, not mask pixels (`src/lib/automation/agent/layer/agentLayerMaskExecution.test.ts`, `tests/e2e/agent-run.browser.spec.ts:5596-5602`).

> **DEVIATION (planning, 2026-09-03): the raw material treated `gimpshop.manage_layer_mask add-mask-from-selection` as sufficient to render the selection; source shows its agent executor is metadata-only at `src/lib/automation/agent/layer/agentLayerMaskExecution.ts:19-35`, while the compositor needs a ResourceManager mask. This spec requires a reviewed-selection executor with create/upload/readback plus undo/redo resource hooks; a metadata-only green test is a release failure.**

The manual duplicate path also does more than clone JSON: it performs byte admission, duplicates selected resources, and cleans them up on undo (`src/state/editorStore.ts:3338-3413`). Its reusable clone helper can clone one selected root without descendants when configured that way (`src/state/layerStateHelpers.ts:146-204`). CR7 needs an equivalent exact, resource-aware **active-layer-only** duplicate; it must not duplicate a selected forest by accident.

### 1.5 The result is a masked raster effect copy, not an adjustment layer

Adding an adjustment to a raster target appends a non-destructive effect to that layer (`src/lib/automation/agent/layer/agentAdjustmentExecution.ts:130-150`). A true adjustment layer is rendered through its own compositor branch (`src/engine/Compositor.ts:2560-2598`), whereas raster-family layer masks are sampled in the texture-layer branch (`src/engine/Compositor.ts:2640-2650`). The mandated sequence therefore produces a duplicated raster layer carrying both a pixel-backed mask and a non-destructive effect. It does not produce an adjustment-layer node with its own mask.

> **DEVIATION (planning, 2026-09-03): the north-star shorthand calls the result a “masked adjustment layer”; source shows `add_adjustment` on a raster appends an effect and the true adjustment-layer compositor branch does not consume a layer mask. This spec uses the literal three operations but names the result “masked duplicate with a non-destructive adjustment.” A true masked adjustment layer is a separate compositor/ADR project, not a CR7 shortcut.**

### 1.6 Selection, inspection, and preview seams already exist—but the inverse twin does not

Lasso interaction already owns pointer start, move, and finish (`src/ui/canvas/hooks/useCanvasInteraction.ts:4534-4555`, `src/ui/canvas/hooks/useCanvasInteraction.ts:4969-4983`, `src/ui/canvas/hooks/useCanvasInteraction.ts:5251-5261`). Wand is also a direct pointer-driven selection (`src/ui/canvas/hooks/useCanvasInteraction.ts:3001-3211`, `src/ui/canvas/hooks/useCanvasInteraction.ts:4300-4304`). Selection algebra implements intersection as pointwise minimum and has a separate feather operation (`src/model/Selection.ts:168-200`, `src/model/Selection.ts:395-410`). Canvas can already render a transient selection preview (`src/ui/canvas/CanvasActionsContext.tsx:327`, `src/ui/canvas/CanvasView.tsx:6205-6208`).

The Canvas inspector supports a selection-clipped read-only sample (`src/ui/canvas/CanvasView.tsx:4337-4415`), and the provider schema already names the ordinary `selection` scope (`src/lib/automation/agent/agentToolSurface.ts:112-115`). There is no inverted-selection scope. CR7 must derive the selected and complement samples locally from one bounded read, behind a UI-neutral helper, without adding a provider field or a second provider call. Existing local inspection coverage lives at `src/lib/automation/agent/local/agentLocalToolExecution.test.ts:385-460`; browser receipt coverage lives at `tests/e2e/agent-run.browser.spec.ts:2094-2168`.

CR1 is expected to supply the shared ghost slot. The present narrow workspace is still a modal, full-height sheet with backdrop and focus behavior (`src/ui/layout/AppShell.tsx:441-452`, `src/ui/layout/AppShell.tsx:734-776`, `src/ui/automation/agentRun/workspace/AgentWorkspaceShell.tsx:511-524`, `src/ui/automation/agentRun/workspace/AgentWorkspaceShell.tsx:740-766`). Existing e2e pins that behavior (`tests/e2e/agent-run.browser.spec.ts:577-860`). CR7 cannot honestly show a pixel-masked ghost through a Document-only clone because the compositor resolves mask bytes through the ResourceManager.

> **DEVIATION (planning, 2026-09-03): the north-star describes CR1's slot as sufficient for CR7, but no CR1 implementation is present in this branch and the current compositor cannot render a newly invented mask from Document metadata alone. Cut 1 requires CR1's public preview contract to accept an agent-agnostic transient mask/resource plane (or a verified equivalent). If CR1 lands Document-only, the orchestrator must amend CR1 before CR7 implementation.**

### 1.7 Local segmentation is real, large, lazy, and not a face detector

The bundled model runs at 256 × 256, exposes six fixed classes, and the model constant is 16,371,837 bytes (`src/lib/automation/spatial/localSegmentation.ts:5-16`). Its ordinary selection API exposes subject, background, and sky-estimate (`src/lib/automation/spatial/localSegmentation.ts:241-250`). Subject aggregates all non-background classes, while skin is only a two-bit semantic aggregate (`src/lib/automation/spatial/localSegmentation.ts:151-165`); the test pins that broad subject behavior (`src/lib/automation/spatial/localSegmentation.test.ts:90-97`). There is no face class or face geometry.

> **DEVIATION (planning, 2026-09-03): the raw “Circle It” proposals used face as if it were a shipped semantic class; source exposes subject/background plus a skin aggregate, not face. Cut 3 recognizes the noun “face” only to refuse automatic matching and offer Subject, Circle Region, or the current human selection. It never relabels subject or skin as face.**

Sky is already a top-edge connected heuristic (`src/lib/automation/spatial/localSegmentation.ts:187-209`) and is exposed as `sky-estimate` (`src/lib/automation/spatial/localSegmentation.ts:217-232`). The existing dialog explicitly labels it experimental and not a model class (`src/ui/canvas/segmentation-lazy/LocalSegmentationSelectionDialog.tsx:215`).

> **DEVIATION (planning, 2026-09-03): the raw synthesis deferred sky as unshipped; source ships `sky-estimate`. CR7 may use it only under the visible label “Sky Estimate (Experimental)” and must preserve the explanation that it is a top-edge estimate, not a model class.**

The runtime fetches the same-origin model with `force-cache`, dynamically imports LiteRT, prefers WebGPU with a WASM fallback, and serializes inference (`src/ui/canvas/segmentation-lazy/localSegmentationRuntime.ts:69-82`, `src/ui/canvas/segmentation-lazy/localSegmentationRuntime.ts:103-162`). `AbortSignal` only detaches the caller; it does not cancel compiled inference (`src/ui/canvas/segmentation-lazy/localSegmentationRuntime.ts:54-63`). Candidate acceptances are exact-binding, one-use capabilities (`src/lib/automation/spatial/localSegmentation.ts:236-265`). Cut 2 must keep those stale-result fences and must never describe abort as stopping the model.

### 1.8 Copy that changes or is deliberately left alone

Today a spatial divert can surface “This goal needs you to mark the regions yourself and choose how to treat them. Gemini did not select or change any area of the image.” or its keyless twin ending “Agent Run did not select or change any area of the image.” (`src/ui/automation/agentRun/workspace/copy.ts:179-180`, `src/ui/automation/agentRun/workspace/copy.ts:535-536`). The decision region can also say “This goal requires Local Region Review; nothing was sent to Gemini” (`src/ui/automation/agentRun/workspace/copy.ts:865-870`), and current local-planner browser-component tests pin the CTA “Continue in Local Region Review” (`src/ui/automation/agentRun/AgentRunWorkspace.localPlanner.test.tsx:358-376`). CR7 does not delete or rewrite those strings: all non-qualifying spatial/destructive/provider cases still use them. A qualifying reviewed-selection adjustment no longer reaches that disposition and instead renders the Circle It plan chip and exact preview. Tests add that positive route while retaining every existing divert assertion.

The shipped Select Subject/Background/Sky dialog currently says, verbatim:

- “Generating a local candidate…” (`src/ui/canvas/segmentation-lazy/LocalSegmentationSelectionDialog.tsx:143`)
- “`<Candidate>` candidate ready. Inspect the blue overlay before using it.” (`src/ui/canvas/segmentation-lazy/LocalSegmentationSelectionDialog.tsx:150`)
- “Local candidate generation was cancelled.” (`src/ui/canvas/segmentation-lazy/LocalSegmentationSelectionDialog.tsx:153-166`)
- “This device could not generate a local candidate. Try another candidate or continue with manual selection tools.” (`src/ui/canvas/segmentation-lazy/LocalSegmentationSelectionDialog.tsx:155`)
- “The document changed. Generate and review a fresh local candidate.” and “The document changed before this candidate could be accepted. Generate a fresh local candidate.” (`src/ui/canvas/segmentation-lazy/LocalSegmentationSelectionDialog.tsx:175-187`)
- title “Select Subject, Background, or Sky” (`src/ui/canvas/segmentation-lazy/LocalSegmentationSelectionDialog.tsx:194-202`)
- buttons “Cancel Local Generation,” “Cancel,” “Generate Locally,” “Use Selection,” and “Remove Background…” (`src/ui/canvas/segmentation-lazy/LocalSegmentationSelectionDialog.tsx:219-224`).

Those strings remain unchanged for the shipped dialog. Circle It does **not** delete or globally rename them. In its new surface only, it replaces the generic activity/candidate/action concepts with “Matching the ring locally…,” “Subject candidate ready. It covers `<coverage>` of the ring,” “Find Local Match,” and “Use Selected Region.” The existing dialog tests pin its current button/focus contract (`src/ui/canvas/LocalSegmentationSelectionDialog.test.tsx`, `src/ui/canvas/LocalSegmentationSelectionDialog.cancel.test.tsx`); new Circle It tests must import CR7 copy constants rather than quoting them. All CR7 sentences live in the proposed `src/ui/canvas/segmentation-lazy/circleItCopy.ts` or the Cut 1 workspace copy module.

### 1.9 Phone and assistive-technology facts

The current touch fixture is 375 × 812 (`tests/e2e/touch-agent-run.browser.spec.ts:368-413`). AX33 statically enforces labelled-button consent and rejects gesture-only confirmation (`src/ui/automation/agentRun/workspace/touchConsentInvariant.test.ts:60-86`, `src/ui/automation/agentRun/workspace/touchConsentInvariant.test.ts:128-185`), with touch e2e at `tests/e2e/touch-agent-run.browser.spec.ts:552-591`. The accessibility manual says drawing on the canvas is not keyboard-operable (`docs/manual/accessibility.md:199-238`). Therefore Cut 2 adds no keyboard fiction: keyboard users use an existing selection, invoke “Match Current Selection Locally,” audition candidates with a radio group, and press a labelled acceptance button.

Canvas currently has five polite status regions—not four—covering guide, comparison, look, effect, and history (`src/ui/canvas/CanvasView.tsx:7016-7037`).

> **DEVIATION (planning, 2026-09-03): the north-star counted four Canvas live regions; source has five. CR7 consumes CR1's one named shared transient announcer and must not add a sixth region.**

### 1.10 Bundle and parity baselines

The segmentation boundary has an exact allowlist and scans emitted source for eager crossings (`scripts/check-segmentation-lazy-boundary.ts:15-21`, `scripts/check-segmentation-lazy-boundary.ts:36-97`). Vite already names the `segmentation-lazy` root (`vite.config.ts:270-274`, `vite.config.ts:405-406`). Bundle audit policy requires before/after builds, five reported numbers, a 2 kB gzip stop-and-investigate threshold, fetcher-owned roots, one-way static imports, and exact registration when a root changes (`docs/agents/bundle-audit.md:77-125`). Cut 2 belongs in the existing `segmentation-lazy` root; no new root is requested.

The parity table accepts only `agent-run`, `reviewed-local`, and `manual-only` (`src/lib/automation/agent/agentCommandParityDecisions.ts:69-80`). Subject and background are currently `manual-only` (`src/lib/automation/agent/agentCommandParityDecisions.ts:705-718`); sky is also manual-only on the adjacent row. The requested phrase “reviewed-candidate” is not a valid tier.

> **DEVIATION (planning, 2026-09-03): the lane brief asks for a `reviewed-candidate` parity tier; source defines no such tier. Subject and background move to the existing `reviewed-local` tier for this human-accepted, adjustment-only path. Sky remains `manual-only`; no reachability row or provider tool is added.**

### 1.11 There is no measured segmentation-latency promise

Neither source nor tests contain a segmentation latency baseline; the north-star also records that absence (`.codex/north-star-canvas-reply.md:65-68`). The implementation may not turn “a beat” into product copy until it completes the measurement protocol in § 3.8. The 250 ms composer quiet period does exist (`src/ui/automation/agentRun/workspace/GoalComposer.tsx:125-126`, `src/ui/automation/agentRun/workspace/GoalComposer.tsx:176`, `src/ui/automation/agentRun/workspace/GoalComposer.tsx:422-440`); it is a debounce, not evidence that inference completes in 250 ms.

### 1.12 Raw proposal lineage and judge narrowing

The raw fleet material is dated ideation and served as a search index, not as source authority. This spec merges five judged proposals exactly as narrowed:

- **Circle & Say** contributed the existing-selection-first, keyless local-planner door; its judge/refine text explicitly drops a new toolbox tool and auto-snap (`/private/tmp/claude-501/-Users-josenunez-Projects-Photo-Editor/69e1b48e-f82e-4252-accf-255cdbf16fcb/scratchpad/magic/fleet-proposals.md:289-299`). CR7 also drops its “Say” and continuous strength handle because the north-star forbids speech and CR2 owns values.
- **The Intent Brush** contributed only the follow-on idea that the output should be an ordinary editable mask/effect construct; its own refinement splits the brush into a later plain-editor phase (`/private/tmp/claude-501/-Users-josenunez-Projects-Photo-Editor/69e1b48e-f82e-4252-accf-255cdbf16fcb/scratchpad/magic/fleet-proposals.md:311-321`). No brush or cross-photo recipe is in CR7.
- **Point With Words** contributed the 250 ms noun-triggered outline and selected-versus-outside evidence (`/private/tmp/claude-501/-Users-josenunez-Projects-Photo-Editor/69e1b48e-f82e-4252-accf-255cdbf16fcb/scratchpad/magic/fleet-proposals.md:425-435`). Its face/sky taxonomy is corrected by current source in § 1.7.
- **Circle and Say** contributed intersect + feather, typed values, and a distinct Accept-candidate action; its judge identifies speech as an undisclosed egress risk and its refinement narrows to typing (`/private/tmp/claude-501/-Users-josenunez-Projects-Photo-Editor/69e1b48e-f82e-4252-accf-255cdbf16fcb/scratchpad/magic/fleet-proposals.md:436-446`). CR7 removes speech entirely and replaces the proposed hidden modifier with an explicit Lasso mode.
- **Circle It** contributed the no-gesture first cut and the literal duplicate → selection mask → adjustment sequence (`/private/tmp/claude-501/-Users-josenunez-Projects-Photo-Editor/69e1b48e-f82e-4252-accf-255cdbf16fcb/scratchpad/magic/fleet-proposals.md:493-503`). Its claims that a metadata mask already renders and that the result is an adjustment layer are corrected in §§ 1.4–1.5.

The synthesized CR7 brief combines those cuts and explicitly records the missing latency figure (`/private/tmp/claude-501/-Users-josenunez-Projects-Photo-Editor/69e1b48e-f82e-4252-accf-255cdbf16fcb/scratchpad/magic/fleet-synthesis.md:74-80`). The critic requires a phone form, keyboard/focus twins, narrow/count/revoke consent, and a correction for shipped `sky-estimate` (`/private/tmp/claude-501/-Users-josenunez-Projects-Photo-Editor/69e1b48e-f82e-4252-accf-255cdbf16fcb/scratchpad/magic/fleet-critic.md:7-18`, `/private/tmp/claude-501/-Users-josenunez-Projects-Photo-Editor/69e1b48e-f82e-4252-accf-255cdbf16fcb/scratchpad/magic/fleet-critic.md:42-44`). §§ 2, 4, and 5 make those corrections binding. `fleet-maps.md` was used only to locate candidate source readers; every relied-on claim was then re-read at the current repository path cited above.

## 2. Authority

### 2.1 North-star § 4 constraints touched

| Constraint | CR7 treatment |
| --- | --- |
| Provider surfaces byte-identical | All compilation, capability minting, preview, inspection, and execution are keyless-local. Provider tool names, schemas, payloads, requests, snapshots, hosted code, and declaration negotiation do not change. |
| Every mutation is native undo + checkpoint + witness | Duplicate, mask, and adjustment are exactly three separate exact-store executions. Each consumes a fresh stage capability only after its predecessor's revision/checkpoint/resource witness. |
| Values are human or repository-born | A numeric/sign-bearing clause comes from the goal; a preset-born clause comes only through CR2's compile-locked public contract. Missing or ambiguous values refuse before preview. |
| Restore point before first mutation | Cut 1 mints the run restore/checkpoint before duplicate. Preview is transient and does not enter History. |
| No durable authority | Reviewed-region capabilities live in module-private `WeakMap`s, are non-serializable, one-use, exact-binding, and die on consumption, rejection, cancellation, source switch, revision/generation change, run end, or reload. |
| Human draws or accepts the region | Lasso/Wand are direct human gestures; local candidates require an explicit labelled acceptance. “Apply to Selection” binds and approves the exact selection digest again before mutation. |
| No speech | No `SpeechRecognition`, microphone permission, waveform, voice shortcut, or spoken transcript. “Say” in the raw proposal is intentionally dropped. |
| Bundle discipline | Cut 1 stays in the existing agent-lazy graph; Cut 2 stays in `segmentation-lazy`; Cut 3 adds only compiler/copy code. Each cut measures and reports before/after bytes. |
| Narrow / count / revoke | The new exception is selection-scoped adjustment only; it counts three mutations with no discount; capabilities revoke at every binding change and after every stage. |
| No ambient consent | A live selection or typed noun is not consent. The exact preview plus labelled apply action is the consent boundary. Pointer-up only stages. |

### 2.2 North-star § 5 renegotiation rows

The CR7 row applies directly: the exception is only for a non-destructive adjustment on an exact, reviewed selection; the implementation produces duplicate → mask → adjustment; History count is three; destructive fill and the ADR 0008 cap remain unchanged (`.codex/north-star-canvas-reply.md:140-150`). CR1's shared slot and CR2's preset-born values are dependencies, not permissions to edit sibling-owned code. The program's reserved numbering means the orchestrator allocates the next free ADR at 0070 or later; ADR 0069 stays reserved (`.codex/north-star-canvas-reply.md:152-155`).

This is not an ADR 0066 centaur window. The human region is complete before the first agent mutation, so the three-stage sequence remains ordinary counted automation. Treating the initial Lasso/Wand action as a discounted “human edit inside a run” would be both unnecessary and lossy.

### ADR draft

The orchestrator must mint the following text, using the next free number at or above 0070 and replacing `<NNNN>` only after checking the ADR index.

> # ADR `<NNNN>`: Reviewed Region Capability for Keyless Selection-Scoped Adjustments
>
> **Status:** Provisional until owner approval.  
> **Amends narrowly:** ADR 0004 and ADR 0018.  
> **Does not amend:** ADR 0008, ADR 0032, or ADR 0066.
>
> ## Decision
>
> GIMPshop Web may admit one keyless-local composite that applies a non-destructive adjustment to a human-reviewed live selection. The composite is not a provider tool and grants no generic spatial, selection, layer, or pixel authority.
>
> **Narrow.** Admission requires one active, editable raster layer; an exact live-selection snapshot; a human or repository-preset adjustment value; an exact transient preview; and explicit approval of that preview. The approved result is a duplicated active raster layer, a pixel-backed layer mask copied from the reviewed selection, and a non-destructive adjustment appended to the duplicate. Provider plans, destructive operations, fills, generic effects, arbitrary layer-stack edits, and unreviewed semantic masks remain outside the exception.
>
> **Human region.** A region is reviewed only when it was drawn through a direct selection gesture or explicitly accepted from a local candidate. A noun match, model output, pointer-up, cached candidate, or live-selection flag alone is not approval. Face has no automatic candidate. Sky is always labelled “Sky Estimate (Experimental)” and described as a top-edge estimate rather than a model class.
>
> **Capability.** Preview approval mints an opaque, non-serializable, one-use capability held in a module-private `WeakMap`. It binds run/source, exact Document identity and id, document revision, canvas generation, active layer handle, selection dimensions and digest, adjustment operation/parameters, and current stage. It cannot be reconstructed from JSON or accepted from a provider.
>
> **Count.** Execution contains exactly three native mutation units: (1) duplicate the active raster and its resources, (2) add and upload a mask whose readback digest equals the approved selection, and (3) append the approved adjustment to that duplicate. Each unit consumes its stage token before awaiting work and must produce a revision change, History entry, checkpoint, command witness, and any required resource witness before the next stage capability is minted. The sequence has History cost three and no compound-command discount.
>
> **Revoke.** Reject, Cancel Preview, run end, source change, document replacement, revision change, canvas-generation change, active-layer change, selection digest change, adjustment change, preview replacement, stage failure, capability consumption, or reload revokes the current capability. A stale result may be displayed only as stale; it cannot be accepted or executed. Later stages are never pre-minted.
>
> **Failure.** All knowable preconditions are checked before stage 1. If a later resource or witness check fails, execution stops. Already committed stages remain truthful, individually undoable History entries; the product must not claim atomic rollback or silently erase them.
>
> **Destructive boundary.** This amendment does not widen `ApprovedMaskAuthority`, its ≤50% destructive coverage cap, Regional Blur, fill, erase, remove-background, or any destructive command. It does not add speech, provider capability, durable approval, or general layer duplication.
>
> **Local candidates.** Segmentation can only propose an ordinary selection. Pointer-up stages; a labelled action accepts. Abort detaches a caller but does not prove inference stopped, so stale document/revision/generation/source bindings must be rechecked before presentation and acceptance.
>
> **Compatibility and rollback.** With no valid reviewed-region capability, ADR 0004's spatial diversion and the existing live-selection refusals remain unchanged. Removing the local compiler branch, capability registry, and preview controls restores prior behavior without migrating documents because the final document uses existing raster layer, mask, effect, History, and checkpoint structures.

## 3. The decision

### 3.1 Shared invariants across all cuts

Circle It is a **local reviewed-region compiler**, not a new universal command. The ordinary policy remains deny-only. The narrow path begins only when all of these facts are true:

1. source is the keyless local planner;
2. exactly one document is current and its revision/canvas generation are known;
3. one active, visible, unlocked, root raster layer is selected, with normal blend, opacity 1, no clipping relationship, and no existing layer mask;
4. one live selection has non-zero, non-full coverage and can be captured as exact alpha8 plus digest;
5. the goal contains one supported non-destructive adjustment with either an explicit numeric/sign-bearing value or a CR2 preset-born value;
6. there is no second spatial noun, conflicting value, destructive verb, provider run, batch/fan-out, group, adjustment-layer target, or ambiguous layer target;
7. CR1 can render the exact would-be duplicate/mask/effect through its transient resource-aware preview contract;
8. the person explicitly approves that exact preview.

The strict layer envelope is intentional. It prevents the first release from making unproven claims about clipping runs, masks-on-masks, group isolation, blend/opacity double application, or adjustment-layer semantics. A later ADR may broaden one property at a time after compositor fixtures exist. Refusal is zero mutation and keeps the current selection intact.

The user-facing noun for the result is **masked duplicate**, with summary copy such as “Exposure on current selection · 3 History steps.” Never call it a masked adjustment layer.

### 3.2 Cut 1 — use the selection that already exists

Cut 1 adds no canvas gesture and crosses no new chunk boundary. It consumes a live selection created by Lasso, Wand, or the shipped locally generated selection dialog. It also supports a keyboard user's current selection after the same explicit preview/apply review.

The compiler recognizes a value-bearing or CR2 preset-born adjustment clause plus the current selection. Instead of taking the generic spatial divert, it returns an inert local plan:

```ts
type ReviewedRegionSourceV1 =
  | 'current-selection'
  | 'lasso'
  | 'wand'
  | 'local-subject'
  | 'local-background'
  | 'local-skin-estimate'
  | 'local-sky-estimate'
  | 'circle-raw';

interface SelectionScopedAdjustmentPlanV1 {
  readonly schema: 'gimpshop.selection-scoped-adjustment-plan.v1';
  readonly source: 'local-planner';
  readonly documentId: string;
  readonly basedOnRevision: number;
  readonly canvasGeneration: number;
  readonly activeLayerHandle: string;
  readonly selection: {
    readonly width: number;
    readonly height: number;
    readonly digest: string;
    readonly coverageBps: number;
    readonly provenance: ReviewedRegionSourceV1;
  };
  readonly adjustment: AgentAddAdjustmentV1;
  readonly presetId?: string;
  readonly steps: readonly [
    'duplicate-active-raster',
    'add-mask-from-reviewed-selection',
    'add-adjustment-to-duplicate',
  ];
  readonly historyCost: 3;
}
```

The serializable plan carries correlation facts and a digest, never selection bytes or authority. Runtime-only alpha8, Document identity, and approval live behind the opaque capability.

The plan module also keeps a module-private `WeakSet` of plan objects it minted from the keyless parser. That marker is routing provenance, not execution authority: it only lets `agentExecutionPolicy.ts` distinguish this exact composite from arbitrary spatial text while preparing the preview. It is not serialized, cannot be reconstructed by a provider, and cannot mutate. Preview approval later consumes the still-current minted plan plus exact mask bytes to mint the separate stage-1 capability.

Proposed modules (the `src/lib` entries are UI-neutral; the final two are Canvas/workspace presentation seams only):

- `src/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan.ts` — parse/build the inert plan, with no executor import.
- `src/lib/automation/agent/local/agentReviewedRegionAdjustmentCapability.ts` — module-private `WeakMap`, exact binding checks, one-use stage transitions, and revocation.
- `src/lib/automation/agent/local/agentSelectionScopedAdjustmentExecution.ts` — preflight plus the three-stage coordinator; it cannot dispatch any unlisted operation.
- `src/lib/automation/agent/layer/agentLayerDuplicateExecution.ts` — resource-aware active-layer-only duplicate and exact inverse.
- `src/lib/automation/agent/layer/agentReviewedSelectionMaskExecution.ts` — create/upload/readback the exact approved mask and supply resource undo/redo.
- `src/ui/canvas/agent/agentSelectionInspectionPair.ts` — one bounded read split into selected/complement samples; UI-local, provider-free, and byte-ephemeral.
- `src/ui/automation/agentRun/workspace/CircleItReviewStrip.tsx` and `circleItReviewCopy.ts` — CR1-slot consumer and copy only; it does not own the slot.

The policy change is conditional, not a deletion. The spatial-divert and `goalExplicitlyAllowsAdjustment` branches bypass their blanket live-selection refusal only while classifying the exact WeakSet-minted keyless plan. The direct `manage_effect` live-selection branch loses its unconditional expression only so a qualifying add-style effect clause can be canonicalized by the compiler into this `add_adjustment` plan; it never admits the generic effect call itself. A standalone `manage_effect`, generic effect toggle, provider proposal, or effect without the minted local plan still refuses. The generic `executeAgentAddAdjustmentV1` acquired fence remains unchanged; stage 3 uses the new keyless local coordinator's own `executeExactAgentDocumentCommand` build, which repeats adjustment parsing/target checks and then adds the node only after the stricter duplicate + mask-resource + selection capability passes.

The new duplicate executor follows the manual resource semantics but clones **only** the exact active raster, inserts the clone directly above it, assigns fresh layer/resource ids, preserves its existing non-destructive effects, and makes the clone active. It performs byte admission before mutation. Stage 1's witness records original handle, duplicate handle, placement, source resource digest, duplicate resource digest, and one History/revision delta.

Stage 2 captures the already approved alpha8, creates a mask resource at document dimensions, uploads it, reads it back, and compares dimensions/digest before minting stage 3. The mask metadata and resource lifecycle are one History command with exact undo and redo. The selection remains live; there is no fourth clear-selection command.

Stage 3 reproduces the existing adjustment-node construction semantics against the duplicate inside the keyless-only exact command; it does not call or weaken the generic executor. It rechecks the live selection digest, duplicate handle/resource witness, mask resource digest, exact adjustment params, revision, and generation at the acquired fence. It appends one effect and produces the third History/checkpoint/witness.

Before mutation, CR1's slot renders the duplicate + exact alpha8 mask + effect with no History entry. The primary action is “Apply to Selection”; Escape or “Cancel Preview” revokes without mutation and returns focus to the composer. If CR1 cannot preview the real mask bytes, Cut 1 refuses to ship. A CSS-blue polygon or metadata-only ghost is not an exact preview.

After preview and after stage 3, `agentSelectionInspectionPair.ts` accepts the existing Canvas `sampleMergedPixels()` buffer plus the captured selection alpha8, chooses the same bounded sample indices for both arms, and runs the existing pure inspection math once with alpha and once with `255 - alpha`. It computes two read-only summaries: the selected mask and its complement. Acceptance requires the selected sample to change consistently with the preview and the complement to remain within the existing inspection tolerance. This is the required inverted-selection twin. It performs no selection inversion command and adds no History entry. No `inverted-selection` provider enum, request, receipt, or persisted thumbnail is added.

Partial failure is explicit. All knowable capacity, target, selection, effect, and preview checks happen before stage 1. If stage 2 or 3 fails anyway, the UI reports exactly which History steps succeeded and offers ordinary Undo; it does not claim a transactional rollback. A failed stage never mints its successor.

### 3.3 Cut 1 copy

Final copy constants:

- title: `Circle It`
- plan chip: `` `${adjustmentLabel} on current selection · 3 History steps` ``
- preview body: `` `Previewing ${adjustmentLabel} on the accepted selection.` ``
- apply button: `Apply to Selection`
- cancel button: `Cancel Preview`
- precondition toast: `Open or create a document before circling a region.`
- unsupported target: `Circle It currently needs one unlocked raster layer without an existing mask or clipping relationship.`
- value refusal: `Choose one adjustment value or a shipped preset before applying it to the selection.`
- changed-selection refusal: `The selection changed. Review a fresh preview before applying it.`
- partial result: `` `${completed} of 3 History steps completed. Review the document or use Undo.` ``
- completion toast: `` `${adjustmentLabel} was applied to a masked duplicate in 3 History steps.` ``

The state color appears on border/icon/fill, never on label text. Complete toasts end in a period; controls and tooltips do not.

### 3.4 Cut 2 — explicit ring assist in the existing Lasso interaction

Cut 2 adds a visible Lasso option named `Circle Region`; it does **not** reserve global Alt/Option-drag. Existing modifier semantics are already dense, and an invisible chord would fail phone and discoverability requirements. `LassoInteraction` gains an explicit `ring-assist` mode while retaining the same pointer lifecycle.

On pointer-up, the ring polygon becomes an ephemeral raw candidate. The UI immediately shows a feathered raw-ring outline in the CR1 slot, but neither the document selection nor History changes. The runtime then dynamically imports the existing `segmentation-lazy` host. It captures one exact document binding and one pixel snapshot, performs at most one inference, and derives candidate masks from that result.

Candidate set:

- `Subject` — the shipped non-background aggregate;
- `Background` — the shipped background class;
- `Skin Estimate` — a ring-only, honestly labelled aggregate of the shipped skin bits;
- `Sky Estimate (Experimental)` — only when the person explicitly asked for sky; never an unlabelled automatic competitor;
- `Keep Ring Selection` — always available and needs no model result.

There is no `Face` candidate. A face request is handled by Cut 3's refusal.

The ring-only Skin result is derived through the ordinary local-selection candidate/acceptance lane, not the destructive treatment-mask lane and not `ApprovedMaskAuthority`. It gains no destructive authority and no provider representation. Its coverage may exceed 50% for this selection/non-destructive path; any later destructive consumer must still mint and satisfy its own unchanged capped authority.

Candidate ranking uses hard, unfeathered masks and deterministic integer arithmetic. For each candidate, compute intersection area with the raw ring, candidate area, ring area, and union; rank by IoU, then intersection/ring coverage, then the fixed order above. An automatic suggestion must meet both IoU ≥ 0.15 and intersection/ring ≥ 0.50. Below either threshold or on an exact score tie, no semantic candidate wins and the raw ring stays selected in the review UI. These thresholds are exported constants with boundary tests; changing either is a product-policy change, not tuning hidden in a component.

The previewed selection is:

```ts
const intersected = combineSelections(rawRing, candidateMask, 'intersect');
const preview = applyFeatherRadius(intersected, reviewedFeatherPx);
```

For `Keep Ring Selection`, feather the raw ring directly. Feather is applied **after** hard-mask scoring so soft edges do not bias the candidate choice. The candidate panel shows outline, candidate name, ring-overlap percentage, and the experimental label where applicable. Pointer-up only stages. `Use Selected Region` mints the existing exact local-segmentation acceptance, publishes one ordinary live selection, and hands it to Cut 1; `Draw Again`, `Cancel`, Escape, second touch, document change, or source change clear the transient candidate with zero mutation.

Proposed Cut 2 modules in the existing lazy root:

- `src/ui/canvas/segmentation-lazy/CircleItCandidateHost.tsx`
- `src/ui/canvas/segmentation-lazy/circleItCandidateModel.ts`
- `src/ui/canvas/segmentation-lazy/circleItCopy.ts`
- co-located `.test.ts(x)` files for ranking, stale binding, acceptance, copy, and focus.

The host reuses `LocalSegmentationRuntime`, the existing selection-acceptance token, `combineSelections`, and `applyFeatherRadius`; it does not duplicate model loading or WASM fallback. `LocalSegmentationSelectionHost.tsx`, which is already exact-pinned into the local-segmentation chunk, statically owns the new candidate host. The eager canvas continues to reach that existing host only through dynamic import. Cut 2 extends the existing boundary allowlist/test with exact new source members, not a wildcard; it does not edit Vite. If the artifact places a new member outside `segmentation-lazy`, the orchestrator—not Cut 2—adds any required exact membership pin after reviewing the build evidence.

For Cut 3 reuse, `CanvasActionsContext.tsx` gains one agent-agnostic action named `requestLocalSelectionCandidatePreview`. Its closed request contains only candidate kind (`subject | background | skin | sky-estimate`), exact document/revision/generation/source digest, optional raw-ring digest, and AbortSignal; `skin` is always presented as “Skin Estimate.” Its result contains correlation/status/coverage facts and an opaque local acceptance handle, never pixels. `CanvasView.tsx` implements it by setting the already lazy host's request state. The Agent workspace may call this Canvas action, but Canvas never imports an Agent module and no request crosses a provider boundary.

Abort on pointer restart, query change, source change, or close detaches the awaiting caller. Because runtime inference may continue, every completion rechecks AbortSignal, controller identity, Document identity/id, revision, canvas generation, source digest, and raw-ring digest before it can draw or mint acceptance. A stale completion is discarded without announcement.

### 3.5 Cut 2 copy and lifecycle

Final copy constants:

- tool option: `Circle Region`
- tooltip: `Draw a ring around the area to match it locally`
- busy status: `Matching the ring locally…`
- explicit model action: `Find Local Match`
- candidate buttons/options: `Subject`, `Background`, `Skin Estimate`, `Sky Estimate (Experimental)`, `Keep Ring Selection`
- accept: `Use Selected Region`
- retry: `Draw Again`
- cancel: `Cancel`
- no-match message: `No clear local match was found. Keep the ring selection or draw again.`
- cold/failure message: `The local match is not ready. You can keep the ring selection now or try again.`
- stale message: `The document changed. Draw or review a fresh region.`
- sky explanation: `Sky is an experimental local top-edge estimate, not a model class. Inspect its boundary carefully.`

“Instant” applies only to the raw-ring outline generated from the pointer path. It never describes the model.

### 3.6 Cut 3 — nouns and settled local preflight

After CR2 is merged, extend the local lexicon and Goal Composer preflight with the bounded nouns `subject`, `background`, and `face`; retain the shipped `sky`/`sky-estimate` mapping. A noun alone does not admit execution. The goal still needs one supported adjustment and a human/preset-born value.

Keep the new noun path outside the core planner state machine: proposed `src/lib/automation/agent/local/agentCircleItNounPreflight.ts` parses only the closed noun set and returns an inert candidate request/refusal; proposed `src/ui/automation/agentRun/workspace/useCircleItNounCandidate.ts` owns debounce, AbortController, request correlation, and stale binding; proposed `src/ui/automation/agentRun/workspace/circleItNounCopy.ts` owns its sentences. `GoalComposer.tsx` consumes that hook after its existing settled-value state. The hook sends a typed, inert request through the merged CR1/Canvas bridge to Cut 2's already-mounted candidate host; it does **not** import `segmentation-lazy` itself. Cut 2's Canvas host remains the sole dynamic importer and returns only correlation/status/candidate facts. Once a candidate is explicitly accepted into an ordinary live selection, Cut 1's already-landed planner path needs no Cut 3 edit.

After the existing 250 ms preflight debounce settles:

- `subject` may propose the local Subject outline;
- `background` may propose the local Background outline;
- `sky` may propose `Sky Estimate (Experimental)` with its explanatory text;
- `face` returns `Face matching is not available. Use Subject, Circle Region, or an existing selection.`

If an exact human-reviewed live selection already exists, face wording may still compile **against that selection** because the geometry comes from the person, not from a face classifier. The UI must say “current selection,” not claim it found a face.

Each settled candidate request owns an `AbortController`. A new keystroke, source switch, document/revision/generation change, or unmount aborts the caller and invalidates its binding. The outline appears only after a current result passes all stale checks. No per-keystroke model call is allowed, and no result may update the composer during the quiet period.

Cut 3 consumes CR2's preset identifiers and resolved values through its exported API. It may add noun/adjustment phrases to the lexicon but must not copy CR2's presets, sign table, or “warm” value resolution.

### 3.7 Pre-warm policy is measured and owner-gated

Default shipping policy: initialize segmentation only after `Circle Region`, `Find Local Match`, or a settled supported noun that the person explicitly chose to preview. Do not fetch/compile the 16,371,837-byte model merely because the composer received focus.

If the owner approves pre-warm after reviewing § 3.8 measurements, the narrow option is: local-planner source only; supported region noun present after the 250 ms quiet period; browser idle callback; same-origin cached assets only; no pixel capture or inference; cancel the scheduled work on source change/unmount; and retain explicit candidate acceptance. Pre-warm is a performance policy, never authority.

### 3.8 Required segmentation latency measurement

Measure before implementing automatic timing or approving pre-warm. Use the layered 1600 × 1000 sample opened by the existing e2e helper (`tests/e2e/helpers.ts:174-185`) and the production build under the same browser/device for every run.

Record:

1. build SHA, browser/version, device/OS, backend (`WebGPU` or forced `WASM`), sample dimensions, cache state, and whether the segmentation chunk was already loaded;
2. cold run phases: lazy chunk + LiteRT + model fetch, model digest/compile, pixel capture/readback, preprocess, inference, candidate derivation/hash, and first overlay paint;
3. twenty warm runs for each available backend, reporting p50 and p95 for capture, inference, derivation, and end-to-visible-outline;
4. cancellation/stale-result behavior during a run, without treating caller abort as compute cancellation;
5. a dev-only PerfHud row or one-off dialog timing log removed before commit; no network telemetry and no durable image/selection bytes.

Tier the promise from **warm end-to-visible-outline p95**:

| Measured tier | Product behavior |
| --- | --- |
| ≤ 300 ms | A settled noun may auto-start after the 250 ms debounce. Product copy may say “within a beat,” never “instant.” Raw ring still paints first. |
| 301–1000 ms | Keep the raw ring and visible busy state; show the semantic candidate when ready. Do not use “within a beat.” |
| > 1000 ms warm, or > 3000 ms cold | Require the explicit `Find Local Match` action. Do not auto-start or pre-warm without a new owner decision. |

Cold load is never part of an “instant” or “a beat” claim. If WebGPU and WASM land in different tiers, the slower active backend governs behavior on that device.

## 4. Phone form

At 375 × 812, Circle It uses CR1's non-modal bottom peek rather than opening today's full-height modal sheet. The canvas remains visible, pannable, and not inert; no backdrop or focus trap covers the ring. CR7 consumes the slot and does not reimplement its breakpoint or shell.

Cut 1 phone sequence:

1. The user creates a selection with Lasso/Wand or accepts a shipped local candidate.
2. The CR1 peek shows one-line summary, “`<Adjustment>` on current selection · 3 History steps,” plus exact masked preview toggle.
3. The 44 px minimum controls are `Apply to Selection` and `Cancel Preview`; neither depends on swipe, long-press, or pointer precision.
4. After apply, the peek reports “3 History steps” and exposes ordinary Undo through existing shell controls.

Cut 2 phone sequence:

1. Choose Lasso → `Circle Region` from a labelled tool option.
2. One-finger drawing produces the raw outline; second touch cancels the staged gesture rather than accepting it.
3. The bottom peek immediately offers `Keep Ring Selection`, `Draw Again`, and `Cancel`; if local matching is available it adds a horizontally scrollable or wrapped radio list whose selected item is never clipped behind the primary action.
4. `Use Selected Region` is the only candidate acceptance. It is a labelled 44 px button. Pointer-up, tapping the canvas, or closing the peek never means accept.
5. Slow/cold inference leaves the raw-ring actions enabled. The user is never trapped waiting for the model.

Phone acceptance must prove 320 CSS px through 430 CSS px widths, portrait and landscape, browser zoom at 200%, safe-area inset, keyboard open, and no horizontal page scroll. The preview may reduce height, not hide the candidate label, overlap percentage, experimental sky explanation, or action buttons.

## 5. Keyboard and screen-reader form

Canvas ring drawing has no invented keyboard equivalent. The equivalent workflow is: create or load an existing selection through an accessible command, focus Circle It, activate `Match Current Selection Locally` if semantic matching is wanted, choose a candidate with arrow keys in a named radio group, then activate `Use Selected Region` and `Apply to Selection`. The ordinary Cut 1 path needs no model and remains fully operable with a current selection.

Required focus behavior:

- opening the CR1 peek moves no focus unless the user invoked it from a keyboard control;
- a keyboard invocation focuses the preview heading, then the radio group/primary action in DOM order;
- Escape cancels the current transient preview and returns focus to the invoking composer/tool control;
- after `Use Selected Region`, focus moves to `Apply to Selection`;
- after success or refusal, focus remains in a stable control, never the removed candidate button;
- disabled controls remain discoverable through explanatory text; do not use an aria-disabled button that still mutates.

Use CR1's one shared polite announcer. Announce only state transitions, never pointer moves or overlap recalculation:

- `Matching the ring locally…`
- `` `${candidateLabel} candidate ready. It covers ${coverage} of the ring.` ``
- `` `Previewing ${adjustmentLabel} on the accepted selection. Enter applies; Escape cancels.` ``
- `` `${adjustmentLabel} was applied to a masked duplicate in 3 History steps.` ``

Candidate choices are a labelled radio group with candidate name, overlap, and estimate status in the accessible name/description. The outline canvas is decorative when the same facts are in text; otherwise it gets one concise `role="img"` label. Busy state uses `aria-busy`, but raw-ring controls remain enabled. Color never carries candidate or success state alone. CR7 adds no live region beyond CR1's shared announcer.

## 6. Byte contract

Root choice follows the fetcher-owned rule in `docs/agents/bundle-audit.md:77-125`.

| Cut | Root | Estimated gzip delta | Contract |
| --- | --- | ---: | --- |
| 1 | existing Agent lazy/workspace root | ≤ 1.8 kB | Local plan/capability/execution modules are reachable only after the Agent workspace. No segmentation import. If >2 kB, stop and deduplicate before review. |
| 2 | existing `segmentation-lazy` root | ≤ 1.8 kB | Candidate host/model/copy remain behind the eager canvas's dynamic import. No model or LiteRT bytes enter install precache. Exact pins only. |
| 3 | existing Agent lazy/workspace root | ≤ 1.0 kB | Noun tables and settled-preflight glue reuse CR2 values and existing copy primitives. No duplicate preset registry. |

These are planning estimates, not baselines. The implementation reports, before and after each cut: install-precache gzip, Agent-route gzip, non-Agent-route gzip, largest emitted chunk gzip, and total fetched gzip for the exact interaction. It also reports root-level deltas and the chunk names containing every proposed module. A delta above 2 kB for any lane stops review until explained and reduced or the owner explicitly accepts it.

No new lazy root is requested. Cut 2 routes through the already exact-pinned `LocalSegmentationSelectionHost.tsx` and adds exact entries only to `scripts/check-segmentation-lazy-boundary.ts` plus its boundary test. It does not touch bundle registration. If emitted output shows that an additional exact member is required in the existing Vite root, Cut 2 reports the source path and measured artifact to the orchestrator. If the implementation instead discovers a real need for a new root, it stops and asks the orchestrator to register the proposed `circle-it-segmentation` root in `vite.config.ts`, `scripts/chunk-policy.ts`, `scripts/sw-build.ts`, `scripts/check-bundle-budget.ts`, and their root-registration tests; it must not create that root silently.

Reuse existing `lucide-react` icons already present in the owning chunk or use text. Do not add an icon package, barrel import, bitmap, font, model, or eager segmentation import. The 16,371,837-byte model remains runtime-cached and excluded from install precache. “Skin Estimate” and “Sky Estimate” are data/copy only, not new model assets.

## 7. Parity

| Command/capability | Current tier | CR7 tier | Reachability | Reason |
| --- | --- | --- | --- | --- |
| `editor.select.subject` | `manual-only` | `reviewed-local` | no provider/transport row | The local model only proposes; a person explicitly accepts an exact candidate before the adjustment-only composite can use it. |
| `editor.select.background` | `manual-only` | `reviewed-local` | no provider/transport row | Same bounded reviewed-candidate semantics as Subject. |
| `editor.select.sky` | `manual-only` | `manual-only` | unchanged | It is a heuristic estimate, not a model class; CR7 may show it locally but does not promote command parity. |
| active-layer duplicate | `reviewed-local` | `reviewed-local` | unchanged | CR7 adds a keyless-only internal executor behind the three-stage capability, not a shared/provider layer-stack verb. |
| destructive fill / erase / mask authority | existing tiers | unchanged | unchanged | ADR 0008 and `ApprovedMaskAuthority` remain intact, including the ≤50% destructive cap. |

Do not invent `reviewed-candidate`. Update the subject/background decision rationales and parity tests only. The total decision count is allowed to stay constant; a tier-count shift of two from manual-only to reviewed-local is expected and must be reported. Provider tool counts and provider payload snapshots must not change.

## 8. Scope — file ownership

The three cuts are separate implementation ownership packages. They land serially. Within each cut, the named lane is the sole writer of its list.

### Cut 1 owner — local plan, exact three-stage execution, and CR1-slot consumption

May create:

- `src/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan.ts`
- `src/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan.test.ts`
- `src/lib/automation/agent/local/agentReviewedRegionAdjustmentCapability.ts`
- `src/lib/automation/agent/local/agentReviewedRegionAdjustmentCapability.test.ts`
- `src/lib/automation/agent/local/agentSelectionScopedAdjustmentExecution.ts`
- `src/lib/automation/agent/local/agentSelectionScopedAdjustmentExecution.test.ts`
- `src/lib/automation/agent/layer/agentLayerDuplicateExecution.ts`
- `src/lib/automation/agent/layer/agentLayerDuplicateExecution.test.ts`
- `src/lib/automation/agent/layer/agentReviewedSelectionMaskExecution.ts`
- `src/lib/automation/agent/layer/agentReviewedSelectionMaskExecution.test.ts`
- `src/ui/canvas/agent/agentSelectionInspectionPair.ts`
- `src/ui/canvas/agent/agentSelectionInspectionPair.test.ts`
- `src/ui/automation/agentRun/workspace/CircleItReviewStrip.tsx`
- `src/ui/automation/agentRun/workspace/CircleItReviewStrip.test.tsx`
- `src/ui/automation/agentRun/workspace/circleItReviewCopy.ts`

May edit, narrowly:

- `src/lib/automation/agent/local/agentLocalPlanner.ts` and `src/lib/automation/agent/local/agentLocalPlanner.test.ts`
- `src/lib/automation/agent/agentExecutionPolicy.ts` and `src/lib/automation/agent/agentExecutionPolicy.test.ts`
- `src/lib/automation/agent/local/agentLocalToolExecution.ts` and `src/lib/automation/agent/local/agentLocalToolExecution.test.ts`
- `src/ui/automation/agentRun/AgentRunWorkspace.tsx` and `src/ui/automation/agentRun/AgentRunWorkspace.test.tsx` only to mount `CircleItReviewStrip` through CR1's merged public slot contract and pass existing Canvas actions/current-document facts
- `src/ui/automation/agentRun/workspace/touchConsentInvariant.test.ts` only to add the new review strip to its labelled-press scan
- `tests/e2e/agent-run.browser.spec.ts` only for resource-backed mask and three-History regression coverage, if CR1 has not assigned a dedicated CR7 spec

### Cut 2 owner — ring interaction and existing segmentation-lazy root

May create:

- `src/ui/canvas/segmentation-lazy/CircleItCandidateHost.tsx`
- `src/ui/canvas/segmentation-lazy/CircleItCandidateHost.test.tsx`
- `src/ui/canvas/segmentation-lazy/circleItCandidateModel.ts`
- `src/ui/canvas/segmentation-lazy/circleItCandidateModel.test.ts`
- `src/ui/canvas/segmentation-lazy/circleItCopy.ts`
- `src/ui/canvas/segmentation-lazy/circleItConsent.contract.test.ts`
- `src/ui/canvas/segmentation-lazy/localSegmentationRuntime.test.ts`
- `src/ui/canvas/hooks/useCanvasInteraction.circleIt.test.ts`
- `tests/e2e/circle-it.agent-run.browser.spec.ts`

May edit, narrowly:

- `src/ui/canvas/hooks/interactionTypes.ts`
- `src/ui/canvas/hooks/useCanvasInteraction.ts`
- `src/ui/canvas/CanvasActionsContext.tsx` only to add the agent-agnostic `requestLocalSelectionCandidatePreview` action and closed type
- `src/ui/canvas/CanvasView.tsx` only after CR1 and Cut 1 have landed, for dynamic host mount and ring callbacks
- `src/lib/automation/spatial/localSegmentation.ts` and `src/lib/automation/spatial/localSegmentation.test.ts` only to expose an honestly named ring-only skin estimate from already shipped class bits
- `src/ui/canvas/segmentation-lazy/LocalSegmentationSelectionHost.tsx` and `src/ui/canvas/segmentation-lazy/LocalSegmentationSelectionHost.test.tsx` only to route the Circle It request into the new statically owned candidate host
- `src/ui/canvas/segmentation-lazy/localSegmentationRuntime.ts` only if one-inference candidate derivation needs a typed result seam
- `scripts/check-segmentation-lazy-boundary.ts` and `src/ui/canvas/segmentation-lazy/segmentationLazyBoundary.test.ts` only to add the exact new source members to the existing-root boundary

### Cut 3 owner — nouns, settled preflight, parity, final copy, and changelog

May create:

- `src/lib/automation/agent/local/agentCircleItNounPreflight.ts`
- `src/lib/automation/agent/local/agentCircleItNounPreflight.test.ts`
- `src/ui/automation/agentRun/workspace/useCircleItNounCandidate.ts`
- `src/ui/automation/agentRun/workspace/useCircleItNounCandidate.test.tsx`
- `src/ui/automation/agentRun/workspace/circleItNounCopy.ts`

May edit, narrowly:

- `src/lib/automation/agent/local/agentLocalPlannerLexicon.ts` and `src/lib/automation/agent/local/agentLocalPlannerLexicon.test.ts`
- `src/ui/automation/agentRun/workspace/GoalComposer.tsx`, `src/ui/automation/agentRun/workspace/GoalComposer.test.tsx`, and `src/ui/automation/agentRun/AgentRunWorkspace.goalComposer.test.tsx`
- `src/lib/automation/agent/agentCommandParityDecisions.ts` and its parity tests
- `CHANGELOG.md`

### Negative ownership — all cuts

Must not edit:

- `PLAN.md`, `.codex/README.md`, `.codex/north-star-canvas-reply.md`, this spec, or any ADR; the orchestrator owns them.
- CR1's slot/phone-peek implementation, shared announcer internals, breakpoint/layout, or preview mapping; CR1 owns them. CR7 may consume only the merged public interface.
- CR2's preset registry, intent × sign table, or value resolver; CR2 owns them. CR7 may consume only exported values/ids.
- `src/lib/automation/agent/agentProviderTurn.ts`, `src/lib/automation/agent/agentToolSurface.ts`, provider transports, provider schemas, provider snapshot fixtures, hosted artifacts, or consent-copy tables.
- `src/lib/automation/agent/layer/agentAdjustmentExecution.ts`; its generic live-selection refusal remains unchanged and is exercised as a regression test only.
- `src/lib/automation/recipe/commandManifest.ts` or the generic automation command surface.
- `src/lib/automation/spatial/approvedMaskAuthority.ts`, destructive Local Region executors, fill/erase/remove-background authority, or their cap.
- `src/engine/Compositor.ts`; CR7 uses the supported masked-raster branch and does not create masked adjustment-layer semantics.
- model files, LiteRT artifacts, service-worker asset lists, or a new lazy-root registry unless the orchestrator separately approves a new-root request.
- `vite.config.ts`, `scripts/chunk-policy.ts`, `scripts/sw-build.ts`, `scripts/check-bundle-budget.ts`, or their root-registration tests; the orchestrator owns existing-root pin changes and any new-root reservation.
- speech/microphone modules or browser speech declarations.
- unrelated formatting, import moves, large-file refactors, or AGENTS directory-layout documentation. ADR 0068 keeps structural work separate (`docs/adr/0068-deliberate-largeness.md:130-143`).

## 9. Out of scope — with reasons

- **True masked adjustment layers.** The compositor does not apply raster masks to adjustment layers; implementing that changes rendering architecture and document semantics.
- **Generic agent duplication.** Adding `duplicate` to the shared layer-stack action leaks into provider schemas and widens authority beyond this exact composite.
- **Destructive Circle It operations.** Fill, erase, object removal, remove-background, and destructive filter paths remain under ADR 0008 or manual control; reviewed selection does not erase the ≤50% cap.
- **Automatic face selection.** The model has no face class. “Skin Estimate” is not renamed face.
- **Speech input.** It adds permission, privacy, accessibility, error, and provider-like transcription concerns and is explicitly forbidden by the north-star.
- **Prompt-inferred geometry.** Words do not create a selection. Subject/background/sky only request a local candidate that still needs human acceptance.
- **Multi-layer, group, clipping-run, existing-mask, non-normal-blend, or partial-opacity targets.** Their composite semantics are not proven in Cut 1.
- **Batch, project fan-out, procedures, recipes, scheduled shifts, and hosted sync.** CR7 is a current-document local interaction only.
- **Changing the shipped Select Subject dialog copy or behavior.** Circle It reuses its runtime and acceptance contract but owns a separate review surface.
- **Model retraining, new labels, remote segmentation, or network telemetry.** The fixed local artifact remains unchanged.
- **New lazy root.** Existing roots are sufficient; any contrary measurement becomes an orchestrator decision.
- **Solving keyboard canvas drawing.** The accessible equivalent uses a current selection and labelled candidate controls.
- **Atomic rollback fiction.** Three native History commands can partially complete; the product reports truthfully and offers Undo.

## 10. Acceptance criteria

### 10.1 Cut 1 functional and authority criteria

1. With one qualifying raster, a live Lasso/Wand/accepted-local selection, and one explicit or CR2 preset-born adjustment value, the local planner returns the typed three-step plan and `historyCost: 3`.
2. Missing value, conflicting values, unsupported effect, provider source, destructive verb, ambiguous region, group, existing mask, clipping relation, locked/hidden layer, or changed binding refuses before preview and causes zero revision/History/resource change.
3. The CR1 slot renders the exact duplicate/mask/effect ghost from actual transient mask bytes. No preview action mutates Document, ResourceManager, History, checkpoint log, or provider state.
4. `Apply to Selection` yields exactly three History entries and three revision/checkpoint/command witnesses in the documented order. The duplicate is immediately above the original and owns an independent raster resource.
5. The mask resource readback digest exactly equals the approved selection alpha8 digest; undo/redo destroys/restores the correct resource bytes without aliasing the original.
6. The adjustment exists only on the duplicate. The original remains byte- and graph-identical. The live selection remains active.
7. Selected-scope inspection changes consistently with preview; complement-scope inspection remains within the established adjustment-verdict tolerance. In the opaque e2e sentinel fixture, every pixel whose approved alpha8 is 0 is byte-identical before/after (outside changed-pixel basis points = 0), while at least one fully selected sentinel changes in the expected direction. Both summaries derive locally from one bounded read; provider request count remains zero.
8. Cancel, Escape, stale selection, stale document/revision/generation, source switch, run end, and reload revoke capability and cause zero new mutation. Reusing any stage token refuses.
9. Forced stage-2 or stage-3 failure reports the exact completed count and leaves only ordinary, undoable prior commands; it never claims all-or-nothing rollback.
10. A reviewed Background selection above 50% may pass this non-destructive CR7 envelope, while the same coverage still fails the unchanged destructive `ApprovedMaskAuthority` path. Neither authority token can be consumed by the other executor.

Run, one file per invocation while iterating:

```sh
npx vitest run src/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan.test.ts
npx vitest run src/lib/automation/agent/local/agentReviewedRegionAdjustmentCapability.test.ts
npx vitest run src/lib/automation/agent/layer/agentLayerDuplicateExecution.test.ts
npx vitest run src/lib/automation/agent/layer/agentReviewedSelectionMaskExecution.test.ts
npx vitest run src/lib/automation/agent/local/agentSelectionScopedAdjustmentExecution.test.ts
npx vitest run src/ui/canvas/agent/agentSelectionInspectionPair.test.ts
npx vitest run src/ui/automation/agentRun/workspace/CircleItReviewStrip.test.tsx
npx vitest run src/lib/automation/agent/agentExecutionPolicy.test.ts
npx vitest run src/lib/automation/agent/layer/agentAdjustmentExecution.test.ts
npx vitest run src/lib/automation/spatial/approvedMaskAuthority.test.ts
```

Expected: all pass; legacy no-proof live-selection cases remain explicit red-path assertions.

### 10.2 Cut 2 criteria

1. `Circle Region` uses the existing Lasso pointer lifecycle; no global Alt/Option binding or speech API appears.
2. Pointer-up paints the feathered raw ring immediately, adds no History entry, and never accepts. Second touch/Escape/cancel clears it.
3. One bound pixel capture and at most one inference derive all eligible masks. Hard-mask scoring is deterministic; intersection then feather order is pinned.
4. Both thresholds are boundary-tested, ties fall back to raw ring, and face is never a candidate. Sky appears only as `Sky Estimate (Experimental)` after an explicit sky request.
5. `Use Selected Region` is the sole publish action and consumes a one-use exact acceptance. Document/revision/generation/source/ring changes make the candidate un-accept-able.
6. Raw ring controls stay available during cold, slow, failed, or detached inference.
7. Eager Canvas output contains none of the new host/model code; install precache contains neither LiteRT nor the model.

Run:

```sh
npx vitest run src/ui/canvas/segmentation-lazy/circleItCandidateModel.test.ts
npx vitest run src/ui/canvas/segmentation-lazy/CircleItCandidateHost.test.tsx
npx vitest run src/ui/canvas/segmentation-lazy/circleItConsent.contract.test.ts
npx vitest run src/ui/canvas/segmentation-lazy/localSegmentationRuntime.test.ts
npx vitest run src/ui/canvas/hooks/useCanvasInteraction.circleIt.test.ts
npx vitest run src/lib/automation/spatial/localSegmentation.test.ts
npx vitest run src/ui/canvas/segmentation-lazy/segmentationLazyBoundary.test.ts
npx vitest run src/ui/automation/agentRun/workspace/touchConsentInvariant.test.ts
npm run docs:source-pins -- scripts/check-segmentation-lazy-boundary.ts src/ui/canvas/segmentation-lazy/LocalSegmentationSelectionHost.tsx
```

Expected: all pass; boundary output names `segmentation-lazy`; no new root or eager edge is reported.

### 10.3 Cut 3, parity, copy, phone, and accessibility criteria

1. Subject/background/sky noun work starts only after the 250 ms settled preflight; a new keystroke aborts/detaches and stale results never paint.
2. Face returns the exact refusal and offers Subject, Circle Region, or current selection. No source string equates face with subject or skin.
3. Subject/background parity moves to `reviewed-local`; sky, destructive mask commands, and provider reachability stay unchanged.
4. CR7 strings are imported from copy modules; no test quotes a user-facing sentence.
5. At 375 × 812 and 200% zoom, canvas stays non-inert and raw/candidate/apply controls remain visible, labelled, 44 px minimum, keyboard reachable, and screen-reader announced once per transition.
6. There is one CR1 shared transient announcer and no sixth Canvas live region.
7. The latency report contains both backends where available, cold phases, twenty warm runs, p50/p95, and the selected tier. Copy/timing follows that tier.
8. Bundle report contains all five required numbers before/after for every cut; each estimated root is confirmed from emitted output.

Run:

```sh
npx vitest run src/lib/automation/agent/local/agentLocalPlannerLexicon.test.ts
npx vitest run src/lib/automation/agent/local/agentLocalPlanner.test.ts
npx vitest run src/lib/automation/agent/local/agentCircleItNounPreflight.test.ts
npx vitest run src/ui/automation/agentRun/workspace/useCircleItNounCandidate.test.tsx
npx vitest run src/ui/automation/agentRun/workspace/GoalComposer.test.tsx
npx vitest run src/ui/automation/agentRun/AgentRunWorkspace.goalComposer.test.tsx
npx vite-node scripts/check-agent-parity.ts
npm run typecheck
npm run lint
```

Expected: targeted tests, parity, typecheck, and lint pass with zero warnings/errors; provider tool/request snapshots remain byte-identical.

### 10.4 Browser pins and the one serial integration gate

Browser tests touched or added:

- `tests/e2e/circle-it.agent-run.browser.spec.ts` — exact preview, three History steps, inside/complement evidence, stale revocation, slow fallback, phone, keyboard, and screen reader labels.
- `tests/e2e/agent-run.browser.spec.ts` — existing inspect receipt and layer-mask regressions remain green; resource pixels are added only if the dedicated spec cannot own them.
- `tests/e2e/touch-agent-run.browser.spec.ts` — existing consent behavior remains green; CR7 adds no gesture acceptance.
- provider wire/payload snapshot tests — run unchanged and assert zero CR7 provider deltas.

After all three cuts are integrated and no sibling suite is running, the orchestrator alone runs, serially:

```sh
npm run verify
npx vitest run --no-file-parallelism
npx playwright test -c playwright.agent.config.ts tests/e2e/circle-it.agent-run.browser.spec.ts tests/e2e/agent-run.browser.spec.ts tests/e2e/touch-agent-run.browser.spec.ts
```

Expected: every command exits 0. If managed Chromium or localhost fails before assertions because of an environment restriction, report the exact pre-assertion error separately; do not call browser behavior green from unit/build gates.

## 11. Verification — the mutation script

The load-bearing defense is layered: arm A binds stage 3 to the exact reviewed selection; arm B proves the persisted mask resource equals those bytes. The implementation must give the two predicates stable marker comments exactly as shown below so the mutation proof is mechanical:

- `// CR7_MUTATION_GUARD_SELECTION_DIGEST`
- `// CR7_MUTATION_GUARD_MASK_RESOURCE_DIGEST`

The first marker precedes the stage-capability selection digest comparison in `agentReviewedRegionAdjustmentCapability.ts`. The second precedes the upload/readback digest comparison in `agentReviewedSelectionMaskExecution.ts`. Each test must include a positive case and a wrong-same-dimensions digest case.

Run this from the repository root after the normal targeted tests are green. It saves exact files, mutates one arm at a time, requires the named test to go red, restores, and verifies SHA-256 identity:

```sh
set -eu
tmp_dir="$(mktemp -d)"
cap_file="src/lib/automation/agent/local/agentReviewedRegionAdjustmentCapability.ts"
mask_file="src/lib/automation/agent/layer/agentReviewedSelectionMaskExecution.ts"
cap_test="src/lib/automation/agent/local/agentReviewedRegionAdjustmentCapability.test.ts"
mask_test="src/lib/automation/agent/layer/agentReviewedSelectionMaskExecution.test.ts"

cp "$cap_file" "$tmp_dir/cap.ts"
cp "$mask_file" "$tmp_dir/mask.ts"
cap_sha="$(shasum -a 256 "$cap_file" | awk '{print $1}')"
mask_sha="$(shasum -a 256 "$mask_file" | awk '{print $1}')"
restore() {
  cp "$tmp_dir/cap.ts" "$cap_file"
  cp "$tmp_dir/mask.ts" "$mask_file"
}
trap restore EXIT INT TERM

perl -0pi -e 's/(\/\/ CR7_MUTATION_GUARD_SELECTION_DIGEST\n\s*)if \(!selectionDigestMatches\(/$1if (false \&\& !selectionDigestMatches(/' "$cap_file"
if npx vitest run "$cap_test"; then
  echo "ERROR: selection-digest mutation stayed green" >&2
  exit 1
fi
cp "$tmp_dir/cap.ts" "$cap_file"
npx vitest run "$cap_test"

perl -0pi -e 's/(\/\/ CR7_MUTATION_GUARD_MASK_RESOURCE_DIGEST\n\s*)if \(!maskResourceDigestMatches\(/$1if (false \&\& !maskResourceDigestMatches(/' "$mask_file"
if npx vitest run "$mask_test"; then
  echo "ERROR: mask-resource mutation stayed green" >&2
  exit 1
fi
cp "$tmp_dir/mask.ts" "$mask_file"
npx vitest run "$mask_test"

test "$(shasum -a 256 "$cap_file" | awk '{print $1}')" = "$cap_sha"
test "$(shasum -a 256 "$mask_file" | awk '{print $1}')" = "$mask_sha"
trap - EXIT INT TERM
rm -rf "$tmp_dir"
```

Required red assertions:

- neutralizing arm A makes the wrong reviewed-selection digest reach/mint stage 3, so `agentReviewedRegionAdjustmentCapability.test.ts` fails;
- neutralizing arm B lets wrong uploaded bytes receive a resource witness, so `agentReviewedSelectionMaskExecution.test.ts` fails.

If either substitution does not match exactly once, the mutation run is invalid and must stop; update the script and report why the guard's source shape changed. The browser inside/complement test is the third, behavioral layer, but it does not replace either deterministic arm.

## 12. Risks / known failure modes

1. **CR1 preview impedance.** A Document-only ghost cannot prove mask bytes. Shipping a decorative outline as the “exact preview” would violate the program. This is a start blocker, not a polish task.
2. **Partial three-step execution.** Resource allocation can fail after duplicate. Preflight minimizes it, but truthful partial History and ordinary Undo remain required.
3. **Resource aliasing.** Reusing the source texture or mask buffer makes edits/undo corrupt both layers. Digest and identity tests must prove independence.
4. **Selection drift.** The live selection can change between preview and stage 3. Every stage binds the digest; it must not rely only on `selection.active` or dimensions.
5. **Compositing mismatch.** Existing masks, clipping, blend, opacity, group isolation, or adjustment-layer targets can make duplicate compositing differ from the preview. Cut 1 refuses them.
6. **Inspection false confidence.** A complement average can hide a local leak. The e2e fixture needs sentinel pixels/regions around the boundary in addition to aggregate tolerance.
7. **Abort overclaim.** LiteRT work may continue after the caller aborts. Controller identity and all stale bindings must gate paint and acceptance.
8. **Cold-model UX.** The model is 16,371,837 bytes and backend speed is unmeasured. Raw ring must remain usable; copy follows measured tiers.
9. **Semantic overclaim.** Subject means all non-background classes, skin is an estimate, sky is a heuristic, and face is unavailable. Labels must stay honest.
10. **Boundary regression.** A convenient static import from Canvas can pull segmentation into eager/install-precache output. The source and emitted boundary checks are release gates.
11. **Provider drift by shared enum.** Adding duplicate or inverted selection to shared tool types can silently change provider payloads. CR7 keeps both local-only.
12. **Phone regression.** Reusing today's modal sheet would inert the canvas and make iterative circling impossible. Wait for CR1 rather than duplicating a second peek.
13. **Announcement spam.** Pointer moves, IoU changes, or debounce churn in live regions will make the feature unusable with a screen reader. Announce only transitions.
14. **Preset conflict.** Reimplementing CR2 value tables can disagree on signs or values. Consume CR2's exact exported result.
15. **Large-file collision.** `CanvasView.tsx`, `agentLocalPlanner.ts`, and workspace files are active integration surfaces. Land cuts serially and hand ownership off explicitly.
16. **Raw fallback semantics.** Accepting the raw ring is safe only as an ordinary selection followed by the same non-destructive reviewed composite; it never authorizes a destructive action.
17. **Threshold bias.** IoU can favor small masks; intersection/ring can favor large masks. Both thresholds, tie fallback, and displayed overlap keep the choice reviewable.
18. **Terminology drift.** Calling the output an “adjustment layer” creates a false compositor promise and future migration ambiguity. Tests and copy use “masked duplicate.”

## 13. Report

The implementation lane's final message must contain:

1. outcome per cut, including refusals retained;
2. exact files changed, grouped by Cut 1/2/3 ownership;
3. source deviations in the required blockquote form;
4. targeted commands and outcomes, plus the serial integration outcome separately;
5. proof of exactly three History/revision/checkpoint/witness units and resource-backed mask digest/undo/redo;
6. provider tool count and payload snapshot before/after SHA or byte comparison;
7. selected/complement inspection evidence and exact preview evidence;
8. segmentation latency table: device/browser/backend/cache/build/sample, cold phases, twenty-run warm p50/p95, selected tier, and owner-approved pre-warm policy;
9. bundle table with all five before/after numbers, per-root deltas, chunk membership, and install-precache proof;
10. mutation-script red/green/restore evidence for both arms;
11. phone, keyboard, screen-reader, focus, cancellation, and stale-result evidence;
12. remaining risks, blockers, and owner calls;
13. no claim that a unit/build gate proves browser, provider, hosted, or release behavior.

README row to return verbatim:

```md
| [`cr7-circle-it.md`](cr7-circle-it.md) | Circle It — reviewed regions become masked local adjustments |
```

PLAN paragraph template to return for orchestrator paste (replace every `<…>`):

```md
## Canvas Reply — cr7-circle-it <status/date>

Circle It now turns an explicitly reviewed live selection into a masked duplicate carrying a non-destructive `<adjustment/preset>` through exactly three native History, checkpoint, and witness units. Cut 1 consumes CR1's resource-aware shared preview slot and CR2's preset-born values; Cut 2 adds the optional local ring matcher inside the existing `segmentation-lazy` root; Cut 3 adds honest Subject/Background/Sky Estimate noun preflight while Face remains a refusal. Verification covered `<targeted gates>`, selected/complement visual evidence, provider byte parity, two-arm mutation proof, `<phone/AT evidence>`, and the serial integration gate `<result or exact environment blocker>`. Segmentation measured `<backend/device; cold; warm p50/p95>` and therefore ships with `<explicit-only/auto-after-debounce/pre-warm>` timing; bundle deltas were `<five-number summary>`.
```

## 14. Open questions for the owner

1. **ADR:** approve the provisional ADR in § 2 and its allocated number before implementation. Without it, the ADR 0004 spatial divert and live-selection fences remain authoritative and Cut 1 must not start.
2. **CR1 preview contract:** approve an amendment requiring CR1's shared slot to accept a transient, agent-agnostic ResourceManager mask plane (or name an already verified equivalent). If CR1 remains Document-only, CR7 is blocked rather than allowed to show an inexact ghost.
3. **Raw-ring fallback:** approve `Keep Ring Selection` as a shippable ordinary-selection fallback when the model is cold, slow, unavailable, or below threshold. This spec recommends yes because it remains human-drawn, explicitly accepted, and non-destructive.
4. **Pre-warm:** after seeing the § 3.8 measurements, choose explicit-only initialization (recommended default) or the narrow idle pre-warm policy in § 3.7. No implementation may infer this from “a beat.”
5. **Face language:** confirm that automatic Face remains a refusal and that `Skin Estimate` may appear only as an honestly labelled ring candidate. Shipping a control named Face requires a new model/candidate decision outside CR7.
