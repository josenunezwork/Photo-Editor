# cr1-canvas-reply — Show the exact proposal where the work lives

When the local planner has a valid, non-destructive proposal, GIMPshop Web should answer on the photo itself: the live canvas shows the executor’s exact prospective `Document`, a small honest label says that nothing has been applied, and Approve keeps the same edit through the existing checked path. CR1 builds that one agent-agnostic canvas seam in two cuts—document targets first, then layer targets and layer properties—without writing the speculative document to the store, History, a receipt, or any authority record; it also establishes the non-modal phone peek and assistive-technology contract every later Canvas Reply lane inherits.

## Binding lane rules

1. **READ FIRST, in this order:** `AGENTS.md` (especially Directory layout, Session hygiene, Guardrails, copy conventions, imports, and verification); `PLAN.md` § Open work; `docs/agents/spec-authoring.md` in full; `.codex/north-star-canvas-reply.md` in full; this spec in full; then the current source named in §1. Before editing either large file, run `npm run docs:source-pins -- src/ui/canvas/CanvasView.tsx` and `npm run docs:source-pins -- src/ui/automation/agentRun/AgentRunWorkspace.tsx` and classify every source reader affected by a move.
2. **Do not edit planning records, with one historical exception.** The implementation lane must not edit `PLAN.md`, `.codex/README.md`, a north-star, or any ADR. It may edit `.codex/cr1-canvas-reply.md` only to append a dated implementation-deviation blockquote required by rule 4 and `docs/agents/spec-authoring.md:41-48`; no other spec prose may change. It returns the paste-ready PLAN paragraph and README row from §13 to the orchestrator.
3. **Ownership is absolute.** Edit or create only files in §8’s positive list. Do not opportunistically clean nearby code, rename existing concepts, reflow either large file, or modify a source-reader test merely because it reads a touched file. If a required file is absent from the positive list, stop and report it.
4. **Spec, then falsify.** Every `file:line` here is a 2026-09-03 planning hypothesis. Re-read it on the rebased implementation tip. If it moved, update the implementation report’s fresh citation. If it is false, record this exact form before choosing a replacement:

   > **DEVIATION (implementation, `<YYYY-MM-DD>`):** The spec assumed `<claim>` at `<file:line>`. The rebased source instead does `<fact>` at `<file:line>`. The implementation therefore `<replacement or refusal>`.

5. **Merge order:** CR1 has no sibling dependency and lands first (north-star §11.10 puts it at the head of the serial train). Rebase onto the orchestrator’s current Canvas Reply integration tip immediately before implementation and again before handoff. CR2, CR3, CR4, CR5, CR6, CR7, CR8, and CR9 must rebase onto the landed CR1 seam; do not cherry-pick their competing edits into this lane. If one has already touched `CanvasView.tsx`, `AgentRunWorkspace.tsx`, `AgentWorkspaceShell.tsx`, `AppShell.tsx`, `vite.config.ts`, or the proposal-preview contracts, stop for orchestrator reconciliation rather than resolving the semantic conflict locally.

   > **REVISION (review, 2026-09-03):** `vite.config.ts` was missing from this list, and it is the file most likely to collide during the integration wave — the orchestrator commit that reserves `agent-look` (CR6) and `editor-coach` (CR8) edits it (north-star §11.8). CR1 may still add exact pins for its own new modules under north-star §11.7; it stops for reconciliation if a sibling or the root-reservation commit has already touched the file.
6. Implement **Cut 1**, run its focused tests, then implement **Cut 2** and run the full focused matrix. There is no permanent `cut: 1 | 2` runtime switch: Cut 1 is an implementation checkpoint, and the shipped CR1 state is Cut 2. Cuts 1 and 2 are the *derivation* axis; the phone-peek/AT half is the second axis and is separately owned per §8’s sizing deviation. If the orchestrator runs the two sub-lanes separately, **1a** (derivation seam) lands before **1b** (phone peek + AT); neither may edit the other’s files.
7. Provider-backed sources are a frozen comparison arm. Gate the new route on the actual `runSource === 'local-planner'`; do not infer it from build flags or defaults. Do not change provider consent, Preview/Compare behavior, wire objects, budgets, declarations, execution, Approve, checkpoints, witnesses, receipts, or post-commit review.
8. A preview derivation is not execution. It must not import `editorStore`, an executor, an execution gate, a Web Lock, the transient-branch coordinator, receipt code, or publication code. A semantic rejection never falls back into an executor merely to obtain a picture.
9. Use existing bundle families. Do not reserve a new lazy root and do not raise a byte fence. Run the import-owner audit before pinning any new Agent-lib module. The byte rule is north-star §4.9 exactly as it now stands (`.codex/north-star-canvas-reply.md:127-142`): measure all five families before and after, keep **every fence green**, keep the boot shape guard and the install-precache root set **unchanged**, state the measured eager delta in the report, and escalate to the orchestrator only when a family delta exceeds `docs/agents/bundle-audit.md` §5’s **2 kB gzip** threshold. `AGENTS.md`’s dormant-code rule still applies: the eager seam this lane adds is mounted and reachable inside this lane, never parked for a later one. Green headroom is not permission to spend it on anything this spec does not name.

   > **REVISION (review, 2026-09-03):** this rule previously made “each of entry, boot and install-precache must round to **0.00 kB gzip**” a landing gate and ordered the lane to stop on any non-zero eager delta — a condition §6.2’s own +0.4–1.2 kB estimate guarantees, so CR1 was instructed to refuse its own design and block every sibling that rebases onto it. North-star §4.9 was corrected the same day under CR1’s and CR4’s own names (`north-star-canvas-reply.md:128-133`), and north-star §11.1 makes that measured rule the only byte rule and requires every lane to delete its private 0.00 kB gate. The gate is deleted here and in the Goal paragraph, §1.10, §6.2, §12.16 and §14.
10. Run only the focused commands in §10 while implementing. The orchestrator owns the one serial integration sequence: build/bundle measurement, `npm run verify`, the serialized Vitest pass, then the named Playwright project. Do not overlap heavy suites with sibling lanes.

**Goal.** Make every valid local-planner request in the existing three-family previewable union render its exact prospective document on the live canvas before approval, or as close as the current graph and north-star §4.9’s measured eager-byte rule honestly allow; report the exact family matrix, byte deltas, and any refused portion actually reached.

**Suggested design — deviate with justification.** Sections 3–7 are the reviewed implementation shape, not permission to force a false source assumption. An implementation may choose a safer equivalent inside §8 ownership, but it must append the rule-4 deviation to this spec and repeat the justification in its report before building on the replacement.

## 1. Evidence

### 1.1 The brief and the narrowed decision

1. The program’s organizing rule is “the canvas is the reply,” and its first seam is an exact proposal rendered on the live canvas without isolation or an ADR bend (`.codex/north-star-canvas-reply.md:78-84`, `:157-165`; raw synthesis `fleet-synthesis.md:1-8,26-37`).
2. The four judged ideas do not authorize their maximal versions. “The Card Describes, The Canvas Stays Still” was kept because the speculative Canvas path already exists, then refined to one Canvas action and a pure proposal mapper (`fleet-proposals.md:26-35`). “Say It, See It” was narrowed to the three previewable families while keeping the run object (`fleet-proposals.md:61-70`). “Live Hands” was narrowed away from a theatrical cursor toward a real adjustment path (`fleet-proposals.md:232-241`). “The Agent’s Cursor” says to lead with a generic transient-document slot fed by a pure mapper, not an animated cursor (`fleet-proposals.md:322-331`).
3. The critic calls this the strongest first milestone, but requires an ID/revision fence, hand-edit clearing, an e2e data attribute, and byte-identical moves of the executor after-shape builders (`fleet-critic.md:3-4`). It separately corrects the missing phone form and AT form (`fleet-critic.md:6-12`) and requires layer targets before later lanes so all three previewable families leave the ordinary local isolated path (`fleet-critic.md:25-27`).

### 1.2 The reviewed proposal already reaches the decision region

1. `proposalPreviewableRequest` maps only `gimpshop.manage_effect`, `gimpshop.add_adjustment`, and `gimpshop.set_layer_properties` to closed requests, retaining the review-time document revision and opaque layer binding; every other proposal returns `null` (`src/ui/automation/agentRun/proposal/proposalReview.ts:223-258`).
2. `PendingProposalReview` already carries `actionId`, the exact review-time `document`, and `previewRequest` (`src/ui/automation/agentRun/workspace/types.ts:69-88`). `AgentRunWorkspace` creates that record before awaiting the human decision (`src/ui/automation/agentRun/AgentRunWorkspace.tsx:1993-2009`).
3. The current decision region mounts `ProposalPreviewControls` only when `pendingProposalReview.previewRequest` is non-null (`src/ui/automation/agentRun/run/AgentRunDecisionRegion.tsx:317-342`). That conditional is the CR1 mount seam: the new local canvas lifecycle starts on that same render, without a second Preview gesture.
4. `AgentRunWorkspace` already reads the Canvas action registry (`src/ui/automation/agentRun/AgentRunWorkspace.tsx:187,637`). The action registry therefore needs one neutral method; no Agent Run import or new global store is needed in CanvasView.

### 1.3 CanvasView already renders speculative documents without a store write

1. The existing substrate is a ref belt: `layerBlendPreviewRef`, `lookPresetPreviewRef`, and `effectSoloPreviewRef` are adjacent at `src/ui/canvas/CanvasView.tsx:1084-1086`; `transientRenderRevisionRef` is at `:1089`.
2. Look preview show/clear allocates a transient render revision, invalidates created node caches, never publishes a document, and marks the compositor dirty (`src/ui/canvas/CanvasView.tsx:1529-1546,1676-1707`). The shared predicate reserves `-1` and accepts safe integers below it (`src/lib/layer/layerBlendPreview.ts:21-29`). The stale effect clears on document id or committed revision drift (`CanvasView.tsx:1710-1744`).
3. The rAF render path chooses a derived `Document` for effect solo, look preset, or layer blend and passes that object to the compositor; the store document stays unchanged (`src/ui/canvas/CanvasView.tsx:2112-2144`). `documentForLookPresetPreview` preserves the source and changes only the targeted layer plus the transient render revision (`src/lib/shell/lookPresetPreview.ts:105-133`).
4. `CanvasActions` exposes the established imperative preview pattern (`previewLayerBlendMode`, `previewLookPreset`, `previewEffectSolo`) at `src/ui/canvas/CanvasActionsContext.tsx:311-313`, and CanvasView registers those functions at `src/ui/canvas/CanvasView.tsx:6745-6747` (inside the registration object at `:6735-6760`).
5. The exact CR1 names are **`previewTransientDocument`** for the action and **`transientDocumentPreviewRef`** for the ref. The ref is declared immediately after `lookPresetPreviewRef`; neither name contains “agent.”

> **REVISION (review, 2026-09-03):** item 4 said `previewLayerBlend`. The shipped member is `previewLayerBlendMode` (`CanvasActionsContext.tsx:311`; defined at `CanvasView.tsx:1626`, registered at `:6745`). §3.2’s collision policy and §5.1’s “clear competing look/effect/blend announcements” both act on that member, so the wrong name would have sent the implementer grepping for a symbol that does not exist.

### 1.4 The executor after-shapes are reusable, but “pure” needs a precise meaning

1. `manage-effect`’s store-free `afterDocument` appends a root `Agent Effect` adjustment layer for a document add, or immutably changes one resolved layer’s effect stack for add/update/toggle/remove (`src/lib/automation/agent/layer/agentEffectExecution.ts:42-71`). The checked executor calls it inside `executeExactAgentDocumentCommand` (`:74-83`).
2. `add-adjustment`’s `buildAfterDocument` creates the registry node, appends a root `Agent ${op}` adjustment layer for a document target, or immutably appends the node to an eligible raster/group target (`src/lib/automation/agent/layer/agentAdjustmentExecution.ts:115-151`). The checked executor calls it only after repeating binding, selection, and target checks (`:158-207`).
3. `set-layer-properties` already has an immutable `layerAfterPlan` / `buildAfterDocument` pair and rejects invalid blend semantics and no-ops (`src/lib/automation/agent/layer/agentLayerExecution.ts:67-94`). Its request parser and mutation-plan builder remain authoritative, including the shipped rule that the proposal’s layer handle, not the binding’s `handle`, chooses the target (`src/lib/automation/agent/agentDocumentGraph.ts:606-664`; pinned by `src/lib/automation/agent/agentDocumentGraph.test.ts:211`).
4. `createAdjustmentLayer` supplies root/backdrop defaults and mints an ID when none is passed (`src/model/Layer.ts:1202-1230`). `createAdjustmentNode` mints a node ID and may sample `Math.random()` for seeded ops (`src/engine/ops/registry.ts:805-834`); `createId` uses `crypto.randomUUID()` or a time/random fallback (`src/model/Layer.ts:1100-1105`). Therefore these helpers are **source-immutable and store-free, not deterministic mathematical functions**.
5. Exact publication already rejects a structurally non-canonical after-shape: same ID/revision/dimensions/DPI, valid selection storage, unique supported layer IDs, valid active layer, and already-normalized parentage/clipping (`src/lib/automation/agent/execution/agentExactStoreCommand.ts:161-180`). CR1 must share that predicate with derivation; a Canvas-only shape that execution would reject is not “the exact proposal.”

> **DEVIATION (planning, 2026-09-03):** The north-star and raw synthesis call the executor after-shape builders “pure” and ask for equality except revision. Current factories mint fresh random node/layer IDs (`src/model/Layer.ts:1100-1105,1202-1204`; `src/engine/ops/registry.ts:816-834`), and the executors also mint an unused history-witness node before their real add. CR1 therefore defines “pure” as no source/store/history mutation and proves literal deep equality by controlling the UUID/seed stream in parity tests; it does not normalize IDs or claim that two independent production invocations manufacture the same identities.

### 1.5 The isolated branch and its exact remaining job

1. The coordinator’s closed previewable set has **3** families and its rejected set has **9** families (`src/automationRuntime/proposalPreviewCoordinator.ts:55-84`). Its current base preview runs the checked executor in `withRevertedDocumentState`, snapshots the temporary store document to a bounded image, then proves exact document/history/generation restoration (`src/automationRuntime/proposalPreviewCoordinator.ts:669-700,766-875`).
2. Base captures are capped at **512 px** and **350,000 bytes**; Compare Options retains at most **1,000,000 bytes** across three captures (`src/automationRuntime/proposalPreviewCoordinator.ts:48-53`). Compare Options calls that same isolated render serially for each strength variant (`:938-1015`).
3. `snapshotComposite` can snapshot the current Canvas/store document, not an arbitrary caller-supplied speculative `Document`: the port method is declared at `src/lib/automation/agent/canvasPort.ts:236` and its request shape `CompositeSnapshotRequest` at `:109-131` carries `documentId` / `expectedDocument` / `rect` / `scope` — identifiers and expectations about the *live* document, never a document to render (Canvas implementation at `src/ui/canvas/CanvasView.tsx:4141-4188`). CR1 therefore cannot honestly move Compare Options to the canvas-derived path without inventing a second capture port; CR3 owns its retirement.

> **REVISION (review, 2026-09-03):** the citation was `canvasPort.ts:100-117`, which is the tail of a different result union. Because §1.5.3 is the fact that stops CR1 from retiring Compare Options, the reader must land on the two exact anchors above.
4. Final Cut 2 routing is exact:
   - ordinary **keyless base preview**: none of the three previewable families keeps the isolated branch;
   - **provider-backed base preview**: all three families keep the current branch and UI unchanged;
   - **Compare Options**: all three families keep variant-only isolation until CR3;
   - the nine rejected families and every proposal for which `proposalPreviewableRequest` returns `null`: textual review/refusal only, never an isolated fallback;
   - a semantic mapper rejection or unavailable/stale Canvas slot: honest “can’t show” state, never executor fallback.

> **DEVIATION (planning, 2026-09-03):** Raw synthesis says the isolated Preview fallback remains for “layer-target and non-previewable families” (`fleet-synthesis.md:34`). Source returns `null` for non-previewable families before `ProposalPreviewControls` mounts (`proposalReview.ts:223-258`; `AgentRunDecisionRegion.tsx:331-342`), and the coordinator classifies nine rejected families without executing them (`proposalPreviewCoordinator.ts:67-77,207-216`). CR1 preserves that refusal: non-previewable families do not gain a fallback preview.

### 1.6 Current copy and the tests that pin it

The following strings are current and must not be silently left in the keyless canvas route:

| Current string | Fresh source | Current pin | CR1 result |
|---|---|---|---|
| `Preview` | `src/ui/automation/agentRun/proposal/ProposalPreviewControls.tsx:54-61` | `ProposalPreviewControls.test.tsx:48`; `AgentRunWorkspace.test.tsx:2085-2134`; `tests/e2e/agent-run.browser.spec.ts:5192-5200` | Removed only from local-planner base preview; retained provider-backed. |
| `Compare Options` | `ProposalPreviewControls.tsx:62-70` | `ProposalPreviewControls.test.tsx:49`; browser spec `:5202-5286` | Retained in CR1 for both routes; CR3 retires it. |
| `Previews render locally in a disposable branch that is restored before anything else happens. They apply nothing and consume no run budget.` | `src/ui/automation/agentRun/workspace/copy.ts:1021-1022` | imported/rendered by `ProposalPreviewControls.tsx:72-74`; component and browser proposal-preview tests | Removed from the local-planner presentation because no branch runs; retained byte-for-byte for provider-backed seats. |
| `Rendering local preview…` | `ProposalPreviewControls.tsx:75-79` | unpinned — `ProposalPreviewControls.test.tsx:14` renders only `busy={false}`, and no test or spec greps the string; the implementation adds a provider-side busy assertion to the §8 test file | Retained for provider branch; local route uses `Showing proposal on canvas…` only during derivation/Canvas admission. |
| `Uncommitted local preview of this proposal` | `workspace/copy.ts:1045-1046` | browser spec `:5195-5198` | Retained as provider thumbnail alt; there is no local thumbnail. |
| `Uncommitted preview: 476 × 152 px. Approving above is still the only way to apply this edit.` (dimensions vary) | `ProposalPreviewControls.tsx:95-100` | exact string at `ProposalPreviewControls.test.tsx:32-41` | Retained provider-side; replaced locally by non-spatial copy in §3.6. |

The local UI must not say “above,” “thumbnail,” “branch,” or “restored.” Those are false on a live canvas and false in the phone strip.

### 1.7 Existing lifecycle fences are strong enough to host one more transient lease

1. Pending review resolution clears the pending ref, disposes preview work, clears state, and resolves the awaiting proposal (`src/ui/automation/agentRun/AgentRunWorkspace.tsx:1950-1966`). The document identity watcher tears the run down on a human document change (`:2020-2110`). The unmount path disposes the coordinator (`:2195-2199`).
2. Goal editing already revokes prepared-preview authority and resets derived run state (`AgentRunWorkspace.tsx:6302-6351`), but it has no CR1 Canvas lease today. CR1 adds explicit transient clear to that transaction.
3. The current base Preview and Compare handlers acquire the same coordinator (`AgentRunWorkspace.tsx:6930-7081`). Only the local base handler is replaced. The provider handler and Compare handler retain their current call and output shapes.
4. Existing Cmd/Ctrl+Enter calls the same `resolvePendingProposalReview('approve')` as the button; Escape currently dismisses only Compare Options (`AgentRunWorkspace.tsx:8176-8213`; `src/lib/automation/agent/run/agentRunKeymap.ts:140-149,210-218`). CR1 must insert preview Escape ahead of shell-close behavior but must not alter the approval callback.

### 1.8 Phone source truth

1. At less than 900 px, AppShell chooses `presentation: 'sheet'`, and `agentWorkspaceModalActive` follows directly (`src/ui/layout/AppShell.tsx:441-454`). It adds the backdrop and isolates the rest of the app while modal (`:634-637,734-740`).
2. `AgentWorkspaceShell` describes `sheet` as a full-height dialog (`src/ui/automation/agentRun/workspace/AgentWorkspaceShell.tsx:511-523`), makes it `role="dialog" aria-modal`, and fixes it from top to bottom (`:740-755`). Its column, body, and ledger deliberately stay mounted across presentation changes (`:640-737,756-765`).
3. A shorter CSS box alone is therefore wrong: the canvas would remain behind a backdrop, inert, and outside the focus trap. CR1 needs a real `sheet-peek` state that makes the canvas reachable and hides/inerts only the full review body and ledger.
4. The current touch e2e fixes the viewport at **375 × 812**, asserts a **323 px** modal sheet (`375 - --toolbar-w 52`), and checks **44 px** consent targets (`tests/e2e/touch-agent-run.browser.spec.ts:350-372,402-450`). The ordinary sheet remains exactly that; only a successfully admitted local canvas proposal enters peek.

### 1.9 Assistive-technology source truth

1. CanvasView has **five**, not four, always-mounted `sr-only` polite live regions at `src/ui/canvas/CanvasView.tsx:7016-7037`; the look-preview region is the third one (`:7026-7031`). Conditional loading statuses elsewhere are not part of this persistent set.
2. The visible look/effect preview HUDs are `pointer-events-none` and `aria-hidden`, an appropriate visual-only precedent but not an interactive chip (`CanvasView.tsx:7156-7177`). CR1 keeps the eager Canvas chip visual-only and supplies its focusable twin from the Agent Run lazy tree.
3. The sheet’s portaled ledger carries `data-automation-workspace-host` because keyboard ownership is DOM-based, not React-tree-based (`AgentWorkspaceShell.tsx:702-720`). The CR1 focus twin/peek strip must carry the same marker wherever its DOM lands.

4. North-star §7 (`.codex/north-star-canvas-reply.md:203-210`) and source (`CanvasView.tsx:7016-7037`) agree on **five** persistent live regions — guide, before/after comparison, look preview, effect solo, history scrub. CR1 generalizes the third (look-preview) channel into the transient-canvas-preview announcer the later lanes consume and keeps the persistent count at exactly five; it adds no sixth.

> **REVISION (review, 2026-09-03):** a planning DEVIATION stood here claiming north-star §7 said “four” live regions, cited to `north-star-canvas-reply.md:181-185`. That deviation is retired: it was true against the pre-reconciliation north-star, but the binding text now reads “the **five** persistent live regions CanvasView already exposes … corrected 2026-09-03 by every planning lane; the first draft said four,” and `:181-185` is now §6’s lane map. Recording a false deviation against the binding document invites the implementation lane to distrust §7’s other numbers. The **line numbers in this spec were re-verified against the current tree and are correct as written** — the three preview refs at `CanvasView.tsx:1084-1086`, `transientRenderRevisionRef` at `:1089`, the five persistent regions at `:7016-7037`, look preview at `:7026-7031` — so the review’s “two-line drift” claim is rejected, not applied.

### 1.10 Import readers, size, and the eager-byte rule

1. Fresh `wc -l` on 2026-09-03 measured `CanvasView.tsx` **7,884** lines, `AgentRunWorkspace.tsx` **8,534**, `AgentWorkspaceShell.tsx` **768**, and `proposalPreviewCoordinator.ts` **1,067**. These numbers describe review cost, not a reason to split them; ADR 0068 rejects line count as a goal and names shared closure/order/source readers as load-bearing (`docs/adr/0068-deliberate-largeness.md:15-43,64-81,130-143`).
2. `docs:source-pins` reports **8 exact source readers** for `CanvasView.tsx`: `documentByteAdmissionWiring.test.ts`, `optionalSurfaceLoader.test.ts`, `inlineTextEditorBoundary.test.ts`, `notificationCenterMount.test.ts`, `pixelProvenanceBoundary.test.ts`, `spatialContentAwareFill.test.ts`, `recoverySessionDismissal.test.ts`, and `segmentationLazyBoundary.test.ts`. CR1 deliberately adds `transientDocumentPreviewWiring.contract.test.ts` as a ninth exact reader and must report that +1 rather than claiming an unchanged inventory. The command reports the agent-run chunk-prefix pin plus **2 exact source readers** for `AgentRunWorkspace.tsx`: `copy.checkpoint.policy.test.ts` and `qr1ExhaustiveDeps.behavior.test.ts`.
3. The bundle contract requires before/after build plus a separate budget command, all five numbers, root ownership, and a stop above 2 kB (`docs/agents/bundle-audit.md:77-125`). Current fences are entry **340 kB**, boot **524 kB**, install-precache **1,126 kB**, Agent on-demand **355 kB**, and non-Agent on-demand **220 kB** gzip (`scripts/check-bundle-budget.ts:125-126,240,284,334,343`).
4. New Agent UI files under `src/ui/automation/agentRun/` already route to `agent-run` by the exact prefix pin (`vite.config.ts:276-286`). New `src/lib/automation/agent/...` files do **not** automatically belong to that family: the moved after-shape helpers are also reachable from existing local/procedure/ghost execution graphs, so §6 requires an import-owner audit and exact placement by the caller that fetches each module (`docs/agents/bundle-audit.md:111-115`). No new root is required.
5. The binding directory map has `agent/review/` but no `agent/preview/` (`AGENTS.md:152`; the full topic map at `:134-155`). The proposal mapper therefore belongs at `src/lib/automation/agent/review/agentProposalPreviewDocument.ts`, not in an invented prefix that would require an out-of-scope `AGENTS.md` edit.

6. **Compliance note (not a deviation): the eager-byte rule.** CR1’s seam is necessarily eager — a new action/ref/render branch inside `CanvasView` and the phone modality mirror inside `AppShell`, both on the live stage (`AppShell.tsx:647-775`; `CanvasView.tsx:6735-6760,6960-7044`) — so literal zero growth cannot be promised before a build. North-star §4.9 already says exactly that under CR1’s and CR4’s names: “literal boot/entry/precache byte identity is impossible for a change that adds a slot to `CanvasView`, a modality to `AppShell` … The rule is therefore: every fence stays green, the boot shape guard and precache root set are unchanged, and an eager delta is **measured, stated, and capped by bundle-audit §5’s 2 kB escalation threshold**” (`.codex/north-star-canvas-reply.md:128-142`). CR1 complies with that rule as written; §6.2 states the measurement and stop procedure.

> **REVISION (review, 2026-09-03):** a planning DEVIATION stood here asserting that north-star §4.9 “requires boot/entry/precache to be byte-identical” and imposing **0.00 kB gzip** as CR1’s landing gate. The cited lines say the opposite, and the correction was folded into the binding document under this lane’s own name; north-star §11.1 makes §4.9’s measured rule the only byte rule and orders every lane to delete its private 0.00 kB gate. The deviation is deleted and replaced by the compliance note above.

7. **Compliance note (not a deviation): the static-import boundary.** North-star §4.9 already states the narrower rule and attributes it to this lane — “The static-import boundary is the narrower rule cr1 states: CanvasView gains no import from `src/lib/automation/agent/**`, `src/automationRuntime/**`, or Agent Run UI; its slot is agent-agnostic and fed by dynamic import” (`north-star-canvas-reply.md:133-136`). The factual basis stays on the record: CanvasView already has runtime imports from canvas-local agent modules (`CanvasView.tsx:124,196-206`) and agent resource types near its engine imports, so the boundary is “**no new import** from those three trees,” not “no agent import anywhere.” CR1’s only new static import is the neutral `src/lib/shell/transientDocumentPreview.ts`; the proposal mapper stays in the on-demand Agent graph and is reached by dynamic import.

> **REVISION (review, 2026-09-03):** this was filed as a DEVIATION against a broader phrasing (“keeps CanvasView free of agent imports”) that does not appear in the binding document at the cited lines. It is a compliance statement and is recorded as one.

## 2. Authority

### 2.1 Hard-constraint ledger

| North-star §4 constraint | CR1 treatment |
|---|---|
| 1. Provider seats byte-identical | New base route is guarded by the actual `runSource === 'local-planner'`. Companion, hosted-proxy, and BYO-key seats keep their present consent, Preview/Compare controls, disposable branch, copy, and transport. |
| 2. One native undo/checkpoint/witness per mutation | Preview performs no mutation. Approve still invokes the existing resolver and checked executor, which remains the only path to its one native command, checkpoint, witness, and receipt. |
| 3. Model never authors a number | Mapper accepts only a proposal already parsed by the existing family parser. It does not infer, scale, default, or repair values. CR2/CR3 own new value authorship. |
| 4. Restore point before autonomy | No edit lands unreviewed and no autonomy posture exists in CR1. Not activated. |
| 5. No durable record carries authority | Preview state is refs/component memory only and disappears on clear/unmount. Nothing is serialized. ADR 0058 states durable assignments cannot express a grant (`docs/adr/0058-agent-assignment-record.md:56-79`); ADR 0065 keeps durable track records separate from live grants (`docs/adr/0065-durable-trust-graduation.md:52-74`). |
| 6. Human region/no provider mask | The three previewable families are non-spatial. Active selection retains the executors’ refusal. No mask, region, or pixels leave the device. |
| 7. Critics advise | No critic/verdict/prediction is added or consulted. ADR 0067’s verdict remains powerless (`docs/adr/0067-numeric-verification-evidence.md:68-105`). |
| 8. No browser speech | No speech surface. |
| 9. Bundle gates/static boundary | Neutral eager contract; agent mapper stays Agent-lazy; existing root only; measurement and stop rules in §6. |
| 10. ADR 0068 | Additive ref/action in the existing Canvas transaction boundary; helper extraction is module-scope and justified by shared exactness, not line count. |
| 11. Narrow/count/revoke | Preview is narrow (local planner + 3 families), counted (one active lease/frame), and revocable (Escape, committed-frame choice, proposal resolution, drift, replacement, unmount). This is lifecycle hygiene, **not** activation of ADR 0066 and not a consent grant; ADR 0066’s doctrine remains descriptive at `docs/adr/0066-centaur-turn-human-step.md:72-77`. It deletes no decision. |
| 12. No swipe/ambient consent | No swipe. Hover never approves. The phone strip uses labelled buttons; Enter is native only on its focused primary commit control (`Approve`, §3.6), and Escape only returns to review/clears preview. |

ADR 0004 keeps the browser in charge of exact preview, consent, execution, History, and recovery (`docs/adr/0004-agent-runs.md:15-27`) and requires exact-object plus ID/revision checks before execution (`:102-111`). CR1 strengthens preview presentation with the same object/ID/revision fence but does not present its render as execution evidence.

### 2.2 North-star §5 renegotiations

**None apply.** CR1 does not authorize a shipped preset, gesture-authored value, keyless consent shortcut, Instant posture, rolling mutation window, selection-scoped adjustment, canary grant, or taste-ledger prior. In particular, ADR 0023’s explicit/default-unchecked egress consent and revocation semantics (`docs/adr/0023-standing-preview-consent.md:28-48`) and ADR 0061’s counted segment grant (`docs/adr/0061-segment-scoped-preview-consent.md:45-93`) remain untouched. “Showing locally” is not a preview-sharing consent grant.

### ADR draft

**No ADR amendment or new ADR is minted for CR1.** Paste-ready determination for the orchestrator:

> CR1 adds one local, transient presentation of a **browser-validated proposal awaiting human review**. It is narrowed to `runSource === 'local-planner'` and the existing three `PROPOSAL_PREVIEWABLE_FAMILIES`; counted to one uniquely leased frame; and revocable by Escape from the owning controls, selecting the committed frame, resolving/replacing the proposal, source identity or committed-revision drift, Canvas replacement/context loss, and unmount. Narrow/count/revoke describes this ephemeral lifecycle only; it does not activate ADR 0066 or grant consent. The derived `Document` is never installed in the store, History, a receipt, a checkpoint, a durable record, or an execution gate. Approve and every authority boundary remain unchanged. Therefore this is an implementation/presentation seam under existing ADR 0004 exact-preview discipline, not an authority renegotiation.

If implementation needs any of the following, stop: executing to obtain the frame; retaining a live preview across a committed revision; treating the frame as a receipt/witness; changing provider behavior; auto-approving; or persisting a lease. That is outside this no-ADR determination and requires an owner-scoped ADR draft.

## 3. The decision

### 3.1 One neutral Canvas lease

Create `src/lib/shell/transientDocumentPreview.ts`. It is a UI-neutral, agent-agnostic contract and pure lifecycle helper. Proposed shape:

```ts
export type TransientDocumentPreviewClearReason =
  | 'owner-cleared'
  | 'source-changed'
  | 'replaced'
  | 'renderer-unavailable';

export interface TransientDocumentPreviewPresentation {
  readonly announceCleared: string;
  readonly announceShown: string;
  readonly visualLabel: string;
}

export type TransientDocumentPreviewRequest =
  | Readonly<{
      kind: 'show';
      ownerToken: string;
      sourceDocument: Document;
      previewDocument: Document;
      affectedEffectNodeIds: readonly string[];
      presentation: TransientDocumentPreviewPresentation;
      onCleared?: (reason: TransientDocumentPreviewClearReason) => void;
    }>
  | Readonly<{
      kind: 'clear';
      ownerToken: string;
      leaseToken: string;
    }>;

export interface TransientDocumentPreview {
  readonly ownerToken: string;
  readonly leaseToken: string;
  readonly sourceDocument: Document;
  readonly documentId: string;
  readonly baseRevision: number;
  readonly renderRevision: number;
  readonly previewDocument: Document;
  readonly affectedEffectNodeIds: readonly string[];
  readonly presentation: TransientDocumentPreviewPresentation;
  readonly onCleared?: (reason: TransientDocumentPreviewClearReason) => void;
}

export function createTransientDocumentPreview(
  currentDocument: Document | null,
  request: Extract<TransientDocumentPreviewRequest, { kind: 'show' }>,
  leaseToken: string,
  renderRevision: number,
): TransientDocumentPreview | null;
```

> **REVISION (review, 2026-09-03, north-star §11.6):** the `show` payload is **Document-only and stays that way**. CR7 Cut 1 needs rendered mask pixels — the compositor resolves a layer’s mask only through `this.resources.getMask(layer.id)` (`src/engine/Compositor.ts:2649`), so a speculative `Document` carrying `hasMask: true` would render the adjustment over the *whole* duplicate — but CR1 adds no transient resource plane for it and no optional resource payload on this request. When CR7 reaches its slot in the canvas sequence it adds the transient resource plane (a lease-keyed mask upload) as **its own additive seam** in `CanvasView`, and CR7 Cut 1 is designed against that seam and lands after it. CR1 is not amended post hoc, and no sibling may widen this request type. This is a decision, not a deferral: the answer is “CR1 is Document-only.”

