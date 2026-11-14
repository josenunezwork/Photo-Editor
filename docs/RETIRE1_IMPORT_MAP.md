# Agent Run retirement import map

Implementation is complete on `cx/retirea`; final qualification is in progress.
The second-pass base is `f9d5487a858bab850c1fa0a7448f195dbf9fc520`.
The decision is [ADR 0101](adr/0101-ask-only-ai-surface.md).

## Outcome

The legacy reviewed-run workspace and Autopilot have no mounted entry.
`editor.window.agent-run` remains unchanged because it opens Ask. The shared
`AgentWorkspaceShell`, provider controls, source selector, project-brief editor,
Ask planner and image engine remain at their existing paths.

The 243 original core candidates are resolved: **223 removed, 20 retained**.
Another 15 source modules became demonstrably orphaned through the entry/UI
removal. The total is **238 source modules and 213 source unit-test files
removed**, with shared tests trimmed only for deleted behavior. The retired
browser launcher also loses its two script-unit-test files.

| Item | Removed source modules | Removed source test files |
| --- | ---: | ---: |
| UI | 189 | 156 |
| Runtime | 8 | 10 |
| Library | 40 | 41 |
| Orphan existing-text copy | 1 | 1 |
| Earlier Creative Studio handoff UI test | 0 | 1 |
| Total | 238 | 213 |

The legacy browser group and `chromium-legacy-agent-run` project are removed.
The dedicated browser-based live evaluator is removed. Shared provider transports,
protocol versions, command IDs, native execution fences, consent, and spending
defaults are unchanged. No command ID was deleted.

## Method and retained boundary

The first pass walked literal static, dynamic, re-export and type-only edges in
2,836 non-test source/script files. Its protected roots included Ask's creative
UI/runtime/contracts, the image engine, and their canvas hosts. Its complete
legacy closure was 1,051 modules (668 shared, 63.6%); the narrower legacy core
was 439 modules (196 shared, 44.6%). Those are historical inventory measurements,
not current bundle attribution. The owner's second-pass rulings authorized
proceeding through the 243 core candidates while preserving every shared caller.

Each removal was checked against current callers and the source-pin inventory.
Independent TypeScript-AST reviews found no surviving production imports of the
removed UI or library sets. Type-only dependencies count as retained dependencies.
The five shared `autopilot/regions` modules remain for AI Treatment and region
review. Their folder name is not evidence of an Autopilot entry.

## Entry points and tests

Workspace focus routes to Ask. The shell no longer mounts `AgentRunWorkspace`.
The legacy Ask exit, project-brief goal handoff, Creative Studio goal handoff,
parked-assignment inbox navigation, and Jobs checkpoint resume handoffs are gone.
Project briefs still save and clear, Jobs still inspects stored checkpoints, and
Creative Studio still publishes through its existing checked path.

The development browser collection changed from **285 to 52 cases**: 233 removed.
The 203-case legacy group included one Ask composer case; that case was retained
in `cp-composer-options.agent-run.browser.spec.ts`. The agentic artifact collection
retains 35 cases and the shipped collection retains 19, with legacy cases removed
from mixed files and key/privacy/offline/Ask checks preserved. Thirty E2E spec
files were deleted, one retained Ask spec was added, and the dormant CP10 experiment
spec was removed. Source checks and exact chunk membership were updated, not bypassed.

Historical SHA pins for removed files resolve only from the exact base Git blob
and its recorded SHA-256. Current source readers and browser imports must still
exist. All Markdown links must resolve normally, including links in historical
directories. Dated source-line citations retain the existing per-document backlog
accounting; no directory-wide exception was introduced.

## Stored data

No deletion, migration, re-keying, or new retention policy was introduced.

| Data | Result |
| --- | --- |
| `gimpshop:agentOperationPolicy` | Reader removed; existing bytes remain |
| `gimpshop:agentTasteLedger` | Reader removed; existing bytes remain |
| `gimpshop:agentTrustGraduation` | Reader removed; existing bytes remain |
| `gimpshop-agent-run-history` | Legacy UI access removed; shared codec/type module retained |
| `gimpshop:agentAssignments` | Retained Jobs/series readers remain |
| `gimpshop:agentBriefInbox` | Retained brief contracts and CLI readers remain |
| Jobs and `gimpshop-automation-memory` | Existing maintenance/expiry pruning remains byte-unchanged |
| Library briefs/context, provider keys, Ask series, engine tasks | Retained unchanged |

## Qualification record

