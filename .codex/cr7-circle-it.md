# cr7-circle-it — Circle It: reviewed regions become masked local adjustments

Circle It makes a plain-language local adjustment feel spatial without giving the agent a paintbrush: the person first draws or accepts an exact region, GIMPshop Web previews that same region in the shared Canvas Reply slot — which CR7 itself first teaches to carry transient mask bytes — and one explicit approval produces a masked duplicate with the requested non-destructive adjustment as three ordinary, independently undoable History steps. Cut 0 adds that lease-keyed transient resource plane to CanvasView as CR7's one additive seam; Cut 1 works with the Lasso, Wand, and shipped local Subject/Background selection flow; later cuts add an optional ring-to-local-mask assist and honest subject, background, and sky-estimate nouns, while face remains a refusal until the product has a real face candidate.

## Binding lane rules

These rules bind every implementation lane inheriting this spec.

1. **READ FIRST, in this order:** `AGENTS.md` (Directory layout, Session hygiene, Guardrails, copy conventions, and Verification), `PLAN.md` § Open work, `docs/agents/spec-authoring.md` in full, `.codex/north-star-canvas-reply.md` in full — **including § 11 "Orchestrator decisions after the spec review", which binds every lane and overrides this spec wherever they disagree** — this spec in full, then the merged CR1 and CR2 specs and implementations. Read `docs/adr/0004-agent-runs.md`, `docs/adr/0008-graduated-agent-authority.md`, `docs/adr/0018-agent-layer-mask-authoring.md`, `docs/adr/0027-local-planner-clause-synthesis.md`, `docs/adr/0032-stable-goal-independent-tool-declarations.md`, `docs/adr/0034-shipped-preset-plan-steps.md`, and `docs/adr/0066-centaur-turn-human-step.md` before changing authority-bearing code. The orchestrator must mint **ADR 0073** (§ 2) before implementation starts.
2. **Do not edit planning indexes.** Implementation lanes must not edit `PLAN.md`, `.codex/README.md`, this spec, the Canvas Reply north-star, or an ADR. Return the README row and PLAN paragraph from § 13 to the orchestrator.
3. **Ownership is absolute.** A cut may edit only the files assigned to it in § 8. One implementation lane owns each existing shared file at a time. If the required behavior cannot be built inside that list, stop and report the missing file; do not widen the diff by convenience.
4. **Spec-then-falsify.** Every source pointer below is a 2026-09-03 planning hypothesis. Re-read every pointer used by the implementation against its rebased tree before editing. If source disagrees, record the correction in the implementation report in this exact form:

   > **DEVIATION (implementation, 2026-09-03): assumed …; source now shows … at `file:line`; implemented/refused … instead.**

   Never weaken an authority fence to make a stale design pass.
5. **Rebase and merge order:** CR1 owns the shared non-modal Canvas Reply slot and phone peek; CR2 owns preset-born values.

   > **REVISION (review, 2026-09-03): CR1 stays Document-only by orchestrator decision 6 (`.codex/north-star-canvas-reply.md:272-275`). CR7 no longer waits for a CR1 amendment: it adds the lease-keyed transient resource (mask) plane to `CanvasView` as its own additive seam — Cut 0, § 3.0 — and then builds Cut 1 against it. The former "stop at the blocker" instruction is deleted.**

   CR7 takes its slot in the program train after cr6 and before cr5a and cr8 (`.codex/north-star-canvas-reply.md:295-305`). It therefore lands **after** the orchestrator's RENAME lane and calls the **new** e2e helper names (`prepareAndRunProviderGoal`, `runInstantLocalGoal`) — never `prepareAndRunAgentGoal`. Rebase Cut 0 after CR1, CR2, cr3a/cr3b, cr4 Half B, cr4 Half A, the RENAME lane, and cr6 have landed, with CR1 first and CR2 second when resolving semantic conflicts. Cut 0 lands as its own commit before any Cut 1 module; Cut 1 then lands before Cut 2, and Cut 2 before Cut 3. If CR2 changes the value/preset contract, adapt the compiler to its public contract rather than copying its tables.
6. **Keep the three commands literal and counted.** The approved sequence is duplicate active raster layer → add a pixel-backed mask from the reviewed selection → add the adjustment to that duplicate. Each is one native History command, revision, checkpoint, and witness. No compound command, history discount, silent cleanup, or ambient approval is allowed.
7. **Keep provider seats byte-identical.** Circle It is a keyless local-planner capability. Do not add a provider tool, provider schema field, browser-provider request, command-manifest entry, generic `duplicate` transport verb, or durable authority grant. Existing provider payload snapshots must remain byte-identical.
8. **Human region, human acceptance.** Pointer-up may stage a ring; it may not accept it. Local segmentation may propose an outline; it may not mutate the selection or document. A labelled button or equivalent explicit keyboard activation accepts the exact candidate. There is no speech input.
9. **Measure before promising latency.** Run the protocol in § 3.8 before using “a beat,” “instant,” or an automatic pre-warm policy in product copy. The raw ring is the immediate fallback; model inference is not presumed fast.
10. **Targeted work only until integration.** Run the single-file tests and static checks in § 10 while developing. The orchestrator alone runs the serial integration gate. Never run concurrent heavy suites beside sibling lanes.
11. **Bundle registration remains orchestrator-owned.** CR7 requests **no** new lazy root (`.codex/north-star-canvas-reply.md:285`). Cut 2 enters the already registered `segmentation-lazy` root through its existing exact-pinned host. It may update the segmentation boundary allowlist/test for its new source members, but no cut may edit `vite.config.ts`, `scripts/chunk-policy.ts`, `scripts/sw-build.ts`, `scripts/check-bundle-budget.ts`, or their root-registration tests.

    > **REVISION (review, 2026-09-03): Cut 1 creates a module under `src/ui/canvas/agent/`, where every existing member carries its own per-module manual-chunk row (`vite.config.ts:284-285`) and the surrounding AX5/AX30 comments record that a lane cannot pre-reserve a pin because the budget gate fails a dead pin (`vite.config.ts:287-300`). An unpinned dynamically-imported module there would form its own chunk off the eager `CanvasView` import — the exact failure those rows prevent. Per orchestrator decision 7 (`.codex/north-star-canvas-reply.md:276-279`), lanes from cr2 onward hand their new-module path list up in § 13 and the orchestrator writes the exact pins in one post-merge commit per wave. § 6 and § 13 now carry that hand-up list, including `{ chunk: 'agent-run', match: 'prefix', path: 'src/ui/canvas/agent/agentSelectionInspectionPair' }`.**

    If emitted output proves any further exact Vite membership pin is necessary, stop and hand that one-file request to the orchestrator.

## 1. Evidence

### 1.1 The program boundary is narrower than “AI masking”

The product moment in the Canvas Reply north-star is “a ring plus a word becomes a masked adjustment layer” (`.codex/north-star-canvas-reply.md:84`); §§ 1.4–1.5 preserve the visible moment while correcting the source-level noun and resource semantics. The north-star requires provider artifacts to remain byte-identical, each mutation to be a native undo/checkpoint/witness unit, all values to come from a human or a repository preset, a restore point before autonomy, no durable authority, human-drawn or human-accepted regions, no speech, explicit bundle accounting, narrow/count/revoke authority, and no ambient consent (`.codex/north-star-canvas-reply.md:109-147`). Its CR7 renegotiation row permits only a non-destructive adjustment class and names the literal duplicate → mask → adjustment composite as three undo units; it explicitly leaves the destructive mask cap in place (`.codex/north-star-canvas-reply.md:157`). The same document assigns CR7 after CR1 and CR2 and states all three CR7 cuts, parity, and latency measurement in one row (`.codex/north-star-canvas-reply.md:192`), defines phone, assistive-technology, byte, parity, and e2e obligations (`.codex/north-star-canvas-reply.md:196-219`), and requires a mutation proof plus targeted-before-serial verification (`.codex/north-star-canvas-reply.md:220-230`). Its § 11 orchestrator decisions (`.codex/north-star-canvas-reply.md:244-315`) bind every lane and override this spec where they disagree. Those are acceptance constraints, not suggestions.

> **REVISION (review, 2026-09-03): all six north-star citations in this paragraph were re-read against the reconciled document on `main`. Four pointed into unrelated ranges (the renegotiation row, the lane-map row, § 7 and § 8) and one was off by a line; they are repointed above, and the § 11 decisions — which did not exist when this spec was drafted — are now cited as binding.**

ADR 0004 admits only closed, typed, bounded mutation surfaces, requires proof after each mutation, and diverts spatial ambiguity rather than inventing geometry (`docs/adr/0004-agent-runs.md:67-80`, `docs/adr/0004-agent-runs.md:87-107`, `docs/adr/0004-agent-runs.md:145-190`). ADR 0018 already permits adding a mask from an existing selection as a reversible operation, but it grants no pixel-targeting authority (`docs/adr/0018-agent-layer-mask-authoring.md:7-15`). ADR 0008's destructive authority remains limited to its approved Regional Blur path and its coverage cap (`docs/adr/0008-graduated-agent-authority.md:63-75`). ADR 0032 separates declaring a capability from admitting a command and freezes provider negotiation (`docs/adr/0032-stable-goal-independent-tool-declarations.md:20-48`, `docs/adr/0032-stable-goal-independent-tool-declarations.md:62-73`, `docs/adr/0032-stable-goal-independent-tool-declarations.md:90-98`). ADR 0066 requires every widening to be narrow, counted, and revocable (`docs/adr/0066-centaur-turn-human-step.md:74-110`, `docs/adr/0066-centaur-turn-human-step.md:145-174`).

### 1.2 The existing “composite” is not the requested composite

The local planner's current visual-treatment composite selects a color range, adds that selection as a mask, clears the selection, and adds a document vignette (`src/lib/automation/agent/local/agentLocalPlannerLexicon.ts:470-503`). Its tests pin that recipe id and order (`src/lib/automation/agent/local/agentLocalPlannerLexicon.test.ts:164-180`, `src/lib/automation/agent/local/agentLocalPlannerLexicon.test.ts:192-195`, `src/lib/automation/agent/local/agentLocalPlannerLexicon.test.ts:286-301`). There is no duplicate action in the local planner's tool union (`src/lib/automation/agent/local/agentLocalPlannerLexicon.ts:67-70`) or composite-step shape (`src/lib/automation/agent/local/agentLocalPlannerLexicon.ts:92-117`). The shared layer-stack grammar likewise exposes rename, the lock/colour-label/clipping/mask-enabled/adjustment-scope properties, move, group, ungroup, add-group, apply-style-preset, add-layer, and add-adjustment-layer—but no duplicate (`src/lib/automation/agent/layer/agentLayerStack.ts:14-18`, `src/lib/automation/agent/layer/agentLayerStack.ts:57-75`).

> **REVISION (review, 2026-09-03): the earlier enumeration named `reorder` and `remove`; `AGENT_LAYER_STACK_ACTIONS_V1` contains neither (`src/lib/automation/agent/layer/agentLayerStack.ts:14-18`). The load-bearing half — no `duplicate` verb — is confirmed at the same lines and at the parser, `:57-75`.**

> **DEVIATION (planning, 2026-09-03): the north-star and raw synthesis assumed the shipped isolate-and-adjust-background composite already chains duplicate → mask → adjustment; source shows select-color-range → add-mask-from-selection → clear-selection → document-vignette at `src/lib/automation/agent/local/agentLocalPlannerLexicon.ts:470-503`. This spec designs a new keyless-only, typed three-stage local composite and does not reuse or rename the existing recipe.**

The local planner accepts editor status and a goal (`src/lib/automation/agent/local/agentLocalPlanner.ts:242-258`), builds a baseline document inspection (`src/lib/automation/agent/local/agentLocalPlanner.ts:741-754`), synthesizes plan specs (`src/lib/automation/agent/local/agentLocalPlanner.ts:793-824`), and then plans them (`src/lib/automation/agent/local/agentLocalPlanner.ts:879-939`). Its adjustment builder already refuses a missing numeric value instead of guessing (`src/lib/automation/agent/local/agentLocalPlannerLexicon.ts:748-790`). ADR 0027 makes that human-value rule binding (`docs/adr/0027-local-planner-clause-synthesis.md:20-116`); ADR 0034 permits only shipped, compile-locked presets (`docs/adr/0034-shipped-preset-plan-steps.md:20-105`). Therefore CR7 accepts either a value-bearing clause or CR2's preset-born value contract and no third source.

### 1.3 The current policy deliberately rejects the requested case

The two gates that actually divert the `add_adjustment` call Cut 1 must unblock live inside `classifyAddAdjustmentCall` (`src/lib/automation/agent/agentExecutionPolicy.ts:1513-1536`): `goalRequiresLocalRegionReview(options)` at `:1515`, and `goalRequestsVisualTreatmentReview(...)` at `:1520` and again at `:1528`. `goalRequiresLocalRegionReview` (`:361`) delegates to the local spatial preflight (`:357-358` → `src/lib/automation/spatial/localSpatialGoalPreflight.ts:349`). The deny-only spatial qualifier `goalHasSpatialTreatmentQualifier` (`:391-399`) — which treats subjects, backgrounds, selections, faces, objects, areas, corners, edges, and “only” as reasons for Local Region Review — reaches the adjustment path only through `visualTreatmentRequiresLocalRegionReview` (`:401-404`), whose consumers are the effect, layer-style and preset classifiers (`:1433`, `:1597`, `:1634`), not this one.

> **REVISION (review, 2026-09-03): the first draft cited `:385-404` as the gate for Cut 1's call path and told the implementation to condition "the spatial-divert and `goalExplicitlyAllowsAdjustment` branches". Source shows `classifyAddAdjustmentCall` diverts at `:1515` and `:1520`/`:1528`, and that `goalExplicitlyAllowsAdjustment` (`:825-836`) is unreachable once the CR7 plan proves the step — `:1527` reads `if (!planProvesAdjustment && !goalExplicitlyAllowsAdjustment(...))`. Cut 1 therefore conditions `:1515` and `:1520`/`:1528` only, and `src/lib/automation/spatial/localSpatialGoalPreflight.ts` stays untouched by every cut. A lane that finds the bypass cannot be expressed at those two sites must stop and report rather than widen into the preflight module.**

