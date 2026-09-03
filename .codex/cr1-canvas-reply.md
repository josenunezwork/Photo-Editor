# cr1-canvas-reply — Show the exact proposal where the work lives

When the local planner has a valid, non-destructive proposal, GIMPshop Web should answer on the photo itself: the live canvas shows the executor’s exact prospective `Document`, a small honest label says that nothing has been applied, and Approve keeps the same edit through the existing checked path. CR1 builds that one agent-agnostic canvas seam in two cuts—document targets first, then layer targets and layer properties—without writing the speculative document to the store, History, a receipt, or any authority record; it also establishes the non-modal phone peek and assistive-technology contract every later Canvas Reply lane inherits.

## Binding lane rules

1. **READ FIRST, in this order:** `AGENTS.md` (especially Directory layout, Session hygiene, Guardrails, copy conventions, imports, and verification); `PLAN.md` § Open work; `docs/agents/spec-authoring.md` in full; `.codex/north-star-canvas-reply.md` in full; this spec in full; then the current source named in §1. Before editing either large file, run `npm run docs:source-pins -- src/ui/canvas/CanvasView.tsx` and `npm run docs:source-pins -- src/ui/automation/agentRun/AgentRunWorkspace.tsx` and classify every source reader affected by a move.
2. **Do not edit planning records, with one historical exception.** The implementation lane must not edit `PLAN.md`, `.codex/README.md`, a north-star, or any ADR. It may edit `.codex/cr1-canvas-reply.md` only to append a dated implementation-deviation blockquote required by rule 4 and `docs/agents/spec-authoring.md:41-48`; no other spec prose may change. It returns the paste-ready PLAN paragraph and README row from §13 to the orchestrator.
3. **Ownership is absolute.** Edit or create only files in §8’s positive list. Do not opportunistically clean nearby code, rename existing concepts, reflow either large file, or modify a source-reader test merely because it reads a touched file. If a required file is absent from the positive list, stop and report it.
4. **Spec, then falsify.** Every `file:line` here is a 2026-09-03 planning hypothesis. Re-read it on the rebased implementation tip. If it moved, update the implementation report’s fresh citation. If it is false, record this exact form before choosing a replacement:

   > **DEVIATION (implementation, `<YYYY-MM-DD>`):** The spec assumed `<claim>` at `<file:line>`. The rebased source instead does `<fact>` at `<file:line>`. The implementation therefore `<replacement or refusal>`.

5. **Merge order:** CR1 has no sibling dependency and lands first. Rebase onto the orchestrator’s current Canvas Reply integration tip immediately before implementation and again before handoff. CR2, CR3, CR4, CR5, CR6, CR7, CR8, and CR9 must rebase onto the landed CR1 seam; do not cherry-pick their competing edits into this lane. If one has already touched `CanvasView.tsx`, `AgentRunWorkspace.tsx`, `AgentWorkspaceShell.tsx`, `AppShell.tsx`, or the proposal-preview contracts, stop for orchestrator reconciliation rather than resolving the semantic conflict locally.
6. Implement **Cut 1**, run its focused tests, then implement **Cut 2** and run the full focused matrix. There is no permanent `cut: 1 | 2` runtime switch: Cut 1 is an implementation checkpoint, and the shipped CR1 state is Cut 2.
7. Provider-backed sources are a frozen comparison arm. Gate the new route on the actual `runSource === 'local-planner'`; do not infer it from build flags or defaults. Do not change provider consent, Preview/Compare behavior, wire objects, budgets, declarations, execution, Approve, checkpoints, witnesses, receipts, or post-commit review.
8. A preview derivation is not execution. It must not import `editorStore`, an executor, an execution gate, a Web Lock, the transient-branch coordinator, receipt code, or publication code. A semantic rejection never falls back into an executor merely to obtain a picture.
9. Use existing bundle families. Do not reserve a new lazy root and do not raise a byte fence. Run the import-owner audit before pinning any new Agent-lib module. The north-star’s entry/boot/install-precache byte identity is a hard landing gate: each of those three deltas must round to **0.00 kB gzip**. A non-zero eager delta stops implementation handoff; it may proceed only after the owner amends the north-star or authorizes a separate, reviewed byte-neutral consolidation. Green headroom is not permission to spend it.
10. Run only the focused commands in §10 while implementing. The orchestrator owns the one serial integration sequence: build/bundle measurement, `npm run verify`, the serialized Vitest pass, then the named Playwright project. Do not overlap heavy suites with sibling lanes.