Baseline build and bundle check passed under Node 24.20.0. Five baseline gzip
budgets: entry **280.93 kB**, boot **647.78 kB**, install **1457.40 kB**, Agent
on-demand **758.48 kB**, other on-demand **536.92 kB**. Limits were not changed.
Final build, after values, full verification, and desktop screenshots are pending.

The initial source-corpus run completed 19,753 passed, 32 skipped, and one stale
critic-consumer-list assertion; the obsolete row was removed with the copy cleanup.
The initial Ask gate completed 51 passed and one timeout after a source-test edit
caused Vite to reload the page. The entire affected file passed in isolation
(13/13); a settled-source gate rerun is in progress. These initial failures are
recorded separately from final qualification rather than relabeled as passes.

New retirement guards were mutation-probed: restoring a legacy gate entry,
excusing a current source pin, allowing a missing current ADR link, or adding a
production Autopilot grant creator made the corresponding test fail.

## Remaining ownership boundary

Two unchanged saved-selection readouts still mention “Agent Run goals”:
`src/ui/dialogs/savedSelectionDialogCopy.ts` (`savedSelectionSlotAddressLine`) and
`src/ui/dialogs/saved-selection-management-lazy/savedSelectionManagementCopy.ts`
(`deletePreservation`). These shared manual-tool copy modules are outside the
exclusive-source/entry ownership of this pass. A follow-up should remove the
obsolete name while keeping the slot-renumbering warning. They are not workspace
entry points. Current manual guidance identifies the former request vocabulary.

The owner-controlled working-set pin and census baseline were not edited.
Offline pipeline tools belong to the other lane. No remote provider was called,
no deployment or push was performed, and no change is qualified as image-model
quality evidence by these local checks.

## Original candidates: final disposition

The removed line counts below are the deleted file's lines in the second-pass
base. Retained rows name a surviving consumer; these modules are not renamed.

