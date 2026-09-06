# CC9 — Integration and Wave Execution

Status: all six waves are implemented and integrated. The frozen `verify:full` gate passed at `e1469779`; standalone, agentic and hosted artifact checks pass. Final evidence and limits are in the program closeout. Local implementation is complete; no push or deployment is claimed.

## Read first and dependency order

Read `AGENTS.md`, `PLAN.md`, `docs/agents/spec-authoring.md`, `docs/agents/automation-contracts.md`, `docs/agents/e2e-discipline.md`, `docs/agents/bundle-audit.md`, and `docs/agents/verify-baseline.md`. Read `north-star-creative-continuity.md` for the authoritative wave/ownership schedule, CC0 for decision status, and the relevant CC1–CC8 packet before integrating it. Check `docs/adr/0068-deliberate-largeness.md` before changing a large coordinator. Extract only a justified seam; coordinator size alone is not a reason to refactor it.

CC9 takes frozen contracts from CC0/CC1, resource/admission/proof interfaces from CC2, candidate derivation from CC4, and controlled presentation from CC3. It mounts the complete first flow only when these agree. Later integrations add CC4 instruments, CC5 provider reasoning, CC6 references/storage, and CC7 series work in program order. Independent work uses isolated worktrees; shared-file integration has one named writer at a time.

## Why and concrete feasibility evidence

The existing reviewed regional executor deliberately uses three native commands and retains successful predecessors on failure (`src/lib/automation/agent/local/agentSelectionScopedAdjustmentExecution.ts:48–68`). It cannot be wrapped in friendly copy and called a single atomic Keep.

However, a general history rewrite is unnecessary. `executeExactAgentDocumentCommand` already publishes a synchronous after-document with exact document/history proof (`src/lib/automation/agent/execution/agentExactStoreCommand.ts:233`). It uses `commitCompletedDocumentResourceCommand` (`src/state/editorStore.ts:2741`), whose `pushCompletedCommand` path publishes document and history together in one store update (`editorStore.ts:1670`). Paired resource hooks support later Undo/Redo. The exact-command wrapper currently omits retained-byte/lifecycle forwarding; the resource owner and forwarding are the narrow missing pieces.

`LayerResourceBridge` exposes duplication, mask allocation/upload/readback and disposal (`editorStore.ts:242`). The reviewed mask executor contains a private prepare/prove closure and public orientation helpers (`agentReviewedSelectionMaskExecution.ts:134,209`). `Compositor.captureDocumentResourceWitness`, `documentResourceWitnessMatches`, and `layerResourceAbsent` provide useful resource evidence (`src/engine/Compositor.ts:1605`). `agentDuplicableActiveRasterV1` checks layer opacity, not every source pixel's alpha (`agentLayerDuplicateExecution.ts:92`): actual opacity proof remains mandatory.

These source findings establish a plausible implementation seam, not an accepted transaction design or passed GPU test. CC0/CC2 must falsify them before execution work begins.

## Goal and constraints

Deliver one mounted path from request to regional correction, with exact candidate/frame/resource agreement, one first Keep command, and coherent Undo/Redo. Later Keeps revise the same owned correction effect. Record a narrower result when a required proof fails; preview-only is a useful prototype but does not complete the first-release objective.