`createTransientDocumentPreview` is pure and imports no store. The CanvasView action reads `useEditorStore.getState().document` once and passes that live object as `currentDocument`. The helper admits `show` only when all are true: `currentDocument` is the exact `sourceDocument` object; source/preview IDs are equal; source/preview committed revisions are equal; widths/heights/DPI are equal; the preview is a different object; `leaseToken` is a non-empty, per-admission value; and `affectedEffectNodeIds` are unique strings. CanvasView—not the mapper—mints that lease token, allocates the next unique transient render revision with the existing allocator, and tests `isTransientRenderRevision(renderRevision)` (a safe integer `< -1`, never reserved `-1`), not merely “negative.” The helper produces the compositor-only object `{...previewDocument, revision: renderRevision}`.

Add to `CanvasActions`:

```ts
type TransientDocumentPreviewActionResult =
  | Readonly<{ code: 'shown'; leaseToken: string }>
  | Readonly<{ code: 'cleared' | 'occupied' | 'stale' | 'unavailable' }>;

previewTransientDocument: (
  request: TransientDocumentPreviewRequest,
) => TransientDocumentPreviewActionResult;
```

In CanvasView, declare `transientDocumentPreviewRef` immediately after `lookPresetPreviewRef`. Beside the existing look presentation state (`CanvasView.tsx:1266`), add a small Canvas-local React presentation state containing `leaseToken`, `visualLabel`, and a monotonic announcement sequence. Ref-only state is forbidden because a ref cannot truthfully drive the DOM attribute, chip, or live text. Show/clear updates the ref, React presentation state, dirty flag, and cache invalidation in one action; tests observe both the compositor input and React presentation state.

A private `clearTransientDocumentPreview(ownerToken, leaseToken, reason)` must null the ref before calling `onCleared`, invalidate `affectedEffectNodeIds` through `resourceBridge.invalidateEffectCaches`, mark dirty, and require **both** tokens when a lease exists. `ownerToken` is the stable proposal/source fingerprint; `leaseToken` is freshly minted for every successful admission. An earlier StrictMode/effect cleanup with the same owner but an old lease therefore returns `stale` and cannot clear the re-admitted frame. Admission invalidates those IDs once before the first speculative render as well: update/toggle/remove can reuse a committed node ID with different semantics, so cleanup cannot be limited to newly created nodes.

The action result table is binding:

| Request/state | Result and effect |
|---|---|
| valid `show`, renderer available, no human-owned visual conflict | clear the prior transient/manual automated audition as `replaced`, mint a new lease, install it, return `{code:'shown', leaseToken}` |
| `show` fails object/ID/revision/dimensions/DPI/canonical fence | `{code:'stale'}`; do not replace a newer valid lease |
| `show` while History scrub or Before/After comparison is active | `{code:'occupied'}`; keep the human-owned view and do not announce success |
| `show` with missing/lost renderer | clear any active lease as `renderer-unavailable`, return `{code:'unavailable'}` |
| `clear` matches owner and lease | clear once, return `{code:'cleared'}` |
| `clear` when no lease exists | idempotent `{code:'cleared'}` with no callback |
| `clear` mismatches either token | `{code:'stale'}` with no state, cache, callback, or announcement change |

The Canvas root gets exactly:

```tsx
data-transient-document-preview-active={livePreview ? 'true' : undefined}
```

That attribute means the exact fenced speculative document is the compositor input now. It must disappear in the same frame as a clear/stale decision; it is not a declaration that a proposal merely exists.

### 3.2 Render precedence and collision policy

CR1 keeps one visible speculative source, not layered guesses.

> **REVISION (review, 2026-09-03, north-star §11.5):** this section named only history scrub and Before/After comparison as competitors, while CR4 adds a run-checkpoint comparison, CR8 stages a Guard candidate and depends by name on a canvas pointer-down revocation CR1 never specified, and CR6 adds an overlay. §3.2 is now the program’s **render-precedence matrix**: it names every occupant of the canvas’s one speculative source and the outcome for each pair, and later lanes cite this table instead of inventing their own precedence.

| Occupant of the one speculative source | Owner | What a *starting* occupant does to an active CR1 lease | What `show` does while that occupant is active |
|---|---|---|---|
| Transient proposal document | CR1 | replaces its own prior lease as `replaced`, new lease token | re-admits against the still-current fence |
| Effect solo preview (`previewEffectSolo`) | shipped | clears the lease as `replaced` | admission clears effect solo first |
| Look preset preview (`previewLookPreset`) | shipped | clears the lease as `replaced` | admission clears look preset first |
| Layer blend preview (`previewLayerBlendMode`) | shipped | clears the lease as `replaced` | admission clears layer blend first |
| History scrub (`previewHistorySnapshot`) | shipped | clears the lease before any non-null scrub installs | refuses `occupied`; nothing is announced |
| Before/After effect comparison | shipped | clears the lease before its next render | refuses `occupied` |
| Run-checkpoint comparison | CR4 Half B (owns `Compositor` / `effectComparison`) | clears the lease before it installs | refuses `occupied` |
| Staged Guard candidate | CR8 | clears the lease as `replaced` | refuses `occupied` |
| Marks / findings overlay | CR6 | **not an occupant** — a non-exclusive overlay layer drawn over whatever the slot holds | unaffected; neither refuses nor clears |

The rule the matrix encodes: a **human-owned view** (history scrub, Before/After, CR4’s checkpoint comparison, CR8’s staged candidate) wins the race — the agent frame refuses with `occupied` and announces nothing — while an **automated audition** (effect solo, look preset, layer blend, an older proposal frame) yields with `replaced`.

1. A successful `previewTransientDocument(show)` clears effect-solo, look-preset, and layer-blend preview refs through their existing cleanup paths, including cache invalidation. If History scrub or Before/After comparison is already active, admission refuses as `occupied` instead of claiming exact proposal pixels.
2. The render selection becomes transient document → effect solo → look preset → layer blend → committed document. `previewHistorySnapshot` (`CanvasView.tsx:4289-4295`) clears an active transient lease before installing any non-null history scrub. Enabling either comparison flag (`CanvasView.tsx:2135-2141`) does the same before its next render. Tests cover both directions: occupied-before-admission refuses; started-after-admission clears before different pixels render.
3. Any later manual preview action clears the transient lease as `replaced` before taking its own slot. The `onCleared` callback lets Agent Run exit phone peek and show `Show on Canvas` again; it never auto-reasserts over the user’s explicit audition.
4. Document object change, ID/revision drift, active tab/document replacement, Canvas teardown, or renderer/context unavailability clears the lease. An ABA object with the old ID/revision but a different identity is stale.
5. No viewport, selection, active-layer, layer-panel, or History state changes just because a speculative document renders. The Layers panel intentionally continues to show the committed graph.
6. **Canvas pointer-down revocation (CR1 owns it; CR8 depends on it by name).** A pointer-down on the canvas outside the peek strip and outside the marked controls synchronously clears the active lease as `replaced` **before** the event is handed to the canvas tool, so no tool ever begins work against speculative pixels and no stale `data-transient-document-preview-active` survives the gesture. The `onCleared` callback returns the workspace to review with `Show on Canvas`; the pointer-down never approves, rejects, or resolves anything. Pointer-down inside the marked controls or the peek strip is theirs and clears nothing.

### 3.3 Byte-identical after-shape extraction

Create three family-specific modules; do not consolidate their subtly different binding semantics:

- `src/lib/automation/agent/layer/agentEffectDocumentMutation.ts`: move `exactDataBinding`, `documentBinding`, `target`, `afterDocument`, and `validPlannedDocument` byte-for-byte from `agentEffectExecution.ts`; export the minimum names needed by the executor and mapper.
- `src/lib/automation/agent/layer/agentAdjustmentDocumentMutation.ts`: move `resolvedDocumentBinding`, `layerBindingForHandle`, `targetLayer`, and `buildAfterDocument` byte-for-byte from `agentAdjustmentExecution.ts`.
- `src/lib/automation/agent/layer/agentLayerPropertiesDocumentMutation.ts`: move `layerAfterPlan`, `canApplyPlan`, and `buildAfterDocument` byte-for-byte from `agentLayerExecution.ts`.

“Byte-for-byte” applies to the function bodies and comments except the required export name. The executors become the first consumers of the moved helpers. Their gate, active check, store read, lock, selection refusal, history-witness construction, exact command, receipt, and result-code mapping stay in their original modules. The existing executor test files are run unchanged and are not edited.

Move or define each helper module’s closed **mutation-rejection subset type** beside the helper, then let the executor’s public execution-code type include/re-export that subset without changing its public values. No helper may import its executor, even as a type-only cycle, and the mapper’s transitive graph must not reach an executor.

Do not merge the effect and adjustment document-binding validators: effect checks all own names as well as enumerable keys (`agentEffectExecution.ts:21-40`), while adjustment has its own descriptor/symbol shape. A cleanup here could retarget hostile/stale input.

Also extract only `isCanonicalAfter` from `src/lib/automation/agent/execution/agentExactStoreCommand.ts:161-180` into `src/lib/automation/agent/execution/agentCanonicalDocumentAfter.ts`, exporting it as `isCanonicalAgentDocumentAfter`. Its body moves byte-for-byte except for the name/export and continues to be called by `executeExactAgentDocumentCommand`; the preview mapper becomes its second consumer. This validator is a pure shape invariant, not an execution gate. `agentExactStoreCommand.ts` changes only to import it, and the existing `agentExactStoreCommand.test.ts` remains untouched and green. A new focused validator test pins dimensions/DPI, binary selection/profile storage, layer uniqueness/type, active-layer validity, and normalized parentage/clipping.

### 3.4 The closed proposal-to-Document mapper

Create `src/lib/automation/agent/review/agentProposalPreviewDocument.ts`, using the existing binding `agent/review/` topic (`AGENTS.md:152`). Move `PROPOSAL_PREVIEWABLE_FAMILIES`, `ProposalPreviewableFamilyV1`, and the closed three-family `ProposalPreviewableRequestV1` there so the UI-neutral mapper never imports `automationRuntime`. In `proposalPreviewCoordinator.ts`, redefine the broader `AgentProposalPreviewRequestV1` as that previewable union plus its existing nine rejected variants, then re-export the moved previewable names for compatibility. This prevents a mapper from accidentally accepting a coordinator-only refusal request.

Proposed result:

```ts
export type AgentProposalPreviewDocumentResultV1 =
  | Readonly<{
      code: 'derived';
      family: ProposalPreviewableFamilyV1;
      document: Document;
      affectedEffectNodeIds: readonly string[];
    }>
  | Readonly<{
      code: 'rejected';
      reason:
        | 'invalid-effect'
        | 'invalid-adjustment'
        | 'invalid-properties'
        | 'document-changed'
        | 'revision-changed'
        | 'handle-invalid'
        | 'target-locked'
        | 'target-incompatible'
        | 'selection-active'
        | 'semantic-constraint'
        | 'after-invalid'
        | 'no-op';
    }>;

export function deriveAgentProposalPreviewDocumentV1(
  sourceDocument: Document,
  request: ProposalPreviewableRequestV1,
): AgentProposalPreviewDocumentResultV1;
```

The dispatcher repeats the family’s strict parser and binding/target/no-op checks, plus the existing active-selection refusal for `manage-effect` and `add-adjustment` only, then calls only the extracted after-shape helper. It passes every derived shape through `isCanonicalAgentDocumentAfter`; failure returns `after-invalid`. It reports every effect node ID whose presence or semantics differ from the source: new nodes for add, and the existing node ID for update/toggle/remove. It does not hand-construct nodes/layers, change `activeLayerId`, or invent a selection refusal for `set-layer-properties`. A rejected result is terminal for display and never means “try the executor branch.” Hostile getters/prototypes/symbols must fail closed through the existing validators.

The rejection matrix follows the executors rather than a made-up common policy:

| Family | Binding and target rules the mapper repeats |
|---|---|
| `manage-effect` | document binding exact; layer handle must match the proposal; raster/group/**adjustment** layer targets allowed; locked layer refused; active selection refused; effect action/index/op and no-op semantics preserved (`agentEffectExecution.ts:37-71,74-83`) |
| `add-adjustment` | document binding exact; layer handle exact; only raster/group layer targets; locked layer refused; active selection refused; adjustment layers incompatible (`agentAdjustmentExecution.ts:115-150,158-207`) |
| `set-layer-properties` | mutation plan resolves the proposal’s own handle; visibility/opacity/blend semantic/no-op rules preserved; **no** invented locked-layer or active-selection rejection; adjustment-layer blend and non-group `pass-through` remain invalid (`agentLayerExecution.ts:67-94,105-141`) |

The module’s transitive imports are statically guarded against `@/state/editorStore`, executor modules, `executionGate`, `agentExactStoreCommand`, `proposalPreviewCoordinator`, `withRevertedDocumentState`, and receipt/witness modules. Importing the pure `agentCanonicalDocumentAfter.ts` is the only allowed edge into the `execution/` topic, and its own authority test proves that module has no store/history/gate/executor import.

### 3.5 Cut 1 — document targets appear immediately

For `runSource === 'local-planner'`, when the pending review with a non-null preview request mounts:

1. If family is document-target `manage-effect` with `action: 'add'`, or document-target `add-adjustment`, derive immediately from `pendingProposalReview.document`.
2. Build a stable owner token from local fields: `canvas-reply:${runId}:${actionId}:${document.id}:${document.revision}`. It identifies the proposal/source lineage but is **not** a lease. Canvas mints a unique per-admission `leaseToken`; neither token is persisted or sent.
3. Call `actions.previewTransientDocument({kind:'show', ...})` in a layout/effect lifecycle, never during React render. Store the returned lease token. Only `{code:'shown'}` sets Agent UI active state; on phone, success narration waits for effective peek and a reachable canvas (§4.2).
4. Mount the new focus twin at the same condition that currently mounts local `ProposalPreviewControls`; do not wait for a Preview click.
5. During the Cut 1 checkpoint only, layer-target effect/adjustment and all set-layer-properties local base previews still call the current branch. Provider and Compare paths are unchanged.
6. Run the Cut 1 focused gates before expanding the dispatcher.

### 3.6 Cut 2 — all three local previewable families use the seam

Extend the same dispatcher and parity matrix to:

- layer-target `manage-effect`: add, update, toggle, and remove;
- layer-target `add-adjustment` on eligible raster/group targets;
- `set-layer-properties`: visibility, opacity, eligible blend mode, and combinations.

Then remove the Cut 1 local staging predicate. At shipped Cut 2, every ordinary local base preview request in `PROPOSAL_PREVIEWABLE_FAMILIES` is derived and offered to the Canvas slot; none invokes `requestPreview`. The current branch remains callable only from provider base Preview and all Compare Options variants. Keep its code until CR3 removes the latter consumer.

The exact local copy is:

- Canvas visual label: `Showing on canvas · Not applied`
- Focus twin text while active: `Canvas Preview: Showing, Not Applied`
- Re-show button after a user replacement/Escape: `Show on Canvas`
- Derivation busy: `Showing proposal on canvas…`
- Review detail: `This is a local, uncommitted view of the exact proposal. Approve is still required.`
- Entry live sentence: `Showing {title} on {target} on the canvas. Nothing has been applied, and History is unchanged.`
- Clear live sentence: `Canvas preview closed. The committed document is showing.`
- Failure: `This proposal can’t be shown on the canvas. Nothing changed; review its exact values before approving.`

`{title}` and `{target}` come only from the existing closed local humanization at `proposalReview.ts:111-177` (`proposalReviewDetails` begins at :111; `target` is built at :124-131, `title` at :175); provider prose is never echoed. Copy lives in `workspace/copy.ts` and is imported by tests.

> **REVISION (review, 2026-09-03, north-star §11.3):** CR1’s copy module also owns the **program verb table** — one string per action class for every Canvas Reply lane, because seven siblings had proposed five verbs for one commit slot and four for one return slot:
>
> | Action class | The one string | Notes |
> |---|---|---|
> | approve what the canvas is showing (pre-commit) | `Approve` | the shipped verb; CR3’s `Apply <N>%`, CR5’s `Apply "<label>"`, CR7’s `Apply to Selection` and CR8’s `Apply` all collapse to this verb |
> | post-commit verdict on an applied edit | `Keep` | unchanged: `Keep Result` / `Keep Edit` today; never used for a pre-commit control |
> | return to the committed canvas, keeping the run and the proposal | `Back to Review` | fixed by CR1; a caller may not override it |
> | cancel and close the surface | `Cancel` | **`Cancel Preview` is not a string** |
> | reopen a saved version | `Put Back` | **`Restore` is not a string** |
>
> Only the commit verb is caller-supplied (§4.3); the other three are fixed constants. CR1’s own caller supplies `Approve` for the peek strip’s primary control — the same shipped string as the desktop review body’s `Approve` button — and it calls exactly today’s `resolvePendingProposalReview('approve')`; no existing Approve control, copy or pin changes. `Keep` stays the post-commit verdict verb. (Orchestrator decision 2026-09-03, correcting an earlier draft of north-star §11.3 that said "commit = Keep".)

### 3.7 Approval and teardown lifecycle

The active lease is set only by a successful Canvas admission and clears synchronously, guarded by the stable owner token **and the exact returned lease token**, on:

- Approve, before calling the existing `resolvePendingProposalReview('approve')`;
- Start Over/revise, Stop, and proposal rejection;
- selecting `Committed Canvas` in the frame picker;
- a new action ID/pending review replacing the old one;
- goal edit;
- document/tab/object/revision change;
- another Canvas audition taking the slot;
- renderer/context unavailable;
- Agent Run unmount or workspace close.

Clearing never resolves the proposal. Escape from the marked preview controls means “stop showing this frame and return to review,” not reject, revise, Stop, close the workspace, or Undo; Canvas-focused Escape remains editor-owned. Approve clears the speculative frame first, then uses today’s unchanged action. If the checked executor rejects because the source changed between preview and click, its current refusal wins; the canvas frame is not evidence that can weaken the commit fence. Re-admitting the same owner always receives a new lease; a delayed cleanup holding the prior lease must return `stale` and leave the new frame intact.

### 3.8 After-shape equality proof

Add `agentProposalPreviewDocument.parity.test.ts` and prove, per family/target/action:

1. Build a source document and exact request.
2. Install the same source object only for the executor half.
3. Control the complete UUID stream with the family-specific matrix below. The current closed Agent ops exclude seeded definitions (`src/lib/automation/agent/agentEffect.ts:36-46`; `src/lib/automation/agent/agentAdjustment.ts:9-15`), so spy on `Math.random` and require **zero calls** instead of merely stubbing it.

   | Successful shape | Derivation UUID stream | Executor UUID stream |
   |---|---|---|
   | layer-target effect or adjustment add | `[nodeA]` | `[witnessNode, nodeA]` |
   | document-target effect or adjustment add | `[nodeA, adjustmentLayerA]` | `[witnessNode, nodeA, adjustmentLayerA]` |
   | effect update/toggle/remove | `[]` | `[witnessNode]` — `executeAgentManageEffectV1` computes `frozenParams` via `createAdjustmentNode(effect.op)` unconditionally at `agentEffectExecution.ts:79`, before the `action === 'add'` ternary decides whether a witness is built, so the executor stream always consumes one node ID |
   | layer properties | `[]` | `[]` |
4. Capture `onExactPublication.after` (the unbumped executor after-shape) and `.published`.
5. Assert the mapper’s `document` deep-equals `.after` with no normalization and no ignored IDs.
6. Assert `.published` deep-equals that same shape with **only** `revision === source.revision + 1`; the Canvas-render copy deep-equals `.after` with **only** its unique negative transient revision.
7. Assert source document, source layers, store document, History, and unrelated layer references remain unchanged by derivation. For update/toggle/remove, assert the affected existing node ID is invalidated before speculative render and again on clear; for add, assert the fresh node ID receives the same treatment.
8. Run a separate rejection-parity table because `onExactPublication` is unavailable when execution refuses. Assert each shared parser/binding/selection/lock/target/semantic/no-op input maps to the corresponding executor refusal and mapper rejection, including the family differences in §3.4. Then inject a structurally non-canonical helper result and require mapper-only `after-invalid` before any Canvas call.

“Exact” is fully decided here: the preview and commit use the same parsed proposal, binding/target/value semantics, graph transform, and resulting pixels through the shared builder and canonical-after gate. Transient and committed node/layer IDs are freshly minted and non-authoritative; execution **never** reuses preview IDs. Parity controls the mint stream only to prove the common algorithm in one test. Cross-time identity equality is explicitly refused because it would turn presentation state into execution input and require a separate one-use identity authority contract.

## 4. Phone form

This section is the inherited **CR1 phone peek contract**. CR2–CR9 cite it rather than inventing another narrow-screen posture.

### 4.1 State ownership

> **ORCHESTRATOR ADDITION (2026-09-03, review finding):** the Shell→AppShell request channel was only gestured at. The contract is: AppShell owns `const [agentSheetMode, setAgentSheetMode] = useState<Readonly<{ mode: 'review' | 'peek'; insetPx: number }>>({ mode: 'review', insetPx: 0 })`, derived today from `useNarrowAgentViewport()` alone (`AppShell.tsx:441-454`); it passes down `sheetMode: 'review' | 'peek'` and `onRequestSheetMode: (request: Readonly<{ mode: 'review' | 'peek'; insetPx: number }>) => void` to `AgentWorkspaceShell` (and `insetPx` to the peek context). Shell requests `{mode:'peek', insetPx}` after measuring the dormant host; rollback on `occupied` / `stale` / `unavailable` is Shell calling `onRequestSheetMode({mode:'review', insetPx: 0})`. AppShell applies the request atomically in one state commit and never derives peek on its own; a wide viewport ignores peek requests (returns to `review`). The implementation lane names these two props exactly.

Create `src/ui/automation/agentRun/workspace/AgentWorkspacePeekContext.tsx`. `AgentWorkspaceShell` owns the registration and `peekRequested` state; `AppShell` owns the **single effective presentation snapshot** because it already owns backdrop/background isolation. Shell receives that same `effectiveSheetMode` as a prop, so modal semantics and canvas isolation change in one AppShell render rather than through an unsynchronized passive mirror.

```ts
type AgentWorkspaceSheetMode = 'review' | 'peek';

interface AgentWorkspacePeekRegistration {
  readonly ownerToken: string;
  readonly leaseToken: string;
  readonly title: string;
  readonly target: string;
  readonly active: boolean;
  readonly requestCommittedFrame: () => void;
  readonly requestProposalFrame: () => void;
  readonly approve: () => void;
  readonly returnToReview: () => void;
}

interface AgentWorkspacePeekContextValue {
  readonly effectiveSheetMode: AgentWorkspaceSheetMode;
  readonly peekHost: HTMLElement | null;
  readonly registerPeek: (
    registration: AgentWorkspacePeekRegistration,
  ) => () => void;
}
```

The child registers one owner-and-lease-tokened presentation and returns an unregister cleanup. Registration carries existing callbacks; it mints no authority. Shell always renders a dedicated `peekHost` sibling **outside** the review subtree and exposes that exact element through context; `AgentCanvasReplyControls` uses `createPortal` into it in peek. The host carries `data-automation-workspace-host="true"` and remains inside the Shell boundary. The same `AgentRunWorkspace` subtree stays mounted.

`AppShell` stores only `{mode, insetPx}` for the active sheet, never proposal data or callbacks. One state update changes all of: whether the backdrop is rendered, whether the canvas stage is isolated/inert, the `effectiveSheetMode` prop passed to Shell, and `--agent-canvas-reply-peek-inset`. Tests reject both impossible combinations: a `role="region"` peek with an inert/backdropped canvas, and a modal dialog with an operable background.

### 4.2 Entry, exit, and modality

- Ordinary `presentation === 'sheet'` remains the current full-height modal dialog.
- On phone, successful derivation sets `peekRequested`; the speculative Canvas action does **not** run while text input, IME composition, an open listbox, or a foreign modal owns interaction. “Foreign modal” excludes the owning Agent sheet. Shell rechecks on `focusout`, `compositionend`, the registered listbox-close callback, and foreign-dialog close; unregister/proposal replacement cancels the request. There is no indefinite “until settled” promise without an event.
- Shell mounts the dormant peek host, measures it, remembers the exact review/focus trigger, and asks AppShell for the one atomic `{mode:'peek', insetPx}` transition. After that effective snapshot commits and the canvas is reachable, the workspace layout effect calls `previewTransientDocument(show)`. Only `{code:'shown'}` moves focus — to the peek host `role="region"` (`tabIndex={-1}`, `{preventScroll:true}`), **never to the primary commit control**, so a key still being pressed to dismiss the keyboard cannot resolve consent; that control stays one Tab away and §4.4's native-activation rule stands — and publishes the entry narration. A test asserts `document.activeElement` is the peek host, not the commit control, after entry. `occupied`, `stale`, or `unavailable` rolls AppShell back to review and exposes the exact failure state; it never announces inaccessible pixels.
- In effective peek, AppShell removes backdrop and canvas isolation in the same render that Shell removes `role="dialog"`, `aria-modal`, and modal focus containment. The peek host is `role="region" aria-label="Agent Preview Controls"`.
- The **entire current review column**—header with Ledger/Close plus body—and the separate ledger subtree remain mounted but receive both `inert` and `aria-hidden="true"` and are visually hidden. The peek host is their sibling, never their descendant. Tests prove Ledger and Close disappear from the accessibility tree and tab order.
- Exit is ordered: close any frames popup; clear the exact owner+lease; atomically restore `{mode:'review', insetPx:0}`; wait for the review subtree to lose inert/`aria-hidden`; then focus the proposal heading, remembered trigger, or `Show on Canvas`. `Committed canvas`, `Back to Review`, and strip-owned Escape use this same restoration path. They preserve the run/proposal and never call reject/Stop/close/Undo.
- Approval first closes the popup and clears the exact lease, restores presentation, then calls the existing approve handler exactly once. The next stage’s existing focus policy wins.
- Drift, proposal replacement, Canvas failure, or unmount exits peek immediately. Breakpoint crossing at 899/900 px preserves the same run, proposal, and preview lease; desktop presents the normal column, and returning to phone re-enters peek only through the same guarded transition.

### 4.3 Geometry at 375 × 812

- Root remains `right: 0`, width `min(520px, 100vw - --toolbar-w)` = **323 px** at 375 px. Peek explicitly replaces the current `fixed inset-y-0` geometry with `top:auto`, `bottom:var(--statusbar-h)`, `height:auto`, and a bounded `max-height`; no top/bottom overconstraint is allowed.
- Layout is a **composition contract**, not a fixed row. The strip has exactly four slots and every later lane fills them rather than redesigning the strip:

  1. **identity/summary slot** — caller-supplied; CR1 supplies the truncating frame-picker chip (§5.2). A caller may put a sentence here instead (CR6’s finding) as long as the chip stays reachable.
  2. **primary commit control** — one native `type="button"`; the caller supplies its label from §3.6’s program verb table (CR1 supplies `Approve`).
  3. **secondary return control** — label fixed by CR1 as `Back to Review`; a caller may not rename it.
  4. **one optional third control** — caller-supplied (CR4’s `Ask before each edit`, CR7’s `Keep Ring Selection`); at most one, and it may never be a second commit.

  No slot beyond the fourth, no second chip (§5.2), and no fixed height: **the measured block size is the published inset** (next bullet). At 375×812 with CR1’s own three controls it happens to render as one non-wrapping row of roughly 72 px — an observation, not a contract.

  > **REVISION (review, 2026-09-03, north-star §11.3):** the strip was previously fixed as “one truncating frame-picker chip plus native `Approve` and `Back to Review` controls … one **72 px** non-wrapping row,” while CR3, CR4, CR5, CR6, CR7 and CR8 each redefine its contents — five verbs for one commit slot and four for one return slot. The fixed row, the fixed height and the caller-fixed commit label are deleted in favour of the four slots above and §3.6’s verb table.

- Every target is at least 44×44 px. At compact height, 200% page zoom, or a caller that fills all four slots, the strip may wrap; no control may clip.
- A `ResizeObserver` on the strip reports its real border-box block size. Shell measures before entering effective peek and AppShell publishes that exact pixel value as `--agent-canvas-reply-peek-inset`; later wraps/padding changes update it. The avoidance inset is never hard-coded to 72 px. Clear it to `0px` outside peek.
- CanvasView offsets its bottom zoom/view and selection controls by that variable (`CanvasView.tsx:7583-7670`). `NotificationCenter` offsets its separately owned history trigger/panel at `src/ui/canvas/overlay/NotificationCenter.tsx:111-120`. The test asserts strip, status bar, zoom, selection, and notification rectangles do not intersect.
- At 375×812, usable canvas must retain at least **96×96 CSS px**. Repeat at 390×420 and 200% page zoom with a **64×64 CSS px** minimum; every filled slot remains visible, no horizontal or vertical document overflow appears, and the observed inset equals the strip’s measured block size.
- The current document does not opt into a nonzero iOS safe-area viewport. CR1 does not silently widen scope to `index.html`; measuring the complete rendered strip means any existing/future padding is included, but real notch insets remain explicit integration debt in §12.

### 4.4 Keyboard labels on phone

The strip visibly pairs the primary commit control (`Approve`, §3.6) with `Enter` and `Back to Review` with `Esc`, but these are not global shortcuts:

- plain Enter commits **only** through browser-native activation of the focused, labelled `type="button"` primary commit control, which calls the unchanged `resolvePendingProposalReview('approve')`. CR1 adds no plain-Enter keymap and no mapped-root relay;
- the frame-picker chip keeps native Enter/Space button behavior and opens its listbox, so Enter must not approve while that chip is focused;
- Cmd/Ctrl+Enter retains the current workspace approval behavior;
- Escape is owned only by the marked strip or its portals. Priority there is open frames listbox → open Compare UI → preview return-to-review → existing shell close; Canvas-focused Escape remains editor-owned.

Touch has a labelled tap for every filled slot. No hover, swipe, long-press, or ambient gesture resolves anything.

## 5. Keyboard and screen-reader form

This section is the inherited **CR1 Canvas Reply AT contract**.

### 5.1 One announcement channel, five persistent regions

Generalize the existing look-preview live node at `CanvasView.tsx:7026-7031` into the atomic transient-preview channel. Keep `aria-live="polite"` and the total persistent live-region count at exactly five. Feed it a monotonic semantic event (`shown` or `cleared`) from the Canvas-local presentation state, update its text once per accepted transition, and deduplicate repeated events as the existing narration channel does (`src/ui/automation/agentRun/run/RunNarrationLiveRegion.tsx:51-81`). **Do not synchronously clear then set**: React may batch away the empty commit. Entry occurs only after successful admission—and, on phone, effective peek; clear occurs once for the active lease. Neither updates on rAF renders.

On admission, clear competing look/effect/blend announcements along with their refs. A replacement audition announces its own current truth; two preview sentences must never describe different pixels simultaneously. Conditionally mounted visible `role="status"` elements are not accepted as the sole announcement mechanism.

### 5.2 Visual chip and focus twin

CanvasView renders only the generic visual label supplied in the request, with the existing small raised-affordance treatment, `pointer-events-none`, and `aria-hidden="true"`. It must not import Agent icons/copy/components or become focusable.

Create `src/ui/automation/agentRun/proposal/AgentCanvasReplyControls.tsx` as the accessible twin in the lazy Agent tree. It renders at the decision seam on desktop/review and uses `createPortal(context.peekHost)` in effective peek, so it never becomes a descendant of the inert review subtree:

- trigger text while active: `Canvas Preview: Showing, Not Applied`;
- accessible name: `Agent preview: {title} on {target}. Nothing applied.`;
- 44 px target and `.focus-ring`;
- `aria-haspopup="listbox"`, `aria-expanded`, and `aria-controls` pointing to `agent-canvas-reply-frames`;
- listbox label `Canvas preview frames`;
- CR1 options: `Current proposal — not applied` and `Committed canvas`, one selected at a time;
- arrow keys change active option; Enter/Space selects; Escape closes the listbox and returns focus without also closing the preview;
- choosing committed uses §4.2’s ordered restore path and preserves review; choosing current proposal re-derives/re-admits against the still-current fence and receives a new lease;
- DOM root carries `data-automation-workspace-host="true"` and `data-agent-canvas-reply-controls="true"` so editor shortcuts yield even when portaled into the peek host.

> **REVISION (review, 2026-09-03, north-star §11.2):** `AgentCanvasReplyControls` is **the single on-canvas chip + listbox host for the whole program**, and it is a **composition contract**, not a closed list of CR1 options. The old sentence (“CR3 may add strength frames, CR4 may add run-history frames, and CR5 may add fan frames … They must not change the button/listbox semantics”) named no extension point, so CR4 designed a second chip (`AgentInstantHistoryChip.tsx`) and CR8 asked the orchestrator for two renderers that do not exist. The contract is:
>
> ```ts
> export interface AgentCanvasReplyFrameV1 {
>   readonly id: string;                 // unique within the host
>   readonly label: string;              // the option's visible text
>   readonly thumbnailUrl?: string;      // optional; the listbox stays text-first
>   readonly onAudition: () => void;     // display this frame; never commits
>   readonly onCommit: () => void;       // the caller's own commit path
> }
>
> export interface AgentCanvasReplyFrameGroupV1 {
>   readonly id: string;                 // one per registering lane/surface
>   readonly label: string;              // rendered as the option-group label
>   readonly frames: readonly AgentCanvasReplyFrameV1[];  // ordered
> }
>
> registerFrameGroup: (group: AgentCanvasReplyFrameGroupV1) => () => void;
> ```
>
> Callers register **frame groups**; the host renders each as an option group inside its **one** listbox, in registration order, with CR1’s own group (`Current proposal — not applied`, `Committed canvas`) always first. `onAudition` fires on selection and never commits; `onCommit` is reached only through the strip’s primary commit control or the caller’s own surface. CR4’s run-history filmstrip is a frame group inside this host, **not a second chip**; CR3’s rail and CR5’s fan publish frame descriptors into it; CR8’s two “exact mount paths” collapse to this one host. No sibling changes the host’s button/listbox semantics, mounts a second chip, or lets focus or hover select a commit. Unregistering a group while one of its frames is displayed clears the transient lease through §3.2’s policy and returns the selection to `Committed canvas`.

### 5.3 Focus behavior

- Desktop proposal arrival does not steal focus; the current pending-proposal heading/focus policy remains. The canvas change is announced politely.
- Phone collapse deliberately moves focus out of the soon-inert **review subtree** to the portaled peek host region (never directly to the primary commit control) as §4.2 describes.
- Every future hover audition using this seam must expose the same behavior on focus, plus a labelled tap. Blur/pointer leave may change only the displayed frame, never approve it.
- Within the marked controls only, Escape priority is: close an open frames listbox → close Compare Options if open → clear active canvas preview/return to review → current shell close behavior. Each layer handles and stops the event it owns. Canvas-focused Escape never enters this chain.
- Focus never moves to the Canvas visual chip. `aria-controls="canvas-workspace"` may be added to the frame option/trigger only if it references the existing focusable canvas root; it does not imply the canvas is a dialog.

## 6. Byte contract

### 6.1 Root and placement

- `AgentCanvasReplyControls.tsx`, `AgentWorkspacePeekContext.tsx`, and other files under `src/ui/automation/agentRun/` use the existing `agent-run` / emitted `agent-lazy/` family (`vite.config.ts:282`).
- The new files under `src/ui/automation/agentRun/**` (`AgentCanvasReplyControls.tsx`, `AgentWorkspacePeekContext.tsx`) need **no pin at all**: the existing `agent-run` prefix pin at `vite.config.ts:282` already covers that directory.
- Before editing `vite.config.ts`, run the §10 import-owner audit for every new Agent-lib module. The review mapper is expected to be fetched by Agent Run and may need an exact `agent-run` pin. The three after-shape helpers and canonical validator already feed execution/local/procedure/ghost callers; pin each to the **existing family of the import owner that fetches it**, or leave it in the caller-owned shared graph if the emitted report proves that is the current policy. Prefix spelling is not evidence of ownership (`docs/agents/bundle-audit.md:101-115`).

  > **REVISION (review, 2026-09-03, north-star §11.7):** the review asked for `vite.config.ts` to move to the negative list. North-star §11.7 overrides that for this lane: **“cr1 may add exact source pins for its own new modules (it is first in the train). From cr2 onward the orchestrator owns the file.”** So CR1 keeps the file on its positive list, but only for **exact pins naming its own new modules to existing roots** — never a root, a prefix, or a sibling’s module. Every such pin is also listed in the §13 report as a one-line path list, so the orchestrator can fold it into the wave’s pin commit if the lane is rebased or split; and Binding rule 5 now stops this lane for reconciliation if a sibling or the root-reservation commit (`agent-look`, `editor-coach` — north-star §11.8) has already touched the file.
- `src/lib/shell/transientDocumentPreview.ts`, the Canvas action/ref, and the small AppShell modality mirror are necessarily eager because CanvasView/AppShell consume them. They must import no Agent module.
- **No new root is requested.** Therefore there are no `chunk-policy.ts`, `sw-build.ts`, `check-bundle-budget.ts`, or root-registration test edits.

### 6.2 Estimate and stop rules

Planning estimate: eager code adds **+0.4–1.2 kB gzip** and Agent on-demand **+0.5–1.5 kB gzip** after removal of local thumbnail controls; non-Agent on-demand should remain **0.00 kB**. That is a prediction to measure against, not a spending allowance. No image asset, model, font, or WASM is added. Reuse an icon already present in the owning emitted chunk; a new `lucide-react` member that grows shared `icons` is a stop-and-reconsider hazard. Service-worker precache gains no new root.

> **REVISION (review, 2026-09-03, north-star §4.9 + §11.1):** the sentence “the landed result must measure entry **0.00**, boot **0.00**, and install-precache **0.00 kB gzip delta**” is deleted. It contradicted the binding byte rule and this section’s own estimate, and north-star §11.1 requires every lane to delete its private 0.00 kB landing gate. The measured rule below is the whole rule.

Implementation must capture before and after with:

```sh
npm run build
npx vite-node scripts/check-bundle-budget.ts
```

Report entry / boot / install-precached / on-demand Agent Run / non-Agent on-demand, each before→after and delta, plus the shape-guard line and the install-precache root set. The stop rules, in full: **any red fence stops the lane outright**; **any family delta above `docs/agents/bundle-audit.md` §5’s 2 kB gzip threshold stops it for orchestrator escalation**; a changed boot shape guard or precache root set stops it; a measured eager delta above this section’s +0.4–1.2 kB estimate stops it for review even while green. A green fence with a stated sub-estimate eager delta is a landing, not a violation. Never raise a budget.

> **ORCHESTRATOR DECISION (2026-09-03, answers §14 Q1):** the north-star §4.9 was amended the same day. Literal zero-byte identity is not required for the eager CanvasView action/ref/render branch and the AppShell modality mirror. The binding rule is: every fence stays green, the boot shape guard and the precache root set are unchanged, and the measured eager delta is stated in the report and stays within this spec's own estimate (+0.4–1.2 kB gzip) and under bundle-audit §5's 2 kB escalation threshold. AGENTS.md's dormant-code rule still applies: the eager seam must be mounted and reachable in this lane, never parked for a later one. Any delta above the estimate stops the lane for review; a red fence stops it outright; nobody raises a budget.

## 7. Parity

**No command is re-tiered.** `manage-effect`, `add-adjustment`, and `set-layer-properties` keep their existing authority class and execution path; CR1 changes only how an uncommitted, keyless proposal is displayed. Therefore there is no `agentCommandParityDecisions.ts` row.

The required parity here is after-shape parity, not command authority: the shared-helper proof in §3.8 must show the derived canvas `Document` equals the checked executor’s unbumped `after` object, with only the Canvas’s negative render revision differing at presentation time.

## 8. Scope — file ownership

> **REVISION (review, 2026-09-03, north-star §11.12): CR1 is XL, not “M (+ cut 2)”, and the recommended shape is two sub-lanes.** Recorded as this spec’s dated sizing deviation. The named work is ~45 owned paths: edits to two files of 7,884 and 8,534 lines, an `AppShell` modality change that flips backdrop/inertness/focus-trap semantics, a new React context plus portal host, a measured `ResizeObserver` inset consumed by `CanvasView` and `NotificationCenter`, three byte-identical helper extractions plus a fourth from `agentExactStoreCommand.ts`, a 12-reason mapper, a parity suite that controls the UUID/`Math.random` stream per family, ~14 new or edited unit/component test files, and two e2e specs. The two halves have almost disjoint failure modes:
>
> | Sub-lane | Scope | Owns |
> |---|---|---|
> | **1a — derivation seam** | the three after-shape extractions, `agentCanonicalDocumentAfter.ts`, the mapper and its three test files, `transientDocumentPreview.ts` (+ tests), the `CanvasView` ref/action/render choice/data attribute/visual chip/live channel, `CanvasActionsContext.tsx`, the coordinator re-export, desktop `AgentCanvasReplyControls` and its frame-group host, Cut 1 + Cut 2, the parity and both mutation arms | `CanvasView.tsx`, `CanvasActionsContext.tsx`, `AgentRunWorkspace.tsx` (lease lifecycle), `proposalPreviewCoordinator.ts`, `ProposalPreviewControls.tsx`, `AgentRunDecisionRegion.tsx`, `AgentCanvasReplyControls.tsx`, `agent-run.browser.spec.ts`, `vite.config.ts` |
> | **1b — phone peek + AT** | `AgentWorkspacePeekContext.tsx`, `AgentWorkspaceShell` review/peek state and inert/focus/Escape, the `AppShell` isolation mirror and inset publication, `NotificationCenter` inset consumption, the four-slot peek strip and its portal, `touchConsentInvariant` additions, touch e2e | `AgentWorkspaceShell.tsx`, `AppShell.tsx`, `AgentWorkspacePeekContext.tsx`, `NotificationCenter.tsx`, `touch-agent-run.browser.spec.ts`, `AgentRunWorkspace.tsx` (peek registration only) |
>
> **1a lands before 1b and 1b rebases onto it; they are never in flight at the same time.** `AppShell.tsx`, `AgentWorkspaceShell.tsx`, `AgentWorkspacePeekContext.tsx`, `NotificationCenter.tsx` and `touch-agent-run.browser.spec.ts` are 1b’s alone and 1a never touches them; `CanvasView.tsx`, `CanvasActionsContext.tsx`, the derivation modules and `agent-run.browser.spec.ts` are 1a’s alone. The single file both need is `AgentRunWorkspace.tsx`: 1a lands the derive/admit/clear lease and the source gate, and 1b adds only the peek registration and the peek-gated narration timing on top of 1a’s landed code. 1b consumes 1a’s `onCleared` callback and action result codes; until 1b lands, phone review keeps today’s full-height modal sheet and the seam is desktop-only — the eager code is still mounted and reachable, so the dormant-code rule holds in both orders. If the orchestrator runs CR1 as a single lane, the file groups below apply unchanged and Binding rule 6’s Cut 1 → Cut 2 order governs.

### Positive list — implementation lane may create or edit

**Neutral Canvas seam**

- `.codex/cr1-canvas-reply.md` — implementation may append only a dated rule-4 deviation blockquote.
- `src/lib/shell/transientDocumentPreview.ts` — create.
- `src/lib/shell/transientDocumentPreview.test.ts` — create.
- `src/lib/shell/transientDocumentPreview.authority.test.ts` — create; neutral import-graph/static authority guard.
- `src/ui/canvas/CanvasActionsContext.tsx` — add the one neutral action/type.
- `src/ui/canvas/CanvasView.tsx` — ref, lifecycle, render choice, data attribute, visual-only chip, generalized live channel, phone bottom inset.
- `src/ui/canvas/transientDocumentPreviewWiring.contract.test.ts` — create; static import/action/ref/data/live-region guard.
- `src/ui/canvas/overlay/NotificationCenter.tsx` — consume the measured phone inset for its bottom trigger/panel only.
- `src/ui/canvas/overlay/NotificationCenter.test.tsx` — create; inherited inset/geometry behavior.

**Shared after-shapes and mapper**

- `src/lib/automation/agent/layer/agentEffectDocumentMutation.ts` — create by move.
- `src/lib/automation/agent/layer/agentAdjustmentDocumentMutation.ts` — create by move.
- `src/lib/automation/agent/layer/agentLayerPropertiesDocumentMutation.ts` — create by move.
- `src/lib/automation/agent/layer/agentEffectExecution.ts` — import-only extraction refactor.
- `src/lib/automation/agent/layer/agentAdjustmentExecution.ts` — import-only extraction refactor.
- `src/lib/automation/agent/layer/agentLayerExecution.ts` — import-only extraction refactor.
- `src/lib/automation/agent/execution/agentCanonicalDocumentAfter.ts` — create by moving the canonical-after predicate.
- `src/lib/automation/agent/execution/agentCanonicalDocumentAfter.test.ts` — create.
- `src/lib/automation/agent/execution/agentExactStoreCommand.ts` — import-only canonical-validator extraction.
- `src/lib/automation/agent/review/agentProposalPreviewDocument.ts` — create.
- `src/lib/automation/agent/review/agentProposalPreviewDocument.test.ts` — create.
- `src/lib/automation/agent/review/agentProposalPreviewDocument.parity.test.ts` — create.
- `src/lib/automation/agent/review/agentProposalPreviewDocument.authority.test.ts` — create; mapper and transitive import boundary.
- `src/automationRuntime/proposalPreviewCoordinator.ts` — import/re-export moved types and keep branch routing for provider/variants.
- `src/automationRuntime/proposalPreviewCoordinator.test.ts` — provider/Compare branch, variant serialization, restore, queue, and capture assertions; it does not own `runSource` routing.
- `vite.config.ts` — exact existing-root pins for **CR1’s own new modules only**, and only when the import-owner audit requires them; no root, prefix, or sibling changes. North-star §11.7 grants this to CR1 because it is first in the train; every pin added is also reported in §13 as a path list, and Binding rule 5 stops the lane if a sibling or the root-reservation commit has already touched the file. CR1’s `src/ui/automation/agentRun/**` files need no pin (§6.1).

**Agent Run lifecycle, copy, phone, and AT**

- `src/ui/automation/agentRun/AgentRunWorkspace.tsx` — derive/admit/clear lease, source gate, peek registration, unchanged approve resolver.
- `src/ui/automation/agentRun/AgentRunWorkspace.test.tsx` — lifecycle/base-route assertions.
- `src/ui/automation/agentRun/AgentRunWorkspace.localPlanner.test.tsx` — local source/family route matrix.
- `src/ui/automation/agentRun/run/AgentRunDecisionRegion.tsx` — mount accessible local controls at the current preview seam.
- `src/ui/automation/agentRun/run/AgentRunDecisionRegion.membership.test.ts` — update only if the new component is a pinned region member.
- `src/ui/automation/agentRun/proposal/AgentCanvasReplyControls.tsx` — create.
- `src/ui/automation/agentRun/proposal/AgentCanvasReplyControls.test.tsx` — create.
- `src/ui/automation/agentRun/proposal/ProposalPreviewControls.tsx` — retain provider branch; split local presentation.
- `src/ui/automation/agentRun/proposal/ProposalPreviewControls.test.tsx` — provider invariance and local absence, **plus a new provider-side `busy={true}` assertion pinning the retained `Rendering local preview…` copy**, which §1.6 records as currently unpinned.
- `src/ui/automation/agentRun/workspace/AgentWorkspacePeekContext.tsx` — create.
- `src/ui/automation/agentRun/workspace/AgentWorkspaceShell.tsx` — own review/peek state, inert/focus/Escape/strip host.
- `src/ui/automation/agentRun/workspace/AgentWorkspaceShell.test.tsx` — modality, identity, focus, Escape.
- `src/ui/automation/agentRun/workspace/touchConsentInvariant.test.ts` — add Shell/new controls to the scanned review surfaces and pin button-only approval/no gesture vocabulary.
- `src/ui/automation/agentRun/workspace/copy.ts` — new copy constants; existing provider copy unchanged.
- `src/ui/layout/AppShell.tsx` — mirror sheet mode for backdrop/isolation and publish phone inset.
- `src/ui/layout/AppShell.test.tsx` — modal isolation vs peek.
- `src/lib/automation/agent/run/agentRunKeymap.ts` and `.test.ts` — only if the existing Shell-close fallback requires a strip-owned preview-Escape classification; **no plain-Enter rule** and no existing chord change.
- `src/ui/automation/agentRun/hooks/useAgentRunKeyboard.ts` and `.test.tsx` — only matching preview-Escape callback wiring if the keymap change above is necessary.

**Visible proof and policy handoff**

- `tests/e2e/agent-run.browser.spec.ts` — local canvas base preview plus unchanged provider/Compare proof.
- `tests/e2e/touch-agent-run.browser.spec.ts` — 375×812 and 390×420 peek proof.
- `CHANGELOG.md` — one `[Unreleased]` user-visible entry.

### Negative list — implementation lane must not touch

- `.codex/README.md`, `PLAN.md`, `AGENTS.md`, `CLAUDE.md`, `.codex/north-star-canvas-reply.md`, and every `docs/adr/*.md`. This spec has only the narrow positive exception above.
- `scripts/chunk-policy.ts`, `scripts/sw-build.ts`, `scripts/check-bundle-budget.ts`, and root-registration tests: no new root. Only the exact existing-root pins in `vite.config.ts` are allowed.
- Existing executor tests `agentEffectExecution.test.ts`, `agentAdjustmentExecution.test.ts`, and `agentLayerExecution.test.ts`: they are untouched regression witnesses.
- Consent, allowlist, policy, trust, budgets, mutation checkpoint, commit witness, receipts, provider transports, declarations, and post-commit review modules. Exact publication is untouched except the named byte-identical validator extraction in `agentExactStoreCommand.ts`.
- `agentLocalPlanner*`, `agentPlanPresets*`, and value copy: CR2 owns “Numbers are our job.”
- strength variant scales, continuous handle, contact-sheet deletion, taste rows, and speculative readback: CR3 owns “The handle.”
- Instant posture, run rewind/filmstrip, History labels, restore points, and Keep semantics: CR4.
- fan/reel/variant queue: CR5. Pins/findings: CR6. selection/ring/segmentation: CR7. critics: CR8. project batch/version/Cull: CR9.
- Canonical e2e helper `prepareAndRunAgentGoal` (`tests/e2e/agent-run.browser.spec.ts:441-451`): CR4’s orchestrator-owned rewrite. CR1 may add a local scenario around it but does not change it.
- Any unrelated CanvasView/AgentRunWorkspace source reader listed in §1.10 unless CR1 directly falsifies its asserted string; if so, stop and report the needed ownership expansion.

## 9. Out of scope — with reasons

1. **No value inference or presets.** CR2 requires its own parser/preset and ADR analysis.
2. **No continuous strength handle and no Compare Options deletion.** Current thumbnails need arbitrary derived-document capture; CR3 owns the readback and gesture-authorship question.
3. **No plan/ghost N-frame rendering.** The current ghost stage captures one finished composite, not per-step frames (`fleet-critic.md:45-47`). CR1’s slot may host them later but does not manufacture them.
4. **No provider live-canvas route.** Provider seats are the byte-identical control arm for this lane.
5. **No fallback executor preview for local failures.** It would preserve exactly the isolation/inert/PNG behavior CR1 is retiring and could turn a semantic refusal into execution.
6. **No post-commit UI change.** Applied-result review, Keep/Undo, receipts, evidence, and run ending are CR4 or later.
7. **No Layers-panel ghost rows.** The panel intentionally reflects committed state; a speculative fake layer would misstate the model and create a second lifecycle.
8. **No generic derived-document snapshot API, and no transient resource (mask) plane.** Only Compare/CR3 presently needs arbitrary readback; adding it here widens Canvas authority and bytes without serving the first visible moment. Per north-star §11.6 the lease is **Document-only**: CR7’s masked adjustment needs uploaded mask pixels (`Compositor.ts:2649` resolves a mask only through `resources.getMask(layer.id)`), and CR7 adds that lease-keyed resource plane as its own additive seam in `CanvasView` when it reaches its slot in the train, designed against §3.1’s contract. CR1 is not amended after the fact, and no sibling widens the `show` payload.
9. **No new global/Zustand preview slice or persistence.** One owner-tokened ref and lazy component state match the transient lifetime.
10. **No swipe, hold-on-canvas, agent cursor, or animation theatre.** They collide with tools or imply work that did not occur.
11. **No large-file decomposition.** ADR 0068 says these files are transaction/authority boundaries; CR1 extracts only reusable module-scope after-shapes.
12. **No manual documentation rewrite in this implementation lane.** The user-visible changelog and orchestrator PLAN/README handoff are sufficient for this cut; the product manual should be updated by the program’s integration/docs pass after CR3 settles the final preview controls.

## 10. Acceptance criteria

### 10.1 Cut 1 acceptance

1. A local-planner document-target `manage-effect add` and `add-adjustment` proposal automatically sets `data-transient-document-preview-active="true"` when its pending review mounts; no Preview click, store document change, revision bump, History entry, isolation layer, inert app chrome, PNG encode, receipt, gate, or executor call occurs.
2. The actual Canvas pixels are rendered from the shared after-shape with a unique revision satisfying `isTransientRenderRevision` (`< -1`; never reserved `-1`). The Layers panel remains unchanged.
3. Approve synchronously clears the transient lease, calls the existing approval resolver once, and produces the existing one checked command/receipt path.
4. Source object/ID/revision drift, active selection, invalid binding, renderer unavailable, Escape, revise, Stop, replacement, and unmount all fail/clear as specified.
5. Provider base Preview and all Compare Options outputs/copy are unchanged, and the retained provider busy copy `Rendering local preview…` gains its first explicit `busy={true}` assertion (§1.6 records it as previously unpinned, so a silent deletion would go unnoticed).

Focused Cut 1 command:

```sh
npx vitest run --no-file-parallelism \
  src/lib/automation/agent/layer/agentEffectExecution.test.ts \
  src/lib/automation/agent/layer/agentAdjustmentExecution.test.ts \
  src/lib/automation/agent/review/agentProposalPreviewDocument.test.ts \
  src/lib/automation/agent/review/agentProposalPreviewDocument.parity.test.ts \
  src/lib/automation/agent/review/agentProposalPreviewDocument.authority.test.ts \
  src/lib/automation/agent/execution/agentCanonicalDocumentAfter.test.ts \
  src/lib/shell/transientDocumentPreview.test.ts \
  src/lib/shell/transientDocumentPreview.authority.test.ts \
  src/ui/canvas/transientDocumentPreviewWiring.contract.test.ts \
  src/automationRuntime/proposalPreviewCoordinator.test.ts \
  src/ui/automation/agentRun/AgentRunWorkspace.localPlanner.test.tsx \
  src/ui/automation/agentRun/proposal/AgentCanvasReplyControls.test.tsx \
  src/ui/automation/agentRun/proposal/ProposalPreviewControls.test.tsx
```

Expected: all pass; the three pre-existing executor test files have no diff.

> **REVISION (review, 2026-09-03):** four test files the §8 positive list requires the lane to create were executed by neither focused command, so “all pass” proved nothing about them and the lane could have handed off with them unwritten — including the **two authority tests that are the only proof of §3.1’s and §3.4’s static-import boundaries**. `agentProposalPreviewDocument.authority.test.ts`, `agentCanonicalDocumentAfter.test.ts` and `transientDocumentPreview.authority.test.ts` are added to Cut 1 above; those three plus `NotificationCenter.test.tsx` are added to Cut 2 below.

### 10.2 Cut 2 acceptance

1. The same statements hold for layer effect add/update/toggle/remove, layer adjustment, and set-layer visibility/opacity/eligible blend combinations.
2. No ordinary local base request for any member of `PROPOSAL_PREVIEWABLE_FAMILIES` calls `withRevertedDocumentState`, `requestPreview`, a checked executor, or `snapshotComposite`.
3. Provider base preview and Compare Options for all three families still call the isolated path. The nine rejected families never do.
4. Parity covers document/layer targets, every effect action, property combinations, no-op, stale doc/revision, handle mismatch, locked/incompatible targets, selection active, hostile records, adjustment-layer blend refusal, and group-only `pass-through`.
5. Random ID streams are controlled and literal equality ignores no field. Every affected effect-node cache—fresh or same-ID modified—is invalidated before first render and on every clear.

Focused Cut 2 command:

```sh
npx vitest run --no-file-parallelism \
  src/lib/automation/agent/layer/agentEffectExecution.test.ts \
  src/lib/automation/agent/layer/agentAdjustmentExecution.test.ts \
  src/lib/automation/agent/layer/agentLayerExecution.test.ts \
  src/lib/automation/agent/review/agentProposalPreviewDocument.test.ts \
  src/lib/automation/agent/review/agentProposalPreviewDocument.parity.test.ts \
  src/lib/automation/agent/review/agentProposalPreviewDocument.authority.test.ts \
  src/lib/automation/agent/execution/agentCanonicalDocumentAfter.test.ts \
  src/lib/shell/transientDocumentPreview.test.ts \
  src/lib/shell/transientDocumentPreview.authority.test.ts \
  src/ui/canvas/transientDocumentPreviewWiring.contract.test.ts \
  src/ui/canvas/overlay/NotificationCenter.test.tsx \
  src/automationRuntime/proposalPreviewCoordinator.test.ts \
  src/ui/automation/agentRun/AgentRunWorkspace.localPlanner.test.tsx \
  src/ui/automation/agentRun/AgentRunWorkspace.test.tsx \
  src/ui/automation/agentRun/proposal/AgentCanvasReplyControls.test.tsx \
  src/ui/automation/agentRun/proposal/ProposalPreviewControls.test.tsx \
  src/ui/automation/agentRun/workspace/AgentWorkspaceShell.test.tsx \
  src/ui/layout/AppShell.test.tsx
```

Expected: all pass with zero warnings/unhandled rejections. If §8’s sizing deviation is taken and the lane runs as 1a + 1b, sub-lane 1a runs this list without `NotificationCenter.test.tsx`, `AgentWorkspaceShell.test.tsx` and `AppShell.test.tsx`, and 1b runs the whole list.

### 10.3 Phone and AT acceptance

1. Ordinary 375×812 sheet remains a modal with backdrop. A successfully shown local proposal becomes a **323 px-wide** non-modal strip above status whose height is whatever its filled slots measure (CR1’s own three controls render as one ~72 px row, asserted as the *measured* value, never as a constant), with no backdrop or canvas inertness, no overflow, all targets ≥44 px, and no overlap with zoom/selection/notifications.
2. Review body and ledger stay mounted but are inert and aria-hidden only in peek. Focus never remains inside them. `Back to Review`/Escape restores full review without closing or resolving; the primary commit control runs exactly once.
3. At 899→900→899 px, the same goal, proposal, action ID, run, and preview lease survive.
4. At 390×420 and 200% zoom, controls remain reachable and canvas has non-zero usable area.
5. Exactly five **always-mounted `sr-only` Canvas announcement channels** remain; the guard scopes to the persistent block at today’s `CanvasView.tsx:7016-7037`, not every conditional loading/status node elsewhere in the component. Entry/clear sentences are exact, transient narration adds no sixth persistent channel, competing preview narration is absent, the visual Canvas chip is hidden from AT, and the focus twin is a labelled button/listbox.
6. Plain Enter never globally steals crop/transform/lasso/Pen commits; it commits only by native focused-button semantics on the strip’s primary commit control. Escape priority matches §5.3.
7. The chip host renders **one** listbox: CR1’s own frame group plus any registered group appears as option groups inside it, and no test may find a second on-canvas chip (§5.2). A canvas pointer-down outside the strip and controls clears the lease before any tool handler runs (§3.2.6).

### 10.4 E2E pins touched

- Update the proposal-preview case at `tests/e2e/agent-run.browser.spec.ts:5128-5305` to keep its provider Preview/thumbnail/Compare assertions and add a separately selected local-planner live-canvas arm. Before approval, assert exact document reference/revision/History state and `data-transient-document-preview-active`; after approval, assert one revision and one History command.
- Extend `tests/e2e/touch-agent-run.browser.spec.ts:368-450` with the local peek scenario. Do not weaken its ordinary provider modal and 44 px assertions. Add the 390×420 compact-height probe.
- Do not modify `prepareAndRunAgentGoal` or the other consent pins.

The relevant Playwright command at integration is selected by exact titles added by CR1, for example:

```sh
npx playwright test tests/e2e/agent-run.browser.spec.ts tests/e2e/touch-agent-run.browser.spec.ts \
  --grep "shows the exact local proposal on the live canvas|keeps the canvas reachable in phone peek"
```

Expected: both exact CR1 cases pass; provider/Compare control assertions in the existing case still pass. Browser-environment launch/port failures are reported separately and are not assertion proof.

### 10.5 Source and policy gates

```sh
npm run docs:source-pins -- src/ui/canvas/CanvasView.tsx
npm run docs:source-pins -- src/ui/automation/agentRun/AgentRunWorkspace.tsx
npm run typecheck
npm run lint
npm run automation:check
npm run automation:artifacts:check
git diff --check
```

Expected: CanvasView’s exact-reader inventory changes from 8 to the one deliberate new contract reader (9 total), Workspace’s 2 exact readers remain unchanged, and no other reader appears or disappears; typecheck/lint/automation gates clean; no parent-relative import or warning; only §8-positive files changed.

### 10.6 One serial integration gate

Only after all Canvas Reply implementation lanes selected for the integration wave are rebased, run serially—never concurrently:

```sh
npm run build
npx vite-node scripts/check-bundle-budget.ts
npm run verify
npx vitest run --no-file-parallelism
npx playwright test tests/e2e/agent-run.browser.spec.ts tests/e2e/touch-agent-run.browser.spec.ts \
  --grep "shows the exact local proposal on the live canvas|keeps the canvas reachable in phone peek"
```

Expected: all green; all five byte families and deltas reported; shape guard clean; no fence increase. The gate-swept tree is the tree fast-forwarded.

## 11. Verification — the mutation script

The most load-bearing new claim has two arms: **the preview is the executor’s exact after-shape**, and **the Canvas refuses a stale/ABA source without publishing anything**. Both must be mutation-proven after implementation.

### 11.1 Preserve originals and hashes

From the repo root:

```sh
CR1_MUTATION_DIR="$(mktemp -d)"
cp src/lib/automation/agent/review/agentProposalPreviewDocument.ts \
  "$CR1_MUTATION_DIR/agentProposalPreviewDocument.ts"
cp src/lib/shell/transientDocumentPreview.ts \
  "$CR1_MUTATION_DIR/transientDocumentPreview.ts"
shasum -a 256 src/lib/automation/agent/review/agentProposalPreviewDocument.ts \
  src/lib/shell/transientDocumentPreview.ts \
  > "$CR1_MUTATION_DIR/original.sha256"
```

Record the two digest lines in the implementation report.

### 11.2 Arm A — neutralize exact after-shape

Using `apply_patch`, alter only the `manage-effect` document-add dispatch branch in `deriveAgentProposalPreviewDocumentV1` so the mapper returns the source document while still reporting `code: 'derived'`. Do **not** alter the extracted shared helper—the executor imports it too, so mutating both sides could leave a decorative equality test green. Do not change the test.

Run:

```sh
npx vitest run --no-file-parallelism \
  src/lib/automation/agent/review/agentProposalPreviewDocument.parity.test.ts
```

Expected red: the document-target manage-effect case reports a deep after-shape mismatch (and the no-op/source-preservation case may also fail). A green test means the equality guard is decorative and CR1 cannot land.

Restore the mapper from `$CR1_MUTATION_DIR/agentProposalPreviewDocument.ts`, then run the same test and require green.

### 11.3 Arm B — neutralize the identity/revision fence

Using `apply_patch`, weaken `createTransientDocumentPreview(currentDocument, request, leaseToken, renderRevision)` in `src/lib/shell/transientDocumentPreview.ts` from exact current/source object + ID + committed revision + dimensions to document ID only. Do not change the test. The test must pass two different `Document` objects with the same ID/revision (ABA), plus a same-object request whose preview revision or dimensions drift, so the mutation has independent red cases.

Run:

```sh
npx vitest run --no-file-parallelism \
  src/lib/shell/transientDocumentPreview.test.ts \
  src/ui/canvas/transientDocumentPreviewWiring.contract.test.ts
```

Expected red: the ABA/different-object same-ID case and committed-revision drift case must fail. A green test means a hand edit can leave stale pixels labelled as current and CR1 cannot land.

Restore the helper from `$CR1_MUTATION_DIR/transientDocumentPreview.ts`, rerun both tests, and require green.

### 11.4 Prove restoration by SHA-256

```sh
shasum -a 256 -c "$CR1_MUTATION_DIR/original.sha256"
```

Run that command from the repository root, the same directory in which §11.1 recorded the relative paths. Both restored hashes must report `OK`, then `git diff --check` must pass. The verifier reports both red outputs, both restored green outputs, and both matching hashes; it does not commit mutation artifacts.

## 12. Risks / known failure modes

1. **Random IDs create false parity failures or false confidence.** Do not normalize them away. Control the exact witness/node/layer sequence and seeded randomness.
2. **Cache leak or same-ID cache poisoning.** Gradient-map/LUT and other node-ID caches can outlive a ref, and effect update/toggle/remove can reuse an existing ID with altered semantics. Invalidate all affected effect IDs before speculative render and on every clear, including replacement and unmount.
3. **ABA source.** ID/revision alone is insufficient. Exact object identity is mandatory both on admission and each stale check.
4. **Preview/commit race.** A hand edit between render and Approve must clear the lease and let the existing executor refuse; never reuse preview IDs as an authority shortcut.
5. **Semantic fallback accidentally executes.** A broad `catch => requestPreview()` would reacquire the very branch/gate CR1 removes and could convert invalid input into a temporary mutation. Tests must pin no fallback.
6. **Provider regression through shared copy/routing.** Existing strings and coordinator calls stay byte-for-byte on provider sources; test all three families or at minimum assert the source fork before family dispatch.
7. **Compare Options accidentally retired early.** `snapshotComposite` cannot capture an arbitrary derived document. Keep serial isolation until CR3 provides reviewed readback.
8. **Two speculative sources claim the canvas.** All show paths must use the collision policy and callback; no stale data attribute or contradictory live sentence.
9. **Focus trapped in inert content.** Peek must move focus after its strip exists and clear inert before return. CSS collapse alone is a blocker.
10. **Phone canvas remains inert.** AppShell owns background isolation today; Shell must notify its mode. Removing only `aria-modal` is insufficient.
11. **Strip covers Canvas controls.** Publish/clear the *measured* inset — never a 72 px constant — and test zoom, selection, notification, safe area, compact height, wrapped strips, and breakpoint crossings.
12. **Enter steals editor tools.** Plain Enter is never global. The frame-picker’s native Enter must open/select, not approve.
13. **Escape closes the run.** Preview Escape is handled before Compare/shell close only when the preview/listbox layer owns it; tests assert `onClose` remains untouched.
14. **Announcement storm.** Do not bind live text to rAF or repeatedly set the same sentence. Five persistent regions remain five.
15. **Source-reader breakage.** CanvasView has eight exact readers and Workspace has two. Moving code or changing pinned anchor strings without inspecting them can red unrelated structural gates.
16. **Eager byte fence.** The required seam and modal mirror add boot code where comments report little headroom. Measure all five families, state the eager delta, and never reprice locally; a red fence, a changed shape guard or precache root set, or a delta above bundle-audit §5's 2 kB threshold stops the lane (§6.2). A green fence with a stated sub-estimate delta is a landing, not a violation — no 0.00 kB gate exists.
17. **StrictMode effect churn.** Owner-token clear must be idempotent and must not let the first mount cleanup clear the second mount’s lease.
18. **Context loss.** Never announce “showing” unless Canvas returns `shown`; loss exits peek and displays the exact failure sentence without branch fallback.
19. **Layers-panel mismatch mistaken for a bug.** It intentionally shows committed state. Copy must not imply the speculative adjustment layer already exists.
20. **Manual audition replacement surprises the user.** The on-clear callback returns the workspace to review with `Show on Canvas`; it must not silently reassert the agent frame over the manual choice.
21. **A program contract is implemented as CR1-private.** Three of CR1’s surfaces are now composition contracts other lanes build against — the chip host’s frame groups (§5.2), the peek strip’s four slots and verb table (§3.6, §4.3), and the precedence matrix (§3.2). Shipping any of them hard-coded to CR1’s own two options, three controls or two competitors forces a sibling to fork the host, which north-star §11.2–§11.5 forbids. Each ships with at least one test that registers a *second*, synthetic group/slot/occupant.
22. **The Document-only line is crossed by accident.** Adding an optional resource/mask field to the `show` request “because CR7 will need it” breaks north-star §11.6 and puts an unmounted eager field in `CanvasView`. The authority test pins the request shape.

## 13. Report

The implementation lane’s final message must contain:

1. `IMPLEMENTED: cr1-canvas-reply` and the implementation commit SHA(s).
2. Cut 1 and Cut 2 outcomes, naming the exact family/target matrix and confirming the final local base route has no isolated fallback.
3. Files changed, grouped as neutral Canvas / shared derivation / Agent UI-phone-AT / tests.
4. Exact proof that the three existing executor test files were untouched and green; new parity outcome with controlled UUID/seed streams.
5. Store/History/authority negative proof before approval and one-command proof after approval.
6. Provider base Preview and Compare Options unchanged proof; which isolated consumers remain.
7. Phone geometry/focus/modality and five-live-region results, including 375×812 and 390×420.
8. Every focused command and result, plus browser-environment caveats distinct from assertion failures.
9. Before→after entry / boot / install-precache / Agent on-demand / non-Agent on-demand gzip numbers, the **measured eager delta stated against §6.2's +0.4–1.2 kB estimate**, the shape-guard line, and the unchanged install-precache root set. No 0.00 kB claim is expected or accepted as a substitute for the five measurements.
10. Both mutation arms: original SHA-256 values, expected red tests, restored green tests, and matching restored hashes.
11. Deviations and remaining risks.
12. **The `vite.config.ts` hand-up:** the exact list of new module paths CR1 pinned (or the sentence "no pin was required"), so the orchestrator can carry it into the wave's pin commit. From CR2 onward this list is handed up instead of committed (north-star §11.7).
13. **The three program contracts as shipped**, for the siblings that inherit them: the frame-group descriptor type actually exported by `AgentCanvasReplyControls` (§5.2), the peek strip's four slots and the verb-table constants in `workspace/copy.ts` (§3.6, §4.3), and the render-precedence matrix as implemented (§3.2), including the canvas pointer-down revocation CR8 depends on.
14. This README row, which matches the row already present in `.codex/README.md`:

   `| [\`cr1-canvas-reply.md\`](cr1-canvas-reply.md) | CR1 — The canvas is the reply: show the exact proposal where the work lives |`

15. This paste-ready PLAN paragraph, replacing every placeholder with measured facts:

> Canvas Reply — CR1 landed the agent-agnostic transient `Document` seam: local-planner proposals for `<family/target matrix>` now render on the live canvas before approval without touching the store, History, isolation, or receipts. The shared after-shape parity matrix passed `<N>` cases, the three existing executor suites remained unchanged, and Approve still produced exactly `<revision/history evidence>`. Phone review now enters a non-modal peek whose measured strip inset was `<measured geometry>` while the five-region AT contract announces the exact shown/cleared state; provider base Preview and Compare Options remain `<unchanged evidence>`. The lane also froze the three contracts every sibling inherits — one chip host with registerable frame groups, the four-slot peek strip with the program verb table (`Approve` pre-commit / `Keep` post-commit / `Back to Review` / `Cancel` / `Put Back`), and the render-precedence matrix including canvas pointer-down revocation — and stayed Document-only, leaving CR7 to add the mask-plane seam. **CR1 minted no ADR:** it is a presentation seam under existing ADR 0004 exact-preview discipline (north-star §11.9). Sized XL against the north-star's "M (+ cut 2)" and delivered as `<one lane | sub-lanes 1a then 1b>`. Focused verification was `<commands/results>` and the serial integration gate was `<result or explicitly pending owner integration>`. Bundle deltas were entry `<before→after>`, boot `<before→after>`, install-precache `<before→after>`, Agent on-demand `<before→after>`, and non-Agent on-demand `<before→after>` gzip, a measured eager delta of `<n>` kB against north-star §4.9's rule, with `<shape-guard/root-set status>`.

## 14. Open questions for the owner

**Nothing here blocks the lane.** Both former questions are answered; what remains are confirmations the implementer reports rather than waits on.

1. **Measured eager delta (report, do not stop).** CR1's seam is eager by construction, so the report states the measured entry/boot/install-precache deltas against §6.2's +0.4–1.2 kB estimate. Escalate only above bundle-audit §5's 2 kB threshold, on a red fence, or on a changed shape guard or precache root set.
2. **Identity meaning (decided; flag only if the owner disagrees).** §3.8 already decides it: “equals except revision” is algorithmic equality under controlled UUID/seed streams, and cross-time identity equality is explicitly refused because it would turn presentation state into execution input. §1.4's deviation records the same. No identity-plan contract is in scope.

> **REVISION (review, 2026-09-03):** Q1 previously read “Eager byte identity (landing-blocking if non-zero)” and Q2 said “If yes, CR1 must stop.” Both were already answered — Q1 by north-star §4.9's measured rule and the orchestrator decision below, Q2 by this spec's own §3.8 — so leaving them as stop conditions told the implementer the lane might not be startable. They are demoted to reporting confirmations.

> **ORCHESTRATOR DECISION (2026-09-03):** Q1 — accepted as a measured delta; see the decision blockquote in §6.2. Q2 — "equals except revision" means algorithmic equality under controlled UUID/seed streams, exactly as §3.8 proves it; production identities minted by the later Approve need not match the preview's, because Approve re-runs the checked executor and the preview is never a witness. No identity-plan contract is in scope. Both questions are closed; the implementation lane may start.

Everything else is decided here: local semantic/Canvas failure does not fall back to isolation; provider and Compare keep isolation; no ADR is minted; plain Enter is focus-scoped/native; CR1 lands before every sibling; the lease is **Document-only** and CR7 owns the mask plane (§3.1, §9.8); there is **one** chip host and callers register frame groups into it (§5.2); the peek strip is a **four-slot composition contract** with CR1’s fixed program verbs (§3.6, §4.3); and §3.2’s render-precedence matrix, including canvas pointer-down revocation, is the program’s, not this lane’s.
Everything else is decided here: local semantic/Canvas failure does not fall back to isolation; provider and Compare keep isolation; no ADR is minted; plain Enter is focus-scoped/native; CR1 lands before every sibling.

---

## Implementation deviations (2026-09-03)

> **DEVIATION (implementation, 2026-09-03):** §3.3 says to extract only `isCanonicalAfter` from `agentExactStoreCommand.ts:161-180`. The rebased source's `isCanonicalAfter` calls `binaryViewKind` (`agentExactStoreCommand.ts:85-100`), which `binaryViewFingerprint` also calls, so extracting the predicate alone would have duplicated that helper. The implementation therefore moved **both** `binaryViewKind` and `isCanonicalAfter` byte-for-byte into `src/lib/automation/agent/execution/agentCanonicalDocumentAfter.ts` and re-imported `binaryViewKind` into `agentExactStoreCommand.ts`, keeping one definition. `agentExactStoreCommand.test.ts` is untouched and green.

> **DEVIATION (implementation, 2026-09-03):** §1.10 and §10.5 assume `CanvasView.tsx` currently has **8** exact source readers and that CR1 makes it 9. `npm run docs:source-pins -- src/ui/canvas/CanvasView.tsx` confirmed the 8 at the rebased tip, but the first draft of this lane made it 10, because the new `NotificationCenter.test.tsx` also read `CanvasView.tsx` to pin the shared inset-variable name. The implementation moved that cross-file assertion into `transientDocumentPreviewWiring.contract.test.ts` — already the one deliberate new reader — so the final inventory is exactly **9**.

> **DEVIATION (implementation, 2026-09-03):** §1.10's narrowed static-import rule says CanvasView "gains no import from `src/lib/automation/agent/**`". The rebased CanvasView already imports **ten** modules under that prefix (canvas capability, image inspection, colour range, colour difference, the pixel-rect contract, checkpoint diff and its image sibling, raster transform, handle resolution, the exact resource command). A blanket ban would therefore have been vacuous or false. `transientDocumentPreviewWiring.contract.test.ts` instead pins that exact inventory, so a **tenth module** — the proposal mapper included — reds the guard. The mapper stays in the on-demand `agent-lazy` graph.

> **DEVIATION (implementation, 2026-09-03):** §4.1's orchestrator blockquote gives `AgentWorkspacePeekRegistration.leaseToken` type `string`. On a phone the Canvas cannot mint a lease until peek has committed and the canvas is reachable, so at registration time no lease exists. The implementation types it `string | null` and registers before admission; the Canvas-side two-token clear fence is unchanged. §4.1's context value also gained one field, `sheetPresentation: boolean`, because a registered owner otherwise cannot distinguish "desktop, show now" from "phone, wait for the transition" — `effectiveSheetMode` is `'review'` in both cases.

> **DEVIATION (implementation, 2026-09-03):** §4.3 fixes the peek strip at "one **72 px** non-wrapping row". The orchestrator's later composition-contract decision replaced that with a caller-supplied identity slot, a caller-labelled primary action, a fixed `Back to Review`, and an optional third control, with no fixed height. The implementation drops the height claim and keeps the measured `ResizeObserver` inset, which was already the binding rule; every control keeps the 44 px floor.

> **DEVIATION (implementation, 2026-09-03):** §5.1 specifies a "monotonic semantic event" behind the live region, and the first implementation carried a `{sequence, text}` pair plus a DOM attribute. Measurement showed the eager seam pushed install-precache over its fence, and the counter bought nothing the spec actually needs: React renders the same string on a repeat, which **is** the required deduplication, and the sentence is still set once per accepted transition with no synchronous clear-then-set. The channel is now one string. Persistent live regions remain exactly five.

> **DEVIATION (implementation, 2026-09-03):** §11.2's Arm A asks for a mapper mutation that returns the source document while still reporting `code: 'derived'`, expecting a deep after-shape mismatch. Written literally against the `manage-effect` document-add dispatch branch, the mutation skips the after-shape build, so the parity test goes red one assertion **earlier** — on the unconsumed scripted UUID stream — and the equality assertion never runs. The implementation ran that arm (2 red cases) and then a second arm A′ that keeps the after-shape build and returns the source only from `finish(...)`; that isolates the equality guard and turns **all 12** success cases red. Both were restored and re-verified by SHA-256.

> **DEVIATION (implementation, 2026-09-03):** §10.4 budgets two Playwright arms. They were **not written**: the lane reached its size ceiling with the desktop seam, the phone peek, and the AT contract complete and measured, and `docs/agents/e2e-discipline.md` forbids landing a spec that has not been run. Both e2e arms are named as handback work in the implementation report rather than half-landed.

> **DEVIATION (implementation, 2026-09-03):** §10.5 expects `AgentRunWorkspace.tsx`'s **2** exact source readers to be unchanged. §8's positive list, however, calls for creating `AgentRunWorkspace.localPlanner.test.tsx`, and the honest way to pin the run-source fork, the no-executor-fallback rule, the clear-before-resolve ordering, and the peek gate is to read the workspace as source. The lane therefore reports `AgentRunWorkspace.tsx` at **3** exact readers (`copy.checkpoint.policy.test.ts`, `qr1ExhaustiveDeps.behavior.test.ts`, and the new one); both pre-existing readers were run and are green.

> **DEVIATION (implementation, 2026-09-03) — ownership incident, self-corrected:** §8 lists `AgentRunWorkspace.localPlanner.test.tsx` as a file this lane owns, and the spec never says it already exists. It did: an 892-line IMP15 lane E suite with 11 cases pinning the local run-source selector, the local turn dispatch through the identical review pipeline, consent copy, provenance separation from "Agent says", zero provider traffic, and the local model id on receipts and history. The first implementation commit replaced it wholesale. That was caught by a `git diff --numstat` sweep before handoff, the original was restored byte-for-byte from `fc127c02`, and the CR1 family matrix and route-wiring guards were **appended** below it (commit `restore the IMP15 lane E local-planner suite`). The file now runs 30 cases and the diff against the base is additive. No other file in the lane lost content; the only other large deletions are the four intended byte-identical extractions.

> **DEVIATION (implementation, 2026-09-03) — peek exit was not atomic; two repairs and one pre-existing e2e pin:** §4.2 states the exit as "clear the exact owner+lease; atomically restore `{mode:'review', insetPx:0}` … then focus the proposal heading". The landed lane did neither reliably. (a) The release ping-ponged: `Back to Review` set the presentation to `idle`, which dropped the peek hold, which flipped `canvasReplyReady` (`AgentRunWorkspace.tsx:7202-7204`) back to `false`, which re-ran the admission effect, which re-armed `busy`, which asked for peek again — so `[data-agent-workspace-sheet="peek"]` returned within one frame of the modal sheet reappearing. The implementation adds a render-time mirror of the presentation (`canvasReplyStateRef`) and a **released-owner guard** in the admission effect: an owner whose frame is `idle` or `failed` is never re-armed on its own, only by `selectProposalCanvasFrame`, which now re-arms `busy` before bumping the attempt. This is §3.2's "never auto-reasserts over the user's explicit audition" made true for the phone path. (b) §4.2's ordered focus restoration was absent: nothing focused the proposal heading after peek exited, so focus was stranded on `<body>` when the peek host unmounted. A release that happened in peek now sets `canvasReplyPeekExitPendingRef`, and an effect on the effective-mode transition hands focus to `['proposalDetailsHeading', 'decisionHeading']` on the following frame — the frame is required because the review subtree loses `inert`/`aria-hidden` in the Shell's own effect, which React runs *after* the child's. A decision (`resolvePendingProposalReview`) drops the pending handoff, so §4.2's "the next stage's existing focus policy wins" still holds.

> **DEVIATION (implementation, 2026-09-03) — a pre-existing keyless e2e case runs at phone width:** §10.4 lists only `tests/e2e/agent-run.browser.spec.ts:5128-5305` and the touch spec as the pins CR1 touches. The spec did not anticipate that the pre-existing keyless case *applies exact opacity to a fresh transparent Quick Canvas without inventing document drift* (`tests/e2e/agent-run.browser.spec.ts:5749`) sets a **390 × 720** viewport, selects the local planner, and then asserts the proposal heading is visible and focused. Under CR1 that run is in effective peek, so the review column is `hidden`/`inert`/`aria-hidden` and both assertions are unreachable — the case failed on `toBeFocused` reporting "element(s) not found". The product is right here and the pin was written before the phone contract existed, so the case now leaves peek through the documented exit (`[data-agent-canvas-reply-back="true"]`) before its unchanged review assertions run; every exactness, drift, identity, and approval assertion in it is byte-identical. No consent pin and no shared helper was touched.

> **DEVIATION (implementation, 2026-09-03) — orchestrator ruling: the strip's three controls are peek-only:** the landed lane rendered `AgentCanvasReplyControls`' caller-supplied primary (`Approve`), its fixed `Back to Review`, and its optional third control in **both** presentations, and said so in the component's own JSDoc ("A labelled control the peek strip and the desktop row both render"). That put a second approval control on the desktop review card, beside the conversation region's existing `Approve` — a duplicate consent surface this program must not add. The orchestrator ruled that the spec is right and the JSDoc was wrong: §5.2's desktop twin is the chip trigger, its listbox, and the uncommitted-frame sentence **only**, and §4.3's three-control strip is the effective-phone-peek form **only**, where the review column has left the accessibility tree and something must stand in for it. On desktop the frame is released through the listbox's `Committed canvas` option or the strip-owned Escape, and the review card's `Approve` remains the single desktop consent control. North-star §11.2/§11.3 stand unchanged: this is still the one frame-group host program-wide, and CR3/CR4/CR5 still append groups to the same listbox; only the action row is peek-scoped. Guarded twice — behaviourally in `AgentCanvasReplyControls.test.tsx` ("renders no second approval control on the desktop column") and at source level in `touchConsentInvariant.test.ts` clause 4, which pins one `primaryAction.onActivate` call site, gated on effective peek. Both go red when the gate is neutralised.

## CR4-host implementation deviations (2026-09-03)

> **DEVIATION (implementation, 2026-09-03) — the host grows three optional members §5.2 never named:** §5.2's `AgentCanvasReplyFrameV1` / `AgentCanvasReplyFrameGroupV1` contract has exactly `{ id, label, thumbnailUrl?, onAudition, onCommit }` and `{ id, label, frames }`, and the landed host matches it (`AgentCanvasReplyControls.tsx`). CR4 Half B stopped against that shape (its own dated deviation) because hold-to-compare, "Rewind to This Point…" and a boundary frame had nowhere to live. Under north-star §11.16 the host now carries three additions, all optional, all generic, and none of them changing the button/listbox semantics: `disabled?: boolean` on a frame descriptor (rendered, `aria-disabled`, stepped over by the arrows, never committed), `hold?` on a group (a 250 ms press on the trigger auditions one nominated frame and every release path ends it), and `action?` on a group (one labelled button beside the chip, scoped to that group's selected frame). The host names no lane, no agent concept and no CR4 identifier; the prop-based `frameGroups` contract is unchanged — there is still no registration API, and the workspace still composes the groups.

> **DEVIATION (implementation, 2026-09-03) — the group action is NOT peek-scoped, and that does not reopen the second-Approve ruling:** the orchestrator's 2026-09-03 ruling makes the strip's three controls (caller-supplied primary, `Back to Review`, optional third) phone-peek-only, because on desktop the review card already carries the one approval control. The group action renders in **both** presentations. It is a different kind of control: it acts on a *frame the person selected inside one group*, never on the pending review, and it cannot approve, reject, keep or stop anything — a group with no selected frame gets a disabled button and no invocation at all. `touchConsentInvariant.test.ts` clause 4 is untouched and still pins the primary action to the peek gate; the new clause 6 pins the group action separately, to a labelled `type="button"` press with the action in its accessible name.

> **DEVIATION (implementation, 2026-09-03) — the action carries two members north-star §11.16 did not list:** §11.16 fixes the slot as `action?: { label: string; onInvoke(descriptor): void; disabled?: boolean }`. Two press-and-confirm affordances cannot be built from that alone. `description?: string` renders the pending question beside the button and is read as the button's `aria-describedby` — without it the confirmation sentence would have to be smuggled into the group's own label, which is the listbox's option-group heading and is visible only while the listbox is open. `onDismiss?: () => void` reports that the button lost focus; the host cannot know what a blur means and the group cannot see focus at all, because it renders no DOM. Both are optional, both are generic, and the state machine still belongs entirely to the group: the host renders a label and reports two events.

> **DEVIATION (implementation, 2026-09-03) — the press captures the pointer at pointer-down, not when the delay elapses:** north-star §11.16 says the press "captures the pointer" once it outlasts 250 ms. Capturing that late leaves a window in which the press has begun, the timer is running, and the pointer is not the trigger's: a release that wandered off the button never fires `pointerup` on it, the timer fires afterwards, and the audition's pixels stand in for the document with no press left to end them. The capture therefore happens in `onPointerDown`, in the house form `AgentDiffViewer.tsx:148-157` already uses (`event.currentTarget.setPointerCapture?.(...)` inside a `try`, because jsdom does not implement it). Nothing else moves: the audition still fires only after the delay, and `onHoldStart` is still reached from exactly one place.

> **DEVIATION (implementation, 2026-09-03) — a held Space or Enter suppresses the trigger's native activation for the whole press:** §4.4 requires the frame chip to keep "native Enter/Space button behavior". A browser fires the synthesized click on Enter's *keydown*, so a key held past the delay would have opened the listbox before the audition ever started, and §11.16's keyboard parity would be unbuildable. When — and only when — a group offers a hold, the trigger's `keydown` for Space/Enter calls `preventDefault()` and the activation is re-issued from `keyup` if the press was shorter than the delay. With no hold group the trigger binds nothing new and native activation is byte-for-byte what it was; the case is pinned both ways in `AgentCanvasReplyControls.test.tsx`.

> **DEVIATION (implementation, 2026-09-03) — §3.2's matrix gains an entry point, not a row:** this lane's brief asks for the render-precedence matrix to be updated for the new control. It is not, and the reason is the useful record: the chip hold is a second **entry point** to an occupant that already has its row (`Run-checkpoint comparison`, CR4 Half B, flipped to `present: true` at `05be6100`), not a new occupant of the one speculative source. Backslash and the hold both reach the same checkpoint through the same caller callback, so the precedence outcomes — a human-owned view wins, an automated audition yields — are unchanged for every pair in the table, and `SPECULATIVE_SOURCE_MATRIX` in `src/ui/canvas/transientDocumentPreviewWiring.contract.test.ts` is byte-identical (15 tests green on this tree). What the host does add is a *guarantee about the exit*: whichever way the press ends — pointerup, pointercancel, lost capture, blur, the tab going hidden, keyup, unmount — `onHoldEnd` runs exactly once, so an audition can no longer outlive the gesture that asked for it. The group action is likewise not an occupant: it renders no pixels.

> **DEVIATION (implementation, 2026-09-03, lane cr4-mount): §3.2's matrix answers "what is the canvas showing" and had no row for "who is the one chip host rendering for", which until now had exactly one answer — a pending review with a canvas frame (`canvasReply !== null`). North-star §11.21 adds the second: the same host renders for a non-empty run-history group while an Instant window is live, because an admitted Instant window is exactly the state in which nothing is pending review, and without that row cr4's filmstrip, hold-to-compare and two-press rewind had no host on screen. The row, in the matrix's own shape:**
>
> | Occupant of the one chip host | Owner | What it renders | What happens when the other occupant is present |
> |---|---|---|---|
> | Pending review with a canvas frame | CR1 / CR2b | the review's own group (+ CR3's rail group, + CR4's run-history group appended) | wins outright; its primary stays `Approve` / `Approve Plan` / the rail's label |
> | Live run-history group, nothing pending | CR4-mount | that group alone: chip, summary line, listbox, the group's `Rewind to This Point…` action | yields; renders nothing while a canvas reply exists, so no second `Keep` primary can stand beside an `Approve` |
>
> **The rule is a function, not a paragraph:** `agentInstantCanvasReplyHostV1` in `src/ui/automation/agentRun/run/AgentRunDecisionRegion.tsx`, exercised as a six-state table in `src/ui/canvas/transientDocumentPreviewWiring.contract.test.ts`. §5.2's one-button/one-listbox contract is untouched — this is the same component through a second local wrapper in the same region module, which `AgentRunDecisionRegion.membership.test.ts` keeps as the only owner of the mount. Two host props changed and are recorded in `.codex/cr4-undo-is-the-consent.md` § "CR4-mount implementation deviations": `onReturnToReview` is nullable so §4.3's fixed second control is absent when there is no review to return to, and an optional `detail` replaces the desktop sentence, whose "uncommitted view … Approve is still required" is false over applied edits. **§4.3's strip is not reachable on this seat** — peek is requested only by a registered canvas-reply owner and this seat has none — which is handed up in that same deviation block.

## CR4-peek implementation deviations (2026-09-04)

The lane the sentence above handed up. §4.3's strip is now reachable on the run-history seat, and
the substrate that made it reachable is §4.1's peek registration — CR1's, extended rather than
rewritten. Decided as north-star §11.22.

> **DEVIATION (implementation, 2026-09-04): §4.1's `AgentWorkspacePeekRegistration` is one shape with one implicit owner; it is now a discriminated union over two owner kinds, and the run-history member carries none of CR1's callbacks.** §4.1 fixes the registration as `{ ownerToken, leaseToken, title, target, active, requestCommittedFrame, requestProposalFrame, approve, returnToReview }`, and the landed type matched it (`src/ui/automation/agentRun/workspace/AgentWorkspacePeekContext.tsx` — note the file is under `workspace/`, not the `proposal/` the CR4-peek brief cites). Every one of those members describes a *proposal on the canvas*: a lease over speculative pixels, a title and target for "Agent preview: {title} on {target}", a frame to re-admit, and an `approve`. The run-history seat has none of them — nothing is speculative, nothing is pending, and its verb is `Keep`. Forcing it to supply `approve` and a lease would have made the registration lie about what exists, so the type is now `AgentWorkspaceCanvasReplyPeekOwnerV1` (CR1's shape, byte-identical apart from the added `kind: 'canvas-reply'`) united with `AgentWorkspaceRunHistoryPeekOwnerV1`, which is `{ kind: 'run-history', ownerToken, active }` and nothing else. **It deliberately carries no `keep`:** the window's one settlement path reaches the strip through the host's single `primaryAction` slot, and a second route to it on the registration would be a decision surface outside every scan that guards the first. `touchConsentInvariant.test.ts` clause 9 pins that absence, and the peek contract joins that file's scanned review surfaces.

> **DEVIATION (implementation, 2026-09-04): the Shell held ONE registration, and two owners cannot share one slot.** `AgentWorkspaceShell.tsx` stored `peekRegistration: AgentWorkspacePeekRegistration | null` and computed `peekRequested` from it directly; `registerPeek` overwrote the slot and its cleanup cleared it by identity. With two kinds that is a silent eviction — a proposal arriving inside a live Instant window (ADR 0070 decision 2's fifth-proposal fallback) would replace the run-history owner, and whichever cleanup ran first would drop peek out from under a registration that was still live. The Shell now holds `readonly AgentWorkspacePeekRegistration[]`, replacing by KIND on register and removing by IDENTITY on cleanup, and asks `agentWorkspacePeekOwnerV1` who owns the strip. Peek entry, exit, the measured inset, the `inert`/`aria-hidden` review subtree, the sibling host and the 375-px geometry are untouched: the owner kind decides only who may ask.

> **DEVIATION (implementation, 2026-09-04): §4.2's focus hand-off is written against a presentation this seat does not have, so it gained a sibling rather than a clause.** §4.2 moves focus to the peek host "only `{code:'shown'}`", and the landed effect reads `canvasReplyPresentation?.status !== 'showing'` — a value that is `null` for the whole life of the run-history seat, because nothing was derived and nothing was admitted. Left alone, peek would have marked the review column `inert` under whatever held focus and stranded it on `<body>`. Two additive effects in `AgentRunWorkspace.tsx` restore §4.2's own rule for the new seat and leave CR1's byte-identical: one focuses the peek host on entry (mutually exclusive with CR1's, which requires a non-null presentation), and one flags the ordered exit on the seat's falling edge, so Keep, the "Ask before each edit" exit, a foreign-commit revocation and a rewind that empties the group all hand focus back through CR1's existing restoration path. The destination is the first mounted of `proposalDetailsHeading` / `planReviewHeading` / `decisionHeading` — on this seat the Decide heading, never a decision control.

> **DEVIATION (implementation, 2026-09-04): §3.2's chip-host table gains a column rather than a third table.** The CR4-mount row above records who renders the host. Who owns the phone STRIP is a second question with the same inputs, and answering it in its own table would have let the two drift. `CHIP_HOST_OCCUPANT_MATRIX` in `src/ui/canvas/transientDocumentPreviewWiring.contract.test.ts` therefore gains a `stripOwner` column, with the registrations derived from each row exactly as `AgentRunWorkspace` derives them, so a row cannot claim a strip owner its own state would not produce. The precedence rule's own edges — both owners live, an inactive CR1 owner, registration order — are a separate `describe` over `agentWorkspacePeekOwnerV1`. The matrix's answer to §11.21's "`Back to Review` only if a review is pending" is now structural: whenever a review exists CR1 owns the strip, so the post-commit verb can never stand over an uncommitted view.

## CR4-peek verification repair (2026-09-04)

The orchestrator re-ran CR4-peek's own mutation script and it SURVIVED. What follows closes the
gap in this substrate's proof; nothing in `AgentWorkspaceShell.tsx` changed.

> **DEVIATION (verification, 2026-09-04): the per-kind registry was unprotected, because a single slot fails only on a DEPARTURE.** Deleting the `held.kind !== registration.kind` filter from `registerPeek` — restoring the single-slot registry the deviation above replaced — left all 20 `AgentWorkspaceShell.test.tsx` cases and all 33 `transientDocumentPreviewWiring.contract.test.ts` cases green, including `holds both owners at once, so neither unregisters the other`. The reason is that `peekRequested` asks only whether SOME owner is registered: with one slot, two registrations still leave one behind, so every standing arrangement looks identical. The eviction is observable only when one of the two leaves — the later arrival has overwritten the earlier, and the leaver's identity-matched cleanup then finds itself in the slot, empties it, and takes peek down while an owner that never left is still holding the strip. Two cases now cover both orders: a proposal that arrives inside a live window and then leaves (the seat must still hold the strip, the sheet must stay non-modal, the review column must stay `inert`), and the seat admitted under a standing review and then settled (the proposal must still hold it). Both go red under that exact mutation and green on the byte-identical restore (sha256 `8ff061d30afb1fa7fd66300323732b0bb338473ac2b2bf3755e78e3296ee5746`). The mock gained presence-state for CR1's owner so a test can order the two arrivals rather than inherit the effect order the mock happens to declare; `absent` is a third value beside `active`/`inactive` because CR1's "an inactive owner is not an owner" case needs a registration that is present and inactive.

> **NOTE (orchestrator RENAME lane, 2026-09-04): the canonical e2e helper this spec calls by its pre-rename name no longer exists — `prepareAndRunAgentGoal` is now `prepareAndRunProviderGoal` (provider seats, unchanged body and assertions), and the keyless seat has `runInstantLocalGoal` in `tests/e2e/instant-local.agent-run.browser.spec.ts`. This spec landed before the rename and its `file:line` citations are correct for the tree it landed on; a lane rebasing onto main today calls the new names.**

> **NOTE (e2e lane, 2026-09-04): §11.16's capture-at-pointer-down deviation is now proven in a real browser, by mutation.** The deviation above moved `setPointerCapture` from "once the press outlasts 250 ms" into `onPointerDown`, arguing that the later capture leaves a window in which a release that wandered off the button never fires `pointerup` on it and the audition's pixels stand in for the document. That argument was made in jsdom, which does not implement pointer capture at all. `tests/e2e/instant-local.agent-run.browser.spec.ts` › `a press released off the chip still ends the hold` now presses the chip with a real mouse, drags 220 px clear of it, and releases there; it passes with the capture and goes red without it (the comparison announcement is still on screen at the release, count 1 where 0 was expected). The host's other release paths carry the same weight in the same file: the hidden-tab path is proven by deleting the `visibilitychange` registration, and both mutations were restored byte-identically to sha256 `25e66a2cddd1a038c3becff1141cd7e3b966007bb233e42e7eb2b5fb39d3aebf`.

## CR6c implementation deviations (2026-09-05)

Appended by lane cr6c, which added the third and fourth owner kinds to this spec's peek
registration (north-star § 11.32 and § 11.39). Peek entry, exit, focus hand-back, the re-entry
guard and the 375-px geometry are unchanged; only the table of who may ask for the strip grew.

> **DEVIATION (implementation, 2026-09-05): CR4-peek's `agentWorkspacePeekOwnerV1` encoded its
> precedence in control flow — an early `return` for `canvas-reply` and a `??=` for everything
> else — which is exactly a two-kind rule and cannot express a third.** Its own doc comment asked
> for the opposite ("a later lane's owner kind is a row in a table instead of a paragraph in a
> component"), so the rule is now a declared order,
> `AGENT_WORKSPACE_PEEK_OWNER_PRECEDENCE_V1 = ['canvas-reply', 'run-history', 'look-marks',
> 'ring-assist']`, and the function picks the active registration with the lowest rank. A kind
> absent from the table cannot win the strip at all, which is the fail-closed half. Registration
> order is still never consulted; `transientDocumentPreviewWiring.contract.test.ts` now asserts all
> six ordered pairs in BOTH registration orders, and AX33 clause 17 pins the table's literal text
> and that it is read exactly once.

> **DEVIATION (implementation, 2026-09-05): § 11.22's "the owner kind … carries no verb" is true of
> `run-history` for a reason that does not hold for `look-marks`.** The run-history seat's `Keep`
> reaches the strip through the shared chip host's one `primaryAction` slot, so its registration can
> stay identity-only. The post-edit marks seat has no chip host — the marks are pins on the
> photograph, not frames in a listbox — so its settlement has nowhere else to live.
> `AgentWorkspaceLookMarksPeekOwnerV1` therefore carries identity plus exactly one callback,
> `settle`, bound by identity to `clearHotspotMarks`: the same retirement the next commit, Stop,
> Clear, a document replacement and closing the workspace already use. AX33 gained clause 17 to hold
> that at one function member and one binding, and clause 9's slice was narrowed to end at the next
> declaration so it keeps making its claim about the run-history owner alone. The fourth kind,
> `ring-assist`, carries no verb: the ring's single acceptance stays `Use Selected Region` on the
> canvas's own candidate review.

> **DEVIATION (implementation, 2026-09-05): this spec's peek strip is portalled into the Shell's
> peek host by `AgentCanvasReplyControls`; both CR6c seats render their own strip instead.**
> Neither seat has a frame group, a listbox or a speculative source, so mounting the chip host for
> them would put a `Canvas Preview: Showing, Not Applied` trigger over pixels that are applied (the
> marks) or over a canvas with nothing on it at all (the ring). Both follow `CircleItReviewStrip`'s
> shipped pattern — a small labelled composite, `createPortal`ed into `peekHost`, rendered only in
> effective peek — so there is still exactly one strip in the document at any width, and it is still
> a sibling of the `inert` review column rather than a descendant of it.