| Candidate | Disposition / retained consumer | Removed lines |
| --- | --- | ---: |
| `src/automationRuntime/agentAssignmentSegmentBridge.ts` | Removed | 171 |
| `src/automationRuntime/agentInstantSurfacePort.ts` | Removed | 70 |
| `src/automationRuntime/agentOutputCoordinator.ts` | Removed | 298 |
| `src/automationRuntime/agentProjectLookRolloutController.ts` | Retained: `src/automationRuntime/AutomationJobCoordinatorProvider.tsx` | — |
| `src/automationRuntime/agentRunDocumentWitness.ts` | Removed | 324 |
| `src/automationRuntime/interactiveAgentRunRecoveryBridge.ts` | Removed | 89 |
| `src/automationRuntime/parameterCandidateCoordinator.ts` | Removed | 231 |
| `src/automationRuntime/procedureSkillHandoff.ts` | Retained: `src/ui/automation/projectMission/FullProjectRequestWorkspace.tsx` | — |
| `src/automationRuntime/reviewedProcedureV3RunCoordinator.ts` | Removed | 176 |
| `src/automationRuntime/useAutomationRuntime.ts` | Retained: `src/automationRuntime/AutomationJobCoordinatorProvider.tsx` | — |
| `src/lib/automation/agent/agentGoalPreflight.ts` | Removed | 710 |
| `src/lib/automation/agent/agentLookFinding.ts` | Removed | 451 |
| `src/lib/automation/agent/brief/agentBriefCopy.ts` | Removed | 24 |
| `src/lib/automation/agent/brief/agentBriefScopeDraft.ts` | Removed | 268 |
| `src/lib/automation/agent/capability/agentCapabilityStarters.ts` | Removed | 254 |
| `src/lib/automation/agent/delegation/agentAssignmentRecord.ts` | Retained: `src/lib/automation/agent/delegation/agentAssignmentStore.ts` | — |
| `src/lib/automation/agent/delegation/agentAssignmentStore.ts` | Retained: `src/lib/automation/project/jobs/creativeSeriesContinuation.ts` | — |
| `src/lib/automation/agent/execution/agentLookExecution.ts` | Removed | 356 |
| `src/lib/automation/agent/execution/placeLinkedDocument.ts` | Removed | 236 |
| `src/lib/automation/agent/ghost/agentGhostPlan.ts` | Removed | 242 |
| `src/lib/automation/agent/ghost/agentGhostStage.ts` | Removed | 531 |
| `src/lib/automation/agent/layer/agentLayerDuplicateExecution.ts` | Removed | 260 |
| `src/lib/automation/agent/local/agentCircleItNounPreflight.ts` | Removed | 138 |
| `src/lib/automation/agent/local/agentFanCandidates.ts` | Removed | 367 |
| `src/lib/automation/agent/local/agentReviewedRegionAdjustmentCapability.ts` | Removed | 326 |
| `src/lib/automation/agent/local/agentSelectionScopedAdjustmentExecution.ts` | Removed | 533 |
| `src/lib/automation/agent/operation/agentOperationPolicyStore.ts` | Removed | 120 |
| `src/lib/automation/agent/operation/agentTasteLedger.ts` | Removed | 749 |
| `src/lib/automation/agent/operation/agentTasteLedgerStore.ts` | Removed | 658 |
| `src/lib/automation/agent/project/agentProjectLookGrant.ts` | Retained: `src/automationRuntime/agentProjectLookRolloutController.ts` | — |
| `src/lib/automation/agent/project/projectSeriesAdaptation.ts` | Retained: `src/ui/automation/agentRun/project/ProjectSeriesManifest.tsx` | — |
| `src/lib/automation/agent/project/projectSeriesIntent.ts` | Removed | 34 |
| `src/lib/automation/agent/project/projectSeriesRehearsalBinding.ts` | Removed | 42 |
| `src/lib/automation/agent/review/agentCriticCalibrationV1.ts` | Retained: `src/ui/canvas/editor-coach-lazy/useEditorGuardController.ts` | — |
| `src/lib/automation/agent/review/agentCriticProjectionV1.ts` | Retained: `src/ui/canvas/editor-coach-lazy/useEditorGuardController.ts` | — |
| `src/lib/automation/agent/review/agentPlanPreviewDocument.ts` | Removed | 96 |
| `src/lib/automation/agent/review/agentPreauthorizedRepair.ts` | Removed | 184 |
| `src/lib/automation/agent/review/agentRepairLedger.ts` | Removed | 121 |
| `src/lib/automation/agent/run/agentAutopilotSettlementPublication.ts` | Removed | 91 |
| `src/lib/automation/agent/run/agentRunBurndown.ts` | Removed | 370 |
| `src/lib/automation/agent/run/agentRunComparison.ts` | Removed | 911 |
| `src/lib/automation/agent/run/agentRunContinuation.ts` | Removed | 179 |
| `src/lib/automation/agent/run/agentRunInsights.ts` | Removed | 995 |
| `src/lib/automation/agent/run/agentRunKeymap.ts` | Removed | 634 |
| `src/lib/automation/agent/run/agentRunLiveRewind.ts` | Removed | 531 |
| `src/lib/automation/agent/run/agentRunNarration.ts` | Removed | 321 |
| `src/lib/automation/agent/run/agentRunProcedureRecorder.ts` | Removed | 485 |
| `src/lib/automation/agent/run/agentRunRecipeMint.ts` | Removed | 468 |
| `src/lib/automation/agent/run/agentRunReplay.ts` | Removed | 709 |
| `src/lib/automation/agent/run/agentSegmentTrain.ts` | Removed | 237 |
| `src/lib/automation/agent/run/persistedAgentRunReceipt.ts` | Removed | 186 |
| `src/lib/automation/agent/selection/agentRegionBriefBinding.ts` | Removed | 229 |
| `src/lib/automation/agent/selection/agentSelectionProposalV2.ts` | Retained: `src/lib/automation/agent/local/agentLocalRegionHandoff.ts` | — |
| `src/ui/automation/agentRun/AgentCandidateContactSheet.tsx` | Removed | 365 |
| `src/ui/automation/agentRun/AgentCapabilityBrowser.tsx` | Removed | 1002 |
| `src/ui/automation/agentRun/AgentConversationThread.tsx` | Removed | 128 |
| `src/ui/automation/agentRun/AgentOperationPolicyEditor.tsx` | Removed | 482 |
| `src/ui/automation/agentRun/AgentOutputWorkspace.tsx` | Removed | 322 |
| `src/ui/automation/agentRun/AgentRunCompareDialog.tsx` | Removed | 463 |
| `src/ui/automation/agentRun/AgentRunHistoryPanel.tsx` | Removed | 1304 |
| `src/ui/automation/agentRun/AgentRunInsightsDisclosure.tsx` | Removed | 66 |
| `src/ui/automation/agentRun/AgentRunInsightsPanel.tsx` | Removed | 509 |
| `src/ui/automation/agentRun/AgentRunReplayDialog.tsx` | Removed | 468 |
| `src/ui/automation/agentRun/AgentRunWorkspace.tsx` | Removed | 15106 |
| `src/ui/automation/agentRun/AgentTrustDial.copy.ts` | Removed | 94 |
| `src/ui/automation/agentRun/AgentTrustDial.tsx` | Removed | 710 |
| `src/ui/automation/agentRun/agentCandidateContactSheetCopy.ts` | Removed | 34 |
| `src/ui/automation/agentRun/agentOutputWorkspaceCopy.ts` | Removed | 10 |
| `src/ui/automation/agentRun/agentPreviewCapture.ts` | Removed | 69 |
| `src/ui/automation/agentRun/agentRunHistoryCompareCopy.ts` | Removed | 15 |
| `src/ui/automation/agentRun/agentRunHistoryEmptyCopy.ts` | Removed | 4 |
| `src/ui/automation/agentRun/agentRunHistoryGoalCopy.ts` | Removed | 18 |
| `src/ui/automation/agentRun/agentRunHistoryReceiptCopy.ts` | Removed | 5 |
| `src/ui/automation/agentRun/agentRunHistoryReplayCopy.ts` | Removed | 1 |
| `src/ui/automation/agentRun/agentSelectRectAdvisoryBinding.ts` | Removed | 72 |
| `src/ui/automation/agentRun/agentStoredJournalCopy.ts` | Removed | 64 |
| `src/ui/automation/agentRun/autopilot/AutopilotPanel.tsx` | Removed | 273 |
| `src/ui/automation/agentRun/autopilot/agentIntakeProofRule.ts` | Removed | 153 |
| `src/ui/automation/agentRun/autopilot/autopilotCopy.ts` | Removed | 245 |
| `src/ui/automation/agentRun/autopilot/regions/LocalRegionCleanupWorkspace.tsx` | Retained: `src/ui/automation/aiTreatment/AiTreatmentWorkspace.tsx` | — |
| `src/ui/automation/agentRun/autopilot/regions/LocalRegionSuggestionPanel.tsx` | Retained: `src/ui/automation/agentRun/autopilot/regions/LocalRegionCleanupWorkspace.tsx` | — |
| `src/ui/automation/agentRun/autopilot/regions/LocalSegmentationMaskPanel.tsx` | Retained: `src/ui/automation/agentRun/autopilot/regions/LocalRegionCleanupWorkspace.tsx` | — |
| `src/ui/automation/agentRun/autopilot/regions/localRegionCleanupModel.ts` | Retained: `src/ui/automation/agentRun/autopilot/regions/LocalRegionCleanupWorkspace.tsx` | — |
| `src/ui/automation/agentRun/autopilot/regions/regionSuggestionUiModel.ts` | Retained: `src/ui/automation/agentRun/autopilot/regions/LocalRegionSuggestionPanel.tsx` | — |
| `src/ui/automation/agentRun/autopilot/steps/ProcedureProvenanceCard.tsx` | Removed | 213 |
| `src/ui/automation/agentRun/autopilot/steps/ProcedureRoleBindingsV2.tsx` | Removed | 334 |
| `src/ui/automation/agentRun/autopilot/steps/ProcedureSkillDraftReview.tsx` | Removed | 56 |
| `src/ui/automation/agentRun/autopilot/steps/ProcedureSkillLibraryPanel.tsx` | Removed | 379 |
| `src/ui/automation/agentRun/autopilot/steps/ReviewedProcedureRecoveryNotice.tsx` | Removed | 56 |
| `src/ui/automation/agentRun/autopilot/steps/ReviewedProcedureWorkspace.tsx` | Removed | 2927 |
| `src/ui/automation/agentRun/autopilot/steps/ReviewedProcedureWorkspaceV3.tsx` | Removed | 2400 |
| `src/ui/automation/agentRun/autopilot/steps/SaveRunAsProcedure.tsx` | Removed | 462 |
| `src/ui/automation/agentRun/autopilot/steps/StepsPauseWorkspace.tsx` | Removed | 135 |
| `src/ui/automation/agentRun/autopilot/steps/procedureSkillDraftModel.ts` | Removed | 77 |
| `src/ui/automation/agentRun/autopilot/steps/procedureSkillLibraryCopy.ts` | Removed | 131 |
| `src/ui/automation/agentRun/autopilot/steps/reviewedProcedureArrays.ts` | Removed | 59 |
| `src/ui/automation/agentRun/autopilot/steps/reviewedProcedureSharedCopy.ts` | Removed | 6 |
| `src/ui/automation/agentRun/autopilot/steps/reviewedProcedureV3RoleCopy.ts` | Removed | 10 |
| `src/ui/automation/agentRun/autopilot/steps/stepsIntakeFixtures.ts` | Removed | 163 |
| `src/ui/automation/agentRun/autopilot/steps/stepsPauseCopy.ts` | Removed | 4 |
| `src/ui/automation/agentRun/autopilot/steps/useProcedureSkillDraft.ts` | Removed | 212 |
| `src/ui/automation/agentRun/fan/AgentFanLazySurface.tsx` | Removed | 82 |
| `src/ui/automation/agentRun/fan/AgentFanStrip.tsx` | Removed | 687 |
| `src/ui/automation/agentRun/fan/agentFanCopy.ts` | Removed | 103 |
| `src/ui/automation/agentRun/fan/agentFanSession.ts` | Removed | 302 |
| `src/ui/automation/agentRun/fan/index.ts` | Removed | 31 |
| `src/ui/automation/agentRun/ghost/AgentGhostStoryboard.tsx` | Removed | 449 |
| `src/ui/automation/agentRun/hooks/useAgentOperationPolicy.ts` | Removed | 152 |
| `src/ui/automation/agentRun/hooks/useAgentRunKeyboard.ts` | Removed | 305 |
| `src/ui/automation/agentRun/hooks/useAgentRunReceipt.ts` | Removed | 185 |
| `src/ui/automation/agentRun/hooks/useAgentRunReceiptActions.ts` | Removed | 120 |
| `src/ui/automation/agentRun/hooks/useInteractiveCheckpointScheduler.ts` | Removed | 286 |
| `src/ui/automation/agentRun/hooks/useInteractiveRecoveryOutcome.ts` | Removed | 84 |
| `src/ui/automation/agentRun/hooks/useParameterCandidates.ts` | Removed | 146 |
| `src/ui/automation/agentRun/hooks/useRegionPause.ts` | Retained: `src/ui/automation/aiTreatment/AiTreatmentWorkspace.tsx` | — |
| `src/ui/automation/agentRun/hooks/useStepsPause.ts` | Removed | 289 |
| `src/ui/automation/agentRun/look/AgentLookController.tsx` | Removed | 801 |
| `src/ui/automation/agentRun/look/AgentLookFindings.tsx` | Removed | 275 |
| `src/ui/automation/agentRun/look/agentLookCopy.ts` | Removed | 147 |
| `src/ui/automation/agentRun/plan/PlanReviewCard.tsx` | Removed | 394 |
| `src/ui/automation/agentRun/plan/PlanStepBoard.tsx` | Removed | 110 |
| `src/ui/automation/agentRun/plan/agentPlanReviewCandidateCopy.ts` | Removed | 39 |
| `src/ui/automation/agentRun/plan/deferredTriagePlan.ts` | Removed | 102 |
| `src/ui/automation/agentRun/plan/planPostureFilter.ts` | Removed | 89 |
| `src/ui/automation/agentRun/plan/useAgentPlanReviewCandidate.ts` | Removed | 108 |
| `src/ui/automation/agentRun/project/ProjectSeriesManifest.tsx` | Retained: `src/ui/automation/agentRun/project/ProjectSeriesContinuationPanel.tsx` | — |
| `src/ui/automation/agentRun/project/RehearsalSheet.tsx` | Removed | 209 |
| `src/ui/automation/agentRun/project/creativeSeriesCanaryCapture.ts` | Removed | 96 |
| `src/ui/automation/agentRun/project/creativeSeriesRenderHost.ts` | Retained: `src/ui/automation/agentRun/project/projectSeriesContinuation.ts` | — |
| `src/ui/automation/agentRun/project/projectSeriesManifestCopy.ts` | Retained: `src/ui/automation/agentRun/project/ProjectSeriesManifest.tsx` | — |
| `src/ui/automation/agentRun/proposal/AgentCanvasReplyControls.tsx` | Removed | 650 |
| `src/ui/automation/agentRun/proposal/AgentProposalStrengthRail.tsx` | Removed | 972 |
| `src/ui/automation/agentRun/proposal/ProposalOutcomeMemoryNote.tsx` | Removed | 23 |
| `src/ui/automation/agentRun/proposal/ProposalPreviewControls.tsx` | Removed | 170 |
| `src/ui/automation/agentRun/proposal/agentProposalStrengthRailModel.ts` | Removed | 161 |
| `src/ui/automation/agentRun/proposal/proposalConfidence.ts` | Removed | 230 |
| `src/ui/automation/agentRun/proposal/proposalFeedbackDraftCopy.ts` | Removed | 7 |
| `src/ui/automation/agentRun/proposal/useProposalFeedbackDraft.ts` | Removed | 152 |
| `src/ui/automation/agentRun/provider/browserProviderTransport.ts` | Removed | 178 |
| `src/ui/automation/agentRun/provider/hostedProviderTransport.ts` | Removed | 164 |
| `src/ui/automation/agentRun/repair/AgentRepairOfferCard.tsx` | Removed | 231 |
| `src/ui/automation/agentRun/repair/agentRepairMeasurementCopy.ts` | Removed | 21 |
| `src/ui/automation/agentRun/repair/repairLedgerCopy.ts` | Removed | 138 |
| `src/ui/automation/agentRun/repair/repairOutlook.ts` | Removed | 84 |
| `src/ui/automation/agentRun/run/AgentInstantRunHistoryFrames.tsx` | Removed | 420 |
| `src/ui/automation/agentRun/run/AgentRunAuxiliaryRegions.tsx` | Removed | 125 |
| `src/ui/automation/agentRun/run/AgentRunBudgetHud.tsx` | Removed | 251 |
| `src/ui/automation/agentRun/run/AgentRunDecisionPresentation.tsx` | Removed | 356 |
| `src/ui/automation/agentRun/run/AgentRunDecisionRegion.tsx` | Removed | 1082 |
| `src/ui/automation/agentRun/run/AgentRunDeferredSurface.tsx` | Removed | 19 |
| `src/ui/automation/agentRun/run/AgentRunHeaderControls.tsx` | Removed | 168 |
| `src/ui/automation/agentRun/run/AgentRunHistoryRegion.tsx` | Removed | 115 |
| `src/ui/automation/agentRun/run/AgentRunIntakePresentation.tsx` | Removed | 224 |
| `src/ui/automation/agentRun/run/AgentRunIntakeRegion.tsx` | Removed | 1148 |
| `src/ui/automation/agentRun/run/AgentRunPreRunChrome.tsx` | Removed | 69 |
| `src/ui/automation/agentRun/run/AgentRunReceiptRegion.tsx` | Removed | 54 |
| `src/ui/automation/agentRun/run/AgentRunRegion.tsx` | Removed | 175 |
| `src/ui/automation/agentRun/run/AgentRunRestorePoint.tsx` | Removed | 267 |
| `src/ui/automation/agentRun/run/AgentRunSettingsDisclosure.tsx` | Removed | 401 |
| `src/ui/automation/agentRun/run/AgentRunSettingsRegion.tsx` | Removed | 23 |
| `src/ui/automation/agentRun/run/AgentRunShortcutsDialog.tsx` | Removed | 137 |
| `src/ui/automation/agentRun/run/AgentRunStatusPanel.tsx` | Removed | 256 |
| `src/ui/automation/agentRun/run/AgentRunStreamPresentation.tsx` | Removed | 143 |
| `src/ui/automation/agentRun/run/AgentRunStreamRegion.tsx` | Removed | 614 |
| `src/ui/automation/agentRun/run/AgentRunWorkspaceHeader.tsx` | Removed | 209 |
| `src/ui/automation/agentRun/run/AgentRunWorkspaceOverlays.tsx` | Removed | 159 |
| `src/ui/automation/agentRun/run/InteractiveRecoveryOutcomeNotice.tsx` | Removed | 77 |
| `src/ui/automation/agentRun/run/RunCheckpointList.tsx` | Removed | 340 |
| `src/ui/automation/agentRun/run/RunContinuationCard.tsx` | Removed | 105 |
| `src/ui/automation/agentRun/run/RunHistoryDisclosure.tsx` | Removed | 75 |
| `src/ui/automation/agentRun/run/RunNarrationLiveRegion.tsx` | Removed | 123 |
| `src/ui/automation/agentRun/run/RunReceiptTail.tsx` | Removed | 267 |
| `src/ui/automation/agentRun/run/RunRollbackControl.tsx` | Removed | 300 |
| `src/ui/automation/agentRun/run/agentInstantReadTools.ts` | Removed | 20 |
| `src/ui/automation/agentRun/run/agentInstantRestoreCoordinator.ts` | Removed | 277 |
| `src/ui/automation/agentRun/run/agentLookEntry.ts` | Removed | 231 |
| `src/ui/automation/agentRun/run/agentPreviewConsent.ts` | Removed | 249 |
| `src/ui/automation/agentRun/run/agentRepairPlanCursor.ts` | Removed | 175 |
| `src/ui/automation/agentRun/run/agentRunAutopilotTask.ts` | Removed | 25 |
| `src/ui/automation/agentRun/run/agentRunCoreContext.ts` | Removed | 56 |
| `src/ui/automation/agentRun/run/agentRunHistoryRetentionCopy.ts` | Removed | 2 |
| `src/ui/automation/agentRun/run/agentRunPrepareTeaching.ts` | Removed | 33 |
| `src/ui/automation/agentRun/run/agentRunRestorePointMint.ts` | Retained: `src/automationRuntime/agentProjectLookRolloutController.ts` | — |
| `src/ui/automation/agentRun/run/agentRunSourcePresentation.ts` | Removed | 88 |
| `src/ui/automation/agentRun/run/agentRunStreamCopy.ts` | Removed | 18 |
| `src/ui/automation/agentRun/run/agentTurnFeedback.ts` | Removed | 102 |
| `src/ui/automation/agentRun/run/canvasReplyMeasurement.ts` | Removed | 43 |
| `src/ui/automation/agentRun/run/interactiveRecoveryOutcomeCopy.ts` | Removed | 17 |
| `src/ui/automation/agentRun/run/pendingPostCommitPreviewCapture.ts` | Removed | 44 |
| `src/ui/automation/agentRun/run/runAwayDigest.ts` | Removed | 136 |
| `src/ui/automation/agentRun/run/runCheckpointCopy.ts` | Removed | 3 |
| `src/ui/automation/agentRun/run/runDerivedState.ts` | Removed | 181 |
| `src/ui/automation/agentRun/run/runDurationFormat.ts` | Removed | 32 |
| `src/ui/automation/agentRun/run/runFailureStory.ts` | Removed | 123 |
| `src/ui/automation/agentRun/run/runHistoryTone.ts` | Removed | 46 |
| `src/ui/automation/agentRun/run/runJournal.ts` | Removed | 99 |
| `src/ui/automation/agentRun/run/runLedgerPresentation.tsx` | Removed | 263 |
| `src/ui/automation/agentRun/run/runRefineSeed.ts` | Removed | 109 |
| `src/ui/automation/agentRun/run/runRollback.ts` | Removed | 287 |
| `src/ui/automation/agentRun/run/runWaitEstimate.ts` | Removed | 85 |
| `src/ui/automation/agentRun/run/scheduleAgentRunProposalRevisionFocus.ts` | Removed | 35 |
| `src/ui/automation/agentRun/run/scheduleAgentRunStrengthCancelFocus.ts` | Removed | 28 |
| `src/ui/automation/agentRun/run/useAgentRunDecisionDepartureFocus.ts` | Removed | 54 |
| `src/ui/automation/agentRun/run/useAgentRunHistoryRetention.ts` | Removed | 164 |
| `src/ui/automation/agentRun/run/verifyPreviewParts.ts` | Removed | 178 |
| `src/ui/automation/agentRun/workspace/AgentAuthorityProfileNotice.tsx` | Removed | 45 |
| `src/ui/automation/agentRun/workspace/AgentBriefScopePill.tsx` | Removed | 86 |
| `src/ui/automation/agentRun/workspace/AgentCandidateComparisonPanel.tsx` | Removed | 67 |
| `src/ui/automation/agentRun/workspace/AgentExportRequestCard.tsx` | Removed | 223 |
| `src/ui/automation/agentRun/workspace/AgentRegionBriefPicker.tsx` | Removed | 187 |
| `src/ui/automation/agentRun/workspace/AgentRunRecipeHandoffResult.tsx` | Removed | 55 |
| `src/ui/automation/agentRun/workspace/AgentSaysBlock.tsx` | Removed | 38 |
| `src/ui/automation/agentRun/workspace/AgentSaysLiveStream.tsx` | Removed | 26 |
| `src/ui/automation/agentRun/workspace/ApplyRunToProject.tsx` | Removed | 1137 |
| `src/ui/automation/agentRun/workspace/CircleItReviewStrip.tsx` | Removed | 232 |
| `src/ui/automation/agentRun/workspace/CriticFrameVoices.tsx` | Removed | 406 |
| `src/ui/automation/agentRun/workspace/DeferredMilestoneReview.tsx` | Removed | 391 |
| `src/ui/automation/agentRun/workspace/ElapsedMeter.tsx` | Removed | 40 |
| `src/ui/automation/agentRun/workspace/GoalComposer.tsx` | Removed | 1472 |
| `src/ui/automation/agentRun/workspace/OutcomeVerdictBadge.tsx` | Removed | 150 |
| `src/ui/automation/agentRun/workspace/PendingDecisionNotice.tsx` | Removed | 94 |
| `src/ui/automation/agentRun/workspace/StepExplanationCard.tsx` | Removed | 296 |
| `src/ui/automation/agentRun/workspace/agentIntakePresentationCopy.ts` | Removed | 39 |
| `src/ui/automation/agentRun/workspace/agentRunRecipeHandoffCopy.ts` | Removed | 46 |
| `src/ui/automation/agentRun/workspace/agentRunRecipeHandoffTypes.ts` | Removed | 47 |
| `src/ui/automation/agentRun/workspace/circleItNounCopy.ts` | Removed | 55 |
| `src/ui/automation/agentRun/workspace/circleItReviewCopy.ts` | Removed | 96 |
| `src/ui/automation/agentRun/workspace/criticVoiceCopy.ts` | Removed | 96 |
| `src/ui/automation/agentRun/workspace/focusNoticeCopy.ts` | Removed | 5 |
| `src/ui/automation/agentRun/workspace/keylessLocalPlannerPresentation.ts` | Removed | 153 |
| `src/ui/automation/agentRun/workspace/localRequestComposerCopy.ts` | Removed | 11 |
| `src/ui/automation/agentRun/workspace/observedEffectStates.ts` | Removed | 61 |
| `src/ui/automation/agentRun/workspace/outcomeProjection.ts` | Removed | 115 |
| `src/ui/automation/agentRun/workspace/projectLookRolloutCopy.ts` | Removed | 114 |
| `src/ui/automation/agentRun/workspace/request-composer-lazy/LocalRequestComposer.tsx` | Removed | 188 |
| `src/ui/automation/agentRun/workspace/request-composer-lazy/localRequestComposerCopy.ts` | Removed | 39 |
| `src/ui/automation/agentRun/workspace/request-composer-lazy/localRequestComposerModel.ts` | Removed | 137 |
| `src/ui/automation/agentRun/workspace/retainedGoalDraft.ts` | Removed | 34 |
| `src/ui/automation/agentRun/workspace/statusSelectionCoverage.ts` | Removed | 38 |
| `src/ui/automation/agentRun/workspace/useAgentRunRecipeHandoff.ts` | Removed | 250 |
| `src/ui/automation/agentRun/workspace/useCircleItNounCandidate.ts` | Removed | 231 |
| `src/ui/automation/agentRun/workspace/useLocalRequestComposer.ts` | Removed | 134 |
| `src/ui/automation/agentRun/workspace/useResultExampleSaving.ts` | Removed | 15 |

