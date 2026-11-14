# Agent Run retirement import map

Status: **second pass in progress**, 2026-11-13, on `cx/retirea`.
The original source inventory below was measured at `f9d5487a8` before removal.

## Current retirement record

- Workspace focus opens Ask; the shell no longer mounts the legacy workspace.
- Ask's legacy exit, project-brief handoff, Creative Studio handoff, parked-assignment
  inbox navigation, and Jobs recovery launches are removed. Saved briefs and
  checkpoint inspection remain available.
- The legacy browser group and its project are removed. Its Ask composer case is
  retained in `cp-composer-options.agent-run.browser.spec.ts`. Additional creative
  journeys that entered through the legacy workspace are retired as well.
- Mixed artifact suites retain Ask, provider-key, privacy, offline loading, project
  brief storage, Jobs, and engine coverage. The retired live evaluator's historical
  source is hash-checked from the committed pre-retirement tree; its dated evidence
  and immutable manifests are unchanged.
- No saved records are deleted, migrated, re-keyed, or assigned new retention rules.
  Jobs and AutomationMemoryDatabase keep their existing maintenance unchanged.
- Removed 189 legacy UI modules and 156 exclusive unit-test files.
  Mixed shared tests retain their Ask, Canvas, provider, and region assertions.
  Removed eight exclusive runtime modules and ten associated test files.
  Removed 40 exclusive library modules and 41 associated test files; shared
  History, Jobs, and provider contracts remain. verified shared
  modules remain protected.

## Original first-pass evidence

The following measurements and observations describe the first pass only.
Second-pass storage ruling R1 permits retirement without changing shared hygiene;
the original shared-reader stopping condition is no longer applicable.

## Method and limits

A local TypeScript AST walk indexed 2,836 non-test `.ts`, `.tsx`, `.js` and `.mjs`
files in `src/` and `scripts/`. It resolves literal imports, re-exports, dynamic
imports and import-type nodes, including `@/`, sibling paths and index modules.
It traverses all dependencies, including type-only dependencies: the brief says
anything Ask or the engine imports stays. It does not treat a folder name as
proof of ownership, and it does not execute app code or read browser storage.

Protected roots are every production module under:

- `src/ui/automation/agentRun/creative/`
- `src/ui/automation/agentRun/generalImage/`
- `src/automationRuntime/creativePartner/`, plus `src/automationRuntime/creative*.ts`
- `src/automationRuntime/generalImage/`
- `src/lib/automation/agent/creative/`
- `src/lib/automation/agent/creativePartner/`
- `src/lib/automation/agent/creativePlanner/`
- `src/lib/automation/generalImage/`
- `src/ui/canvas/agent/partner/`
- `src/ui/canvas/agent/generalImage/`
- `scripts/generalImageWorker/`

There are 653 protected roots and 1,183 modules in their combined closure.
Legacy traversal starts from `src/ui/automation/agentRun/AgentRunWorkspace.tsx`
and every production module under `src/ui/automation/agentRun/autopilot/`.
The combined shell is a separate retained/mixed entry point, not a legacy-only root.

| Scope | Legacy-reachable | Also protected | Share |
| --- | ---: | ---: | ---: |
| Complete source closure, including common editor code | 1,051 | 668 | 63.6% |
| Legacy core: agent library, agent-run UI and automation runtime | 439 | 196 | 44.6% |
| Agent library within that core | 188 | 145 | 77.1% |

The full closure exceeds the brief's approximate 60% threshold, although it
includes ordinary editor dependencies. The narrower core does not. These are
module-count measurements, not byte attribution or a claim that all shared
functions are executed by both surfaces. The shared-reader stop condition is
independent of which denominator is chosen.

The full closure leaves 383 modules outside the protected closure. Of those,
243 are in the legacy core (listed below); another 140 include ordinary editor,
History, project, clipboard and file-I/O modules with other consumers. Those 140
are retained, not deletion candidates. Even the 243 core modules are only
candidates: third-party consumers, source-text tests, immutable pins and script
consumers need checking before each removal. No candidate below is authorization
to delete a live editor feature.

Eight literal imports were outside this source walk: CSS, model/worker query
imports, JSON, the root Vite config and a test-runner helper. None is silently
classified as removable. Computed imports, runtime-selected routes and string
readers require the source-pin inventory before any actual deletion. No deletion
was attempted, so no permission probe or destructive graph experiment was run.

## Reachable entry points and current contradictions

| Entry | Evidence at the base | Required treatment |
| --- | --- | --- |
| Window / palette command | `src/ui/layout/MenuBar.tsx:2029` calls `openAskEntry`; `:2210` retains id `editor.window.agent-run` but displays Ask | Keep the existing id because it already opens Ask; removing by spelling breaks Ask. Its parity tier is `reviewed-local` at `src/lib/automation/agent/agentCommandParityDecisions.ts:767`; pin title is Ask at `src/lib/automation/recipe/editorCommandCatalogPin.ts:443`. |
| Ask routing | `src/lib/shell/askEntryRouting.ts:5` selects `ask` and opens the shared workspace | Keep; no document edit or submission occurs. |
| Shared AppShell host | `src/ui/layout/AppShell.tsx:174` lazily imports `AgentWorkspaceShell`; `:1254` mounts it | Keep an Ask host. Deleting the shell would also delete the user-facing Ask mount. |
| Shared workspace | `src/ui/automation/agentRun/workspace/AgentWorkspaceShell.tsx:680` mounts legacy; `:687` mounts Ask and `:689` binds the legacy switch | Remove only legacy-specific regions after resolving the storage boundary; keep Ask layout, focus and canvas-peek ownership. Legacy stays mounted behind a hidden element while Ask is shown. |
| Explicit legacy exit from Ask | `src/ui/automation/agentRun/creative/partner/host/CreativePartnerWorkspaceHost.tsx:658` defines `endAndOpenLegacy`; buttons at `:743` and `:831` invoke it | These are true retirement entry points, including the failed-initialization fallback. Remove their orphaned copy only with the buttons and tests. |
| Ask provider and model setup | `CreativePartnerProviderControls.tsx:5-6` imports the stored-key reader and shared provider control; `creative/planner/CreativePlannerWorkspacePanel.tsx:10` imports `AgentRunSourceSelector` | Keep model setup, BYO keys and source selector; `CreativePartnerProviderControls.tsx:127` routes Use a Model through `controls.setRoute('model')`, independently of the legacy exit. A legacy-looking component name is insufficient evidence for deletion. |
| Ask project context | `creative/partner/context/ProjectContextWorkspaceAdapter.tsx:4` imports `AgentProjectBriefEditor` | Keep the brief editor and its saved project context. |
| Shared chunks | `vite.config.ts:405` pins provider-key storage to `agent-run`; `:812-877` routes Ask, engine entry and legacy UI into the same chunk family | Do not delete `agent-run` or `agent-lazy` by name. Retained Ask/engine code still lives there. |