1. CC9 integrates through existing checked execution. No direct UI store write, generic command interpreter, automatic broadening of consent, or restoration of grants from saved records.
2. CC1 alone defines shared types and parses correction intent; CC4 alone maps numerical values and derives candidate Documents; CC2 alone defines region/resource admission and preservation proof. CC9 does not maintain a second candidate builder or weaker copy of their predicates.
3. First admission accepts one opaque normal raster and one owned Color Temperature treatment under CC-A. The chosen whole-photo audition is the frozen preservation reference. An established session may continue against its exact witnessed base-plus-correction-layer shape; an unrelated two-layer document remains ineligible. Parent candidate identity advances without silently turning the previous feathered composite into a new baseline.
4. Source alpha, exact source resources, identity mapping, no live editor selection and the closed effect/layer shape must be proved. Detached region review must not mutate the document selection before Keep. Never silently clear a user's selection or flatten a complex document to enter the feature.
5. Existing CR7 three-step semantics remain unchanged. New atomic publication is a distinct bounded CC path under CC-A. No global history grouping or post-hoc removal of history entries.
6. Retained mask/source resources count toward existing memory admission. Failed preparation cleans up only owned fresh IDs. Publication uncertainty retains possibly live resources and enters recovery; never blindly dispose or retry.
7. No foreign manual edit is consumed by Undo, recovery or rebase. Late provider/render results cannot replace newer intent or borrow its approval.
8. New modules stay in the on-demand Agent graph. Existing eager/boot/install and lazy-family budget gates remain binding. No budget raise for unmounted code. A warranted reprice needs measured attribution and a written decision; it cannot be used to conceal a missing route.

## Exact ownership and shared-file reservations

CC9 owns new `src/lib/automation/agent/creative/creativeCorrectionKeepExecution.ts`, `creativeCorrectionResources.ts`, and their co-located tests; new `src/automationRuntime/creativeSessionCoordinator.ts` and tests; and new `src/ui/canvas/agent/creativeSessionCanvasHost.ts` and tests. Resource operations use injected typed ports; UI-neutral modules do not import the canvas host or engine presentation.

CC9 is the sole implementation owner for required edits to existing `agentExactStoreCommand.ts`, `agentReviewedSelectionMaskExecution.ts`, `canvasPort.ts`, `AgentRunWorkspace.tsx`, its Intake/Stream/Decision regions, `CanvasView.tsx`, `CanvasActionsContext.tsx`, `AppShell.tsx`, workspace shell/peek coordination, shared proposal-preview plumbing, provider policy/transport binding, and shared tests/source pins for those files. Existing `editorStore.ts`/`Compositor.ts` are read-first seams: change them only when a new bounded method is proved necessary and the packet ownership is recorded. `history.ts` rewrite is out of scope.

For later waves CC9 also owns required shared Jobs/Library database and coordinator changes, Assignment/durable-store adapters, erase-local-data integration, manifest/parity changes, all Vite/Playwright/Vitest configuration, package script additions, shared fixtures, `tests/e2e/cc-fixtures.ts`, and global source-map/bundle registration. CC7 alone owns its explicitly listed narrow project UI/rehearsal files and the retained rollout browser spec. CC2/CC3/CC5/CC6/CC7 own their named feature browser specs; CC8 owns separate cross-feature acceptance specs. Do not edit a sibling's test to make integration pass: return the defect or record a temporary sole-owner transfer.

Root owns `PLAN.md`, `CHANGELOG.md`, `.codex/README.md`, program scheduling, ADR number allocation, `AGENTS.md`/architecture directory-map updates, and global docs. A delegated CC9 writer does not independently change those files.

## Suggested implementation packets

### CC9-A — Freeze ports and resource publication design

During Wave 0, trace the actual first source, detached region, speculative resource IDs, committed IDs, resource bridge generations, and command retirement. Inventory pins using `npm run docs:source-pins -- <path>` for each existing file before edits. Publish an agreed port table to CC1 and failure-state table to CC0. That table separately covers initial publication and resource Undo/Redo: existing hooks run before model publication and do not make multiple GPU operations atomic. Baseline source-mask diagnosis is CC0-owned with CC2 evidence; do not silently fix the generic mask path inside CC9.

Reserve exactly one shared kernel writer and one later host writer. They may be different agents but cannot simultaneously own the same file. Planning/read-only review and test fixture authors can work in parallel.

### CC9-B — One checked atomic Keep

After CC-A and CC1 schema freeze, build the narrow resource envelope. Separate cancellable preparation from the synchronous publication tail. Revalidate source/mask/candidate at the acquired gate, duplicate the exact source into fresh owned IDs, install/read back the reviewed alpha8 mask, and attest the resource and prospective-document witnesses. Reuse the existing red-channel extraction/vertical reversal; do not introduce an alternate decoder.

