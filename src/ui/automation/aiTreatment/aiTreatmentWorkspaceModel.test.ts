import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import * as model from './aiTreatmentWorkspaceModel';

/**
 * IMP19 Lane E1 move-proof for `aiTreatmentWorkspaceModel.ts`, which received the pure
 * prelude of `AiTreatmentWorkspace.tsx` as a verbatim line-block move.
 *
 * The pinned list below was captured from the PRE-move file at the lane's
 * branch point (c5e7ff4), so the extraction provably loses or renames
 * nothing.
 *
 * Four pre-move prelude exports are deliberately absent: the mission-scope
 * trio and AiTreatmentWorkspaceProps stay in the workspace file because their
 * signatures reference types that live in .tsx modules
 * (ProjectMissionHandoff, LocalRegionCleanupWorkspaceState), which this
 * module must not import.
 */

const MODULE_URL = new URL('./aiTreatmentWorkspaceModel.ts', import.meta.url);
const SOURCE = readFileSync(fileURLToPath(MODULE_URL), 'utf8');
const MODULE_DIR = dirname(fileURLToPath(MODULE_URL));

/** Every export moved verbatim from the pre-move workspace prelude. */
const MOVED_EXPORTS: readonly string[] = [
  'AI_TREATMENT_CHOICE_CARD_CLASS',
  'AI_TREATMENT_COMPANION_IMAGE_LABELS',
  'AI_TREATMENT_DEFAULT_PLANNING_PROFILE',
  'AI_TREATMENT_GOAL_BUILDING_BLOCKS',
  'AI_TREATMENT_GOAL_BUILDING_BLOCKS_BOUNDARY',
  'AI_TREATMENT_GOAL_BUILDING_BLOCKS_PRESENTATION',
  'AI_TREATMENT_GOAL_BUILDING_BLOCKS_TITLE',
  'AI_TREATMENT_GOAL_STARTER_FEEDBACK',
  'AI_TREATMENT_PREVIOUS_ATTEMPT_ACTIVITY_COPY',
  'AI_TREATMENT_REMOTE_DATA_DISCLOSURE',
  'AI_TREATMENT_REVIEW_DECISION_BOUNDARY',
  'AI_TREATMENT_REVIEW_DECISION_QUESTION',
  'AI_TREATMENT_REVISE_REQUEST_BOUNDARY',
  'AI_TREATMENT_REVISE_REQUEST_FEEDBACK',
  'AI_TREATMENT_TARGET_LIST_PAGE_SIZE',
  'AiTreatmentConsentMaterialChange',
  'AiTreatmentFirstScreenConnectionInput',
  'AiTreatmentGeminiRequestPreflight',
  'AiTreatmentGenerationRequirements',
  'AiTreatmentGoalBuildingBlockResult',
  'AiTreatmentGoalStarterFeedbackEvent',
  'AiTreatmentMode',
  'AiTreatmentPlanningProfile',
  'AiTreatmentPlanningProfileOption',
  'AiTreatmentPortableLookDetails',
  'AiTreatmentProjectMissionMatchSet',
  'AiTreatmentRecipeStepReview',
  'AiTreatmentReviewBinding',
  'AiTreatmentStage',
  'AiTreatmentTeachingProjectRefs',
  'LocalExample',
  'MAX_GOAL_CHARS',
  'ProjectAiTreatmentCanaryRequest',
  'aiTreatmentAdvertisedPlanningProfiles',
  'aiTreatmentAppendGoalBuildingBlock',
  'aiTreatmentCanApprove',
  'aiTreatmentCanReviseRequest',
  'aiTreatmentCanTryDetailedPlan',
  'aiTreatmentCanaryLookPresetSnapshots',
  'aiTreatmentCanaryOperationIsCurrent',
  'aiTreatmentCanaryReviewBindingMatches',
  'aiTreatmentCanaryScopeCopy',
  'aiTreatmentCanaryUnavailableCopy',
  'aiTreatmentCapabilityGapCanTryDetailedPlan',
  'aiTreatmentCapabilityGapGuidance',
  'aiTreatmentCapabilityGapPresentation',
  'aiTreatmentCompanionPreviewDetails',
  'aiTreatmentCompanionPreviewMimeType',
  'aiTreatmentCompanionPreviewRoleLabel',
  'aiTreatmentCompanionStatusOperationIsCurrent',
  'aiTreatmentComparisonFailureRecovery',
  'aiTreatmentComposeExampleValidation',
  'aiTreatmentConsentDescribedBy',
  'aiTreatmentConsentLabel',
  'aiTreatmentConsentPolicyCopy',
  'aiTreatmentConsentRequiresReconfirmation',
  'aiTreatmentExampleError',
  'aiTreatmentFileReadOperationIsCurrent',
  'aiTreatmentFirstScreenConnectionCopy',
  'aiTreatmentGeminiRequestPreflight',
  'aiTreatmentGenerationBlockers',
  'aiTreatmentGoalDescribedBy',
  'aiTreatmentIsCapabilityGap',
  'aiTreatmentIsReviseRequestNotice',
  'aiTreatmentModelActivityBudgetCopy',
  'aiTreatmentNextGoalStarterFeedback',
  'aiTreatmentNormalizedTeachingProjectRefs',
  'aiTreatmentPlanFilename',
  'aiTreatmentPlanImportOwnsBusy',
  'aiTreatmentPlanReadyLead',
  'aiTreatmentPlanningActivityInlineCopy',
  'aiTreatmentPlanningFailureCopy',
  'aiTreatmentPlanningOperationIsCurrent',
  'aiTreatmentPlanningPreviewIsAvailable',
  'aiTreatmentPlanningProfileCopy',
  'aiTreatmentPlanningProfileSelection',
  'aiTreatmentPlanningQualitySummary',
  'aiTreatmentPlanningReceiptFailureCopy',
  'aiTreatmentPlanningReceiptForAction',
  'aiTreatmentPlanningReceiptPendingCopy',
  'aiTreatmentPlanningRouteDetails',
  'aiTreatmentPortableLookDetails',
  'aiTreatmentPortableLookMutationCopy',
  'aiTreatmentPreviewTransferAfterPlanningFailure',
  'aiTreatmentProjectIntentHandoffHasDirtyCompose',
  'aiTreatmentProjectIntentHandoffReset',
  'aiTreatmentProjectMissionMatchSetAfterLocalEdit',
  'aiTreatmentProjectMissionTargetIds',
  'aiTreatmentProjectTeachingRefIds',
  'aiTreatmentProjectTeachingReviewCopy',
  'aiTreatmentRecipeStepLabels',
  'aiTreatmentRecipeStepReview',
  'aiTreatmentRecoveryPresentation',
  'aiTreatmentRecoveryScrollBehavior',
  'aiTreatmentReparseArtifactForAction',
  'aiTreatmentRepresentativeTargetName',
  'aiTreatmentRepresentativeTargetSelection',
  'aiTreatmentReviewDecisionBoundary',
  'aiTreatmentReviewDecisionQuestion',
  'aiTreatmentReviewedPlanImportFailureCopy',
  'aiTreatmentReviewedPlanImportPresentation',
  'aiTreatmentRolloutTargetIds',
  'aiTreatmentSelectedPhotosCopy',
  'aiTreatmentSendChecklistCopy',
  'aiTreatmentShouldFocusStageHeading',
  'aiTreatmentStageForBuild',
  'aiTreatmentTargetListPage',
  'aiTreatmentTargetListPageStatus',
  'aiTreatmentTerminalPlanningActivity',
  'aiTreatmentToggledSelectedTargets',
  'aiTreatmentUsesLocalCompanion',
  'resetAiTreatmentImportInput',
];