Paths abbreviated in this table's last three component rows are relative to
`src/ui/automation/agentRun/`.

## Shared persisted-record boundaries

1. `src/ui/automation/agentRun/creative/partner/host/CreativePartnerWorkspaceHost.tsx:37`
   imports `automationJobsDatabase` and `:713` reads saved series records.
   `src/automationRuntime/creativePartnerSeriesRuntime.ts:13` uses the same database.
2. `src/lib/automation/project/jobs/database.ts:2302` invokes shared automation
   memory maintenance from its `garbageCollect()` method. The Jobs coordinator
   calls that method at `src/lib/automation/project/jobs/coordinator.ts:341`.
3. `src/lib/automation/project/memory/maintenance.ts:5` instantiates
   `AutomationMemoryDatabase` and calls `garbageCollect()` alongside the retained
   spatial-mask collector.
4. `src/lib/automation/project/memory/database.ts:31-35` declares
   `gimpshop-automation-memory` and its `procedureSkillVersions`, `outcomeExemplars`
   and `meta` stores. Its collector at `:432-437` opens a read/write cursor and
   deletes expired outcome exemplars. Keeping the shared Jobs path does not
   establish an untouched-and-unread retired-record guarantee.
5. `src/ui/automation/agentRun/creative/partner/host/CreativePartnerProviderControls.tsx:62`
   calls `readStoredProviderListing()`. The legacy workspace imports the same
   key store at `AgentRunWorkspace.tsx:606`. This reader is explicitly retained;
   retiring it would remove Ask's BYO-key setup.
6. `src/ui/automation/agentRun/creative/partner/context/projectContextController.ts:266`
   loads both saved context and the project. `AgentProjectBriefEditor.tsx:23`
   also retains the brief handoff/pump dependency. Saved briefs are not wholly
   legacy storage.
7. `src/ui/automation/agentRun/run/AgentRunSourceSelector.tsx:7` imports workspace
   copy, whose `workspace/types.ts:11` imports the history-store type. Therefore
   `src/lib/automation/agent/run/agentRunHistoryStore.ts` is retained by the
   conservative source closure. This is a type dependency, not evidence that
   Ask lists old runs. Separating a type from its reader is a possible follow-up,
   not a deletion performed here.

## Storage accounting

**Newly orphaned storage: none**, because no consumer was removed. Browser storage
was not opened, cleared, migrated or inspected.

Potential retirement-only records requiring a later preservation decision include:

- `gimpshop-agent-run-history` / `runs` (`agentRunHistoryStore.ts:92-94`).
- `gimpshop:agentAssignments` (`agentAssignmentStore.ts:56`).
- `gimpshop:agentOperationPolicy` (`agentOperationPolicyStore.ts:30`).
- `gimpshop:agentTasteLedger` (`agentTasteLedgerStore.ts:61`).
- Procedure skills, outcome exemplars and interactive recovery checkpoints within
  shared memory/Jobs storage. These must not be described as orphaned while
  retained consumers and maintenance still touch their databases.

The Library, saved context/briefs, Ask series records, provider keys, spatial masks,
image-engine tasks, method library and project files remain protected.

## Browser tests and gate ownership

`scripts/gate.mjs:118-144` lists 20 legacy spec files. The task's 203-test figure
has not been independently collected; no browser runner was started. A file in
that group is not automatically all legacy: shared behavior must survive in the
appropriate retained suite. No tests were deleted or weakened.

`playwright.agentic.config.ts` and `playwright.shipped-agent-run.config.ts` select
artifact suites by filename suffix. Their matching files mix surfaces and must
be edited at the individual test level if retirement proceeds. Neither config
was changed. No `tests/e2e/**` pin needs repair for this documentation-only map.

## Handoff and verification scope

The safe delivered subset is this map and its documentation index row. Product
retirement is deliberately not claimed. No command id was removed, no generated
artifact changed, no ADR allocated and no budget changed. The next numerical ADR
candidate in the index is 0101, but it is not reserved by this map.

Validation on this documentation-only tree passed under Node 24.20.0: `npm run typecheck`, `npm run lint`, `npm run docs:check`, `npm run comments:check`, and `git diff --check`. A separate import-map consistency check confirmed all 439 core entries exist, partition correctly, and retain the protected dependency sentinels.
No runtime source or test folder changed, so no new behavior test or guard mutation
was added. The full editor corpus, browser gates, build/bundle measurements,
source-permission probe, and 1440 × 900 / 1280 × 720 browser walks are not retirement
proof supplied by this map. Bundle before/after values are unmeasured, not zero;
there is no product-code delta from which to claim savings.

## Legacy-core candidates outside the protected closure

These 243 modules are candidates only, not approved removals. The stop condition prevents implementation; outside consumers and source pins have not been cleared.

