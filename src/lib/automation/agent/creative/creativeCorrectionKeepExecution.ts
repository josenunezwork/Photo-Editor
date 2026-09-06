import type { Document } from '@/model/Document';
import { findLayerById } from '@/model/Layer';
import { commandPublishedForDocument, useEditorStore } from '@/state/editorStore';
import { admitDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import {
  executeExactAgentDocumentCommand,
  type ExactAgentPublication,
} from '@/lib/automation/agent/execution/agentExactStoreCommand';
import { captureAgentMutationCheckpoint, type AgentMutationCheckpoint } from '@/lib/automation/agent/run/agentMutationCheckpoint';
import {
  AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE,
  automationExecutionGate,
  type AutomationExecutionGate,
} from '@/lib/automation/recipe/executionGate';
import type {
  CreativeCandidateHostPortV1,
  CreativeCandidateRecordV1,
  CreativeCorrectionDocumentInputV1,
  CreativeDisplayedCandidateHandleV1,
  CreativeDocumentBuildResultV1,
  CreativeOwnedPairV1,
  CreativePreservationProofHandleV1,
  CreativePreservationProofPortV1,
  CreativeRefusalCodeV1,
  CreativeRegionProofHandleV1,
  CreativeRegionResolverPortV1,
  CreativeSourceHeadHandleV1,
} from './creativeSessionTypes';
import {
  createCreativeCorrectionResourceOwnerV1,
  type CreativeCorrectionRecoveryV1,
  type CreativeCorrectionResourceOwnerV1,
  type CreativeCorrectionResourcePortsV1,
} from './creativeCorrectionResources';

/** All ports are trusted local composition. No call is exposed to a provider. */
export interface CreativeCorrectionKeepPortsV1 {
  readonly host: CreativeCandidateHostPortV1;
  readonly regions: CreativeRegionResolverPortV1;
  readonly preservation: Pick<CreativePreservationProofPortV1, 'resolvePreservationProof' | 'preservationProofIsCurrent'>;
  /** Inject CC4's buildCreativeCorrectionDocumentV1, never another builder. */
  readonly buildCorrectionDocument: (input: CreativeCorrectionDocumentInputV1) => CreativeDocumentBuildResultV1;
  /** Inject CC4's exact graph comparison allowing only first fresh-ID remap. */
  readonly commitMatchesPreview: (preview: Document, committed: Document, previewPair: CreativeOwnedPairV1, committedPair: CreativeOwnedPairV1) => boolean;
  readonly resources: CreativeCorrectionResourcePortsV1;
  /** Source alpha/shape and exact accepted derivation remain admitted by CC2/host. */
  readonly admissionIsCurrent: () => boolean;
  readonly onRecovery: (recovery: CreativeCorrectionRecoveryV1) => void;
  readonly onPublication?: (publication: ExactAgentPublication) => void;
  readonly gate?: Pick<AutomationExecutionGate, 'runExclusive'>;
}

export interface CreativeCorrectionKeepInputV1 {
  readonly head: CreativeSourceHeadHandleV1;
  readonly frame: CreativeDisplayedCandidateHandleV1;
  readonly candidate: CreativeCandidateRecordV1;
  readonly previewDocument: Document;
  readonly previewOwnership: CreativeOwnedPairV1;
  /** Fresh committed IDs for first Keep; existing owned IDs thereafter. */
  readonly derivation: CreativeCorrectionDocumentInputV1;
  readonly region: CreativeRegionProofHandleV1;
  readonly preservationProof: CreativePreservationProofHandleV1;
  readonly actionDigest: string;
  readonly signal?: AbortSignal;
}

/** Local publication/command evidence must never be persisted as authority. */
export type CreativeCorrectionKeepResultV1 =
  | Readonly<{ code: 'committed'; publication: ExactAgentPublication; checkpoint: AgentMutationCheckpoint | null; recoveryRequired: boolean }>
  | Readonly<{ code: 'refused'; reason: CreativeRefusalCodeV1 }>
  | Readonly<{ code: 'uncertain'; resources: CreativeCorrectionResourceOwnerV1 | null }>;

const KEEP_LABEL = 'Keep Creative Correction';
function sameData(left: unknown, right: unknown): boolean {
  try { return JSON.stringify(left) === JSON.stringify(right); } catch { return false; }
}

/**
 * One CC-A regional Keep; first call owns one mask/copy, later calls change only
 * the same owned effect through CC4. There is never a CR7 stage invocation,
 * history splice, provider request, or asynchronous preparation inside build.
 */
export async function executeCreativeCorrectionKeepV1(
  input: CreativeCorrectionKeepInputV1,
  ports: CreativeCorrectionKeepPortsV1,
): Promise<CreativeCorrectionKeepResultV1> {
  const refuse = (reason: CreativeRefusalCodeV1): CreativeCorrectionKeepResultV1 => Object.freeze({ code: 'refused', reason });
  if (!/^[a-f0-9]{64}$/.test(input.actionDigest)) return refuse('invalid-input');
  // Pin the caller's top-level envelope; nested inert model data is witnessed
  // below and checked again after every re-entrant resource callback.
  input = Object.freeze({ ...input });
  const expected = input.derivation.currentDocument;
  const candidate = input.candidate;
  const pair = input.derivation.ownership;
  const resources: { owner: CreativeCorrectionResourceOwnerV1 | null } = { owner: null };
  let publicationStarted = false;
  const initialHistory = useEditorStore.getState().history;
  const notify = (recovery: CreativeCorrectionRecoveryV1) => {
    try { ports.onRecovery(Object.freeze(recovery)); } catch { /* Reporting is never execution authority. */ }
  };
  const current = (): boolean => {
    try {
      return ports.admissionIsCurrent() && ports.host.sourceHeadIsCurrent(input.head)
        && input.signal?.aborted !== true && useEditorStore.getState().document === expected
        && useEditorStore.getState().history === initialHistory;
    } catch { return false; }
  };
  if (!current()) return refuse(input.signal?.aborted ? 'cancelled' : 'stale-document');
  try {
    return await (ports.gate ?? automationExecutionGate).runExclusive(async () => {
      if (!current()) return refuse(input.signal?.aborted ? 'cancelled' : 'stale-document');
      const admissionData = () => JSON.stringify({ candidate, derivation: input.derivation,
        previewDocument: input.previewDocument, previewOwnership: input.previewOwnership });
      const admissionEvidence = admissionData();
      const accepted = ports.regions.resolveRegion(input.region);
      const proof = ports.preservation.resolvePreservationProof(input.preservationProof);
      if (!accepted || !candidate.region || !ports.regions.regionIsCurrent(input.region, accepted.binding)
        || !sameData(accepted.binding, candidate.region) || !sameData(accepted.binding, input.derivation.region)) return refuse('stale-region');
      if (!proof || !ports.preservation.preservationProofIsCurrent(input.preservationProof, proof)
        || !sameData(proof.candidate, candidate.identity) || proof.recipeDigest !== candidate.recipeDigest
        || proof.maskDigest !== accepted.binding.maskDigest || proof.regionAcceptanceId !== accepted.binding.acceptanceId
        || proof.referenceCandidateId !== candidate.identity.referenceCandidateId
        || proof.parentCandidateId !== candidate.identity.parentCandidateId) return refuse('preservation-unverifiable');
      if (candidate.intent.kind !== 'correction' || !sameData(candidate.intent, input.derivation.intent)
        || candidate.identity.source.documentId !== expected.id || candidate.identity.source.revision !== expected.revision
        || candidate.ownership.baseLayerId !== pair.baseLayerId || candidate.ownership.baseEffectId !== pair.baseEffectId
        || candidate.ownership.correctionLayerId !== input.previewOwnership.correctionLayerId
        || candidate.ownership.correctionEffectId !== input.previewOwnership.correctionEffectId) return refuse('stale-candidate');
      if (!ports.host.displayedCandidateIsCurrent(input.frame, input.head, candidate.identity.candidateId, candidate.identity.sequence)
        || !ports.host.displayedCandidateMatchesDocument(input.frame, input.previewDocument)) return refuse('preview-mismatch');
      const built = ports.buildCorrectionDocument(input.derivation);
      if (!built.ok) return refuse(built.code);
      if (!ports.commitMatchesPreview(input.previewDocument, built.document, input.previewOwnership, pair)) return refuse('preview-mismatch');
      const committedEvidence = JSON.stringify(built.document);
      const proofEvidence = JSON.stringify(proof);
      const regionEvidence = structuredClone(accepted.binding);
      const finalAdmissionIsCurrent = (): boolean => {
        try {
          const liveProof = ports.preservation.resolvePreservationProof(input.preservationProof);
          return ports.admissionIsCurrent() && (!resources.owner || resources.owner.verifyInstalled())
            && ports.regions.regionIsCurrent(input.region, regionEvidence)
            && liveProof !== null && ports.preservation.preservationProofIsCurrent(input.preservationProof, liveProof)
            && JSON.stringify(liveProof) === proofEvidence
            // The displayed slot has been released. Its consumed one-use witness
            // is retained by this invocation; verify that its exact model and the
            // CC4-derived commit have not changed during resource preparation.
            && ports.commitMatchesPreview(input.previewDocument, built.document, input.previewOwnership, pair)
            && ports.host.sourceHeadIsCurrent(input.head) && input.signal?.aborted !== true
            && useEditorStore.getState().document === expected && useEditorStore.getState().history === initialHistory
            && admissionData() === admissionEvidence && JSON.stringify(built.document) === committedEvidence;
        } catch { return false; }
      };
      const first = expected.layers.length === 1;
      if (!first && (input.previewOwnership.correctionLayerId !== pair.correctionLayerId
        || input.previewOwnership.correctionEffectId !== pair.correctionEffectId)) return refuse('ownership-changed');
      if (first && (input.previewOwnership.correctionLayerId === pair.correctionLayerId
        || input.previewOwnership.correctionEffectId === pair.correctionEffectId)) return refuse('ownership-changed');
      const retainedBytes = first ? accepted.approvedAlpha8.byteLength : 0;
      const historyBefore = useEditorStore.getState().history;
      if (!admitDocumentByteGrowth({ beforeDocument: expected, afterDocument: built.document,
        historyBytes: historyBefore.estimatedMemoryBytes + retainedBytes }).admitted) return refuse('capacity-refused');
      if (first) {
        const layer = findLayerById(built.document.layers, pair.correctionLayerId);
        if (!layer || built.sourceLayerId !== pair.baseLayerId || built.correctionLayerId !== pair.correctionLayerId) return refuse('ownership-changed');
        resources.owner = createCreativeCorrectionResourceOwnerV1({ sourceLayerId: pair.baseLayerId, correctionLayer: layer,
          region: accepted }, ports.resources);
        if (!resources.owner) return refuse('atomic-commit-unavailable');
      }
      if (!current()) { resources.owner?.disposeRetainedData(); return refuse('stale-document'); }
      const release = ports.host.releaseForKeep(input.frame, input.head, candidate.identity.candidateId, candidate.identity.sequence);
      if (!release || !ports.host.consumeKeepRelease(release, input.head, candidate.identity.candidateId, candidate.identity.sequence)) {
        resources.owner?.disposeRetainedData(); return refuse('preview-mismatch');
      }
      // No await between frame release, resource installation and the exact
      // while-exclusive publication body. Re-entrant bridge calls still recheck.
      if (!current()) { resources.owner?.disposeRetainedData(); return refuse('stale-document'); }
      if (resources.owner && !resources.owner.prepare()) {
        if (resources.owner.isBlocked()) return Object.freeze({ code: 'uncertain' as const, resources: resources.owner });
        resources.owner.disposeRetainedData(); return refuse('atomic-commit-unavailable');
      }
      const published: { value: ExactAgentPublication | null; checkpoint: AgentMutationCheckpoint | null } = { value: null, checkpoint: null };
      publicationStarted = true;
      const exact = await executeExactAgentDocumentCommand({
        expectedDocument: expected,
        label: KEEP_LABEL,
        executionAuthority: AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE,
        signal: input.signal,
        assertActive: finalAdmissionIsCurrent,
        build: () => ({ ok: true, after: built.document, receipt: { candidateId: candidate.identity.candidateId,
          revisionBefore: expected.revision, revisionAfter: expected.revision + 1, maskDigest: accepted.binding.maskDigest } }),
        ...(resources.owner ? { resourceRedo: resources.owner.redo, resourceUndo: resources.owner.undo,
          resourceMemoryBytes: resources.owner.retainedMemoryBytes, resourceDisposeRetainedData: resources.owner.disposeRetainedData } : {}),
        onExactPublication: publication => {
          published.value = publication;
          const expectedCommand = commandPublishedForDocument(publication.published);
          if (expectedCommand) {
            const checkpoint = captureAgentMutationCheckpoint({ beforeDocument: expected, afterDocument: publication.published,
              beforeHistory: publication.historyBefore, state: { document: publication.published, history: publication.historyAfter },
              expectedCommand, actionDigest: input.actionDigest });
            if (checkpoint.ok) published.checkpoint = checkpoint.checkpoint;
          }
          ports.onPublication?.(publication);
        },
      });
      if (exact.code === 'committed' && published.value) {
        const resourceProofLost = resources.owner !== null && !resources.owner.verifyInstalled();
        const recoveryRequired = published.checkpoint === null || resourceProofLost;
        if (recoveryRequired) notify({ phase: 'publication', reason: resourceProofLost ? 'resource-unavailable' : 'checkpoint-unavailable', resourceState: resourceProofLost ? 'unknown' : 'installed' });
        return Object.freeze({ code: 'committed' as const, publication: published.value, checkpoint: published.checkpoint, recoveryRequired });
      }
      if (exact.code === 'commit-state-uncertain' || published.value !== null) {
        notify({ phase: 'publication', reason: 'publication-uncertain', resourceState: 'unknown' });
        return Object.freeze({ code: 'uncertain' as const, resources: resources.owner });
      }
      if (resources.owner && !resources.owner.rollbackUnpublished()) return Object.freeze({ code: 'uncertain' as const, resources: resources.owner });
      resources.owner?.disposeRetainedData();
      return refuse(exact.code === 'cancelled' ? 'cancelled' : 'atomic-commit-unavailable');
    }, { signal: input.signal });
  } catch {
    // Any unexpected failure after allocation is retained until proven cleanup.
    // Publication can be synchronous even though the outer gate is asynchronous.
    if (publicationStarted && (useEditorStore.getState().document !== expected || useEditorStore.getState().history !== initialHistory)) {
      notify({ phase: 'publication', reason: 'publication-uncertain', resourceState: 'unknown' });
      return Object.freeze({ code: 'uncertain', resources: resources.owner });
    }
    if (resources.owner && !resources.owner.rollbackUnpublished()) return Object.freeze({ code: 'uncertain', resources: resources.owner });
    resources.owner?.disposeRetainedData();
    return refuse(input.signal?.aborted ? 'cancelled' : 'atomic-commit-unavailable');
  }
}