Consume CC4's canonical candidate derivation. The duplicate replaces its inherited owned temperature node's value; it does not append a second temperature effect. Stage all fallible preparation before document publication. A single `executeExactAgentDocumentCommand` call publishes the completed model/resources and one native history entry. Add narrowly typed forwarding for retained mask bytes and lifecycle through the existing completed-resource command options. Verify memory admission, once-only retirement, Redo availability, and that retiring a command never disposes resources still live in the document.

Before-publication failure: original state/history/resource witness unchanged; fresh IDs absent after cleanup. Cleanup failure: explicit recovery state. After-publication failure: distinguish applied from uncertain using actual witness; retain resources and prohibit retry when uncertain. Stop never relabels a witnessed committed result cancelled.

Resource replay also needs transactional failure handling. Inject failure after duplicate, mask allocation, upload and readback during Redo, and partial disposal during Undo. Restore the exact prior model/history/resource state when that can be proved; otherwise enter explicit blocked recovery and prohibit blind retry or further creative mutation. Record whether the history cursor moved, which resources remain live, and which compensation is safe. A replay hook throwing is not itself proof of rollback. The adapter must provide this within its bounded ownership; no general History rewrite is assumed.

Subsequent corrections in the same session update the known upper effect through a model-only exact command and preserve the layer/node IDs. A manual change outside the allowed witnessed shape invalidates continuation; there is no automatic merge in this cut.

### CC9-C — Mount the continuous journey

After CC9-B and CC2/CC3/CC4.1 packet checks, connect the new coordinator and controlled components through the existing workspace and transient canvas owner. Route an initial request through CC1’s initial-intent compiler to CC4’s mask-free initial candidate builder, then display/witness it before reference selection and regional correction. Do not require an existing effect or mask to obtain the first audition. Keep provider/consent policy and promise resolvers at their established boundary. Use actual displayed-frame completion, not an arbitrary delay or DOM appearance, to enable acceptance. Source/intent sequence governs late results.

Expose detached region drawing/review via CC3 and CC2 without installing the document-wide selection. Reuse the current peek precedence, focus recovery and comparison host. Update old default-route routing carefully; a session must never have two active composers, preview owners or execution listeners. The established path remains available for unsupported inputs.

Adopt CC-A's final pre-commit action terminology deliberately. Existing Keep elsewhere is a post-commit verdict; preserve that behavior and its tests. Do not perform a repository-wide rename. Opening this UI must not automatically send images or run the new mutation path.

### CC9-D — Later integration queues

Queue exact shared-file patches for each later wave rather than allowing every feature agent to edit Workspace. Integrate CC4 catalog/retention first; then approved CC5 provider admission and controlled image projection. CC6 storage requires the accepted CC-C projection, quotas, migrations, resource lifetime and deletion policy before DB code. A series preview may remain ephemeral.

CC7 exception review needs an atomic expected-head predicate inside the existing Library restore transaction. A preceding read is insufficient. Preserve the outgoing version and reconcile Jobs verdicts across the store boundary. Later adaptive admission binds the complete reviewed per-target decision manifest; accepting a representative photo alone does not authorize different target decisions. These are scoped shared-file subpackets, not prerequisites of the single-photo release.

## Dispatch and landing contract

The program wave table is authoritative. Before dispatch, record base SHA, branch/worktree, dirty state, sole owned files, dependency SHAs, accepted contract revision, targeted commands and expected report. A worker may not edit an unassigned file; report a required patch to its owner. All implementers preserve other people's changes and may not spawn beyond the two-level limit.

One integration writer assembles a wave. Other builders stop before the integration gate; no HMR/source changes during browser runs. Each browser-serving worktree has its own dependencies/cache, copied with APFS cloning where available. Do not use the historical node_modules symlink advice in CLAUDE.md; AGENTS.md's current isolation rule governs.