**Goal.** Make every valid local-planner request in the existing three-family previewable union render its exact prospective document on the live canvas before approval, or as close as the current graph and the zero-byte eager contract honestly allow; report the exact family matrix, byte deltas, and any refused portion actually reached.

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
4. `CanvasActions` exposes the established imperative preview pattern (`previewLayerBlend`, `previewLookPreset`, `previewEffectSolo`) at `src/ui/canvas/CanvasActionsContext.tsx:311-313`, and CanvasView registers those functions at `src/ui/canvas/CanvasView.tsx:6735-6760`.
5. The exact CR1 names are **`previewTransientDocument`** for the action and **`transientDocumentPreviewRef`** for the ref. The ref is declared immediately after `lookPresetPreviewRef`; neither name contains “agent.”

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
3. `snapshotComposite` can snapshot the current Canvas/store document, not an arbitrary caller-supplied speculative `Document` (`src/lib/automation/agent/canvasPort.ts:100-117`; Canvas implementation at `src/ui/canvas/CanvasView.tsx:4141-4188`). CR1 therefore cannot honestly move Compare Options to the canvas-derived path without inventing a second capture port; CR3 owns its retirement.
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

> **DEVIATION (planning, 2026-09-03):** North-star §7 says CanvasView exposes four live regions (`.codex/north-star-canvas-reply.md:181-185`). The current source exposes five persistent regions (`CanvasView.tsx:7016-7037`). CR1 generalizes the third/look-preview region into a transient-canvas-preview channel and keeps the persistent count at exactly five; it does not add a sixth.

### 1.10 Import readers, size, and the eager-byte contradiction

1. Fresh `wc -l` on 2026-09-03 measured `CanvasView.tsx` **7,884** lines, `AgentRunWorkspace.tsx` **8,534**, `AgentWorkspaceShell.tsx` **768**, and `proposalPreviewCoordinator.ts` **1,067**. These numbers describe review cost, not a reason to split them; ADR 0068 rejects line count as a goal and names shared closure/order/source readers as load-bearing (`docs/adr/0068-deliberate-largeness.md:15-43,64-81,130-143`).
2. `docs:source-pins` reports **8 exact source readers** for `CanvasView.tsx`: `documentByteAdmissionWiring.test.ts`, `optionalSurfaceLoader.test.ts`, `inlineTextEditorBoundary.test.ts`, `notificationCenterMount.test.ts`, `pixelProvenanceBoundary.test.ts`, `spatialContentAwareFill.test.ts`, `recoverySessionDismissal.test.ts`, and `segmentationLazyBoundary.test.ts`. CR1 deliberately adds `transientDocumentPreviewWiring.contract.test.ts` as a ninth exact reader and must report that +1 rather than claiming an unchanged inventory. The command reports the agent-run chunk-prefix pin plus **2 exact source readers** for `AgentRunWorkspace.tsx`: `copy.checkpoint.policy.test.ts` and `qr1ExhaustiveDeps.behavior.test.ts`.
3. The bundle contract requires before/after build plus a separate budget command, all five numbers, root ownership, and a stop above 2 kB (`docs/agents/bundle-audit.md:77-125`). Current fences are entry **340 kB**, boot **524 kB**, install-precache **1,126 kB**, Agent on-demand **355 kB**, and non-Agent on-demand **220 kB** gzip (`scripts/check-bundle-budget.ts:125-126,240,284,334,343`).
4. New Agent UI files under `src/ui/automation/agentRun/` already route to `agent-run` by the exact prefix pin (`vite.config.ts:276-286`). New `src/lib/automation/agent/...` files do **not** automatically belong to that family: the moved after-shape helpers are also reachable from existing local/procedure/ghost execution graphs, so §6 requires an import-owner audit and exact placement by the caller that fetches each module (`docs/agents/bundle-audit.md:111-115`). No new root is required.
5. The binding directory map has `agent/review/` but no `agent/preview/` (`AGENTS.md:152`; the full topic map at `:134-155`). The proposal mapper therefore belongs at `src/lib/automation/agent/review/agentProposalPreviewDocument.ts`, not in an invented prefix that would require an out-of-scope `AGENTS.md` edit.