/**
 * Formerly-private prelude types promoted to exports by the move because both
 * the extracted code and the workspace component reference them. Type-only:
 * they add zero runtime surface.
 */
const PROMOTED_EXPORTS: readonly string[] = [
  'AiTreatmentGoalBuildingBlockFragment',
  'AiTreatmentPreviewTransferState',
];

/** The runtime (value) subset of MOVED_EXPORTS; the rest are erased types. */
const MOVED_VALUE_EXPORTS: readonly string[] = [
  'AI_TREATMENT_CHOICE_CARD_CLASS',
  'AI_TREATMENT_COMPANION_IMAGE_LABELS',
  'AI_TREATMENT_DEFAULT_PLANNING_PROFILE',
  'AI_TREATMENT_GOAL_BUILDING_BLOCKS',
  'AI_TREATMENT_GOAL_BUILDING_BLOCKS_BOUNDARY',
  'AI_TREATMENT_GOAL_BUILDING_BLOCKS_PRESENTATION',
  'AI_TREATMENT_GOAL_BUILDING_BLOCKS_TITLE',
  'AI_TREATMENT_GOAL_STARTER_FEEDBACK',
  'AI_TREATMENT_PREVIOUS_ATTEMPT_ACTIVITY_COPY',
  'AI_TREATMENT_REMOTE_DATA_DISCLOSURE',
  'AI_TREATMENT_REVIEW_DECISION_BOUNDARY',
  'AI_TREATMENT_REVIEW_DECISION_QUESTION',
  'AI_TREATMENT_REVISE_REQUEST_BOUNDARY',
  'AI_TREATMENT_REVISE_REQUEST_FEEDBACK',
  'AI_TREATMENT_TARGET_LIST_PAGE_SIZE',
  'MAX_GOAL_CHARS',
  'aiTreatmentAdvertisedPlanningProfiles',
  'aiTreatmentAppendGoalBuildingBlock',
  'aiTreatmentCanApprove',
  'aiTreatmentCanReviseRequest',
  'aiTreatmentCanTryDetailedPlan',
  'aiTreatmentCanaryLookPresetSnapshots',
  'aiTreatmentCanaryOperationIsCurrent',
  'aiTreatmentCanaryReviewBindingMatches',
  'aiTreatmentCanaryScopeCopy',
  'aiTreatmentCanaryUnavailableCopy',
  'aiTreatmentCapabilityGapCanTryDetailedPlan',
  'aiTreatmentCapabilityGapGuidance',
  'aiTreatmentCapabilityGapPresentation',
  'aiTreatmentCompanionPreviewDetails',
  'aiTreatmentCompanionPreviewMimeType',
  'aiTreatmentCompanionPreviewRoleLabel',
  'aiTreatmentCompanionStatusOperationIsCurrent',
  'aiTreatmentComparisonFailureRecovery',
  'aiTreatmentComposeExampleValidation',
  'aiTreatmentConsentDescribedBy',
  'aiTreatmentConsentLabel',
  'aiTreatmentConsentPolicyCopy',
  'aiTreatmentConsentRequiresReconfirmation',
  'aiTreatmentExampleError',
  'aiTreatmentFileReadOperationIsCurrent',
  'aiTreatmentFirstScreenConnectionCopy',
  'aiTreatmentGeminiRequestPreflight',
  'aiTreatmentGenerationBlockers',
  'aiTreatmentGoalDescribedBy',
  'aiTreatmentIsCapabilityGap',
  'aiTreatmentIsReviseRequestNotice',
  'aiTreatmentModelActivityBudgetCopy',
  'aiTreatmentNextGoalStarterFeedback',
  'aiTreatmentNormalizedTeachingProjectRefs',
  'aiTreatmentPlanFilename',
  'aiTreatmentPlanImportOwnsBusy',
  'aiTreatmentPlanReadyLead',
  'aiTreatmentPlanningActivityInlineCopy',
  'aiTreatmentPlanningFailureCopy',
  'aiTreatmentPlanningOperationIsCurrent',
  'aiTreatmentPlanningPreviewIsAvailable',
  'aiTreatmentPlanningProfileCopy',
  'aiTreatmentPlanningProfileSelection',
  'aiTreatmentPlanningQualitySummary',
  'aiTreatmentPlanningReceiptFailureCopy',
  'aiTreatmentPlanningReceiptForAction',
  'aiTreatmentPlanningReceiptPendingCopy',
  'aiTreatmentPlanningRouteDetails',
  'aiTreatmentPortableLookDetails',
  'aiTreatmentPortableLookMutationCopy',
  'aiTreatmentPreviewTransferAfterPlanningFailure',
  'aiTreatmentProjectIntentHandoffHasDirtyCompose',
  'aiTreatmentProjectIntentHandoffReset',
  'aiTreatmentProjectMissionMatchSetAfterLocalEdit',
  'aiTreatmentProjectMissionTargetIds',
  'aiTreatmentProjectTeachingRefIds',
  'aiTreatmentProjectTeachingReviewCopy',
  'aiTreatmentRecipeStepLabels',
  'aiTreatmentRecipeStepReview',
  'aiTreatmentRecoveryPresentation',
  'aiTreatmentRecoveryScrollBehavior',
  'aiTreatmentReparseArtifactForAction',
  'aiTreatmentRepresentativeTargetName',
  'aiTreatmentRepresentativeTargetSelection',
  'aiTreatmentReviewDecisionBoundary',
  'aiTreatmentReviewDecisionQuestion',
  'aiTreatmentReviewedPlanImportFailureCopy',
  'aiTreatmentReviewedPlanImportPresentation',
  'aiTreatmentRolloutTargetIds',
  'aiTreatmentSelectedPhotosCopy',
  'aiTreatmentSendChecklistCopy',
  'aiTreatmentShouldFocusStageHeading',
  'aiTreatmentStageForBuild',
  'aiTreatmentTargetListPage',
  'aiTreatmentTargetListPageStatus',
  'aiTreatmentTerminalPlanningActivity',
  'aiTreatmentToggledSelectedTargets',
  'aiTreatmentUsesLocalCompanion',
  'resetAiTreatmentImportInput',
];

