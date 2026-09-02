import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import * as model from './fullProjectRequestModel';

/**
 * IMP19 Lane E1 move-proof for `fullProjectRequestModel.ts`, which received the pure
 * prelude of `FullProjectRequestWorkspace.tsx` as a verbatim line-block move.
 *
 * The pinned list below was captured from the PRE-move file at the lane's
 * branch point (c5e7ff4), so the extraction provably loses or renames
 * nothing.
 */

const MODULE_URL = new URL('./fullProjectRequestModel.ts', import.meta.url);
const SOURCE = readFileSync(fileURLToPath(MODULE_URL), 'utf8');
const MODULE_DIR = dirname(fileURLToPath(MODULE_URL));

/** Every export moved verbatim from the pre-move workspace prelude. */
const MOVED_EXPORTS: readonly string[] = [
  'FULL_PROJECT_REQUEST_REMOTE_DATA_DISCLOSURE_ID',
  'FULL_PROJECT_REQUEST_VISUAL_ANALYSIS_THRESHOLD',
  'FullProjectRequestVisualMode',
  'FullProjectRequestWorkspaceProps',
  'PROJECT_INTENT_CANDIDATE_REVIEW_FILENAME',
  'PROJECT_INTENT_PLAN_COMPARISON_SUMMARY_FILENAME',
  'PROJECT_INTENT_REVIEWER_ANNOTATIONS_BOUNDARY',
  'PROJECT_INTENT_REVIEWER_NEXT_UNAVAILABLE_COPY',
  'PROJECT_INTENT_REVIEWER_NOTE_RECOVERY_COPY',
  'PROJECT_INTENT_REVISION_BASELINE_COPY',
  'PROJECT_INTENT_TREATMENT_HANDOFF_ANNOTATIONS_EXCLUSION',
  'PROJECT_INTENT_TREATMENT_HANDOFF_FILENAME',
  'fullProjectRequestActivityLabel',
  'fullProjectRequestAvailableProfiles',
  'fullProjectRequestCanLeave',
  'fullProjectRequestCandidateReviewCanonicalJson',
  'fullProjectRequestCandidateReviewCopyFailureCopy',
  'fullProjectRequestCandidateReviewCopyIsCurrent',
  'fullProjectRequestCandidateReviewCopySuccessCopy',
  'fullProjectRequestCandidateReviewDownloadFailureCopy',
  'fullProjectRequestCandidateReviewDownloadSuccessCopy',
  'fullProjectRequestCandidateReviewUnavailableCopy',
  'fullProjectRequestCompanionStatusIsCurrent',
  'fullProjectRequestComparisonIsCurrent',
  'fullProjectRequestComparisonReviewReferencesLabel',
  'fullProjectRequestComparisonSummaryFailureCopy',
  'fullProjectRequestComparisonSummarySuccessCopy',
  'fullProjectRequestComparisonSummaryUnavailableCopy',
  'fullProjectRequestConsentDescribedBy',
  'fullProjectRequestDisclosureIsReady',
  'fullProjectRequestErrorMessage',
  'fullProjectRequestImportIsCurrent',
  'fullProjectRequestInvalidation',
  'fullProjectRequestPlanningBlocked',
  'fullProjectRequestPlanningFailureCopy',
  'fullProjectRequestPreviewIsCurrent',
  'fullProjectRequestProjectAnalysisCounts',
  'fullProjectRequestProjectAnalysisInvalidates',
  'fullProjectRequestProjectAnalysisPreviewIsCurrent',
  'fullProjectRequestReturnFocusTarget',
  'fullProjectRequestReviewSummaryActionIsCurrent',
  'fullProjectRequestReviewSummaryEditToken',
  'fullProjectRequestReviewerNextScrollBehavior',
  'fullProjectRequestReviewerNoteByteLength',
  'fullProjectRequestReviewerNoteRecoveryCopy',
  'fullProjectRequestReviewerSessionIsCurrent',
  'fullProjectRequestRevisionBaselineSourceLabel',
  'fullProjectRequestRevisionRecoveryCopy',
  'fullProjectRequestRevisionSeed',
  'fullProjectRequestSafeReviewSummary',
  'fullProjectRequestShouldPollCompanion',
  'fullProjectRequestSkillAssignments',
  'fullProjectRequestTransferAfterPlanningFailure',
  'fullProjectRequestTreatmentHandoffActionIsCurrent',
  'fullProjectRequestTreatmentHandoffEligible',
  'fullProjectRequestTreatmentHandoffPreparationFailureCopy',
  'fullProjectRequestTreatmentHandoffProgressLabel',
  'fullProjectRequestTreatmentHandoffProposalSplit',
  'fullProjectRequestTreatmentHandoffSourceLabel',
  'fullProjectRequestVisualMode',
];