> **DEVIATION (planning, 2026-09-03):** North-star §4.9 requires boot/entry/precache to be byte-identical while also requiring a new action/ref/render branch inside eager `CanvasView` and the phone modal switch in eager `AppShell` (`.codex/north-star-canvas-reply.md:127-133`). Source confirms those files sit on the live stage (`AppShell.tsx:647-775`; `CanvasView.tsx:6735-6760,6960-7044`). Literal 0-byte growth cannot be promised before a build. CR1 specifies the nearest feasible seam and a planning estimate, but the north-star wins: **0.00 kB gzip** is the landing gate for entry, boot, and install-precache. If implementation measures any non-zero eager delta, it stops; only an explicit owner amendment or a separately reviewed byte-neutral consolidation can resume it (§6 and §14.1).

> **DEVIATION (planning, 2026-09-03):** North-star §4.9 describes a static-import boundary that “keeps CanvasView free of agent imports” (`north-star-canvas-reply.md:127-130`). Current CanvasView already has runtime imports from canvas-local agent modules (`CanvasView.tsx:124,196-206`) and agent resource types near its engine imports. CR1 applies the intended narrower rule: CanvasView gains no import from `src/lib/automation/agent/**`, `src/automationRuntime/**`, or Agent Run UI. Its new static import is only the neutral `src/lib/shell/transientDocumentPreview.ts`; the proposal mapper remains in the on-demand Agent graph.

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
| 12. No swipe/ambient consent | No swipe. Hover never approves. The phone strip uses labelled buttons; Enter is native only on its focused Approve button, and Escape only returns to review/clears preview. |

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

CR1 keeps one visible speculative source, not layered guesses:

1. A successful `previewTransientDocument(show)` clears effect-solo, look-preset, and layer-blend preview refs through their existing cleanup paths, including cache invalidation. If History scrub or Before/After comparison is already active, admission refuses as `occupied` instead of claiming exact proposal pixels.
2. The render selection becomes transient document → effect solo → look preset → layer blend → committed document. `previewHistorySnapshot` (`CanvasView.tsx:4289-4295`) clears an active transient lease before installing any non-null history scrub. Enabling either comparison flag (`CanvasView.tsx:2135-2141`) does the same before its next render. Tests cover both directions: occupied-before-admission refuses; started-after-admission clears before different pixels render.
3. Any later manual preview action clears the transient lease as `replaced` before taking its own slot. The `onCleared` callback lets Agent Run exit phone peek and show `Show on Canvas` again; it never auto-reasserts over the user’s explicit audition.
4. Document object change, ID/revision drift, active tab/document replacement, Canvas teardown, or renderer/context unavailability clears the lease. An ABA object with the old ID/revision but a different identity is stale.
5. No viewport, selection, active-layer, layer-panel, or History state changes just because a speculative document renders. The Layers panel intentionally continues to show the committed graph.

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
- Shell mounts the dormant peek host, measures it, remembers the exact review/focus trigger, and asks AppShell for the one atomic `{mode:'peek', insetPx}` transition. After that effective snapshot commits and the canvas is reachable, the workspace layout effect calls `previewTransientDocument(show)`. Only `{code:'shown'}` moves focus — to the peek host `role="region"` (`tabIndex={-1}`, `{preventScroll:true}`), **never to Approve**, so a key still being pressed to dismiss the keyboard cannot resolve consent; Approve stays one Tab away and §4.4's native-activation rule stands — and publishes the entry narration. A test asserts `document.activeElement` is the peek host, not Approve, after entry. `occupied`, `stale`, or `unavailable` rolls AppShell back to review and exposes the exact failure state; it never announces inaccessible pixels.
- In effective peek, AppShell removes backdrop and canvas isolation in the same render that Shell removes `role="dialog"`, `aria-modal`, and modal focus containment. The peek host is `role="region" aria-label="Agent Preview Controls"`.
- The **entire current review column**—header with Ledger/Close plus body—and the separate ledger subtree remain mounted but receive both `inert` and `aria-hidden="true"` and are visually hidden. The peek host is their sibling, never their descendant. Tests prove Ledger and Close disappear from the accessibility tree and tab order.
- Exit is ordered: close any frames popup; clear the exact owner+lease; atomically restore `{mode:'review', insetPx:0}`; wait for the review subtree to lose inert/`aria-hidden`; then focus the proposal heading, remembered trigger, or `Show on Canvas`. `Committed canvas`, `Back to Review`, and strip-owned Escape use this same restoration path. They preserve the run/proposal and never call reject/Stop/close/Undo.
- Approval first closes the popup and clears the exact lease, restores presentation, then calls the existing approve handler exactly once. The next stage’s existing focus policy wins.
- Drift, proposal replacement, Canvas failure, or unmount exits peek immediately. Breakpoint crossing at 899/900 px preserves the same run, proposal, and preview lease; desktop presents the normal column, and returning to phone re-enters peek only through the same guarded transition.