## Additional orphan source modules removed

| Source | Removed lines |
| --- | ---: |
| `src/automationRuntime/creativeStudioAgentRunHandoff.ts` | 245 |
| `src/lib/automation/agent/brief/agentBriefProjectHandoff.ts` | 90 |
| `src/lib/automation/agent/delegation/agentDelegationTrackRecord.ts` | 448 |
| `src/lib/automation/agent/trust/agentTrustGraduation.ts` | 573 |
| `src/lib/automation/agent/trust/agentTrustGraduationStore.ts` | 180 |
| `src/ui/automation/agentBrief/AgentBriefAttachmentStrip.tsx` | 889 |
| `src/ui/automation/agentBrief/agentBriefAttachment.ts` | 472 |
| `src/ui/automation/agentBrief/agentBriefAttachmentBudget.ts` | 157 |
| `src/ui/automation/agentBrief/agentBriefAttachmentDisclosure.ts` | 88 |
| `src/ui/automation/agentBrief/agentBriefAttachmentFacts.ts` | 888 |
| `src/ui/automation/agentBrief/agentBriefOutcomeChoiceCopy.ts` | 14 |
| `src/ui/automation/agentRun/plan/PlanScorecardChip.tsx` | 47 |
| `src/ui/automation/agentRun/workspace/CentaurTurnCard.tsx` | 194 |
| `src/ui/automation/agentRun/workspace/centaurEditWindow.ts` | 117 |
| `src/ui/automation/agentRun/workspace/existingTextUpdateOutcome.ts` | 25 |

The exact test removals and mixed-test edits are recorded in the commits below.

## Commits

| Commit | Item |
| --- | --- |
| `32e55fd5b` | Route workspace focus to Ask |
| `2f8273c08` | Remove legacy workspace from Ask shell |
| `c875919e3` | Remove legacy brief handoff |
| `a6e270fe3` | Remove Creative Studio legacy goal handoff |
| `1e32f147c` | Limit review inbox to Jobs destinations |
| `c5dc170e2` | Remove retired Jobs recovery handoffs |
| `8b126f5b9` | Retire legacy browser journeys and live-run launcher |
| `5d80d26e9` | Remove retired Agent Run and Autopilot UI |
| `e880be529` | Remove retired run coordinators and handoff bridges |
| `d10be1135` | Remove unused legacy run library and storage readers |
| `f75f67fd0` | Remove orphaned legacy workspace copy |