`goalExplicitlyAllowsAdjustment` still refuses every live selection because an ordinary effect has no immutable selection scope (`src/lib/automation/agent/agentExecutionPolicy.ts:825-836`); it is retained unchanged as the refusal that governs unplanned goals. The effect gate independently refuses an active selection (`src/lib/automation/agent/agentExecutionPolicy.ts:1110-1119`). Layer-mask proposals are diverted before normal plan-proof admission (`src/lib/automation/agent/agentExecutionPolicy.ts:1485-1502`). Existing policy tests intentionally pin regional mutation refusals (`src/lib/automation/agent/agentExecutionPolicy.test.ts:122-195`, `src/lib/automation/agent/agentExecutionPolicy.test.ts:971-1006`).

The **real** live-selection block on a plan-proved step is the exact adjustment executor's own fence, repeated after acquisition, so changing only the parser or the policy would still be unsafe: `if (before.selection !== null) return { ok: false, code: 'selection-active' };` at `src/lib/automation/agent/layer/agentAdjustmentExecution.ts:192`, inside the `build` callback of `executeExactAgentDocumentCommand` (`:177-205`) and declared in its `rejectionCodes` at `:185`. Its test covers both document and layer targets (`src/lib/automation/agent/layer/agentAdjustmentExecution.test.ts:65-78`). Circle It must therefore add one opaque reviewed-region proof that is required at policy admission **and** at the new local stage-3 acquired fence. The generic executor and its no-proof refusal stay byte- and behavior-unchanged.

### 1.4 A metadata mask is not a rendered mask

The current agent layer-mask executor passes no resource hooks and updates only document metadata (`src/lib/automation/agent/layer/agentLayerMaskExecution.ts:19-35`). The exact store command takes the resource-backed commit path only when both resource hooks exist (`src/lib/automation/agent/execution/agentExactStoreCommand.ts:270-310`). The manual store path demonstrates the missing semantics: capture the live selection, create and upload the mask resource, and supply exact undo/redo resource hooks (`src/state/editorStore.ts:5173-5249`). The compositor treats a missing mask resource as no usable mask (`src/engine/Compositor.ts:2090-2099`, `src/engine/Compositor.ts:2640-2650`). Existing agent tests and browser coverage establish metadata presence, not mask pixels (`src/lib/automation/agent/layer/agentLayerMaskExecution.test.ts`, `tests/e2e/agent-run.browser.spec.ts:5596-5602`).

> **DEVIATION (planning, 2026-09-03): the raw material treated `gimpshop.manage_layer_mask add-mask-from-selection` as sufficient to render the selection; source shows its agent executor is metadata-only at `src/lib/automation/agent/layer/agentLayerMaskExecution.ts:19-35`, while the compositor needs a ResourceManager mask. This spec requires a reviewed-selection executor with create/upload/readback plus undo/redo resource hooks; a metadata-only green test is a release failure.**

The manual duplicate path also does more than clone JSON: it performs byte admission, duplicates selected resources, and cleans them up on undo (`src/state/editorStore.ts:3338-3413`).

> **REVISION (review, 2026-09-03): the first draft said the reusable clone helper "can clone one selected root without descendants when configured that way." `cloneLayerForest(document, rootIds, renamedLayerId?, requestedName?)` has no such option: it unconditionally calls `expandedLayerTreeIds(document, rootIds)` (`src/state/layerStateHelpers.ts:146-160`), which adds every descendant of every root (`:404-414`). The root-set-versus-forest choice lives one level up, in `duplicateActiveLayer`'s `includeSelection` argument feeding `operationLayerIdsForRequestedLayer` (`src/state/editorStore.ts:3347-3358`).**

CR7 needs an equivalent exact, resource-aware **active-layer-only** duplicate; it must not duplicate a selected forest by accident. Its executor therefore passes a single-raster root set (`[activeLayer.id]`, never the selected-layer set) and asserts that the returned clone count is exactly 1 before any mutation; a clone count above 1 is a refusal, not a trim. The resource primitive is the shipped `LayerResourceBridge.duplicateLayer(sourceId, target)` (`src/state/editorStore.ts`, `LayerResourceBridge`), not a hand-rolled texture copy.

### 1.5 The result is a masked raster effect copy, not an adjustment layer

Adding an adjustment to a raster target appends a non-destructive effect to that layer (`src/lib/automation/agent/layer/agentAdjustmentExecution.ts:130-150`). A true adjustment layer is rendered through its own compositor branch (`src/engine/Compositor.ts:2560-2598`), whereas raster-family layer masks are sampled in the texture-layer branch (`src/engine/Compositor.ts:2640-2650`). The mandated sequence therefore produces a duplicated raster layer carrying both a pixel-backed mask and a non-destructive effect. It does not produce an adjustment-layer node with its own mask.

> **DEVIATION (planning, 2026-09-03): the north-star shorthand calls the result a “masked adjustment layer”; source shows `add_adjustment` on a raster appends an effect and the true adjustment-layer compositor branch does not consume a layer mask. This spec uses the literal three operations but names the result “masked duplicate with a non-destructive adjustment.” A true masked adjustment layer is a separate compositor/ADR project, not a CR7 shortcut.**

### 1.6 Selection, inspection, and preview seams already exist—but the inverse twin does not

Lasso interaction already owns pointer start, move, and finish (`src/ui/canvas/hooks/useCanvasInteraction.ts:4534-4555`, `src/ui/canvas/hooks/useCanvasInteraction.ts:4969-4983`, `src/ui/canvas/hooks/useCanvasInteraction.ts:5251-5261`). Wand is also a direct pointer-driven selection (`src/ui/canvas/hooks/useCanvasInteraction.ts:3001-3211`, `src/ui/canvas/hooks/useCanvasInteraction.ts:4300-4304`). Selection algebra implements intersection as pointwise minimum and has a separate feather operation (`src/model/Selection.ts:168-200`, `src/model/Selection.ts:395-410`). Canvas can already render a transient selection preview (`src/ui/canvas/CanvasActionsContext.tsx:327`, `src/ui/canvas/CanvasView.tsx:6205-6208`).

The Canvas inspector supports a selection-clipped read-only sample (`src/ui/canvas/CanvasView.tsx:4337-4415`), and the provider schema already names the ordinary `selection` scope (`src/lib/automation/agent/agentToolSurface.ts:112-115`). There is no inverted-selection scope. CR7 must derive the selected and complement samples locally from one bounded read, behind a UI-neutral helper, without adding a provider field or a second provider call. Existing local inspection coverage lives at `git show 78a583dfa:src/lib/automation/agent/local/agentLocalToolExecution.test.ts` (lines 385-460); browser receipt coverage lives at `tests/e2e/agent-run.browser.spec.ts:2094-2168`.

CR1 supplies the shared ghost slot, and it is **Document-only**: `TransientDocumentPreviewRequest` / `TransientDocumentPreview` carry `sourceDocument` and `previewDocument` and nothing else, and `createTransientDocumentPreview` is pure and imports no store (`.codex/cr1-canvas-reply.md:158-214`). The present narrow workspace is still a modal, full-height sheet with backdrop and focus behavior (`src/ui/layout/AppShell.tsx:441-452`, `src/ui/layout/AppShell.tsx:734-776`, `src/ui/automation/agentRun/workspace/AgentWorkspaceShell.tsx:511-524`, `src/ui/automation/agentRun/workspace/AgentWorkspaceShell.tsx:740-766`) until CR1's non-modal peek lands. Existing e2e pins that behavior (`tests/e2e/agent-run.browser.spec.ts:577-860`).

A Document-only clone cannot honestly show a pixel-masked ghost: the compositor resolves mask bytes only through the ResourceManager (`this.resources.getMask(layer.id)` at `src/engine/Compositor.ts:2649`, and `readMaskPixelsSrgb` returns null without a mask texture at `src/engine/Compositor.ts:2090-2099`). A preview Document carrying a freshly invented `hasMask: true` duplicate renders with **no** mask, i.e. the adjustment over the whole duplicate — the opposite of the reviewed region. The duplicate's own raster is missing for the same reason: its new layer id has no texture in the ResourceManager.

> **DEVIATION (planning, 2026-09-03): the north-star described CR1's slot as sufficient for CR7; the compositor cannot render a newly invented mask, or a newly invented layer's raster, from Document metadata alone.**

> **REVISION (review, 2026-09-03): the first draft turned that deviation into a cross-lane blocker — "the orchestrator must amend CR1 before CR7 implementation." Orchestrator decision 6 settles it the other way (`.codex/north-star-canvas-reply.md:272-275`): CR1 stays Document-only and is not amended post hoc; **CR7 itself adds the lease-keyed transient resource plane to `CanvasView` as its own additive seam** when its slot in the canvas sequence arrives, then builds Cut 1 against it. That seam is now specified as Cut 0 in § 3.0, with ownership in § 8, bytes in § 6, and tests in § 10.1. CR7 is no longer blocked on a sibling, and the § 12 risk and § 14 question that recorded the blocker are rewritten accordingly.**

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

The parity table accepts only `agent-run`, `reviewed-local`, and `manual-only` (`src/lib/automation/agent/agentCommandParityDecisions.ts:74-76`, whose `satisfies` clause pins the union to the capability catalog). Subject and background are currently `manual-only` (`src/lib/automation/agent/agentCommandParityDecisions.ts:705-718`); sky is also manual-only on the adjacent row. The requested phrase “reviewed-candidate” is not a valid tier.

> **DEVIATION (planning, 2026-09-03; source corrected in review, 2026-09-03): the north-star's cr7 lane-map row asks for a `reviewed-candidate` parity tier (`.codex/north-star-canvas-reply.md:192`); source defines no such tier. Subject and background move to the existing `reviewed-local` tier for this human-accepted, adjustment-only path. Sky remains `manual-only`; no reachability row or provider tool is added.**

> **REVISION (review, 2026-09-03): the deviation above previously attributed “reviewed-candidate” to the lane brief; the phrase does not occur there. It comes from the binding program document, so the orchestrator — not a lane brief — is what the correction is addressed to.**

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
| Every mutation is native undo + checkpoint + witness | Duplicate, mask, and adjustment are exactly three separate exact-store executions. Each consumes a fresh stage capability only after its predecessor's revision/checkpoint/resource witness. The checkpoint is **not** a by-product of `executeExactAgentDocumentCommand`; the coordinator captures one per stage itself (§ 3.2, `src/lib/automation/agent/run/agentMutationCheckpoint.ts:119`). |
| Values are human or repository-born | A numeric/sign-bearing clause comes from the goal; a preset-born clause comes only through CR2's compile-locked public contract. Missing or ambiguous values refuse before preview. |
| A restore point before autonomy | North-star constraint 4 governs postures that let an edit land **unreviewed**. Circle It lets nothing land unreviewed — the person approves an exact preview before stage 1 — so CR7 mints **no** AX21 restore point, calls nothing in `agentRunRestorePointMint.ts`, and never reaches its five-slot refusal or the fall-back-to-Approve rule. If the surrounding run has already minted one, CR7 neither consumes nor re-mints it. Preview is transient and does not enter History. |
| No durable authority | Reviewed-region capabilities live in module-private `WeakMap`s, are non-serializable, one-use, exact-binding, and die on consumption, rejection, cancellation, source switch, revision/generation change, run end, or reload. |
| Human draws or accepts the region | Lasso/Wand are direct human gestures; local candidates require an explicit labelled acceptance. “Apply to Selection” binds and approves the exact selection digest again before mutation. |
| No speech | No `SpeechRecognition`, microphone permission, waveform, voice shortcut, or spoken transcript. “Say” in the raw proposal is intentionally dropped. |
| Bundle discipline | Cut 0's seam is necessarily eager (CanvasView consumes it) and is governed by north-star § 4.9's measured rule: fences green, boot shape guard and precache root set unchanged, eager delta measured, stated, and capped by bundle-audit § 5's 2 kB escalation threshold. Cut 1 stays in the existing agent-lazy graph; Cut 2 stays in `segmentation-lazy`; Cut 3 adds only compiler/copy code. Each cut measures and reports before/after bytes. |
| Narrow / count / revoke | The new exception is selection-scoped adjustment only; it counts three mutations with no discount; capabilities revoke at every binding change and after every stage. |
| No ambient consent | A live selection or typed noun is not consent. The exact preview plus labelled apply action is the consent boundary. Pointer-up only stages. |

> **REVISION (review, 2026-09-03): two rows above asserted protections the design did not deliver. The checkpoint row claimed three checkpoints with no mechanism — `executeExactAgentDocumentCommand` mints a commit witness and imports no checkpoint module (`src/lib/automation/agent/execution/agentExactStoreCommand.ts:284-300`), and the only agent-side capture takes exactly one per local tool execution, keyed to one `actionDigest` and one `expectedCommand` (`git show 78a583dfa:src/lib/automation/agent/local/agentLocalToolExecution.ts` (lines 687-706)). § 3.2 now names the per-stage capture. The restore-point row claimed a mint that no § 8 file could implement and no § 10 criterion covered; it is rewritten to state the truth — CR7 is outside constraint 4 because nothing lands unreviewed.**

### 2.2 North-star § 5 renegotiation rows

The CR7 row applies directly: the exception is only for a non-destructive adjustment on an exact, reviewed selection; the implementation produces duplicate → mask → adjustment; History count is three; destructive fill and the ADR 0008 cap remain unchanged (`.codex/north-star-canvas-reply.md:157`). CR1's shared slot and CR2's preset-born values are dependencies, not permissions to edit sibling-owned code.