### 4.3 Geometry at 375 × 812

- Root remains `right: 0`, width `min(520px, 100vw - --toolbar-w)` = **323 px** at 375 px. Peek explicitly replaces the current `fixed inset-y-0` geometry with `top:auto`, `bottom:var(--statusbar-h)`, `height:auto`, and a bounded `max-height`; no top/bottom overconstraint is allowed.
- Layout is one truncating frame-picker chip plus native `type="button"` `Approve` and `Back to Review` controls. It is one **72 px** non-wrapping row at 375×812 and every target is at least 44×44 px. At compact height or 200% page zoom it may wrap, but no control may clip.
- A `ResizeObserver` on the strip reports its real border-box block size. Shell measures before entering effective peek and AppShell publishes that exact pixel value as `--agent-canvas-reply-peek-inset`; later wraps/padding changes update it. The avoidance inset is never hard-coded to 72 px. Clear it to `0px` outside peek.
- CanvasView offsets its bottom zoom/view and selection controls by that variable (`CanvasView.tsx:7583-7670`). `NotificationCenter` offsets its separately owned history trigger/panel at `src/ui/canvas/overlay/NotificationCenter.tsx:111-120`. The test asserts strip, status bar, zoom, selection, and notification rectangles do not intersect.
- At 375×812, usable canvas must retain at least **96×96 CSS px**. Repeat at 390×420 and 200% page zoom with a **64×64 CSS px** minimum; all three controls remain visible, no horizontal or vertical document overflow appears, and the observed inset equals the strip’s measured block size.
- The current document does not opt into a nonzero iOS safe-area viewport. CR1 does not silently widen scope to `index.html`; measuring the complete rendered strip means any existing/future padding is included, but real notch insets remain explicit integration debt in §12.

### 4.4 Keyboard labels on phone

The strip visibly pairs `Approve` with `Enter` and `Back to Review` with `Esc`, but these are not global shortcuts:

- plain Enter approves **only** through browser-native activation of the focused, labelled `type="button"` Approve control. CR1 adds no plain-Enter keymap and no mapped-root relay;
- the frame-picker chip keeps native Enter/Space button behavior and opens its listbox, so Enter must not approve while that chip is focused;
- Cmd/Ctrl+Enter retains the current workspace approval behavior;
- Escape is owned only by the marked strip or its portals. Priority there is open frames listbox → open Compare UI → preview return-to-review → existing shell close; Canvas-focused Escape remains editor-owned.

Touch has labelled taps for all three actions. No hover, swipe, long-press, or ambient gesture resolves anything.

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

CR3 may add strength frames, CR4 may add run-history frames, and CR5 may add fan frames to this closed presentation model. They must not change the button/listbox semantics or make focus/hover select a commit.

### 5.3 Focus behavior