- `src/automationRuntime/agentAssignmentSegmentBridge.ts`
- `src/automationRuntime/agentInstantSurfacePort.ts`
- `src/automationRuntime/agentOutputCoordinator.ts`
- `src/automationRuntime/agentProjectLookRolloutController.ts`
- `src/automationRuntime/agentRunDocumentWitness.ts`
- `src/automationRuntime/interactiveAgentRunRecoveryBridge.ts`
- `src/automationRuntime/parameterCandidateCoordinator.ts`
- `src/automationRuntime/procedureSkillHandoff.ts`
- `src/automationRuntime/reviewedProcedureV3RunCoordinator.ts`
- `src/automationRuntime/useAutomationRuntime.ts`
- `src/lib/automation/agent/agentGoalPreflight.ts`
- `src/lib/automation/agent/agentLookFinding.ts`
- `src/lib/automation/agent/brief/agentBriefCopy.ts`
- `src/lib/automation/agent/brief/agentBriefScopeDraft.ts`
- `src/lib/automation/agent/capability/agentCapabilityStarters.ts`
- `src/lib/automation/agent/delegation/agentAssignmentRecord.ts`
- `src/lib/automation/agent/delegation/agentAssignmentStore.ts`
- `src/lib/automation/agent/execution/agentLookExecution.ts`
- `src/lib/automation/agent/execution/placeLinkedDocument.ts`
- `src/lib/automation/agent/ghost/agentGhostPlan.ts`
- `src/lib/automation/agent/ghost/agentGhostStage.ts`
- `src/lib/automation/agent/layer/agentLayerDuplicateExecution.ts`
- `src/lib/automation/agent/local/agentCircleItNounPreflight.ts`
- `src/lib/automation/agent/local/agentFanCandidates.ts`
- `src/lib/automation/agent/local/agentReviewedRegionAdjustmentCapability.ts`
- `src/lib/automation/agent/local/agentSelectionScopedAdjustmentExecution.ts`
- `src/lib/automation/agent/operation/agentOperationPolicyStore.ts`
- `src/lib/automation/agent/operation/agentTasteLedger.ts`
- `src/lib/automation/agent/operation/agentTasteLedgerStore.ts`
- `src/lib/automation/agent/project/agentProjectLookGrant.ts`
- `src/lib/automation/agent/project/projectSeriesAdaptation.ts`
- `src/lib/automation/agent/project/projectSeriesIntent.ts`
- `src/lib/automation/agent/project/projectSeriesRehearsalBinding.ts`
- `src/lib/automation/agent/review/agentCriticCalibrationV1.ts`
- `src/lib/automation/agent/review/agentCriticProjectionV1.ts`
- `src/lib/automation/agent/review/agentPlanPreviewDocument.ts`
- `src/lib/automation/agent/review/agentPreauthorizedRepair.ts`
- `src/lib/automation/agent/review/agentRepairLedger.ts`
- `src/lib/automation/agent/run/agentAutopilotSettlementPublication.ts`
- `src/lib/automation/agent/run/agentRunBurndown.ts`
- `src/lib/automation/agent/run/agentRunComparison.ts`
- `src/lib/automation/agent/run/agentRunContinuation.ts`
- `src/lib/automation/agent/run/agentRunInsights.ts`
- `src/lib/automation/agent/run/agentRunKeymap.ts`
- `src/lib/automation/agent/run/agentRunLiveRewind.ts`
- `src/lib/automation/agent/run/agentRunNarration.ts`
- `src/lib/automation/agent/run/agentRunProcedureRecorder.ts`
- `src/lib/automation/agent/run/agentRunRecipeMint.ts`
- `src/lib/automation/agent/run/agentRunReplay.ts`
- `src/lib/automation/agent/run/agentSegmentTrain.ts`
- `src/lib/automation/agent/run/persistedAgentRunReceipt.ts`
- `src/lib/automation/agent/selection/agentRegionBriefBinding.ts`
- `src/lib/automation/agent/selection/agentSelectionProposalV2.ts`
- `src/ui/automation/agentRun/AgentCandidateContactSheet.tsx`
- `src/ui/automation/agentRun/AgentCapabilityBrowser.tsx`
- `src/ui/automation/agentRun/AgentConversationThread.tsx`
- `src/ui/automation/agentRun/AgentOperationPolicyEditor.tsx`
- `src/ui/automation/agentRun/AgentOutputWorkspace.tsx`
- `src/ui/automation/agentRun/AgentRunCompareDialog.tsx`
- `src/ui/automation/agentRun/AgentRunHistoryPanel.tsx`
- `src/ui/automation/agentRun/AgentRunInsightsDisclosure.tsx`
- `src/ui/automation/agentRun/AgentRunInsightsPanel.tsx`
- `src/ui/automation/agentRun/AgentRunReplayDialog.tsx`
- `src/ui/automation/agentRun/AgentRunWorkspace.tsx`
- `src/ui/automation/agentRun/AgentTrustDial.copy.ts`
- `src/ui/automation/agentRun/AgentTrustDial.tsx`
- `src/ui/automation/agentRun/agentCandidateContactSheetCopy.ts`
- `src/ui/automation/agentRun/agentOutputWorkspaceCopy.ts`
- `src/ui/automation/agentRun/agentPreviewCapture.ts`
- `src/ui/automation/agentRun/agentRunHistoryCompareCopy.ts`
- `src/ui/automation/agentRun/agentRunHistoryEmptyCopy.ts`
- `src/ui/automation/agentRun/agentRunHistoryGoalCopy.ts`
- `src/ui/automation/agentRun/agentRunHistoryReceiptCopy.ts`
- `src/ui/automation/agentRun/agentRunHistoryReplayCopy.ts`
- `src/ui/automation/agentRun/agentSelectRectAdvisoryBinding.ts`
- `src/ui/automation/agentRun/agentStoredJournalCopy.ts`
- `src/ui/automation/agentRun/autopilot/AutopilotPanel.tsx`
- `src/ui/automation/agentRun/autopilot/agentIntakeProofRule.ts`
- `src/ui/automation/agentRun/autopilot/autopilotCopy.ts`
- `src/ui/automation/agentRun/autopilot/regions/LocalRegionCleanupWorkspace.tsx`
- `src/ui/automation/agentRun/autopilot/regions/LocalRegionSuggestionPanel.tsx`
- `src/ui/automation/agentRun/autopilot/regions/LocalSegmentationMaskPanel.tsx`
- `src/ui/automation/agentRun/autopilot/regions/localRegionCleanupModel.ts`
- `src/ui/automation/agentRun/autopilot/regions/regionSuggestionUiModel.ts`
- `src/ui/automation/agentRun/autopilot/steps/ProcedureProvenanceCard.tsx`
- `src/ui/automation/agentRun/autopilot/steps/ProcedureRoleBindingsV2.tsx`
- `src/ui/automation/agentRun/autopilot/steps/ProcedureSkillDraftReview.tsx`
- `src/ui/automation/agentRun/autopilot/steps/ProcedureSkillLibraryPanel.tsx`
- `src/ui/automation/agentRun/autopilot/steps/ReviewedProcedureRecoveryNotice.tsx`
- `src/ui/automation/agentRun/autopilot/steps/ReviewedProcedureWorkspace.tsx`
- `src/ui/automation/agentRun/autopilot/steps/ReviewedProcedureWorkspaceV3.tsx`
- `src/ui/automation/agentRun/autopilot/steps/SaveRunAsProcedure.tsx`
- `src/ui/automation/agentRun/autopilot/steps/StepsPauseWorkspace.tsx`
- `src/ui/automation/agentRun/autopilot/steps/procedureSkillDraftModel.ts`
- `src/ui/automation/agentRun/autopilot/steps/procedureSkillLibraryCopy.ts`
- `src/ui/automation/agentRun/autopilot/steps/reviewedProcedureArrays.ts`
- `src/ui/automation/agentRun/autopilot/steps/reviewedProcedureSharedCopy.ts`
- `src/ui/automation/agentRun/autopilot/steps/reviewedProcedureV3RoleCopy.ts`
- `src/ui/automation/agentRun/autopilot/steps/stepsIntakeFixtures.ts`
- `src/ui/automation/agentRun/autopilot/steps/stepsPauseCopy.ts`
- `src/ui/automation/agentRun/autopilot/steps/useProcedureSkillDraft.ts`
- `src/ui/automation/agentRun/fan/AgentFanLazySurface.tsx`
- `src/ui/automation/agentRun/fan/AgentFanStrip.tsx`
- `src/ui/automation/agentRun/fan/agentFanCopy.ts`
- `src/ui/automation/agentRun/fan/agentFanSession.ts`
- `src/ui/automation/agentRun/fan/index.ts`
- `src/ui/automation/agentRun/ghost/AgentGhostStoryboard.tsx`
- `src/ui/automation/agentRun/hooks/useAgentOperationPolicy.ts`
- `src/ui/automation/agentRun/hooks/useAgentRunKeyboard.ts`
- `src/ui/automation/agentRun/hooks/useAgentRunReceipt.ts`
- `src/ui/automation/agentRun/hooks/useAgentRunReceiptActions.ts`
- `src/ui/automation/agentRun/hooks/useInteractiveCheckpointScheduler.ts`
- `src/ui/automation/agentRun/hooks/useInteractiveRecoveryOutcome.ts`
- `src/ui/automation/agentRun/hooks/useParameterCandidates.ts`
- `src/ui/automation/agentRun/hooks/useRegionPause.ts`
- `src/ui/automation/agentRun/hooks/useStepsPause.ts`
- `src/ui/automation/agentRun/look/AgentLookController.tsx`
- `src/ui/automation/agentRun/look/AgentLookFindings.tsx`
- `src/ui/automation/agentRun/look/agentLookCopy.ts`
- `src/ui/automation/agentRun/plan/PlanReviewCard.tsx`
- `src/ui/automation/agentRun/plan/PlanStepBoard.tsx`
- `src/ui/automation/agentRun/plan/agentPlanReviewCandidateCopy.ts`
- `src/ui/automation/agentRun/plan/deferredTriagePlan.ts`
- `src/ui/automation/agentRun/plan/planPostureFilter.ts`
- `src/ui/automation/agentRun/plan/useAgentPlanReviewCandidate.ts`
- `src/ui/automation/agentRun/project/ProjectSeriesManifest.tsx`
- `src/ui/automation/agentRun/project/RehearsalSheet.tsx`
- `src/ui/automation/agentRun/project/creativeSeriesCanaryCapture.ts`
- `src/ui/automation/agentRun/project/creativeSeriesRenderHost.ts`
- `src/ui/automation/agentRun/project/projectSeriesManifestCopy.ts`
- `src/ui/automation/agentRun/proposal/AgentCanvasReplyControls.tsx`
- `src/ui/automation/agentRun/proposal/AgentProposalStrengthRail.tsx`
- `src/ui/automation/agentRun/proposal/ProposalOutcomeMemoryNote.tsx`
- `src/ui/automation/agentRun/proposal/ProposalPreviewControls.tsx`
- `src/ui/automation/agentRun/proposal/agentProposalStrengthRailModel.ts`
- `src/ui/automation/agentRun/proposal/proposalConfidence.ts`
- `src/ui/automation/agentRun/proposal/proposalFeedbackDraftCopy.ts`
- `src/ui/automation/agentRun/proposal/useProposalFeedbackDraft.ts`
- `src/ui/automation/agentRun/provider/browserProviderTransport.ts`
- `src/ui/automation/agentRun/provider/hostedProviderTransport.ts`
- `src/ui/automation/agentRun/repair/AgentRepairOfferCard.tsx`
- `src/ui/automation/agentRun/repair/agentRepairMeasurementCopy.ts`
- `src/ui/automation/agentRun/repair/repairLedgerCopy.ts`
- `src/ui/automation/agentRun/repair/repairOutlook.ts`
- `src/ui/automation/agentRun/run/AgentInstantRunHistoryFrames.tsx`
- `src/ui/automation/agentRun/run/AgentRunAuxiliaryRegions.tsx`
- `src/ui/automation/agentRun/run/AgentRunBudgetHud.tsx`
- `src/ui/automation/agentRun/run/AgentRunDecisionPresentation.tsx`
- `src/ui/automation/agentRun/run/AgentRunDecisionRegion.tsx`
- `src/ui/automation/agentRun/run/AgentRunDeferredSurface.tsx`
- `src/ui/automation/agentRun/run/AgentRunHeaderControls.tsx`
- `src/ui/automation/agentRun/run/AgentRunHistoryRegion.tsx`
- `src/ui/automation/agentRun/run/AgentRunIntakePresentation.tsx`
- `src/ui/automation/agentRun/run/AgentRunIntakeRegion.tsx`
- `src/ui/automation/agentRun/run/AgentRunPreRunChrome.tsx`
- `src/ui/automation/agentRun/run/AgentRunReceiptRegion.tsx`
- `src/ui/automation/agentRun/run/AgentRunRegion.tsx`
- `src/ui/automation/agentRun/run/AgentRunRestorePoint.tsx`
- `src/ui/automation/agentRun/run/AgentRunSettingsDisclosure.tsx`
- `src/ui/automation/agentRun/run/AgentRunSettingsRegion.tsx`
- `src/ui/automation/agentRun/run/AgentRunShortcutsDialog.tsx`
- `src/ui/automation/agentRun/run/AgentRunStatusPanel.tsx`
- `src/ui/automation/agentRun/run/AgentRunStreamPresentation.tsx`
- `src/ui/automation/agentRun/run/AgentRunStreamRegion.tsx`
- `src/ui/automation/agentRun/run/AgentRunWorkspaceHeader.tsx`
- `src/ui/automation/agentRun/run/AgentRunWorkspaceOverlays.tsx`
- `src/ui/automation/agentRun/run/InteractiveRecoveryOutcomeNotice.tsx`
- `src/ui/automation/agentRun/run/RunCheckpointList.tsx`
- `src/ui/automation/agentRun/run/RunContinuationCard.tsx`
- `src/ui/automation/agentRun/run/RunHistoryDisclosure.tsx`
- `src/ui/automation/agentRun/run/RunNarrationLiveRegion.tsx`
- `src/ui/automation/agentRun/run/RunReceiptTail.tsx`
- `src/ui/automation/agentRun/run/RunRollbackControl.tsx`
- `src/ui/automation/agentRun/run/agentInstantReadTools.ts`
- `src/ui/automation/agentRun/run/agentInstantRestoreCoordinator.ts`
- `src/ui/automation/agentRun/run/agentLookEntry.ts`
- `src/ui/automation/agentRun/run/agentPreviewConsent.ts`
- `src/ui/automation/agentRun/run/agentRepairPlanCursor.ts`
- `src/ui/automation/agentRun/run/agentRunAutopilotTask.ts`
- `src/ui/automation/agentRun/run/agentRunCoreContext.ts`
- `src/ui/automation/agentRun/run/agentRunHistoryRetentionCopy.ts`
- `src/ui/automation/agentRun/run/agentRunPrepareTeaching.ts`
- `src/ui/automation/agentRun/run/agentRunRestorePointMint.ts`
- `src/ui/automation/agentRun/run/agentRunSourcePresentation.ts`
- `src/ui/automation/agentRun/run/agentRunStreamCopy.ts`
- `src/ui/automation/agentRun/run/agentTurnFeedback.ts`
- `src/ui/automation/agentRun/run/canvasReplyMeasurement.ts`
- `src/ui/automation/agentRun/run/interactiveRecoveryOutcomeCopy.ts`
- `src/ui/automation/agentRun/run/pendingPostCommitPreviewCapture.ts`
- `src/ui/automation/agentRun/run/runAwayDigest.ts`
- `src/ui/automation/agentRun/run/runCheckpointCopy.ts`
- `src/ui/automation/agentRun/run/runDerivedState.ts`
- `src/ui/automation/agentRun/run/runDurationFormat.ts`
- `src/ui/automation/agentRun/run/runFailureStory.ts`
- `src/ui/automation/agentRun/run/runHistoryTone.ts`
- `src/ui/automation/agentRun/run/runJournal.ts`
- `src/ui/automation/agentRun/run/runLedgerPresentation.tsx`
- `src/ui/automation/agentRun/run/runRefineSeed.ts`
- `src/ui/automation/agentRun/run/runRollback.ts`
- `src/ui/automation/agentRun/run/runWaitEstimate.ts`
- `src/ui/automation/agentRun/run/scheduleAgentRunProposalRevisionFocus.ts`
- `src/ui/automation/agentRun/run/scheduleAgentRunStrengthCancelFocus.ts`
- `src/ui/automation/agentRun/run/useAgentRunDecisionDepartureFocus.ts`
- `src/ui/automation/agentRun/run/useAgentRunHistoryRetention.ts`
- `src/ui/automation/agentRun/run/verifyPreviewParts.ts`
- `src/ui/automation/agentRun/workspace/AgentAuthorityProfileNotice.tsx`
- `src/ui/automation/agentRun/workspace/AgentBriefScopePill.tsx`
- `src/ui/automation/agentRun/workspace/AgentCandidateComparisonPanel.tsx`
- `src/ui/automation/agentRun/workspace/AgentExportRequestCard.tsx`
- `src/ui/automation/agentRun/workspace/AgentRegionBriefPicker.tsx`
- `src/ui/automation/agentRun/workspace/AgentRunRecipeHandoffResult.tsx`
- `src/ui/automation/agentRun/workspace/AgentSaysBlock.tsx`
- `src/ui/automation/agentRun/workspace/AgentSaysLiveStream.tsx`
- `src/ui/automation/agentRun/workspace/ApplyRunToProject.tsx`
- `src/ui/automation/agentRun/workspace/CircleItReviewStrip.tsx`
- `src/ui/automation/agentRun/workspace/CriticFrameVoices.tsx`
- `src/ui/automation/agentRun/workspace/DeferredMilestoneReview.tsx`
- `src/ui/automation/agentRun/workspace/ElapsedMeter.tsx`
- `src/ui/automation/agentRun/workspace/GoalComposer.tsx`
- `src/ui/automation/agentRun/workspace/OutcomeVerdictBadge.tsx`
- `src/ui/automation/agentRun/workspace/PendingDecisionNotice.tsx`
- `src/ui/automation/agentRun/workspace/StepExplanationCard.tsx`
- `src/ui/automation/agentRun/workspace/agentIntakePresentationCopy.ts`
- `src/ui/automation/agentRun/workspace/agentRunRecipeHandoffCopy.ts`
- `src/ui/automation/agentRun/workspace/agentRunRecipeHandoffTypes.ts`
- `src/ui/automation/agentRun/workspace/circleItNounCopy.ts`
- `src/ui/automation/agentRun/workspace/circleItReviewCopy.ts`
- `src/ui/automation/agentRun/workspace/criticVoiceCopy.ts`
- `src/ui/automation/agentRun/workspace/focusNoticeCopy.ts`
- `src/ui/automation/agentRun/workspace/keylessLocalPlannerPresentation.ts`
- `src/ui/automation/agentRun/workspace/localRequestComposerCopy.ts`
- `src/ui/automation/agentRun/workspace/observedEffectStates.ts`
- `src/ui/automation/agentRun/workspace/outcomeProjection.ts`
- `src/ui/automation/agentRun/workspace/projectLookRolloutCopy.ts`
- `src/ui/automation/agentRun/workspace/request-composer-lazy/LocalRequestComposer.tsx`
- `src/ui/automation/agentRun/workspace/request-composer-lazy/localRequestComposerCopy.ts`
- `src/ui/automation/agentRun/workspace/request-composer-lazy/localRequestComposerModel.ts`
- `src/ui/automation/agentRun/workspace/retainedGoalDraft.ts`
- `src/ui/automation/agentRun/workspace/statusSelectionCoverage.ts`
- `src/ui/automation/agentRun/workspace/useAgentRunRecipeHandoff.ts`
- `src/ui/automation/agentRun/workspace/useCircleItNounCandidate.ts`
- `src/ui/automation/agentRun/workspace/useLocalRequestComposer.ts`
- `src/ui/automation/agentRun/workspace/useResultExampleSaving.ts`