/**
 * Formerly-private prelude types promoted to exports by the move because both
 * the extracted code and the workspace component reference them. Type-only:
 * they add zero runtime surface.
 */
const PROMOTED_EXPORTS: readonly string[] = [
  'ProcedureSkillCompanionResponseV1',
  'TransferState',
  'TreatmentHandoffPendingKind',
];

/** The runtime (value) subset of MOVED_EXPORTS; the rest are erased types. */
const MOVED_VALUE_EXPORTS: readonly string[] = [
  'FULL_PROJECT_REQUEST_REMOTE_DATA_DISCLOSURE_ID',
  'FULL_PROJECT_REQUEST_VISUAL_ANALYSIS_THRESHOLD',
  'PROJECT_INTENT_CANDIDATE_REVIEW_FILENAME',
  'PROJECT_INTENT_PLAN_COMPARISON_SUMMARY_FILENAME',
  'PROJECT_INTENT_REVIEWER_ANNOTATIONS_BOUNDARY',
  'PROJECT_INTENT_REVIEWER_NEXT_UNAVAILABLE_COPY',
  'PROJECT_INTENT_REVIEWER_NOTE_RECOVERY_COPY',
  'PROJECT_INTENT_REVISION_BASELINE_COPY',
  'PROJECT_INTENT_TREATMENT_HANDOFF_ANNOTATIONS_EXCLUSION',
  'PROJECT_INTENT_TREATMENT_HANDOFF_FILENAME',
  'fullProjectRequestActivityLabel',
  'fullProjectRequestAvailableProfiles',
  'fullProjectRequestCanLeave',
  'fullProjectRequestCandidateReviewCanonicalJson',
  'fullProjectRequestCandidateReviewCopyFailureCopy',
  'fullProjectRequestCandidateReviewCopyIsCurrent',
  'fullProjectRequestCandidateReviewCopySuccessCopy',
  'fullProjectRequestCandidateReviewDownloadFailureCopy',
  'fullProjectRequestCandidateReviewDownloadSuccessCopy',
  'fullProjectRequestCandidateReviewUnavailableCopy',
  'fullProjectRequestCompanionStatusIsCurrent',
  'fullProjectRequestComparisonIsCurrent',
  'fullProjectRequestComparisonReviewReferencesLabel',
  'fullProjectRequestComparisonSummaryFailureCopy',
  'fullProjectRequestComparisonSummarySuccessCopy',
  'fullProjectRequestComparisonSummaryUnavailableCopy',
  'fullProjectRequestConsentDescribedBy',
  'fullProjectRequestDisclosureIsReady',
  'fullProjectRequestErrorMessage',
  'fullProjectRequestImportIsCurrent',
  'fullProjectRequestInvalidation',
  'fullProjectRequestPlanningBlocked',
  'fullProjectRequestPlanningFailureCopy',
  'fullProjectRequestPreviewIsCurrent',
  'fullProjectRequestProjectAnalysisCounts',
  'fullProjectRequestProjectAnalysisInvalidates',
  'fullProjectRequestProjectAnalysisPreviewIsCurrent',
  'fullProjectRequestReturnFocusTarget',
  'fullProjectRequestReviewSummaryActionIsCurrent',
  'fullProjectRequestReviewSummaryEditToken',
  'fullProjectRequestReviewerNextScrollBehavior',
  'fullProjectRequestReviewerNoteByteLength',
  'fullProjectRequestReviewerNoteRecoveryCopy',
  'fullProjectRequestReviewerSessionIsCurrent',
  'fullProjectRequestRevisionBaselineSourceLabel',
  'fullProjectRequestRevisionRecoveryCopy',
  'fullProjectRequestRevisionSeed',
  'fullProjectRequestSafeReviewSummary',
  'fullProjectRequestShouldPollCompanion',
  'fullProjectRequestSkillAssignments',
  'fullProjectRequestTransferAfterPlanningFailure',
  'fullProjectRequestTreatmentHandoffActionIsCurrent',
  'fullProjectRequestTreatmentHandoffEligible',
  'fullProjectRequestTreatmentHandoffPreparationFailureCopy',
  'fullProjectRequestTreatmentHandoffProgressLabel',
  'fullProjectRequestTreatmentHandoffProposalSplit',
  'fullProjectRequestTreatmentHandoffSourceLabel',
  'fullProjectRequestVisualMode',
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

describe('fullProjectRequestModel (IMP19 Lane E1 move-proof)', () => {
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

  it('may depend on aiTreatmentWorkspaceModel, but never the reverse', () => {
    const aiModelSource = readFileSync(
      fileURLToPath(
        new URL('../aiTreatment/aiTreatmentWorkspaceModel.ts', import.meta.url),
      ),
      'utf8',
    );
    expect(aiModelSource.includes('fullProjectRequestModel')).toBe(false);
  });
});