/** Top-level export declarations, read from the module source so type-only exports count too. */
function sourceExportNames(source: string): string[] {
  const names: string[] = [];
  for (const line of source.split(/\r?\n/)) {
    const match = /^export (?:async )?(?:function|const|interface|type) ([A-Za-z0-9_$]+)/.exec(line);
    if (match) names.push(match[1]);
  }
  return names.sort();
}

function importSpecifiers(source: string): string[] {
  return [...source.matchAll(/from ["']([^"']+)["']/g)].map((match) => match[1]);
}

describe('aiTreatmentWorkspaceModel (IMP19 Lane E1 move-proof)', () => {
  it('pins the export-name list captured from the pre-move workspace file', () => {
    expect(sourceExportNames(SOURCE)).toEqual(
      [...MOVED_EXPORTS, ...PROMOTED_EXPORTS].sort(),
    );
  });

  it('keeps every moved value export importable at runtime, and nothing more', () => {
    expect(Object.keys(model).sort()).toEqual([...MOVED_VALUE_EXPORTS].sort());
  });

  it('stays React-free and component-free: no react, lucide-react, store, or .tsx-module import', () => {
    const specifiers = importSpecifiers(SOURCE);
    expect(specifiers).not.toContain('react');
    expect(specifiers).not.toContain('lucide-react');
    for (const specifier of specifiers) {
      expect(specifier.startsWith('@/state/'), `store import: ${specifier}`).toBe(false);
      const base = specifier.startsWith('./') || specifier.startsWith('../')
        ? resolve(MODULE_DIR, specifier)
        : specifier.startsWith('@/')
          ? resolve(MODULE_DIR, '../../..', 'src', specifier.slice(2))
          : null;
      if (base !== null) {
        expect(existsSync(`${base}.tsx`), `.tsx-module import: ${specifier}`).toBe(false);
      }
    }
  });
});
