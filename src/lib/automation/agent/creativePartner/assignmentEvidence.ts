import type {
  CreativeAssignmentAttemptV1, CreativeAssignmentDraftV1, CreativeAssignmentEvidenceV1,
  CreativeAssignmentFrameV1, CreativeAssignmentSourceV1,
} from './assignmentTypes';
import { parseCreativeAssignmentDraftV1, parseCreativeAssignmentEvidenceV1 } from './assignmentValidation';

type MechanicalEvidence = Extract<CreativeAssignmentEvidenceV1, { channel: 'mechanical' }>;
type CheckKind = MechanicalEvidence['kind'];
type EvidenceInput = Readonly<{
  draft: CreativeAssignmentDraftV1;
  frame: CreativeAssignmentFrameV1;
  currentAttempt: CreativeAssignmentAttemptV1;
  contextManifestDigest: string | null;
  evidence: readonly CreativeAssignmentEvidenceV1[];
  additionalRequiredChecks?: readonly CheckKind[];
}>;

function sourceMatches(a: CreativeAssignmentSourceV1, b: CreativeAssignmentSourceV1): boolean {
  return a.documentId === b.documentId && a.revision === b.revision
    && a.replacementEpoch === b.replacementEpoch && a.historyEpoch === b.historyEpoch
    && a.resourceGeneration === b.resourceGeneration && a.rendererGeneration === b.rendererGeneration
    && a.width === b.width && a.height === b.height && a.sourceDigest === b.sourceDigest
    && a.sourceDigestAlgorithm === b.sourceDigestAlgorithm && a.sourceTier === b.sourceTier;
}

/** Compare the settled work scope; different render attempts may retain branches in one work epoch. */
function workMatches(a: CreativeAssignmentAttemptV1, b: CreativeAssignmentAttemptV1): boolean {
  return a.sessionId === b.sessionId && a.assignmentId === b.assignmentId
    && a.intentRevision === b.intentRevision && a.workEpoch === b.workEpoch && sourceMatches(a.source, b.source);
}

function attemptMatches(a: CreativeAssignmentAttemptV1, b: CreativeAssignmentAttemptV1): boolean {
  return workMatches(a, b) && a.attemptId === b.attemptId && a.parentBranchId === b.parentBranchId && a.origin === b.origin;
}

/** Correlation only. Live source/resource admission remains in the native host. */
export function creativeAssignmentFrameMatchesWorkV1(frame: CreativeAssignmentFrameV1, current: CreativeAssignmentAttemptV1): boolean {
  return workMatches(frame.attempt, current);
}

function bindingMatches(row: CreativeAssignmentEvidenceV1, input: EvidenceInput): boolean {
  const { binding } = row;
  const { frame } = input;
  return binding.branchId === frame.branchId && binding.graphDigest === frame.graphDigest
    && binding.frameId === frame.frameId && binding.renderGeneration === frame.renderGeneration
    && binding.quality === frame.quality && binding.contextManifestDigest === input.contextManifestDigest
    && attemptMatches(binding.attempt, frame.attempt);
}

/**
 * Local read-only projection over CP02 receipts. This neither issues nor verifies a private
 * native ticket. W1 whole-photo-exact includes native frame/alpha/source/resource admission;
 * complement and an ongoing protected reference require their own applicable checks.
 */
export function projectCreativeAssignmentEvidenceV1(input: EvidenceInput) {
  const operationsPreview = input.frame.attempt.origin === 'local' && input.evidence.some(row => row.channel === 'mechanical' && row.kind === 'native-operations');
  const required = new Set<CheckKind>([operationsPreview ? 'native-operations' : 'whole-photo-exact']);
  if (!operationsPreview && input.draft.graph.operations.some(operation => operation.scope.kind === 'region')) required.add('preserve-complement');
  if (!operationsPreview && input.draft.graph.protection) required.add('protected-reference');
  for (const kind of input.additionalRequiredChecks ?? []) required.add(kind);
  const requiredChecks = Object.freeze([...required]);
  const { draft, frame, currentAttempt } = input;
  const parsedDraft = parseCreativeAssignmentDraftV1(draft);
  const graph = parsedDraft?.graph ?? null;
  const matches = workMatches(frame.attempt, currentAttempt)
    && draft.assignmentId === currentAttempt.assignmentId && draft.intentRevision === currentAttempt.intentRevision
    // The graph keeps immutable S0 after Keep; the attempt binds the current live anchor Hn.
    && draft.graph.sourceDigest === draft.sourceDigest
    && frame.branchId === draft.branchId && frame.graphDigest === draft.graphDigest
    && frame.attempt.parentBranchId === draft.parentBranchId;
  const ids = new Set<string>();
  const parsed = input.evidence.length > 64 ? [] : input.evidence.map(parseCreativeAssignmentEvidenceV1);
  const malformed = graph === null || input.evidence.length > 64 || parsed.some(row => {
    if (row === null) return true;
    if (!row.evidenceId || ids.has(row.evidenceId) || new Set(row.clauseIds).size !== row.clauseIds.length) return true;
    ids.add(row.evidenceId);
    return row.channel === 'mechanical' && (row.status === 'proven'
      ? !row.proofDigest || row.reason !== null
      : row.reason === null);
  });
  const current = matches && !malformed;
  const bound = current ? parsed.filter((row): row is CreativeAssignmentEvidenceV1 => row !== null && bindingMatches(row, input)) : [];
  const mechanical = bound.filter((row): row is MechanicalEvidence => row.channel === 'mechanical');
  const failed = mechanical.filter(row => row.status === 'failed');
  const missing = requiredChecks.filter(kind => !mechanical.some(row => row.kind === kind && row.status === 'proven'));
  const duplicatedChecks = mechanical.some((row, index) => mechanical.some((other, otherIndex) =>
    otherIndex !== index && row.kind === other.kind));
  const status = !matches ? 'stale' as const : malformed || duplicatedChecks ? 'invalid' as const
    : frame.quality !== 'exact' ? 'progressive' as const : failed.length > 0 ? 'failed' as const
      : missing.length > 0 ? 'unavailable' as const : 'checked' as const;
  return Object.freeze({
    status,
    assignmentId: currentAttempt.assignmentId,
    intentRevision: currentAttempt.intentRevision,
    branchId: draft.branchId,
    graphDigest: draft.graphDigest,
    frameId: frame.frameId,
    contextManifestDigest: input.contextManifestDigest,
    operations: graph?.operations ?? Object.freeze([]),
    requiredChecks,
    missingChecks: Object.freeze(missing),
    failedChecks: Object.freeze(failed.map(row => row.kind)),
    mechanical: Object.freeze(mechanical),
    semantic: Object.freeze(bound.filter(row => row.channel === 'semantic')),
    human: Object.freeze(bound.filter(row => row.channel === 'human')),
    evidence: Object.freeze(bound),
  });
}