- Desktop proposal arrival does not steal focus; the current pending-proposal heading/focus policy remains. The canvas change is announced politely.
- Phone collapse deliberately moves focus out of the soon-inert **review subtree** to the portaled peek host region (never directly to Approve) as §4.2 describes.
- Every future hover audition using this seam must expose the same behavior on focus, plus a labelled tap. Blur/pointer leave may change only the displayed frame, never approve it.
- Within the marked controls only, Escape priority is: close an open frames listbox → close Compare Options if open → clear active canvas preview/return to review → current shell close behavior. Each layer handles and stops the event it owns. Canvas-focused Escape never enters this chain.
- Focus never moves to the Canvas visual chip. `aria-controls="canvas-workspace"` may be added to the frame option/trigger only if it references the existing focusable canvas root; it does not imply the canvas is a dialog.

## 6. Byte contract

### 6.1 Root and placement

- `AgentCanvasReplyControls.tsx`, `AgentWorkspacePeekContext.tsx`, and other files under `src/ui/automation/agentRun/` use the existing `agent-run` / emitted `agent-lazy/` family (`vite.config.ts:282`).
- Before editing `vite.config.ts`, run the §10 import-owner audit for every new Agent-lib module. The review mapper is expected to be fetched by Agent Run and may need an exact `agent-run` pin. The three after-shape helpers and canonical validator already feed execution/local/procedure/ghost callers; pin each to the **existing family of the import owner that fetches it**, or leave it in the caller-owned shared graph if the emitted report proves that is the current policy. Prefix spelling is not evidence of ownership (`docs/agents/bundle-audit.md:101-115`).
- `src/lib/shell/transientDocumentPreview.ts`, the Canvas action/ref, and the small AppShell modality mirror are necessarily eager because CanvasView/AppShell consume them. They must import no Agent module.
- **No new root is requested.** Therefore there are no `chunk-policy.ts`, `sw-build.ts`, `check-bundle-budget.ts`, or root-registration test edits.

### 6.2 Estimate and stop rules

Planning estimate before any byte-neutral offset: eager code would add **+0.4–1.2 kB gzip** and Agent on-demand **+0.5–1.5 kB gzip** after removal of local thumbnail controls; non-Agent on-demand should remain **0.00 kB**. That estimate predicts a likely north-star conflict, not a spending allowance. The landed result must measure entry **0.00**, boot **0.00**, and install-precache **0.00 kB gzip delta**. No image asset, model, font, or WASM is added. Reuse an icon already present in the owning emitted chunk; a new `lucide-react` member that grows shared `icons` is a stop-and-reconsider hazard. Service-worker precache gains no new root.

Implementation must capture before and after with:

```sh
npm run build
npx vite-node scripts/check-bundle-budget.ts
```

Report entry / boot / install-precached / on-demand Agent Run / non-Agent on-demand, each before→after and delta, plus the shape-guard line. Any family delta above **2 kB** stops. Any red fence stops. Never raise a budget. > **ORCHESTRATOR DECISION (2026-09-03, answers §14 Q1):** the north-star §4.9 was amended the same day. Literal zero-byte identity is not required for the eager CanvasView action/ref/render branch and the AppShell modality mirror. The binding rule is: every fence stays green, the boot shape guard and the precache root set are unchanged, and the measured eager delta is stated in the report and stays within this spec's own estimate (+0.4–1.2 kB gzip) and under bundle-audit §5's 2 kB escalation threshold. AGENTS.md's dormant-code rule still applies: the eager seam must be mounted and reachable in this lane, never parked for a later one. Any delta above the estimate stops the lane for review; a red fence stops it outright; nobody raises a budget.

## 7. Parity

**No command is re-tiered.** `manage-effect`, `add-adjustment`, and `set-layer-properties` keep their existing authority class and execution path; CR1 changes only how an uncommitted, keyless proposal is displayed. Therefore there is no `agentCommandParityDecisions.ts` row.

The required parity here is after-shape parity, not command authority: the shared-helper proof in §3.8 must show the derived canvas `Document` equals the checked executor’s unbumped `after` object, with only the Canvas’s negative render revision differing at presentation time.

## 8. Scope — file ownership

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
- `vite.config.ts` — exact existing-root pins only when the import-owner audit requires them; no root changes.

**Agent Run lifecycle, copy, phone, and AT**