**The ADR number is assigned, not chosen.** The north-star's ADR schedule gives CR7 **ADR 0073** (`.codex/north-star-canvas-reply.md:172`); 0069–0072 belong to cr3, cr4, cr5 and cr6, none of which has minted its file yet, so `docs/adr/` still stopping at `0068-deliberate-largeness.md` is not evidence that 0070 is free.

> **REVISION (review, 2026-09-03): the first draft told the orchestrator to "allocate the next free ADR at 0070 or later … after checking the ADR index," citing `.codex/north-star-canvas-reply.md:152-155` — which are § 5 renegotiation rows, not a schedule. Following that literally would have collided with cr4, cr5 or cr6. The number is fixed at 0073 here and in the ADR draft heading, the `<NNNN>` placeholder is deleted, and § 14 Q1 is corrected.**

> **REVISION (review, 2026-09-03): the north-star's schedule row (`:172`) and § 5 row 5 (`:157`) both describe CR7's ADR as narrowing "ADR 0004 §spatial / 0008". This spec narrows only ADR 0004 §spatial and ADR 0018 and leaves ADR 0008 byte-unchanged, because 0008's ≤50% rule is scoped to the `ApprovedMaskAuthority` / Regional Blur envelope (`docs/adr/0008-graduated-agent-authority.md:70-75`, cap constant `src/lib/automation/spatial/spatialMaskStore.ts:20`), a capability CR7 never mints. Orchestrator decision 9 has already ruled for this reading — "0073 (cr7 — it narrows ADR 0004 §spatial and **0018**, leaves 0008's cap intact; § 5 row 5 is corrected accordingly)" (`.codex/north-star-canvas-reply.md:290-292`) — so the ADR-draft header below is the binding scope statement and the older § 5 row 5 wording is superseded, not contradicted. § 3.4's permission for a ring-only Skin Estimate candidate above 50% rests on that same scoping.**

This is not an ADR 0066 centaur window. The human region is complete before the first agent mutation, so the three-stage sequence remains ordinary counted automation. Treating the initial Lasso/Wand action as a discounted “human edit inside a run” would be both unnecessary and lossy.

### ADR draft

The orchestrator must mint the following text as **ADR 0073**, the number the north-star schedule assigns to cr7 (`.codex/north-star-canvas-reply.md:172`). Do not re-derive the number from the ADR index.

> # ADR 0073: Reviewed Region Capability for Keyless Selection-Scoped Adjustments
>
> **Status:** Provisional until owner approval.  
> **Amends narrowly:** ADR 0004 §spatial and ADR 0018.  
> **Clarifies without widening:** ADR 0008 — its ≤50% coverage cap is scoped to `ApprovedMaskAuthority`'s Regional Blur envelope (`docs/adr/0008-graduated-agent-authority.md:70-75`), which this ADR never mints, so a reviewed non-destructive selection above 50% is outside that cap rather than an exception to it.  
> **Does not amend:** ADR 0008's destructive envelope, ADR 0032, or ADR 0066.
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
> **Count.** Execution contains exactly three native mutation units: (1) duplicate the active raster and its resources, (2) add and upload a mask whose readback digest equals the approved selection, and (3) append the approved adjustment to that duplicate. Each unit consumes its stage token before awaiting work and must produce a revision change, History entry, its **own** mutation checkpoint whose revert range covers that stage alone, a command witness, and any required resource witness before the next stage capability is minted. The sequence has History cost three, checkpoint cost three, and no compound-command discount.
>
> **Revoke.** Reject, Cancel, run end, source change, document replacement, revision change, canvas-generation change, active-layer change, selection digest change, adjustment change, preview replacement, transient-resource-lease loss, stage failure, capability consumption, or reload revokes the current capability. A stale result may be displayed only as stale; it cannot be accepted or executed. Later stages are never pre-minted.
>
> **Failure.** All knowable preconditions are checked before stage 1. If a later resource or witness check fails, execution stops. Already committed stages remain truthful, individually undoable History entries; the product must not claim atomic rollback or silently erase them.
>
> **Destructive boundary.** This amendment does not widen `ApprovedMaskAuthority`, its ≤50% destructive coverage cap, Regional Blur, fill, erase, remove-background, or any destructive command. It does not add speech, provider capability, durable approval, or general layer duplication.
>
> **Local candidates.** Segmentation can only propose an ordinary selection. Pointer-up stages; a labelled action accepts. Abort detaches a caller but does not prove inference stopped, so stale document/revision/generation/source bindings must be rechecked before presentation and acceptance.
>
> **Transient resources are presentation, not authority.** The exact preview is rendered by a lease-keyed transient resource plane on the canvas: GPU-side duplicate and mask entries that exist only for the life of one preview lease, are never written to the Document, ResourceManager-of-record, History, a receipt, a checkpoint, or any durable store, and are released when the lease clears. Holding a lease authorises nothing; approval is the labelled action, and every stage re-checks its own bindings.
>
> **Compatibility and rollback.** With no valid reviewed-region capability, ADR 0004's spatial diversion and the existing live-selection refusals remain unchanged. Removing the local compiler branch, capability registry, transient resource plane, and preview controls restores prior behavior without migrating documents because the final document uses existing raster layer, mask, effect, History, and checkpoint structures.

## 3. The decision

### 3.0 Cut 0 — the lease-keyed transient resource plane (CR7's one additive CanvasView seam)

> **REVISION (review, 2026-09-03): new section. Orchestrator decision 6 (`.codex/north-star-canvas-reply.md:272-275`) makes this seam CR7's own work rather than a CR1 amendment. It lands as its own commit, at CR7's slot in the canvas sequence (after cr6), before any Cut 1 module.**

CR1's lease is Document-only. Cut 0 adds the missing half — the **resources** a speculative Document needs — as one additive seam beside it, agent-agnostic and keyed to the very lease CR1 already mints.

**Shape.** Create `src/lib/shell/transientResourcePlane.ts`, a UI-neutral pure module beside CR1's `src/lib/shell/transientDocumentPreview.ts`. It contains no store import, no agent import, and no WebGL call. It describes what a preview needs and validates it:

```ts
export type TransientLayerResourceRequestV1 =
  | Readonly<{ kind: 'duplicate-raster'; layerId: string; sourceLayerId: string }>
  | Readonly<{ kind: 'mask'; layerId: string; width: number; height: number; data: Float32Array }>;

export interface TransientResourcePlaneRequestV1 {
  readonly ownerToken: string;
  readonly leaseToken: string;
  readonly resources: readonly TransientLayerResourceRequestV1[];
}

export type TransientResourcePlaneResultV1 =
  | Readonly<{ code: 'installed'; installedLayerIds: readonly string[] }>
  | Readonly<{ code: 'released' | 'stale' | 'unavailable' | 'rejected' }>;

export function planTransientResources(
  previewDocument: Document,
  sourceDocument: Document,
  request: TransientResourcePlaneRequestV1,
): readonly TransientLayerResourceRequestV1[] | null;
```

`planTransientResources` returns null — and the action returns `rejected` — unless every one of these holds: each `duplicate-raster` `layerId` exists in `previewDocument` and **not** in `sourceDocument`; each `sourceLayerId` exists in `sourceDocument` and is a raster; each `mask` `layerId` exists in `previewDocument` with `hasMask` and `maskEnabled` true; each mask's `width`/`height` equal that layer's source-grid dimensions; `data.length === width * height`; every `layerId` appears at most once per kind; and the resource list is non-empty. Uniform white/black masks are not expressible — a mask request must carry bytes.

**Action.** `CanvasActionsContext.tsx` gains one agent-agnostic action:

```ts
previewTransientResources: (
  request: TransientResourcePlaneRequestV1 | Readonly<{ kind: 'release'; ownerToken: string; leaseToken: string }>,
) => TransientResourcePlaneResultV1;
```

It is callable **only between** a successful `previewTransientDocument({kind:'show'})` and the matching clear: it takes the exact `leaseToken` CR1 returned, and returns `stale` when that lease is not the currently installed one — the same owner-plus-lease rule CR1 uses for StrictMode churn (`.codex/cr1-canvas-reply.md:226`). It returns `unavailable` with no partial install when `resourceBridge` is absent or changes identity mid-install.

**CanvasView implementation.** One ref, `transientResourcePlaneRef`, declared immediately after CR1's `transientDocumentPreviewRef`. Install order is: resolve `useEditorStore.getState().resourceBridge` once and hold its identity; for each `duplicate-raster`, call `duplicateLayer(sourceLayerId, previewLayer)`; for each `mask`, call `createMask(previewLayer, 0)` then `uploadMask(layerId, width, height, data)` (`LayerResourceBridge` in `src/state/editorStore.ts`; the same primitives `addLayerMask` uses at `src/state/editorStore.ts:5173-5249`). Re-check bridge identity after every call and fail closed. Release is the exact inverse in reverse order — `deleteMask(layerId)` then `disposeLayer(layerId)` for every id the plane installed, and only those ids — followed by a dirty mark. Release runs on: an explicit `release` request with a matching owner and lease; CR1's `onCleared` for that lease, for **every** clear reason; document object/ID/revision drift; canvas generation change; bridge identity change; renderer loss; and unmount. A release that finds a bridge it did not install against still drops its id list and marks dirty rather than deleting a stranger's resource.

Three properties are non-negotiable and are what the § 11 mutation arms and § 10.1 criteria check:

1. **Never the store.** No `set`, no `executeCommand`, no `setDocumentFromCommand`, no History entry, no checkpoint, no receipt. The plane touches only the `LayerResourceBridge` and its own ref.
2. **Never a committed id.** Every id the plane installs must be absent from the committed document. The predicate is named `transientLayerIdIsUncommitted` and carries the `// CR7_MUTATION_GUARD_TRANSIENT_LAYER_ID` marker § 11 arm C mutates. Installing over a committed layer's texture or mask is the failure this rule exists to prevent, and it is refused before the first bridge call, not detected after.
3. **Never outlives its lease.** Exactly one plane may exist, and only while its lease is the installed one. A second install without an intervening release is `stale`.

**Static-import boundary.** `src/lib/shell/transientResourcePlane.ts` is eager because CanvasView consumes it, exactly like CR1's neutral module (`.codex/cr1-canvas-reply.md:506`). It imports nothing from `src/lib/automation/agent/**`, `src/automationRuntime/**`, or Agent Run UI, and its name contains no “agent,” “circle,” or “mask-authority.” Cut 1 feeds it through the Canvas action only.

**Why not the alternatives.** A Document-only ghost renders the adjustment over the whole duplicate (§ 1.6) and is not an exact preview. `previewSelectionOverlay` (`src/ui/canvas/CanvasView.tsx:6205-6208`) draws a selection marquee, not a masked composite, so it cannot show what the adjustment does inside the region. Executing to obtain the frame is forbidden by ADR 0004 and by CR1's own no-ADR determination (`.codex/cr1-canvas-reply.md:152`).

### 3.1 Shared invariants across all cuts

Circle It is a **local reviewed-region compiler**, not a new universal command. The ordinary policy remains deny-only. The narrow path begins only when all of these facts are true:

1. source is the keyless local planner — precondition 1 is literally `runSource === 'local-planner'`, read from the **live** run source (`runSourceLive`, typed `AgentRunSourceV1`, at `src/ui/automation/agentRun/AgentRunWorkspace.tsx:712-714`), never from the build default, which is `'gemini'` wherever the dev companion is compiled in;
2. exactly one document is current and its revision/canvas generation are known;
3. one active, visible, unlocked, root raster layer is selected, with normal blend, opacity 1, no clipping relationship, and no existing layer mask;
4. one live selection has non-zero, non-full coverage and can be captured as exact alpha8 plus digest;
5. the goal contains one supported non-destructive adjustment with either an explicit numeric/sign-bearing value or a CR2 preset-born value;
6. there is no second spatial noun, conflicting value, destructive verb, provider run, batch/fan-out, group, adjustment-layer target, or ambiguous layer target;
7. CR1's Document lease is admitted **and** Cut 0's resource plane installs the duplicate raster and the exact mask bytes against that same lease, so the canvas shows the real would-be duplicate/mask/effect;
8. the person explicitly approves that exact preview.

> **REVISION (review, 2026-09-03): precondition 1 previously said only "source is the keyless local planner," and the plan object's `source: 'local-planner'` literal was the only expression of it — a self-declaration, not a read. The north-star's most explicitly recorded trap is that the companion default is `'gemini'`, so a keyless fork must key on the live `runSource` (`.codex/north-star-canvas-reply.md:71-74`). § 3.2 now states how that value reaches the policy, and § 10.1 pins it. Precondition 7 previously deferred the whole preview to CR1; it now names CR1's Document lease and Cut 0's resource plane as the two halves.**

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