Use 5–7 independent builders when the wave has that many ready packets, plus focused verification/review/UX roles. Fill remaining slots with independent read-heavy checks, not duplicate writers or repeated full gates. Reuse specialists for defects in their owned packets. Performance measurements get a quiet dedicated slot; do not compare timings under a busy fleet.

## Acceptance and commands

Planning-only acceptance for this package: `npm run docs:check`, `git diff --check`, all CC local links/ownership/dependencies reviewed. No product build or browser result is claimed by drafting.

Each implementation packet runs its co-located targeted tests and type/lint checks. CC9-B's new tests must cover GPU preview/commit equality; exact first history/revision cost; Undo/Redo with mask resources; failed duplicate/upload/readback; source drift/re-entrant publication; uncertain outcome; retained-byte admission/retirement; and repeated corrections without layer/node growth. CC3/CC8 prove real UI input; CC2 proves the independent pixel oracle.

The release candidate receives one central `npm run verify:full` on a frozen quiet integrated commit. At baseline this includes verify/type/lint/docs/automation/build, full serial coverage, both Playwright configurations, privacy inspection and bundle checks. Coverage satisfies the ordinary full unit gate; do not repeat it solely for acceptance. CC8 assigns shipped-artifact and agentic-artifact checks to affected waves. Preserve per-command artifacts before another run overwrites them. A failure requires targeted reproduction and baseline attribution; repeat affected gates after the causal change, not unchanged green commands by habit.

Browser proof must show request → actual audition → detached reviewed region → less warmth → exact unchanged outside support → explicit Keep → one Undo and Redo. Include 375/390px, real keyboard/pointer, stale source, Stop, rapid second Keep, live-selection refusal, transparent input refusal, context loss, and subsequent correction to the same owned node. Source tests alone cannot prove this journey. Record physical touch/assistive-technology evidence separately from emulation.

## Closing report and deviations

Report integrated SHA, accepted contract versions/ADRs, packet SHAs, exact file changes, collected/passed/failed tests, GPU/precision, preservation and history/resource evidence, all budget deltas, mounted/default/fallback routes, and remaining unsupported cases. Distinguish code completion, automated verification, human experience evaluation, and publication. Root updates status only after the required evidence exists. Append dated DEVIATION blocks for falsified assumptions; never mark a preview-only fallback as the complete first release.

> **DEVIATION (CC9-B implementation, 2026-09-06):** The existing store replay guard did not distinguish an absent resource-only witness from an observed publication: `resourceWitness?.undoDocument !== null` (and Redo) evaluates true when `resourceWitness` is undefined. Completed document-resource hooks throwing before model publication therefore advanced History despite compensated resources. A store-only four-case reproducer had two failures before the fix and four passes after explicitly requiring a defined resource witness; already-published document/resource-only subscriber failures remain reconciled. The root delegated these two guards and `editorStore.resourceReplay.test.ts` to CC9-B. No history grouping or rewrite was needed.
>
> CC9-B uses `copyLayerChecked`/`Compositor.copyLayerTexture` for a native-carrier-checked fresh source copy. It consumes CC2's `buildCreativeRegionMaskResourceV1` and `creativeMaskReadbackMatchesRegionV1`: accepted masks use canonical top-left rows, so copying the old CR7 upload path unchanged would put the region on the wrong rows. CC4 remains the sole candidate builder and owns the preview/commit comparison allowing only fresh correction-ID remapping. Subsequent effect-only previews retain the committed pair and install no speculative resources.
>
> Scoped evidence: 343 targeted tests across existing store, new replay regressions, retained-selection billing contract, exact command, new resource owner and new Keep executor passed. A separate real-Chromium module test passed native source-copy equality, asymmetric canonical mask readback, owner Undo/resource absence, exact Redo frame equality, repeated correction and history retirement preserving the live texture. This is kernel/resource evidence, not the mounted journey, independent full preservation oracle, a forced-fallback GPU run, or a release gate. CC9-C/CC8 still own those integrated checks. A required host predicate binds the exact preview Document object to the actual displayed handle; candidate ID/sequence alone is insufficient.