- `src/ui/automation/agentRun/AgentRunWorkspace.tsx` — derive/admit/clear lease, source gate, peek registration, unchanged approve resolver.
- `src/ui/automation/agentRun/AgentRunWorkspace.test.tsx` — lifecycle/base-route assertions.
- `src/ui/automation/agentRun/AgentRunWorkspace.localPlanner.test.tsx` — local source/family route matrix.
- `src/ui/automation/agentRun/run/AgentRunDecisionRegion.tsx` — mount accessible local controls at the current preview seam.
- `src/ui/automation/agentRun/run/AgentRunDecisionRegion.membership.test.ts` — update only if the new component is a pinned region member.
- `src/ui/automation/agentRun/proposal/AgentCanvasReplyControls.tsx` — create.
- `src/ui/automation/agentRun/proposal/AgentCanvasReplyControls.test.tsx` — create.
- `src/ui/automation/agentRun/proposal/ProposalPreviewControls.tsx` — retain provider branch; split local presentation.
- `src/ui/automation/agentRun/proposal/ProposalPreviewControls.test.tsx` — provider invariance and local absence.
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
8. **No generic derived-document snapshot API.** Only Compare/CR3 presently needs it; adding it here widens Canvas authority and bytes without serving the first visible moment.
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
5. Provider base Preview and all Compare Options outputs/copy are unchanged.

Focused Cut 1 command:

```sh
npx vitest run --no-file-parallelism \
  src/lib/automation/agent/layer/agentEffectExecution.test.ts \
  src/lib/automation/agent/layer/agentAdjustmentExecution.test.ts \
  src/lib/automation/agent/review/agentProposalPreviewDocument.test.ts \
  src/lib/automation/agent/review/agentProposalPreviewDocument.parity.test.ts \
  src/lib/shell/transientDocumentPreview.test.ts \
  src/ui/canvas/transientDocumentPreviewWiring.contract.test.ts \
  src/automationRuntime/proposalPreviewCoordinator.test.ts \
  src/ui/automation/agentRun/AgentRunWorkspace.localPlanner.test.tsx \
  src/ui/automation/agentRun/proposal/AgentCanvasReplyControls.test.tsx \
  src/ui/automation/agentRun/proposal/ProposalPreviewControls.test.tsx
```

Expected: all pass; the three pre-existing executor test files have no diff.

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
  src/lib/shell/transientDocumentPreview.test.ts \
  src/ui/canvas/transientDocumentPreviewWiring.contract.test.ts \
  src/automationRuntime/proposalPreviewCoordinator.test.ts \
  src/ui/automation/agentRun/AgentRunWorkspace.localPlanner.test.tsx \
  src/ui/automation/agentRun/AgentRunWorkspace.test.tsx \
  src/ui/automation/agentRun/proposal/AgentCanvasReplyControls.test.tsx \
  src/ui/automation/agentRun/proposal/ProposalPreviewControls.test.tsx \
  src/ui/automation/agentRun/workspace/AgentWorkspaceShell.test.tsx \
  src/ui/layout/AppShell.test.tsx