Proposed Cut 1 modules (the `src/lib` entries are UI-neutral; the final two are Canvas/workspace presentation seams only; Cut 0's `src/lib/shell/transientResourcePlane.ts` and its Canvas action have already landed per § 3.0):

- `src/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan.ts` — parse/build the inert plan, with no executor import.
- `src/lib/automation/agent/local/agentReviewedRegionAdjustmentCapability.ts` — module-private `WeakMap`, exact binding checks, one-use stage transitions, and revocation.
- `src/lib/automation/agent/local/agentSelectionScopedAdjustmentExecution.ts` — preflight plus the three-stage coordinator; it cannot dispatch any unlisted operation.
- `src/lib/automation/agent/layer/agentLayerDuplicateExecution.ts` — resource-aware active-layer-only duplicate and exact inverse.
- `src/lib/automation/agent/layer/agentReviewedSelectionMaskExecution.ts` — create/upload/readback the exact approved mask and supply resource undo/redo.
- `src/ui/canvas/agent/agentSelectionInspectionPair.ts` — one bounded read split into selected/complement samples; UI-local, provider-free, and byte-ephemeral. It needs an orchestrator-written chunk pin (§ 6, § 13).
- `src/ui/automation/agentRun/workspace/CircleItReviewStrip.tsx` and `circleItReviewCopy.ts` — CR1-slot consumer and copy only; it does not own the slot.

**Where the keyless fence lives.** `agentExecutionPolicy.ts` takes no run-source input today — the identifier `runSource` does not occur in the file, and its only `source` identifiers are colour-range and selection-source strings. Cut 1 therefore widens `AgentExecutionPolicyOptions` with one optional `readonly runSource?: AgentRunSourceV1` field, threaded from the same live `runSourceLive` state the workspace already holds (`AgentRunWorkspace.tsx:712-714`). Both new conditional branches require `options.runSource === 'local-planner'` **and** the WeakSet-minted plan; absent or any other value refuses exactly as today. The WeakSet marker alone is never the fence: it is routing provenance, it happens to be keyless-only, and a future provider path could otherwise inherit the bypass by accident. § 10.1 criterion 11 pins a `runSource: 'gemini'` call carrying an otherwise-valid minted plan and requires the unchanged divert.

**Which gates change.** The two conditioned sites are inside `classifyAddAdjustmentCall`: `goalRequiresLocalRegionReview(options)` at `agentExecutionPolicy.ts:1515`, and `goalRequestsVisualTreatmentReview(...)` at `:1520` and `:1528`. Each grows the same two-part guard and nothing else. `goalExplicitlyAllowsAdjustment` (`:825-836`) is **not** edited — `:1527` only consults it when `planProvesAdjustment` is false, so it is unreachable on a plan-proved CR7 step and its blanket live-selection refusal stays intact for every unplanned goal. `visualTreatmentRequiresLocalRegionReview` (`:401-404`) and its effect/layer-style/preset consumers (`:1433`, `:1597`, `:1634`) are untouched, and `src/lib/automation/spatial/localSpatialGoalPreflight.ts` is untouched by every cut. If the bypass cannot be expressed at `:1515` and `:1520`/`:1528` alone, stop and report; do not widen into the preflight module.

> **REVISION (review, 2026-09-03): the previous paragraph told the lane to condition "the spatial-divert and `goalExplicitlyAllowsAdjustment` branches," which are the wrong two sites for this call path (§ 1.3), and it expressed the keyless fork only as a plan-object literal. Both are replaced above.**

The policy change is conditional, not a deletion. The direct `manage_effect` live-selection branch loses its unconditional expression only so a qualifying add-style effect clause can be canonicalized by the compiler into this `add_adjustment` plan; it never admits the generic effect call itself. A standalone `manage_effect`, generic effect toggle, provider proposal, or effect without the minted local plan still refuses. The generic `executeAgentAddAdjustmentV1` acquired fence remains unchanged — including its `if (before.selection !== null)` refusal at `src/lib/automation/agent/layer/agentAdjustmentExecution.ts:192` — and stage 3 uses the new keyless local coordinator's own `executeExactAgentDocumentCommand` build, which repeats adjustment parsing/target checks and then adds the node only after the stricter duplicate + mask-resource + selection capability passes.

**Where the three checkpoints come from.** `executeExactAgentDocumentCommand` mints a commit witness and imports no checkpoint module at all (`src/lib/automation/agent/execution/agentExactStoreCommand.ts:284-300`); the only agent-side capture is one per local tool execution, keyed to a single `input.actionDigest` and a single `expectedCommand`, and it refuses unless the last undo-stack entry is that command (`git show 78a583dfa:src/lib/automation/agent/local/agentLocalToolExecution.ts` (lines 687-706)). A three-command composite dispatched as one local tool call would therefore yield **one** checkpoint spanning all three, or fail that guard outright. The coordinator in `agentSelectionScopedAdjustmentExecution.ts` instead calls `captureAgentMutationCheckpoint` (`src/lib/automation/agent/run/agentMutationCheckpoint.ts:119`) itself, **once per stage**, each with that stage's own `actionDigest`, its own `beforeDocument` (the document as published by the previous stage, not the run's original observation), its own `beforeHistory`, and its own `expectedCommand` read back from the just-published command. Stage N's checkpoint therefore reverts stage N and only stage N, and the three revert ranges do not overlap. A stage whose capture returns `!ok` is a stage failure under § 3.2's partial-failure rule: it mints no successor and reports truthfully. `agentLocalToolExecution.ts`'s single-capture path is not generalised, re-keyed, or made to span the composite.

> **REVISION (review, 2026-09-03): new paragraph. § 2.1 and § 10.1 criterion 4 asserted three checkpoints that no mechanism in the design produced; `agentMutationCheckpoint.ts` was never named in 801 lines. The module is now named, the per-stage call is specified, and § 8 Cut 1 and § 10.1 are updated to match.**

The new duplicate executor follows the manual resource semantics but clones **only** the exact active raster, inserts the clone directly above it, assigns fresh layer/resource ids, preserves its existing non-destructive effects, and makes the clone active. It performs byte admission before mutation. Stage 1's witness records original handle, duplicate handle, placement, source resource digest, duplicate resource digest, and one History/revision delta.

Stage 2 captures the already approved alpha8, creates a mask resource at document dimensions, uploads it, reads it back, and compares dimensions/digest before minting stage 3. The mask metadata and resource lifecycle are one History command with exact undo and redo. The selection remains live; there is no fourth clear-selection command.

Stage 3 reproduces the existing adjustment-node construction semantics against the duplicate inside the keyless-only exact command; it does not call or weaken the generic executor. It rechecks the live selection digest, duplicate handle/resource witness, mask resource digest, exact adjustment params, revision, and generation at the acquired fence. It appends one effect and produces the third History/checkpoint/witness.

Before mutation, the preview is admitted in two ordered steps against one lease: CR1's `previewTransientDocument({kind:'show'})` returns a lease token for the speculative Document, and Cut 0's `previewTransientResources` then installs the duplicate raster and the exact approved alpha8 mask under that same token (§ 3.0). Only `{code:'shown'}` followed by `{code:'installed'}` counts as an exact preview; either failing clears the other and refuses, with no History entry and no mutation. The primary action is “Apply to Selection”; Escape or “Cancel” releases the plane, clears the lease, and returns focus to the composer without mutation. A CSS-blue polygon, a metadata-only ghost, or a duplicate rendered without its mask is not an exact preview and must not be shipped as one.

> **REVISION (review, 2026-09-03): this paragraph previously ended "If CR1 cannot preview the real mask bytes, Cut 1 refuses to ship," which — with CR1 Document-only by decision — meant the lane's first cut ended in a stop. The two-step admission against CR7's own Cut 0 plane replaces it. The control formerly labelled “Cancel Preview” is now “Cancel”: orchestrator decision 3 fixes the program verbs and states that "Cancel Preview" is not a string (`.codex/north-star-canvas-reply.md:258-264`).**

After preview and after stage 3, `agentSelectionInspectionPair.ts` accepts the existing Canvas `sampleMergedPixels()` buffer plus the captured selection alpha8 and computes two read-only summaries — the selected mask and its complement — from **one** bounded read. It does not re-implement sampling or bounds: it imports `agentImageInspectionReadbackIsBounded` and `maskAgentImageInspectionSelectionSample` from `src/ui/canvas/agent/agentImageInspectionSample.ts` (`:28`, `:44`, with the 65,536-pixel readback ceiling at `:12`) and, where coverage is needed, `computeAgentSelectionCoverageV1` from `src/ui/canvas/agent/agentSelectionCoverageCompute.ts:45`. The complement arm is the **same** function called with an inverted `Selection` value built once from the approved alpha8, not a hand-rolled `255 - alpha` loop, so both arms provably share one sampling path, one bounds check and one grid. Acceptance requires the selected sample to change consistently with the preview and the complement to remain within the existing inspection tolerance. This is the required inverted-selection twin. It performs no selection inversion command and adds no History entry. No `inverted-selection` provider enum, request, receipt, or persisted thumbnail is added.

> **REVISION (review, 2026-09-03): "the existing pure inspection math" was never named, and the two shipped modules that already implement exactly this sit in the directory the new file lands in — a lane that missed them would have duplicated the mask loop and the readback ceiling inside a chunk this spec caps at 1.8 kB. Both are now named as required imports, and the complement arm is specified as the same call with an inverted selection.**

Partial failure is explicit. All knowable capacity, target, selection, effect, and preview checks happen before stage 1. If stage 2 or 3 fails anyway, the UI reports exactly which History steps succeeded and offers ordinary Undo; it does not claim a transactional rollback. A failed stage never mints its successor.

### 3.3 Cut 1 copy

Final copy constants:

- title: `Circle It`
- plan chip: `` `${adjustmentLabel} on current selection · 3 History steps` ``
- preview body: `` `Previewing ${adjustmentLabel} on the accepted selection.` ``
- apply button (the caller-supplied primary commit label decision 3 permits): `Apply to Selection`
- cancel-and-close button: `Cancel`
- return-to-committed control (label fixed by CR1, not by CR7): `Back to Review`
- precondition toast: `Open or create a document before circling a region.`
- unsupported target: `Circle It currently needs one unlocked raster layer without an existing mask or clipping relationship.`
- value refusal: `Choose one adjustment value or a shipped preset before applying it to the selection.`
- changed-selection refusal: `The selection changed. Review a fresh preview before applying it.`
- partial result: `` `${completed} of 3 History steps completed. Review the document or use Undo.` ``
- completion toast: `` `${adjustmentLabel} was applied to a masked duplicate in 3 History steps.` ``

The state color appears on border/icon/fill, never on label text. Complete toasts end in a period; controls and tooltips do not.

> **REVISION (review, 2026-09-03): `Cancel Preview` is deleted everywhere it appeared (copy table, § 3.2, § 4, the ADR draft). Orchestrator decision 3 owns the program verbs in CR1's copy module — approve what the canvas is showing (pre-commit) = `Approve`; post-commit verdict on an already-applied edit = `Keep`, never a pre-commit control; return-to-committed = `Back to Review`; cancel-and-close = `Cancel`; reopen-a-saved-version = `Put Back` — and states outright that "Cancel Preview" is not a string. CR7's primary commit label stays `Apply to Selection` because the same decision makes the peek strip's primary commit label caller-supplied; `Back to Review` is CR1's fixed secondary control, which CR7 renders but does not name.**