## Shared legacy-core modules that stay

These 196 modules are reached by both traversals, including type dependencies. Every module here stays under the brief.

- `src/automationRuntime/creativePartner/demonstrationCoordinator.ts`
- `src/automationRuntime/creativePartner/demonstrationOutcome.ts`
- `src/automationRuntime/creativeSessionCoordinator.ts`
- `src/automationRuntime/creativeStudioArtifactController.ts`
- `src/automationRuntime/proposalPreviewCoordinator.ts`
- `src/lib/automation/agent/agentAdjustment.ts`
- `src/lib/automation/agent/agentCheckpointDiffHotspots.ts`
- `src/lib/automation/agent/agentCheckpointDiffImage.ts`
- `src/lib/automation/agent/agentColorDifference.ts`
- `src/lib/automation/agent/agentDocumentGraph.ts`
- `src/lib/automation/agent/agentEditCritic.ts`
- `src/lib/automation/agent/agentEffect.ts`
- `src/lib/automation/agent/agentExecutionPolicy.ts`
- `src/lib/automation/agent/agentExportRequest.ts`
- `src/lib/automation/agent/agentImageInspection.ts`
- `src/lib/automation/agent/agentObservationContractV2.ts`
- `src/lib/automation/agent/agentOutcomeAssertion.ts`
- `src/lib/automation/agent/agentPolicyFeedback.ts`
- `src/lib/automation/agent/agentProtocolJson.ts`
- `src/lib/automation/agent/agentProviderDeclarationBudget.ts`
- `src/lib/automation/agent/agentProviderTurn.ts`
- `src/lib/automation/agent/agentRasterTransform.ts`
- `src/lib/automation/agent/agentRunBudget.ts`
- `src/lib/automation/agent/agentRunProtocol.ts`
- `src/lib/automation/agent/agentToolSurface.ts`
- `src/lib/automation/agent/brief/agentBrief.ts`
- `src/lib/automation/agent/brief/agentBriefInbox.ts`
- `src/lib/automation/agent/brief/agentBriefPump.ts`
- `src/lib/automation/agent/canvasPort.ts`
- `src/lib/automation/agent/capability/agentCapabilityCatalog.ts`
- `src/lib/automation/agent/capability/agentStepExplanation.ts`
- `src/lib/automation/agent/capability/agentToolNames.ts`
- `src/lib/automation/agent/creative/candidateDerivationDirectionsV1.ts`
- `src/lib/automation/agent/creative/candidateDerivationSeriesV1.ts`
- `src/lib/automation/agent/creative/candidateInitialDocumentV1.ts`
- `src/lib/automation/agent/creative/creativeCandidateProposal.ts`
- `src/lib/automation/agent/creative/creativeCandidateTemplate.ts`
- `src/lib/automation/agent/creative/creativeCorrectionCompiler.ts`
- `src/lib/automation/agent/creative/creativePartnerNativePorts.ts`
- `src/lib/automation/agent/creative/creativeRetainedDirections.ts`
- `src/lib/automation/agent/creative/creativeSeriesManifest.ts`
- `src/lib/automation/agent/creative/creativeSessionReducer.ts`
- `src/lib/automation/agent/creative/creativeSessionTypes.ts`
- `src/lib/automation/agent/creative/creativeSessionValidation.ts`
- `src/lib/automation/agent/creative/instrumentCatalogV1.ts`
- `src/lib/automation/agent/creative/instrumentCorrectionMappingV1.ts`
- `src/lib/automation/agent/creative/memoryEvents.ts`
- `src/lib/automation/agent/creative/memoryProjection.ts`
- `src/lib/automation/agent/creative/referenceAdmission.ts`
- `src/lib/automation/agent/creative/referenceBorrow.ts`
- `src/lib/automation/agent/creative/referenceResources.ts`
- `src/lib/automation/agent/creative/regions/regionalPreservationBudget.ts`
- `src/lib/automation/agent/creativePartner/assignmentCanonical.ts`
- `src/lib/automation/agent/creativePartner/assignmentEvents.ts`
- `src/lib/automation/agent/creativePartner/assignmentPorts.ts`
- `src/lib/automation/agent/creativePartner/assignmentTypes.ts`
- `src/lib/automation/agent/creativePartner/assignmentValidation.ts`
- `src/lib/automation/agent/creativePartner/assignmentView.ts`
- `src/lib/automation/agent/creativePartner/demonstration/demonstrationInterpretation.ts`
- `src/lib/automation/agent/creativePartner/demonstration/demonstrationSpanClassifier.ts`
- `src/lib/automation/agent/creativePartner/providerTypes.ts`
- `src/lib/automation/agent/creativePartner/regions/regionAdmission.ts`
- `src/lib/automation/agent/creativePartner/regions/regionMaskAlgebra.ts`
- `src/lib/automation/agent/creativePartner/regions/regionRefinement.ts`
- `src/lib/automation/agent/creativePartner/regions/regionReviewController.ts`
- `src/lib/automation/agent/creativePartner/resources/proofBufferPool.ts`
- `src/lib/automation/agent/creativePartner/resources/resourceAdmission.ts`
- `src/lib/automation/agent/creativePartner/resources/tileCoverage.ts`
- `src/lib/automation/agent/creativePartner/series/seriesPersistence.ts`
- `src/lib/automation/agent/creativePartner/series/seriesPutBack.ts`
- `src/lib/automation/agent/creativePartner/taste/tasteDecision.ts`
- `src/lib/automation/agent/creativePartner/taste/tasteExperiment.ts`
- `src/lib/automation/agent/creativePartner/treatmentMapping.ts`
- `src/lib/automation/agent/creativePlanner/creativePlannerCandidateAdmission.ts`
- `src/lib/automation/agent/creativePlanner/creativePlannerPrompt.ts`
- `src/lib/automation/agent/creativePlanner/creativePlannerProviderAdapter.ts`
- `src/lib/automation/agent/execution/agentCanonicalDocumentAfter.ts`
- `src/lib/automation/agent/execution/agentCommitWitness.ts`
- `src/lib/automation/agent/execution/agentExactDocumentFingerprintBudget.ts`
- `src/lib/automation/agent/execution/agentExactDocumentGeometryCommand.ts`
- `src/lib/automation/agent/execution/agentExactResourceCommand.ts`
- `src/lib/automation/agent/execution/agentExactStoreCommand.ts`
- `src/lib/automation/agent/ghost/agentSpeculativeRenderLimits.ts`
- `src/lib/automation/agent/layer/agentAdjustmentDocumentMutation.ts`
- `src/lib/automation/agent/layer/agentAdjustmentExecution.ts`
- `src/lib/automation/agent/layer/agentEffectDocumentMutation.ts`
- `src/lib/automation/agent/layer/agentEffectExecution.ts`
- `src/lib/automation/agent/layer/agentLayerAuthoringExecution.ts`
- `src/lib/automation/agent/layer/agentLayerExecution.ts`
- `src/lib/automation/agent/layer/agentLayerMask.ts`
- `src/lib/automation/agent/layer/agentLayerMaskExecution.ts`
- `src/lib/automation/agent/layer/agentLayerPropertiesDocumentMutation.ts`
- `src/lib/automation/agent/layer/agentLayerStack.ts`
- `src/lib/automation/agent/layer/agentLayerTransform.ts`
- `src/lib/automation/agent/layer/agentLayerTransformExecution.ts`
- `src/lib/automation/agent/layer/agentReviewedSelectionMaskExecution.ts`
- `src/lib/automation/agent/local/agentCheckedLocalInvariantProof.ts`
- `src/lib/automation/agent/local/agentLocalPlanner.ts`
- `src/lib/automation/agent/local/agentLocalPlannerLexicon.ts`
- `src/lib/automation/agent/local/agentLocalPlannerPresetRouting.ts`
- `src/lib/automation/agent/local/agentLocalPlannerRefusalCopy.ts`
- `src/lib/automation/agent/local/agentLocalToolExecution.ts`
- `src/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan.ts`
- `src/lib/automation/agent/operation/agentOperationAllowlist.ts`
- `src/lib/automation/agent/operation/agentOperationPolicy.ts`
- `src/lib/automation/agent/plan/agentPlanBoardRecord.ts`
- `src/lib/automation/agent/plan/agentPlanEdit.ts`
- `src/lib/automation/agent/plan/agentPlanPresets.ts`
- `src/lib/automation/agent/plan/agentPlanScorecard.ts`
- `src/lib/automation/agent/project/agentProjectRehearsal.ts`
- `src/lib/automation/agent/project/projectSeriesDecision.ts`
- `src/lib/automation/agent/project/projectSeriesMeasurements.ts`
- `src/lib/automation/agent/recipe/agentPhotoAction.ts`
- `src/lib/automation/agent/recipe/agentRecipeActionExecution.ts`
- `src/lib/automation/agent/recipe/agentRecipeActionLimits.ts`
- `src/lib/automation/agent/recipe/agentRecipeActions.ts`
- `src/lib/automation/agent/recipe/agentRecipeDocumentBuilders.ts`
- `src/lib/automation/agent/recipe/agentTextContentUpdate.ts`
- `src/lib/automation/agent/recipe/agentTextContentUpdateExecution.ts`
- `src/lib/automation/agent/review/agentObservation.ts`
- `src/lib/automation/agent/review/agentOutcomeRecord.ts`
- `src/lib/automation/agent/review/agentProposalPreviewDocument.ts`
- `src/lib/automation/agent/review/agentRepairLoop.ts`
- `src/lib/automation/agent/run/agentAutopilotLimits.ts`
- `src/lib/automation/agent/run/agentAutopilotSettlement.ts`
- `src/lib/automation/agent/run/agentConversation.ts`
- `src/lib/automation/agent/run/agentMutationCheckpoint.ts`
- `src/lib/automation/agent/run/agentPolicyFeedbackCopy.ts`
- `src/lib/automation/agent/run/agentRetryRegistry.ts`
- `src/lib/automation/agent/run/agentRunHistoryEntryNames.ts`
- `src/lib/automation/agent/run/agentRunHistoryStore.ts`
- `src/lib/automation/agent/run/agentRunLimits.ts`
- `src/lib/automation/agent/run/agentRunPlan.ts`
- `src/lib/automation/agent/run/agentRunReceipt.ts`
- `src/lib/automation/agent/run/agentRunRestorePoint.ts`
- `src/lib/automation/agent/run/agentRunRewindLedger.ts`
- `src/lib/automation/agent/run/agentRunRollback.ts`
- `src/lib/automation/agent/run/agentRunSpendDisclosure.ts`
- `src/lib/automation/agent/run/agentRunTelemetry.ts`
- `src/lib/automation/agent/selection/agentColorRangeSelection.ts`
- `src/lib/automation/agent/selection/agentSelection.ts`
- `src/lib/automation/agent/selection/agentSelectionExecution.ts`
- `src/lib/automation/agent/trust/agentAuthorityProfile.ts`
- `src/lib/automation/agent/trust/agentAutopilotCallDomain.ts`
- `src/lib/automation/agent/trust/agentAutopilotTaskGrant.ts`
- `src/lib/automation/agent/trust/agentBrowserProviderConsent.ts`
- `src/lib/automation/agent/trust/agentExportAuthority.ts`
- `src/lib/automation/agent/trust/agentInstantSession.ts`
- `src/lib/automation/agent/trust/agentProposalStrengthRelease.ts`
- `src/lib/automation/agent/trust/agentTrustPolicy.ts`
- `src/ui/automation/agentRun/AgentDiffViewer.tsx`
- `src/ui/automation/agentRun/agentProposalHumanization.ts`
- `src/ui/automation/agentRun/creative/CreativeRegionActions.tsx`
- `src/ui/automation/agentRun/creative/CreativeSessionComposer.tsx`
- `src/ui/automation/agentRun/creative/CreativeSessionCorrection.tsx`
- `src/ui/automation/agentRun/creative/CreativeSessionExperience.tsx`
- `src/ui/automation/agentRun/creative/creativeSessionCopy.ts`
- `src/ui/automation/agentRun/creative/instruments/InstrumentDeck.tsx`
- `src/ui/automation/agentRun/creative/instruments/RetainedDirectionDeck.tsx`
- `src/ui/automation/agentRun/creative/instruments/RetainedDirectionsWorkspacePanel.tsx`
- `src/ui/automation/agentRun/creative/instruments/instrumentCopy.ts`
- `src/ui/automation/agentRun/creative/instruments/retainedDirectionCopy.ts`
- `src/ui/automation/agentRun/creative/instruments/retainedDirectionsWorkspaceController.ts`
- `src/ui/automation/agentRun/creative/partner/context/projectContextController.ts`
- `src/ui/automation/agentRun/creative/partner/demonstration/demonstrationWorkspaceController.ts`
- `src/ui/automation/agentRun/creative/partner/regions/reviewedAreasTypes.ts`
- `src/ui/automation/agentRun/creative/partner/taste/tastePresentationTypes.ts`
- `src/ui/automation/agentRun/creative/planner/CreativePlannerPanel.tsx`
- `src/ui/automation/agentRun/creative/planner/CreativePlannerWorkspacePanel.tsx`
- `src/ui/automation/agentRun/creative/planner/creativePlannerHost.ts`
- `src/ui/automation/agentRun/creative/planner/creativePlannerRequestFactory.ts`
- `src/ui/automation/agentRun/creative/planner/creativePlannerUiCopy.ts`
- `src/ui/automation/agentRun/creative/planner/creativePlannerWorkspaceCopy.ts`
- `src/ui/automation/agentRun/creative/references/CreativeReferencesPanel.tsx`
- `src/ui/automation/agentRun/creative/references/ReferenceProvenance.tsx`
- `src/ui/automation/agentRun/creative/references/ReferenceTray.tsx`
- `src/ui/automation/agentRun/creative/references/SeriesMemoryPanel.tsx`
- `src/ui/automation/agentRun/creative/references/creativePreferenceChoices.ts`
- `src/ui/automation/agentRun/creative/references/creativeReferenceHost.ts`
- `src/ui/automation/agentRun/creative/references/referenceCopy.ts`
- `src/ui/automation/agentRun/plan/agentPlanCanvasStaging.ts`
- `src/ui/automation/agentRun/plan/agentPlanReviewCandidate.ts`
- `src/ui/automation/agentRun/plan/presetPlanAdmission.ts`
- `src/ui/automation/agentRun/project/agentProjectRehearsalHost.ts`
- `src/ui/automation/agentRun/project/projectSeriesRehearsalAdapter.ts`
- `src/ui/automation/agentRun/proposal/agentProposalStrengthSession.ts`
- `src/ui/automation/agentRun/proposal/proposalReview.ts`
- `src/ui/automation/agentRun/provider/AgentBrowserProviderControl.tsx`
- `src/ui/automation/agentRun/provider/providerKeyControlCopy.ts`
- `src/ui/automation/agentRun/run/AgentRunSourceSelector.tsx`
- `src/ui/automation/agentRun/workspace/AgentWorkspacePeekContext.tsx`
- `src/ui/automation/agentRun/workspace/copy.ts`
- `src/ui/automation/agentRun/workspace/existingTextUpdateOutcome.ts`
- `src/ui/automation/agentRun/workspace/focusHandoff.ts`
- `src/ui/automation/agentRun/workspace/intakeDisclosure.tsx`
- `src/ui/automation/agentRun/workspace/types.ts`