```

Expected: all pass with zero warnings/unhandled rejections.

### 10.3 Phone and AT acceptance

1. Ordinary 375×812 sheet remains a modal with backdrop. A successfully shown local proposal becomes a 323×72-ish non-modal strip above status, with no backdrop or canvas inertness, no overflow, all targets ≥44 px, and no overlap with zoom/selection/notifications.
2. Review body and ledger stay mounted but are inert and aria-hidden only in peek. Focus never remains inside them. Back/Escape restores full review without closing or resolving; Approve runs exactly once.
3. At 899→900→899 px, the same goal, proposal, action ID, run, and preview lease survive.
4. At 390×420 and 200% zoom, controls remain reachable and canvas has non-zero usable area.
5. Exactly five **always-mounted `sr-only` Canvas announcement channels** remain; the guard scopes to the persistent block at today’s `CanvasView.tsx:7016-7037`, not every conditional loading/status node elsewhere in the component. Entry/clear sentences are exact, transient narration adds no sixth persistent channel, competing preview narration is absent, the visual Canvas chip is hidden from AT, and the focus twin is a labelled button/listbox.
6. Plain Enter never globally steals crop/transform/lasso/Pen commits; it approves only by native focused Approve semantics inside the marked strip. Escape priority matches §5.3.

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
11. **Strip covers Canvas controls.** Publish/clear the 72 px inset and test zoom, selection, notification, safe area, compact height, and breakpoint crossings.
12. **Enter steals editor tools.** Plain Enter is never global. The frame-picker’s native Enter must open/select, not approve.
13. **Escape closes the run.** Preview Escape is handled before Compare/shell close only when the preview/listbox layer owns it; tests assert `onClose` remains untouched.
14. **Announcement storm.** Do not bind live text to rAF or repeatedly set the same sentence. Five persistent regions remain five.
15. **Source-reader breakage.** CanvasView has eight exact readers and Workspace has two. Moving code or changing pinned anchor strings without inspecting them can red unrelated structural gates.
16. **Eager byte fence.** The required seam and modal mirror add boot code where comments report little headroom. Measure; never reprice locally.
17. **StrictMode effect churn.** Owner-token clear must be idempotent and must not let the first mount cleanup clear the second mount’s lease.
18. **Context loss.** Never announce “showing” unless Canvas returns `shown`; loss exits peek and displays the exact failure sentence without branch fallback.
19. **Layers-panel mismatch mistaken for a bug.** It intentionally shows committed state. Copy must not imply the speculative adjustment layer already exists.
20. **Manual audition replacement surprises the user.** The on-clear callback returns the workspace to review with `Show on Canvas`; it must not silently reassert the agent frame over the manual choice.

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
9. Before→after entry / boot / install-precache / Agent on-demand / non-Agent on-demand gzip numbers and shape-guard status; whether owner accepted any eager delta.
10. Both mutation arms: original SHA-256 values, expected red tests, restored green tests, and matching restored hashes.
11. Deviations and remaining risks.
12. This README row:

   `| [\`cr1-canvas-reply.md\`](cr1-canvas-reply.md) | CR1 — Show the exact proposal where the work lives |`

13. This paste-ready PLAN paragraph, replacing every placeholder with measured facts:

> Canvas Reply — CR1 landed the agent-agnostic transient `Document` seam: local-planner proposals for `<family/target matrix>` now render on the live canvas before approval without touching the store, History, isolation, or receipts. The shared after-shape parity matrix passed `<N>` cases, the three existing executor suites remained unchanged, and Approve still produced exactly `<revision/history evidence>`. Phone review now enters a non-modal peek at `<measured geometry>` while the five-region AT contract announces the exact shown/cleared state; provider base Preview and Compare Options remain `<unchanged evidence>`. Focused verification was `<commands/results>` and the serial integration gate was `<result or explicitly pending owner integration>`. Bundle deltas were entry `<before→after>`, boot `<before→after>`, install-precache `<before→after>`, Agent on-demand `<before→after>`, and non-Agent on-demand `<before→after>` gzip with `<shape-guard/owner disposition>`.

## 14. Open questions for the owner

1. **Eager byte identity (landing-blocking if non-zero).** The north-star demands literal boot/entry/precache identity, but the mandated CanvasView action/ref/render branch and AppShell modal switch are eager. Does the owner accept a measured green eager delta up to the lane estimate, or require a separate reviewed consolidation to offset it to 0.00 kB before CR1 lands? The implementation may build and measure, but must not silently decide this by spending fence headroom.
2. **Identity meaning.** This spec proves byte-for-byte algorithmic after-shape equality under controlled UUID/seed streams, while a later Approve invocation mints different committed node/layer IDs. Does “equals except revision” require those independently timed production identities to match too? If yes, CR1 must stop: that needs an identity-plan contract passed from review into locked execution, with collision, one-use, source-revision, and provenance validation, and it is not a byte-identical helper move.

> **ORCHESTRATOR DECISION (2026-09-03):** Q1 — accepted as a measured delta; see the decision blockquote in §6.2. Q2 — "equals except revision" means algorithmic equality under controlled UUID/seed streams, exactly as §3.8 proves it; production identities minted by the later Approve need not match the preview's, because Approve re-runs the checked executor and the preview is never a witness. No identity-plan contract is in scope. Both questions are closed; the implementation lane may start.

Everything else is decided here: local semantic/Canvas failure does not fall back to isolation; provider and Compare keep isolation; no ADR is minted; plain Enter is focus-scoped/native; CR1 lands before every sibling.