> **REVISION (verb pass, 2026-09-03): the program verb for a pre-commit act is Approve, not Keep.** An earlier north-star draft said "commit = Keep" and this spec copied it. North-star § 11 item 3 was corrected on 2026-09-03, and cr1 § 3.6 now carries two rows: **Approve** is the pre-commit act of applying what the canvas is showing, and **Keep** is only a verdict on an edit that has already been applied. Pre-commit occurrences of Keep in this spec now read Approve; post-commit Keep is unchanged, and no existing Approve control is relabelled. CR7's caller-supplied primary label `Apply to Selection` stands unchanged because it carries the target, and `Keep Ring Selection` is a selection-retention control, not a commit verdict, so it is untouched.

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
// combineSelections(current, addOn, mode, width, height): Selection | null
const intersected = combineSelections(rawRing, candidateMask, 'intersect', document.width, document.height);
if (!intersected) return keepRingSelection(rawRing); // empty intersection: refuse the candidate
const preview = applyFeatherRadius(intersected, reviewedFeatherPx);
```

> **REVISION (review, 2026-09-03): the first sketch passed three arguments and ignored the null return. `combineSelections` takes five — `(current: Selection | null, addOn: Selection, mode: SelectionCombineMode, width: number, height: number): Selection | null` (`src/model/Selection.ts:168-174`) — and `applyFeatherRadius(selection: Selection, radius: number, edgeLock = true)` (`:408`) takes a non-nullable `Selection`, so the old sketch would not typecheck. The width/height come from the bound document, and a null intersection is a candidate refusal that falls back to `Keep Ring Selection`, never a silent empty preview.**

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

At 375 × 812, Circle It uses CR1's non-modal bottom peek rather than opening today's full-height modal sheet. Peek is non-modal in the strict sense orchestrator decision 4 fixes (`.codex/north-star-canvas-reply.md:265-267`): in effective peek the sheet drops `role=dialog`, `aria-modal` and the focus trap, and AppShell drops the backdrop and canvas isolation in the same render. The canvas remains visible, pannable, and not inert; no backdrop or focus trap covers the ring. CR7 consumes the slot and does not reimplement its breakpoint or shell.

The peek strip is CR1's composition contract, not a fixed row (decision 3): CR7 supplies the identity/summary slot and the primary commit label, CR1 fixes the secondary return control's label, and the strip publishes its own measured inset — CR7 asserts no height. CR7's registration is: summary = “`<Adjustment>` on current selection · 3 History steps”; primary commit = `Apply to Selection`; secondary return = `Back to Review`; optional third = `Cancel`.

Cut 1 phone sequence:

1. The user creates a selection with Lasso/Wand or accepts a shipped local candidate.
2. The CR1 peek shows the one-line summary plus the exact masked preview toggle; the mask bytes come from Cut 0's plane, so what the strip calls exact is exact.
3. The 44 px minimum controls are `Apply to Selection`, `Back to Review`, and `Cancel`; none depends on swipe, long-press, or pointer precision.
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
- a keyboard invocation lands focus on the peek host region — never on Approve (orchestrator decision 4) — and the preview heading, radio group and primary action follow in DOM order;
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
| 0 | **eager** (entry/boot, with CanvasView) | ≤ 1.0 kB | `src/lib/shell/transientResourcePlane.ts` plus the Canvas action/ref are necessarily eager, exactly as CR1's neutral module is. Governed by north-star § 4.9's measured rule, not by a byte-identity claim: every fence stays green, the boot shape guard and precache root set are unchanged, and the eager delta is measured, stated, and capped by bundle-audit § 5's 2 kB escalation threshold. The module imports nothing from `src/lib/automation/agent/**`, `src/automationRuntime/**`, or Agent Run UI. AGENTS.md's dormant-code rule is satisfied because Cut 1 mounts the plane in the same wave. |
| 1 | existing Agent lazy/workspace root | ≤ 1.8 kB | Local plan/capability/execution modules are reachable only after the Agent workspace. No segmentation import. If >2 kB, stop and deduplicate before review. |
| 2 | existing `segmentation-lazy` root | ≤ 1.8 kB | Candidate host/model/copy remain behind the eager canvas's dynamic import. No model or LiteRT bytes enter install precache. Exact pins only. |
| 3 | existing Agent lazy/workspace root | ≤ 1.0 kB | Noun tables and settled-preflight glue reuse CR2 values and existing copy primitives. No duplicate preset registry. |

These are planning estimates, not baselines. The implementation reports, before and after each cut: install-precache gzip, Agent-route gzip, non-Agent-route gzip, largest emitted chunk gzip, and total fetched gzip for the exact interaction. It also reports root-level deltas and the chunk names containing every proposed module. A delta above 2 kB for any lane stops review until explained and reduced or the owner explicitly accepts it.

No new lazy root is requested, and orchestrator decision 8 reserves none for cr7 (`.codex/north-star-canvas-reply.md:285`). Cut 2 routes through the already exact-pinned `LocalSegmentationSelectionHost.tsx` and adds exact entries only to `scripts/check-segmentation-lazy-boundary.ts` plus its boundary test. If emitted output shows that an additional exact member is required in the existing Vite root, Cut 2 reports the source path and measured artifact to the orchestrator. If the implementation instead discovers a real need for a new root, it stops and asks the orchestrator to register the proposed `circle-it-segmentation` root in `vite.config.ts`, `scripts/chunk-policy.ts`, `scripts/sw-build.ts`, `scripts/check-bundle-budget.ts`, and their root-registration tests; it must not create that root silently.

**One pin must exist before Cut 1 can meet its byte contract, and CR7 does not write it.** Every current member of `src/ui/canvas/agent/` carries its own per-module manual-chunk row — `{ chunk: 'agent-run', match: 'prefix', path: 'src/ui/canvas/agent/agentSelectionCoverageCompute' }` and the `agentImageInspectionSample` row beside it (`vite.config.ts:284-285`) — and the AX5/AX30 comments immediately below record why a lane cannot pre-reserve one: "the budget gate fails a dead pin, and this file did not exist until this lane" (`vite.config.ts:287-300`). The directory is reached only by dynamic import from the eager `CanvasView` (`src/ui/canvas/CanvasView.tsx:207`, `:4331-4333`), so a new unpinned module there forms its own chunk off that eager importer instead of routing to `agent-run` — the exact failure those rows exist to prevent. Per orchestrator decision 7, Cut 1 hands the pin up in § 13 rather than writing it:

```ts
{ chunk: 'agent-run', match: 'prefix', path: 'src/ui/canvas/agent/agentSelectionInspectionPair' },
```

If the orchestrator's post-merge pin commit has not landed when Cut 1 measures, Cut 1 **stops and reports** rather than moving the helper or editing `vite.config.ts` itself — the same stop-and-hand-off discipline Cut 2 uses for the segmentation root.

> **REVISION (review, 2026-09-03): § 6 previously said the cuts touch no bundle registration while Cut 1 created a `src/ui/canvas/agent/` module, and only Cut 2 had a stop-and-request clause. Cut 1 now has one, and the pin request is carried in § 13 for the orchestrator's per-wave pin commit.**

Reuse existing `lucide-react` icons already present in the owning chunk or use text. Do not add an icon package, barrel import, bitmap, font, model, or eager segmentation import. The 16,371,837-byte model remains runtime-cached and excluded from install precache. “Skin Estimate” and “Sky Estimate” are data/copy only, not new model assets.

## 7. Parity

| Command/capability | Current tier | CR7 tier | Reachability | Reason |
| --- | --- | --- | --- | --- |
| `editor.select.subject` | `manual-only` | `reviewed-local` | no provider/transport row | The local model only proposes; a person explicitly accepts an exact candidate before the adjustment-only composite can use it. |
| `editor.select.background` | `manual-only` | `reviewed-local` | no provider/transport row | Same bounded human-accepted-candidate semantics as Subject. |
| `editor.select.sky` | `manual-only` | `manual-only` | unchanged | It is a heuristic estimate, not a model class; CR7 may show it locally but does not promote command parity. |
| active-layer duplicate | `reviewed-local` | `reviewed-local` | unchanged | CR7 adds a keyless-only internal executor behind the three-stage capability, not a shared/provider layer-stack verb. |
| destructive fill / erase / mask authority | existing tiers | unchanged | unchanged | ADR 0008 and `ApprovedMaskAuthority` remain intact, including the ≤50% destructive cap. |

Do not invent `reviewed-candidate`, whatever the north-star's cr7 lane-map row says (`.codex/north-star-canvas-reply.md:192`); the tier union is fixed at `agent-run | reviewed-local | manual-only` by a `satisfies` clause against the capability catalog (`src/lib/automation/agent/agentCommandParityDecisions.ts:74-76`). Update the subject/background decision rationales and parity tests only. The total decision count is allowed to stay constant; a tier-count shift of two from manual-only to reviewed-local is expected and must be reported. Provider tool counts and provider payload snapshots must not change.

## 8. Scope — file ownership

Cut 0 plus the three cuts are separate implementation ownership packages. They land serially. Within each package, the named lane is the sole writer of its list.

### Cut 0 owner — the lease-keyed transient resource plane (§ 3.0)

> **REVISION (review, 2026-09-03): new ownership package. Cut 0 is owned by the Cut 1 lane and lands as its own commit before any Cut 1 module, so CR7 still contributes exactly one additive seam to `CanvasView.tsx` / `CanvasActionsContext.tsx` (orchestrator decision 10).**

May create:

- `src/lib/shell/transientResourcePlane.ts`
- `src/lib/shell/transientResourcePlane.test.ts`
- `src/lib/shell/transientResourcePlane.authority.test.ts` — neutral import-graph guard: no `src/lib/automation/agent/**`, `src/automationRuntime/**`, Agent Run UI, or store import
- `src/ui/canvas/transientResourcePlaneWiring.contract.test.ts` — static action/ref/lease-pairing/release-on-clear guard

May edit, narrowly:

- `src/ui/canvas/CanvasActionsContext.tsx` only to add the agent-agnostic `previewTransientResources` action and its closed types
- `src/ui/canvas/CanvasView.tsx` only to declare `transientResourcePlaneRef` after CR1's `transientDocumentPreviewRef`, implement the action over the existing `resourceBridge`, and release on CR1's `onCleared` and on the drift/teardown conditions in § 3.0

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
- `src/lib/automation/agent/agentExecutionPolicy.ts` and `src/lib/automation/agent/agentExecutionPolicy.test.ts` — the two conditioned sites at `:1515` and `:1520`/`:1528`, plus one optional `runSource` field on `AgentExecutionPolicyOptions`
- `src/lib/automation/agent/local/agentLocalToolExecution.ts` and `src/lib/automation/agent/local/agentLocalToolExecution.test.ts` — only to route the composite to the new coordinator; its existing one-capture-per-execution path is not generalised
- `src/lib/automation/agent/run/agentMutationCheckpoint.ts` and `src/lib/automation/agent/run/agentMutationCheckpoint.test.ts` — **only** if the per-stage capture in § 3.2 needs a typed seam; the preferred outcome is that the new coordinator calls the existing `captureAgentMutationCheckpoint` unchanged and this file is not edited at all
- `src/ui/automation/agentRun/AgentRunWorkspace.tsx` and `src/ui/automation/agentRun/AgentRunWorkspace.test.tsx` only to mount `CircleItReviewStrip` through CR1's merged public slot contract, thread the live `runSourceLive` value into the policy options, and pass existing Canvas actions/current-document facts
- `src/ui/automation/agentRun/workspace/touchConsentInvariant.test.ts` only to add the new review strip to its labelled-press scan
- `tests/e2e/agent-run.browser.spec.ts` only for resource-backed mask and three-History regression coverage, if CR1 has not assigned a dedicated CR7 spec — using the post-RENAME helper names only

### Cut 2 owner — ring interaction and existing segmentation-lazy root

May create:

- `src/ui/canvas/segmentation-lazy/CircleItCandidateHost.tsx`
- `src/ui/canvas/segmentation-lazy/CircleItCandidateHost.test.tsx`
- `src/ui/canvas/segmentation-lazy/circleItCandidateModel.ts`
- `src/ui/canvas/segmentation-lazy/circleItCandidateModel.test.ts`
- `src/ui/canvas/segmentation-lazy/circleItCopy.ts`
- `src/ui/canvas/segmentation-lazy/circleItConsent.contract.test.ts`
- `src/ui/canvas/segmentation-lazy/circleItSegmentationSeam.test.ts`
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
- `src/lib/automation/spatial/localSegmentationRuntime.test.ts` — the runtime's **existing** test, which lives under `src/lib/automation/spatial/` and imports the runtime by alias (`:3`), only to keep it green if the typed result seam above is taken
- `scripts/check-segmentation-lazy-boundary.ts` and `src/ui/canvas/segmentation-lazy/segmentationLazyBoundary.test.ts` only to add the exact new source members to the existing-root boundary

> **REVISION (review, 2026-09-03): the runtime's existing test is `src/lib/automation/spatial/localSegmentationRuntime.test.ts`; no test of that name exists under `src/ui/canvas/segmentation-lazy/`. It was in no ownership list, so a lane taking the permitted "typed result seam" edit would have had to break it and then stop. It is now owned and listed in § 10.2, and the proposed new same-basename file is renamed `circleItSegmentationSeam.test.ts` so greps and failure triage stay unambiguous.**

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
- CR1's slot/phone-peek implementation, shared announcer internals, breakpoint/layout, preview mapping, or the `AgentCanvasReplyControls` chip/listbox host's semantics; CR1 owns them. CR7 may consume only the merged public interface and register a frame group inside the one host.
- CR2's preset registry, intent × sign table, or value resolver; CR2 owns them. CR7 may consume only exported values/ids.
- The parts of `src/ui/canvas/CanvasView.tsx` and `src/ui/canvas/CanvasActionsContext.tsx` that siblings own. CR7 is **not** the only later editor of those two files: cr3 extends the same `CanvasActionsContext` contract with the displayed-frame readback token, cr5 owns the Look-preview render path, cr6 owns the marks overlay mount and the inspection readback ceiling, cr8 owns the Guard loader and the canvas-pointer-down revocation, and cr9 has its own additive work. The program's canvas sequence is `cr1 → cr3 → cr4 → cr6 → cr7 → cr5a → cr8 → cr9` (`.codex/north-star-canvas-reply.md:295-305`); CR7 rebases behind everything ahead of it in that order and never rewrites a sibling's seam or the file's lifecycle. **CR7's total contribution to those two files is two additive seams and nothing else: Cut 0's `previewTransientResources` action/ref, and Cut 2's dynamic segmentation candidate host mount plus `requestLocalSelectionCandidatePreview`.**

> **REVISION (review, 2026-09-03): the negative list named only CR1 for the Canvas files, leaving Cut 2 with no rebase order against the four siblings that also edit them — including cr3, which extends the very `CanvasActionsContext` contract Cut 2 adds to.**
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
- **New lazy root.** Existing roots are sufficient; any contrary measurement becomes an orchestrator decision, and orchestrator decision 8 reserves none for cr7.
- **A general derived-document or resource snapshot API.** Cut 0's plane is the narrow, lease-keyed pair of resource kinds CR7's preview needs — a duplicate raster and a mask with bytes. It exposes no snapshot, readback, export, or arbitrary-texture-install surface, and adding one is a separate project. CR1's own refusal of a generic derived-document snapshot API stands.
- **Solving keyboard canvas drawing.** The accessible equivalent uses a current selection and labelled candidate controls.
- **Atomic rollback fiction.** Three native History commands can partially complete; the product reports truthfully and offers Undo.

## 10. Acceptance criteria

### 10.1 Cut 0 and Cut 1 functional and authority criteria

Cut 0 criteria (all must pass before any Cut 1 module is written):

- A. `planTransientResources` returns null — and the action returns `rejected`, before any bridge call — for each of: a `duplicate-raster` id already present in the source document; a mask id absent from the preview document; a mask id whose layer lacks `hasMask`/`maskEnabled`; mask dimensions unequal to the layer's source grid; `data.length !== width * height`; a duplicated id within one request; and an empty resource list.
- B. A valid install returns `{code:'installed'}` and calls exactly `duplicateLayer` once per duplicate and `createMask` + `uploadMask` once per mask, in that order, on **one** bridge identity. A bridge identity change at any point aborts with `unavailable` and releases everything already installed.
- C. Release deletes exactly the ids the plane installed, in reverse order, and marks dirty. It runs for every CR1 clear reason, for document/revision/generation drift, for renderer loss, and on unmount. A release against a different bridge drops the id list without deleting a stranger's resource.
- D. A second install without an intervening release returns `stale`; a release carrying a superseded lease returns `stale` and leaves the installed plane intact (the CR1 StrictMode rule).
- E. Across every path, `useEditorStore` records zero `set`, zero command, zero History entry, zero revision change, and zero checkpoint. The document object is identical before and after a full show/install/release cycle.
- F. `src/lib/shell/transientResourcePlane.ts` has no import from `src/lib/automation/agent/**`, `src/automationRuntime/**`, Agent Run UI, or the store (asserted statically, not by inspection).

Cut 1 criteria:

1. With one qualifying raster, a live Lasso/Wand/accepted-local selection, and one explicit or CR2 preset-born adjustment value, the local planner returns the typed three-step plan and `historyCost: 3`.
2. Missing value, conflicting values, unsupported effect, provider source, destructive verb, ambiguous region, group, existing mask, clipping relation, locked/hidden layer, or changed binding refuses before preview and causes zero revision/History/resource change.
3. The CR1 slot plus Cut 0's plane render the exact duplicate/mask/effect ghost from actual transient mask bytes; a `{code:'shown'}` without a following `{code:'installed'}` shows nothing and refuses. No preview action mutates Document, the committed ResourceManager entries, History, the checkpoint log, or provider state.
4. `Apply to Selection` yields exactly three History entries, three commit witnesses, and **three distinct mutation checkpoints** in the documented order. Each checkpoint's revert range covers exactly one stage and none overlaps another: reverting the stage-2 checkpoint removes the mask and leaves the duplicate; reverting the stage-1 checkpoint removes the duplicate. A single checkpoint spanning the composite is a failure, not an optimisation. The duplicate is immediately above the original and owns an independent raster resource.
5. The mask resource readback digest exactly equals the approved selection alpha8 digest; undo/redo destroys/restores the correct resource bytes without aliasing the original.
6. The adjustment exists only on the duplicate. The original remains byte- and graph-identical. The live selection remains active.
7. Selected-scope inspection changes consistently with preview; complement-scope inspection remains within the established adjustment-verdict tolerance. In the opaque e2e sentinel fixture, every pixel whose approved alpha8 is 0 is byte-identical before/after (outside changed-pixel basis points = 0), while at least one fully selected sentinel changes in the expected direction. Both summaries derive locally from one bounded read; provider request count remains zero.
8. Cancel, Escape, stale selection, stale document/revision/generation, source switch, run end, and reload revoke capability and cause zero new mutation. Reusing any stage token refuses.
9. Forced stage-2 or stage-3 failure reports the exact completed count and leaves only ordinary, undoable prior commands; it never claims all-or-nothing rollback.
10. A reviewed Background selection above 50% may pass this non-destructive CR7 envelope, while the same coverage still fails the unchanged destructive `ApprovedMaskAuthority` path. Neither authority token can be consumed by the other executor.
11. **The keyless fence is a live read, not a literal.** A call carrying an otherwise-valid WeakSet-minted plan with `runSource: 'gemini'` — the companion build's default — is diverted exactly as today at `agentExecutionPolicy.ts:1515`/`:1520`. Omitting `runSource` also diverts. Only `runSource === 'local-planner'` reaches the conditioned branch, and the test asserts that the plan marker alone never suffices.
12. `goalExplicitlyAllowsAdjustment` (`:825-836`), `visualTreatmentRequiresLocalRegionReview` (`:401-404`), and `src/lib/automation/spatial/localSpatialGoalPreflight.ts` are byte-unchanged, and the existing effect/layer-style/preset diverts at `:1433`, `:1597` and `:1634` stay green.

> **REVISION (review, 2026-09-03): criterion 4 previously asserted three checkpoints that the design could not produce; it now states the per-stage, non-overlapping requirement that § 3.2's mechanism earns. Criteria 11–12 are new: they pin the live-`runSource` fence and fence off the predicates § 1.3 corrected.**

Run, one file per invocation while iterating:

```sh
npx vitest run src/lib/shell/transientResourcePlane.test.ts
npx vitest run src/lib/shell/transientResourcePlane.authority.test.ts
npx vitest run src/ui/canvas/transientResourcePlaneWiring.contract.test.ts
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
npx vitest run src/ui/canvas/segmentation-lazy/circleItSegmentationSeam.test.ts
npx vitest run src/lib/automation/spatial/localSegmentationRuntime.test.ts
npx vitest run src/ui/canvas/hooks/useCanvasInteraction.circleIt.test.ts
npx vitest run src/lib/automation/spatial/localSegmentation.test.ts
npx vitest run src/ui/canvas/segmentation-lazy/segmentationLazyBoundary.test.ts
npx vitest run src/ui/automation/agentRun/workspace/touchConsentInvariant.test.ts
npm run docs:source-pins -- scripts/check-segmentation-lazy-boundary.ts
npm run docs:source-pins -- src/ui/canvas/segmentation-lazy/LocalSegmentationSelectionHost.tsx
```

Expected: every vitest command passes. `segmentationLazyBoundary.test.ts` is what proves the boundary names `segmentation-lazy` and reports no new root and no eager edge; the post-build `scripts/check-segmentation-lazy-boundary.ts` run inside the serial gate is its emitted-artifact twin. The two `docs:source-pins` runs only confirm that the boundary script and the host still appear in the source-pin inventory with their expected dependents.

> **REVISION (review, 2026-09-03): the previous single invocation passed two paths to a CLI that accepts one — `list-source-pins.ts:1031` throws `Source-pin inventory accepts at most one path filter.`, so it exited non-zero regardless of the implementation — and it attributed boundary output to `docs:source-pins` (`package.json:28`), which prints a source-pin inventory and cannot report an eager edge. The invocation is split, and the boundary expectation moves to the boundary test and the boundary script (`scripts/check-segmentation-lazy-boundary.ts:36-45`).**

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

CR7 lands after the orchestrator's RENAME lane, so every CR7 spec and every CR7 edit to an existing spec calls the **new** helper names — `prepareAndRunProviderGoal` for provider seats and `runInstantLocalGoal` for the keyless seat. `prepareAndRunAgentGoal` no longer exists by the time CR7 rebases; a lane that finds it has rebased on the wrong point and must stop.

> **REVISION (review, 2026-09-03): added. Orchestrator decision 10 places the RENAME lane before cr6 and cr7 (`.codex/north-star-canvas-reply.md:295-305`), and rules that every lane after it calls the new helper.**

Browser tests touched or added:

- `tests/e2e/circle-it.agent-run.browser.spec.ts` — exact preview, three History steps, three non-overlapping checkpoints, inside/complement evidence, stale revocation, slow fallback, phone, keyboard, and screen reader labels.
- `tests/e2e/agent-run.browser.spec.ts` — existing inspect receipt and layer-mask regressions remain green; resource pixels are added only if the dedicated spec cannot own them.
- `tests/e2e/touch-agent-run.browser.spec.ts` — existing consent behavior remains green; CR7 adds no gesture acceptance.
- provider wire/payload snapshot tests — run unchanged and assert zero CR7 provider deltas.

After Cut 0 and all three cuts are integrated and no sibling suite is running, the orchestrator alone runs, serially:

```sh
npm run verify
npx vitest run --no-file-parallelism
npx playwright test -c playwright.agent.config.ts tests/e2e/circle-it.agent-run.browser.spec.ts tests/e2e/agent-run.browser.spec.ts tests/e2e/touch-agent-run.browser.spec.ts
```

Expected: every command exits 0. If managed Chromium or localhost fails before assertions because of an environment restriction, report the exact pre-assertion error separately; do not call browser behavior green from unit/build gates.

## 11. Verification — the mutation script

The load-bearing defense is layered: arm A binds stage 3 to the exact reviewed selection; arm B proves the persisted mask resource equals those bytes; **arm C proves the transient plane can never install over a committed layer's resources.** The implementation must give the three predicates stable marker comments exactly as shown below so the mutation proof is mechanical:

- `// CR7_MUTATION_GUARD_SELECTION_DIGEST`
- `// CR7_MUTATION_GUARD_MASK_RESOURCE_DIGEST`
- `// CR7_MUTATION_GUARD_TRANSIENT_LAYER_ID`

The first marker precedes the stage-capability selection digest comparison in `agentReviewedRegionAdjustmentCapability.ts`. The second precedes the upload/readback digest comparison in `agentReviewedSelectionMaskExecution.ts`. The third precedes the “absent from the committed source document” check in `planTransientResources` (`src/lib/shell/transientResourcePlane.ts`). Each test must include a positive case and a negative case that differs only in the guarded fact — a wrong-same-dimensions digest for arms A and B, and a `duplicate-raster` id that already exists in `sourceDocument` for arm C.

> **REVISION (review, 2026-09-03): arm C is new. Cut 0 lands as its own commit and is the seam every later cut renders through, so its most load-bearing guard needs its own mechanical proof rather than inheriting Cut 1's.**

Run this from the repository root after the normal targeted tests are green. It saves exact files, mutates one arm at a time, requires the named test to go red, restores, and verifies SHA-256 identity:

```sh
set -eu
tmp_dir="$(mktemp -d)"
cap_file="src/lib/automation/agent/local/agentReviewedRegionAdjustmentCapability.ts"
mask_file="src/lib/automation/agent/layer/agentReviewedSelectionMaskExecution.ts"
plane_file="src/lib/shell/transientResourcePlane.ts"
cap_test="src/lib/automation/agent/local/agentReviewedRegionAdjustmentCapability.test.ts"
mask_test="src/lib/automation/agent/layer/agentReviewedSelectionMaskExecution.test.ts"
plane_test="src/lib/shell/transientResourcePlane.test.ts"

cp "$cap_file" "$tmp_dir/cap.ts"
cp "$mask_file" "$tmp_dir/mask.ts"
cp "$plane_file" "$tmp_dir/plane.ts"
cap_sha="$(shasum -a 256 "$cap_file" | awk '{print $1}')"
mask_sha="$(shasum -a 256 "$mask_file" | awk '{print $1}')"
plane_sha="$(shasum -a 256 "$plane_file" | awk '{print $1}')"
restore() {
  cp "$tmp_dir/cap.ts" "$cap_file"
  cp "$tmp_dir/mask.ts" "$mask_file"
  cp "$tmp_dir/plane.ts" "$plane_file"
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

perl -0pi -e 's/(\/\/ CR7_MUTATION_GUARD_TRANSIENT_LAYER_ID\n\s*)if \(!transientLayerIdIsUncommitted\(/$1if (false \&\& !transientLayerIdIsUncommitted(/' "$plane_file"
if npx vitest run "$plane_test"; then
  echo "ERROR: transient-layer-id mutation stayed green" >&2
  exit 1
fi
cp "$tmp_dir/plane.ts" "$plane_file"
npx vitest run "$plane_test"

test "$(shasum -a 256 "$cap_file" | awk '{print $1}')" = "$cap_sha"
test "$(shasum -a 256 "$mask_file" | awk '{print $1}')" = "$mask_sha"
test "$(shasum -a 256 "$plane_file" | awk '{print $1}')" = "$plane_sha"
trap - EXIT INT TERM
rm -rf "$tmp_dir"
```

Required red assertions:

- neutralizing arm A makes the wrong reviewed-selection digest reach/mint stage 3, so `agentReviewedRegionAdjustmentCapability.test.ts` fails;
- neutralizing arm B lets wrong uploaded bytes receive a resource witness, so `agentReviewedSelectionMaskExecution.test.ts` fails;
- neutralizing arm C lets `planTransientResources` admit a `duplicate-raster` whose id already exists in the committed source document, so `transientResourcePlane.test.ts` fails.

If any substitution does not match exactly once, the mutation run is invalid and must stop; update the script and report why the guard's source shape changed. Arm C may be run alone against the Cut 0 commit before Cut 1 exists; arms A and B require Cut 1. The browser inside/complement test is the behavioral layer, but it does not replace any deterministic arm.

## 12. Risks / known failure modes

1. **Transient resources leaking into the committed document.** Cut 0 writes real GPU resources through the same `LayerResourceBridge` the store uses. An id collision with a committed layer, a missed release, or a release against a rotated bridge corrupts or strands a real layer's texture or mask. The refusals in § 3.0 (never a committed id, never outlive the lease, never the store) and Cut 0 criteria A–F are the defence; they are release gates, not polish.

   > **REVISION (review, 2026-09-03): this slot previously held "CR1 preview impedance … a start blocker." CR7 now owns the plane (§ 3.0), so the cross-lane blocker is gone and the residual risk is the one the seam itself introduces. A Document-only ghost still cannot prove mask bytes — shipping a decorative outline as the "exact preview" would still violate the program — but that is now a rule Cut 1 enforces against its own seam, not a dependency on a sibling.**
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
12. **Phone regression.** Reusing today's modal sheet would inert the canvas and make iterative circling impossible. Consume CR1's non-modal peek rather than duplicating a second peek or a second chip host.
13. **Announcement spam.** Pointer moves, IoU changes, or debounce churn in live regions will make the feature unusable with a screen reader. Announce only transitions.
14. **Preset conflict.** Reimplementing CR2 value tables can disagree on signs or values. Consume CR2's exact exported result.
15. **Large-file collision.** `CanvasView.tsx`, `CanvasActionsContext.tsx`, `agentLocalPlanner.ts`, and workspace files are active integration surfaces shared with cr3, cr5, cr6, cr8 and cr9 (§ 8, negative ownership). Land cuts serially, rebase behind everything ahead of CR7 in the canvas sequence, and hand ownership off explicitly.
16. **Raw fallback semantics.** Accepting the raw ring is safe only as an ordinary selection followed by the same non-destructive reviewed composite; it never authorizes a destructive action.
17. **Threshold bias.** IoU can favor small masks; intersection/ring can favor large masks. Both thresholds, tie fallback, and displayed overlap keep the choice reviewable.
18. **Terminology drift.** Calling the output an “adjustment layer” creates a false compositor promise and future migration ambiguity. Tests and copy use “masked duplicate.”
19. **Checkpoint under-count.** If the coordinator dispatches the composite through the ordinary one-capture-per-execution local-tool path, the run records one checkpoint spanning three commands — or fails `agentLocalToolExecution.ts`'s `undoStack[last] !== expectedCommand` guard outright. § 3.2's per-stage capture and § 10.1 criterion 4's non-overlap assertion are what keep the north-star's per-mutation checkpoint rule true.
20. **Fence by literal.** A plan object that declares `source: 'local-planner'` proves nothing. If the live `runSource` is not read and threaded into the policy, a companion build — whose default is `'gemini'` — can reach the conditioned branch. § 10.1 criterion 11 is the guard.

## 13. Report

The implementation lane's final message must contain:

1. outcome per package, including refusals retained;
2. exact files changed, grouped by Cut 0/1/2/3 ownership;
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
13. Cut 0's evidence: the eager gzip delta against north-star § 4.9's measured rule, the unchanged boot shape guard and precache root set, and proof that a full show/install/release cycle leaves the document object and History identical;
14. no claim that a unit/build gate proves browser, provider, hosted, or release behavior.

**New-module path list for the orchestrator's per-wave `vite.config.ts` pin commit** (orchestrator decision 7; no lane writes these):

```ts
{ chunk: 'agent-run', match: 'prefix', path: 'src/ui/canvas/agent/agentSelectionInspectionPair' },
```

Every other CR7 module rides an already-pinned prefix: the `src/lib/automation/agent/local/**` and `src/lib/automation/agent/layer/**` Cut 1 modules ride their importer's chunk; `src/ui/automation/agentRun/**` is covered by the existing `agent-run` directory prefix (`vite.config.ts:282`); Cut 2's files sit inside the already registered `segmentation-lazy` root; and Cut 0's `src/lib/shell/transientResourcePlane.ts` is deliberately eager and needs no pin. If the emitted artifact shows any of those routing elsewhere, the lane stops and reports the measured evidence rather than editing the file.

**Documentation paragraphs to hand up** (orchestrator-owned docs lane): one paragraph each for `docs/manual/agent-run.md` (what Circle It does and its three History steps), `docs/manual/accessibility.md` (the keyboard equivalent — existing selection, `Match Current Selection Locally`, radio group, `Use Selected Region`, `Apply to Selection`), and `docs/AUTOMATION.md` (the reviewed-region capability's narrow/count/revoke shape and its keyless-only reach).

README row to return verbatim:

```md
| [`cr7-circle-it.md`](cr7-circle-it.md) | Circle It — reviewed regions become masked local adjustments |
```

PLAN paragraph template to return for orchestrator paste (replace every `<…>`):

```md
## Canvas Reply — cr7-circle-it <status/date>

Circle It now turns an explicitly reviewed live selection into a masked duplicate carrying a non-destructive `<adjustment/preset>` through exactly three native History, witness, and non-overlapping mutation-checkpoint units, gated on the live `runSource === 'local-planner'`. Cut 0 added CR7's one additive CanvasView seam — a lease-keyed transient resource plane that carries the duplicate raster and exact mask bytes under CR1's Document lease, so the preview is the real masked composite rather than a decorative outline; CR1 stayed Document-only, per orchestrator decision 6. Cut 1 built the three-stage compile on that seam and on CR2's preset-born values; Cut 2 added the optional local ring matcher inside the existing `segmentation-lazy` root; Cut 3 added honest Subject/Background/Sky Estimate noun preflight while Face remains a refusal. ADR 0073 records the reviewed-region capability: it narrows ADR 0004 §spatial and ADR 0018 and leaves ADR 0008's ≤50% destructive cap and `ApprovedMaskAuthority` byte-unchanged. Verification covered `<targeted gates>`, selected/complement visual evidence, provider byte parity, two-arm mutation proof, `<phone/AT evidence>`, and the serial integration gate `<result or exact environment blocker>`. Segmentation measured `<backend/device; cold; warm p50/p95>` and therefore ships with `<explicit-only/auto-after-debounce/pre-warm>` timing; bundle deltas were `<five-number summary>`, including Cut 0's measured eager delta of `<n>` kB against north-star § 4.9.
```

## 14. Open questions for the owner

1. **ADR:** approve the provisional **ADR 0073** in § 2 before implementation. Without it, the ADR 0004 spatial divert and live-selection fences remain authoritative and Cut 0 may land but Cut 1 must not start.
2. **Transient resource plane:** confirm that CR7 may add the lease-keyed transient resource plane (§ 3.0) to `CanvasView` as its own additive seam. Orchestrator decision 6 has already ruled that it may and that CR1 stays Document-only; this question survives only so the owner can see what CR7 is putting on the eager path and can say no.

   > **REVISION (review, 2026-09-03): Q2 previously asked the owner to approve an amendment to CR1's contract and declared CR7 blocked if CR1 stayed Document-only. That question is settled by orchestrator decision 6 and is replaced by the narrower one above.**

3. **Raw-ring fallback:** approve `Keep Ring Selection` as a shippable ordinary-selection fallback when the model is cold, slow, unavailable, or below threshold. This spec recommends yes because it remains human-drawn, explicitly accepted, and non-destructive.
4. **Pre-warm:** after seeing the § 3.8 measurements, choose explicit-only initialization (recommended default) or the narrow idle pre-warm policy in § 3.7. No implementation may infer this from “a beat.”
5. **Face language:** confirm that automatic Face remains a refusal and that `Skin Estimate` may appear only as an honestly labelled ring candidate. Shipping a control named Face requires a new model/candidate decision outside CR7.

> **NOTE (orchestrator RENAME lane, 2026-09-04): the rename this spec is written against has LANDED. `prepareAndRunProviderGoal` is defined in `tests/e2e/agent-run.browser.spec.ts` with eleven provider call sites, and `runInstantLocalGoal` is defined in `tests/e2e/instant-local.agent-run.browser.spec.ts` and used by every admitted-window scenario there. `prepareAndRunAgentGoal` no longer exists anywhere in `tests/`; a rebased tree that still shows it is the wrong rebase point, exactly as this spec says.**

---

## 15. Implementation deviations (cr7-impl lane, 2026-09-04)

> **DEVIATION (implementation, 2026-09-04): assumed § 11's arm-A marker could precede every
> selection-digest comparison; source now shows the perl substitution has no `/g` flag and § 11
> itself requires each substitution to match "exactly once". `agentReviewedRegionAdjustmentCapability.ts`
> makes that comparison twice — once at mint (approval binds the digest) and once at consume (every
> stage re-proves it). Implemented the marker on the **consume** site alone, which is the one § 11's
> own prose names ("the stage-capability selection digest comparison") and the load-bearing one: the
> arm's negative case is a selection whose bytes moved *after* approval at the same dimensions, which
> only the consume guard can catch. The mint site carries a plain comment pointing at it.**

> **DEVIATION (implementation, 2026-09-04): § 8 Cut 1 permits "one optional `runSource` field on
> `AgentExecutionPolicyOptions`"; § 3.2's own design requires the policy to see the WeakSet-minted
> plan as well ("Both new conditional branches require `options.runSource === 'local-planner'` **and**
> the WeakSet-minted plan"). Implemented **two** optional fields — `runSource?: AgentRunSourceV1` and
> `selectionScopedAdjustmentPlan?: unknown`. The second is typed `unknown` on purpose: the only thing
> the policy may conclude from it is what `isMintedSelectionScopedAdjustmentPlanV1` says, which no
> deserialized or provider-supplied value can satisfy. `AgentRunSourceV1` is a **type-only** import so
> the policy graph gains no runtime edge onto the planner, and the seat literal is compile-locked with
> `satisfies`.**

> **DEVIATION (implementation, 2026-09-04): § 3.2 describes stage 2 as "creates a mask resource,
> uploads it, reads it back, and compares dimensions/digest" inside the exact command, which reads as
> resource work performed *by* the command. Source shows `executeExactAgentDocumentCommand` reaches the
> resource path through `commitCompletedDocumentResourceCommand`
> (`src/lib/automation/agent/execution/agentExactStoreCommand.ts:257-259`), whose store implementation
> pushes a **completed** command — `pushCompletedCommand` does not invoke `do()`
> (`src/state/editorStore.ts:2716-2748`, and its own comment: "Resource callers may already have
> performed a GPU mutation before publication"). `resourceRedo` therefore runs only on redo. Both stage
> executors were implemented on the established apply-then-commit shape that
> `agentExactResourceCommand.ts:275-345` already uses: the GPU work (and, for the mask, its readback
> proof) happens before publication, the hooks own undo and redo, and any code short of `committed` —
> `commit-state-uncertain` deliberately excluded — rolls the resource work back. The first draft
> passed the work only as `resourceRedo` and its three "one GPU copy" tests went red, which is how the
> mismatch was found.**

> **DEVIATION (implementation, 2026-09-04): § 10.1 criterion 4 asks that "reverting the stage-2
> checkpoint removes the mask and leaves the duplicate; reverting the stage-1 checkpoint removes the
> duplicate", read as three reverts of one completed composite. Source shows a checkpoint reverts only
> while its command is top of the undo stack with an **empty redo stack** —
> `isCheckpointHistoryCurrent` (`src/lib/automation/agent/run/agentMutationCheckpoint.ts:287-291`) —
> so reverting stage 3 leaves stage 3's command in the redo stack and stage 2's checkpoint then
> refuses with `history-no-longer-current`. That is the right rule: a checkpoint is a proof about one
> transition, not a time machine. Implemented the criterion's actual property instead, with five
> assertions: each stage's checkpoint is exercised at the moment its command is newest (on runs that
> stop after 1, 2 and 3 stages), and the completed composite is walked back by three ordinary undos,
> one stage each. If any range covered more than its own stage, one of those assertions would see the
> wrong document.**

> **DEVIATION (implementation, 2026-09-04): § 3.2 requires one mutation checkpoint per stage but names
> no key for them. Source shows `captureAgentMutationCheckpoint` refuses any `actionDigest` that is not
> 64 lowercase hex (`isSafeActionDigest`, `agentMutationCheckpoint.ts:348-352`), so three stages cannot
> share the run's one digest and cannot invent free-form ones. Implemented
> `reviewedRegionStageActionDigestV1(base, stage)`: a deterministic, synchronous 64-hex derivation
> mixing only the run's digest and a fixed stage word, so each stage gets its own checkpoint key while
> keeping the property that digest safety rests on — it can encode no document name, path, or history
> label. Synchronous because the publication window deliberately contains no awaits between a commit
> and its checkpoint.**

> **DEVIATION (implementation, 2026-09-04): § 3.2 names three required imports for
> `agentSelectionInspectionPair.ts`; two were taken and one was not.
> `agentImageInspectionReadbackIsBounded` and `maskAgentImageInspectionSelectionSample` are imported as
> specified, and the complement arm is the same call with an inverted `Selection` built once from the
> approved alpha8, exactly as § 3.2 requires. `computeAgentSelectionCoverageV1`
> (`src/ui/canvas/agent/agentSelectionCoverageCompute.ts:45`) is **not** imported: it derives its own
> grid from the document dimensions and walks the selection to report two coverage figures in basis
> points, which answers a different question from "summarise this already-taken readback buffer inside
> and outside the region". Importing it would have added a second grid derivation beside the one the
> shipped sampler already performs — the exact duplication § 3.2's revision was written to prevent.
> Coverage in basis points is computed once, at plan build time, by
> `reviewedSelectionCoverageBpsV1`.**

> **DEVIATION (implementation, 2026-09-04): the lane did NOT build Cut 1's planner-side compilation
> (`agentLocalPlanner.ts` / `agentLocalToolExecution.ts` routing) or the `AgentRunWorkspace.tsx` mount,
> and therefore built no Cut 2 and no Cut 3. Everything Cut 1 specifies below the run loop is built and
> tested — the inert plan, the one-use capability, the two stage executors, the three-stage
> coordinator with per-stage checkpoints, the keyless policy fence, the inverted inspection twin, the
> CR1-slot consumer and its copy — but the composite is not yet operator-reachable, so **Cut 0's
> eager seam has no production consumer**. § 6 states the dormant-code rule is satisfied "because Cut 1
> mounts the plane in the same wave"; it is not, and the measured cost of that is entry/boot **+0.73 kB
> gzip**. The refusal is deliberate: the mount is an integration into an 11,254-line file carrying
> live cr1/cr2b/cr3/cr4/cr6 seams and a 1,159-line planner state machine, and this lane has no browser
> and hands its scenarios up unrun (§ 10.4). A half-wired door is worse than an absent one. The
> orchestrator's call is to accept the 0.73 kB pending CR7's next lane, or to hold Cut 0 with it.**

## 16. Implementation deviations (cr7b-impl lane, 2026-09-04)

> **DEVIATION (implementation, 2026-09-04): assumed the local planner proposes a layer-target
> `add_adjustment` that § 3.2's route could admit as-is; source now shows `buildAdjustment` emits
> `target: 'document'` unconditionally and the lexicon has no layer-target arm at all
> (`src/lib/automation/agent/local/agentLocalPlannerLexicon.ts:794-804`). Compiling only
> layer-target proposals would have made the composite permanently unreachable from the one seat
> that is allowed to reach it. Implemented `agentReviewedRegionLocalRouteV1`
> (`src/lib/automation/agent/local/agentLocalPlanner.ts`) so that it rebinds **one** field — the
> target — from the whole document to the active raster the reviewed region sits on, leaves op,
> params and opacity exactly as the goal text bound them, refuses a layer-target proposal naming
> any other layer, and publishes the compiled `callArguments` so the policy is asked about the
> same call the coordinator executes. Scoping a whole-image request to the region the person drew
> is the composite; it is not a value the operator never typed.**

> **DEVIATION (implementation, 2026-09-04): § 8 Cut 1 permits editing `agentLocalToolExecution.ts`
> "only to route the composite to the new coordinator"; the file is left byte-unchanged instead.
> Its dispatcher is one command per call by construction — the tail refuses
> `commit-state-uncertain` unless `after.revision === revisionBefore + 1`
> (`git show 78a583dfa:src/lib/automation/agent/local/agentLocalToolExecution.ts` (lines 672-676)), and its single checkpoint
> capture is keyed to one `actionDigest` and one `expectedCommand`. More decisively, approval must
> PRECEDE execution: the capability is minted from a labelled press on an exact preview, and the
> dispatcher is called after the run loop has already decided to execute. The route therefore
> pauses the run at classification (`AgentRunWorkspace.tsx`, immediately after
> `commitPreflightPlanTeardown()`), mounts Circle It's own review, and calls
> `executeSelectionScopedAdjustmentV1` from the strip's one press. § 8's preferred outcome for
> `agentMutationCheckpoint.ts` — "the preferred outcome is that this file is not edited at all" —
> is the same shape of answer, and it holds for that file too.**

> **DEVIATION (implementation, 2026-09-04): assumed `LayerResourceBridge.readMaskPixels` returns a
> tightly packed `w × h` coverage plane in the uploaded row order — the shape both cr7 fakes
> returned. Browser measurement shows it is `Compositor.readMaskPixelsSrgb`, which renders the mask
> through the thumbnail program into an **RGBA8** target (`w × h × 4` bytes, coverage replicated
> into R) and reads it back **row-reversed**: `uploadMask` lays row 0 out first with no
> `UNPACK_FLIP`, the shader samples at `1.0 - vUv.y`, and `readPixels` fills from the framebuffer's
> bottom row. Against a 1600 × 1000 reviewed region a direct comparison differed in 113,202 bytes
> and the row-reversed comparison differed in **zero**. Stage 2 therefore refused
> `mask-readback-mismatch` on every real run while every unit test stayed green — the fakes were
> the lie. Implemented `reviewedMaskReadbackAlpha8V1`
> (`src/lib/automation/agent/layer/agentReviewedSelectionMaskExecution.ts`), which takes R and
> reverses rows, refuses any other shape, and carries the measurement in its own comment; both
> fakes now return the shipped shape. **Note for the orchestrator:** the shipped
> `selectFromActiveLayerMask` (`src/state/editorStore.ts:5317-5325`) reads the same readback as
> top-down at `data[index * 4]`, so Mask-to-Selection appears to invert vertically. That is outside
> CR7's ownership and is reported, not fixed.**

> **DEVIATION (implementation, 2026-09-04): § 3.1 precondition 2 and the ADR's capability binding
> name a "canvas generation"; source exposes `canvasGeneration` only as a `CanvasView`-local
> `useState` (`src/ui/canvas/CanvasView.tsx:1391`), reachable through no canvas action CR7 owns,
> and § 8 permits Cut 1 no `CanvasView` edit. Bound the capability to
> `useEditorStore.getState().documentReplacementEpoch` instead — a monotonic store counter that
> advances on every document replacement, which is the drift class the binding exists to refuse.
> A WebGL context loss, which advances the CanvasView counter and not this one, is covered
> separately and more directly: the transient plane releases on renderer loss, and both stage
> executors re-check `resourceBridge` identity around every bridge call.**

> **DEVIATION (implementation, 2026-09-04): the preview's duplicate layer carries a **different**
> id from the one stage 1 mints. § 3.0's plane frees every id it installed when the lease clears,
> and the lease clears on the source-document change the commit itself causes — so a shared id
> would call `disposeLayer` on the committed duplicate's texture moments after it was created.
> `prepareReviewedRegionCompositeV1` therefore mints a preview-only id and does not pass
> `duplicateLayerId` to the executor. The preview is still derived from the same two exported
> after-shape functions the commit uses (`agentLayerDuplicateAfterDocumentV1` and
> `reviewedRegionAdjustmentAfterDocumentV1`), so the frame and the result cannot drift into two
> different pictures.**

> **DEVIATION (implementation, 2026-09-04): § 4 says CR7 registers its summary and primary label
> into CR1's peek strip. That strip is `AgentCanvasReplyControls`, whose mount marker
> `<AgentCanvasReplyControls` is asserted to have exactly one owning module —
> `AgentRunDecisionRegion.tsx` (`src/ui/automation/agentRun/run/AgentRunDecisionRegion.membership.test.ts`)
> — and neither that region nor its membership declaration is in § 8's Cut 1 list. Rather than
> widen the diff, `CircleItReviewStrip` renders its own three labelled controls and **portals them
> into CR1's peek host** when `effectiveSheetMode === 'peek'`, and the workspace registers a
> `canvas-reply` peek owner so the transition happens at all. CR7 mounts no chip and no listbox, so
> the one-host contract is untouched; the two owners are never live at once, because the run pauses
> on this review instead of producing a proposal card. The primary label stays `Apply to Selection`
> per § 3.3. **Orchestrator call:** registering CR7's seat inside the decision region's own host is
> a one-file follow-up if the program wants the strip literally shared.**

> **DEVIATION (implementation, 2026-09-04): § 8 assigns the subject/background parity re-tier to
> Cut 3; it landed with Cut 1. § 7's stated reason — "a person explicitly accepts an exact
> candidate before the adjustment-only composite can use it" — becomes true the moment Cut 1 is
> reachable, because an accepted Select Subject candidate is an ordinary live selection and Circle
> It consumes exactly that. Holding the rows at `manual-only` until Cut 3 would have left the
> decision record describing a reachability that had already changed. The measured shift is the
> two rows § 7 predicts: 138 → 140 `reviewed-local`, 87 → 85 `manual-only`, 423 decisions
> unchanged, `editor.select.sky` unchanged, no reachability row and no provider tool added.**

> **DEVIATION (implementation, 2026-09-04): § 6 estimates Cut 1 at ≤ 1.8 kB gzip and says a delta
> above 2 kB "stops review until explained and reduced or the owner explicitly accepts it". The
> measured Cut 1 delta is **+6.96 kB gzip on the Agent on-demand aggregate** (374.28 → 381.24 kB,
> all of it `agent-lazy` 348.10 → 355.06; budget 430.00, 48.76 kB headroom). It is reported, not
> reduced, and here is why it is not a surprise so much as an accounting correction: the estimate
> was written for "local plan/capability/execution modules", and every one of those modules
> ALREADY existed on this branch — cr7's first lane landed them with no consumer, so Rollup shook
> them out of the chunk entirely and the previous measurement charged them nothing. Making the
> composite reachable is what puts them in the artifact. The lane adds no module that was not
> already specified, nothing new is eager, and every eager number moved DOWN
> (entry 288.12 → 288.11, boot 514.62 → 514.61, install-precache 1117.18 → 1117.12, non-Agent
> on-demand 229.13 → 229.11). The dormant-code objection cr7's § 15 raised is resolved by the same
> change: Cut 0's +0.73 kB eager seam now has a production consumer. **Owner call:** accept the
> 6.96 kB on an on-demand root that nobody who never opens Agent Run fetches, or hold Cut 1.**

> **DEVIATION (implementation, 2026-09-04): `src/ui/canvas/agent/agentSelectionInspectionPair.ts` is
> NOT wired, so § 10.1 criterion 7's selected/complement evidence is not met by this lane. § 6 is
> explicit about the order: the module needs the orchestrator's exact `vite.config.ts` pin, "if the
> orchestrator's post-merge pin commit has not landed when Cut 1 measures, Cut 1 **stops and
> reports** rather than moving the helper or editing `vite.config.ts` itself", and the AX5/AX30
> comments beside those rows record that the budget gate fails a DEAD pin — so the pin cannot land
> before a consumer exists, and the consumer must not land before the pin. That is the
> orchestrator's to break, in the per-wave pin commit, with the module and its consumer in the same
> wave. The module and its tests are unchanged and green; the pin request in § 13 stands.**

## 17. Implementation deviations (cr7c-impl lane, 2026-09-05)

> **DEVIATION (implementation, 2026-09-05): assumed § 3.4's "visible Lasso option named
> `Circle Region`" could be added inside Cut 2's ownership; source now shows `LassoMode` is
> `'freehand' | 'polygon'` at `src/model/EditorValueTypes.ts:51`, consumed by an exhaustive
> `Record` at `src/lib/shell/toolStatus.ts:154`, a toggle-item table at `:431`, its test at
> `src/lib/shell/toolStatus.test.ts:328`, and the render site at
> `src/ui/layout/ToolOptionsBar.tsx:348-351` — five files, none in § 8's Cut 2 list. Implemented
> the mode where § 8 does grant it: `LassoInteraction.mode` gains `'ring-assist'`
> (`src/ui/canvas/hooks/interactionTypes.ts`), and the ring is armed by the one closed Canvas
> action § 8 permits, `requestLocalSelectionCandidatePreview`, whose `region: 'ring'` arm is
> reached from a labelled, visible product surface — the composer's settled-noun readout. The
> gesture, the lifecycle, the staging rule and the copy constant `Circle Region` are all built;
> the tool-options toggle is the one piece left for a lane that owns those five files.**

> **DEVIATION (implementation, 2026-09-05): § 6 and binding rule 11 say Cut 2 "does not edit
> Vite" and must hand any further exact membership pin to the orchestrator. The emitted artifact
> made that impossible to defer: with `LocalSegmentationSelectionHost.tsx` statically re-exporting
> the new host exactly as § 3.4 prescribes, the three unpinned members became
> `assets/CircleItCandidateHost-CBH27Tww.js` — an install-precached chunk statically importing
> `segmentation-lazy/local-segmentation-VUI6FjpN.js`. Install-precache went 1123.42 → 1127.86 kB
> (over the 1126.00 fence) and the precache guard reported the surface would not resolve offline.
> A manual chunk claims its PINNED members and nothing else; that is the AX5/AX30 rule the § 6
> comment quotes. Wrote the three exact `local-segmentation` rows with the measurement in a
> banner beside them rather than landing a red tree, and report it for ratification. Pinned, the
> members leave install precache for the already registered first-use root and every gate is
> green.**

> **DEVIATION (implementation, 2026-09-05): § 6 estimates Cut 2 at ≤ 1.8 kB gzip. The measured
> Cut 2 delta on the non-Agent on-demand fence is **+2.58 kB** (237.38 → 239.96 against a 240.00
> fence in this tree — 0.04 kB of residual headroom), and the eager path moved +1.28 kB entry /
> +1.29 kB boot for the CanvasView seam. That is above § 6's estimate and above § 9's 2 kB stop,
> so it is reported and not trimmed: § 8 forbids evicting unrelated code, and the only fat inside
> CR7's own diff — three copies of the runtime's queue-and-readback dance — was deduplicated into
> one `withLogits` for 0.00 kB (gzip noise) and kept for the readability alone. The fence is not
> red. The orchestrator's eviction lane reprices this exact constant in the same wave.**

> **DEVIATION (implementation, 2026-09-05): § 3.4 sketches the preview as `combineSelections(...)`
> returning `null` for an empty intersection; source shows it returns `null` only for a null
> `current` under `'subtract'` (`src/model/Selection.ts:168-200`), and an empty intersection
> arrives as a zero plane whose `bounds` is `null`. `circleItPreviewSelectionV1` treats BOTH
> shapes as the candidate refusal § 3.4 requires, so an empty intersection can never become a
> silent empty preview.**

> **DEVIATION (implementation, 2026-09-05): § 3.4's closed request carries "exact
> document/revision/generation/source digest" from the caller. A caller cannot honestly supply
> those — only the canvas can read a revision, a generation and a composite digest — so a request
> that carried them would be asserting a binding it never observed. Inverted the direction: the
> request carries the candidate kind, the region source, a correlation id and an AbortSignal, and
> the RESULT reports the exact binding it read. § 3.4's other half is unchanged — the result
> carries facts and never pixels.**

> **DEVIATION (implementation, 2026-09-05): § 3.6 says the noun hook "sends a typed, inert
> request … to Cut 2's already-mounted candidate host". Implemented as TWO requests, because the
> mutation § 11's successor demands ("a noun admitted over a document with no settled inspection
> pair") needs the reading to precede the offer: `region: 'inspect'` reads the document and mounts
> nothing, and only if `agentCircleItNounPreflightV1` then admits the noun does a second request
> offer a region. One guard, marked `CR7C_MUTATION_GUARD_SETTLED_INSPECTION`, decides both — and
> the first request is what finally gives `agentSelectionInspectionPair.ts` the production
> consumer cr7's § 16 could not land, so its exact `agent-run` pin ships with it.**

> **DEVIATION (implementation, 2026-09-05): § 4's Cut 2 phone sequence cannot be reached, and the
> browser is what proved it. At 375 × 812 the Agent Run workspace is still a full-height modal
> sheet covering the canvas — `canvas.hover()` times out naming the goal textarea as the
> intercepting element — and dismissing it unmounts `GoalComposer`, whose hook cleanup aborts the
> request and therefore disarms the ring (§ 3.4's own "a close detaches the awaiting caller").
> § 4 assumed CR1's non-modal peek would carry this, but peek is entered when a RUN reaches a
> review and the composer's settled noun starts no run. Closing it means changing where the ring
> is armed, or making the composer path enter peek — both `AgentRunWorkspace`/`AppShell` edits
> outside Cut 2's § 8 list. The phone scenario proves Cut 3's phone form instead and carries the
> evidence in its doc comment; the ring's phone form is handed up unbuilt.**

> **DEVIATION (implementation, 2026-09-05): § 3.7's default explicit-only policy is what shipped,
> and § 3.8's measurement was NOT performed. The protocol requires a production build, twenty warm
> runs per available backend, and cold-phase timings on a device this lane cannot characterise
> for the fleet; running it beside sibling lanes would also have meant a heavy concurrent suite the
> owner forbids. Nothing in the shipped copy or behaviour depends on the missing number — the
> model starts only on `Find Local Match` or an explicitly chosen settled noun, no copy says
> "instant" or "a beat" about the model, and § 3.8's > 1000 ms tier is exactly the shipped
> behaviour — so the absent measurement removes a promise rather than leaving one unbacked. It is
> reported as owed.**

> **DEVIATION (implementation, 2026-09-05): § 11's arms A, B and C belong to Cut 0 and Cut 1 and
> were landed by earlier lanes. This lane's two arms are the ones its brief names, with their own
> markers: `CR7C_MUTATION_GUARD_RING_STAGES` in
> `src/ui/canvas/hooks/useCanvasInteraction.ts` — neutralised, a released ring falls through to
> the branch that publishes a selection, and `circleItConsent.contract.test.ts` goes red — and
> `CR7C_MUTATION_GUARD_SETTLED_INSPECTION` in `agentCircleItNounPreflight.ts` — neutralised, the
> preflight returns a candidate over a document nobody could read, and its own test names exactly
> that failure. The script is
> `<scratchpad>/magic/cr7c-mutate.sh` and it verifies sha256 identity after restoring both.**

> **DEVIATION (implementation, 2026-09-05): `src/ui/canvas/segmentation-lazy/circleItConsent.contract.test.ts`
> renders React through `createElement` rather than JSX so it can keep the `.ts` extension § 10.2's
> command line names. § 8's `AgentRunWorkspace.tsx` was NOT edited at all: the composer reads the
> canvas registry itself, so Cut 3 needed no prop threaded through the workspace, and the file is
> left entirely to its sibling lane.**
