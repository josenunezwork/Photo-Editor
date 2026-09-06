import type { Document } from '@/model/Document';
import { findLayerById } from '@/model/Layer';
import { commandPublishedForDocument, useEditorStore } from '@/state/editorStore';
import { admitDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { executeExactAgentDocumentCommand, type ExactAgentPublication } from '@/lib/automation/agent/execution/agentExactStoreCommand';
import { captureAgentMutationCheckpoint, type AgentMutationCheckpoint } from '@/lib/automation/agent/run/agentMutationCheckpoint';
import { AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE, automationExecutionGate, type AutomationExecutionGate } from '@/lib/automation/recipe/executionGate';
import { buildCreativeInitialDocumentV1 } from './candidateInitialDocumentV1';
import { buildCreativeCorrectionDocumentV1 } from './candidateCorrectionDocumentV1';
import { buildCreativeInstrumentDocumentV1, creativeInstrumentCommitMatchesPreviewV1 } from './instrumentDerivationV1';
import { createCreativeCorrectionResourceOwnerV1, type CreativeCorrectionResourceOwnerV1, type CreativeCorrectionResourcePortsV1 } from './creativeCorrectionResources';
import { buildCreativeWholePhotoContinuationDocumentV1 } from './candidateDerivationWholePhotoContinuationV1';
import { buildCreativeTypedCandidateDocumentV1 } from './candidateDerivationDirectionsV1';
import type { CreativeCandidateHostPortV1, CreativeCandidateRecordV1, CreativeDisplayedCandidateHandleV1,
  CreativeInitialDocumentInputV1, CreativeRefusalCodeV1, CreativeSourceHeadHandleV1,
  CreativeTypedCandidateDocumentInputV1, CreativeWholePhotoContinuationDocumentInputV1, CreativeWholePhotoExactEvidenceV1, CreativeCorrectionDocumentInputV1,
  CreativeInstrumentDocumentInputV1, CreativeOwnedPairV1, CreativeLightBalanceOwnedEffectsV1, CreativeRegionProofHandleV1,
  CreativeRegionResolverPortV1, CreativeTwoRegionCompositionHandleV1, CreativeTwoRegionCompositionPortV1,
  CreativeProvisionalInstrumentParentHandleV1, CreativeProvisionalInstrumentParentPortV1 } from './creativeSessionTypes';
import type { CreativeCorrectionKeepResultV1 } from './creativeCorrectionKeepExecution';
import type { CreativeCorrectionRecoveryV1 } from './creativeCorrectionResources';

interface CreativeCandidateKeepCommonV1 {
  readonly head: CreativeSourceHeadHandleV1;
  readonly frame: CreativeDisplayedCandidateHandleV1;
  readonly candidate: CreativeCandidateRecordV1;
  readonly previewDocument: Document;
  readonly actionDigest: string;
  readonly signal?: AbortSignal;
}
/** Closed CC4 derivations only; a displayed Document is evidence, never an edit payload. */
type WholePhotoKeepInput = CreativeCandidateKeepCommonV1 & (
  | Readonly<{ kind: 'initial'; derivation: CreativeInitialDocumentInputV1; evidence: CreativeWholePhotoExactEvidenceV1 }>
  | Readonly<{ kind: 'whole-photo'; derivation: CreativeTypedCandidateDocumentInputV1; evidence: CreativeWholePhotoExactEvidenceV1 }>
  | Readonly<{ kind: 'whole-photo-continuation'; derivation: CreativeWholePhotoContinuationDocumentInputV1; evidence: CreativeWholePhotoExactEvidenceV1 }>
);
type InstrumentKeepInput = CreativeCandidateKeepCommonV1 & Readonly<{
  previewOwnership: CreativeOwnedPairV1;
  previewExposure: CreativeLightBalanceOwnedEffectsV1;
  previewInheritedEffectIds?: readonly string[];
  region: CreativeRegionProofHandleV1;
  compositionProof: CreativeTwoRegionCompositionHandleV1;
}> & (
  | Readonly<{ kind: 'light-balance'; derivation: CreativeInstrumentDocumentInputV1 }>
  | Readonly<{ kind: 'instrument-correction'; derivation: CreativeCorrectionDocumentInputV1 }>
  | Readonly<{ kind: 'provisional-instrument-correction'; derivation: CreativeCorrectionDocumentInputV1; provisionalParent: CreativeProvisionalInstrumentParentHandleV1 }>
);
export type CreativeCandidateKeepInputV1 = WholePhotoKeepInput | InstrumentKeepInput;
export interface CreativeCandidateKeepPortsV1 {
  readonly host: CreativeCandidateHostPortV1;
  /** Exact alpha, supported source shape, renderer generation and allocation admission. */
  readonly admissionIsCurrent: () => boolean;
  readonly onRecovery: (recovery: CreativeCorrectionRecoveryV1) => void;
  readonly onPublication?: (publication: ExactAgentPublication) => void;
  readonly regional?: Readonly<{ regions: CreativeRegionResolverPortV1;
    composition: Pick<CreativeTwoRegionCompositionPortV1, 'resolveCompositionProof' | 'compositionProofIsCurrent'>;
    resources: CreativeCorrectionResourcePortsV1;
    provisionalParents?: CreativeProvisionalInstrumentParentPortV1 }>;
  readonly gate?: Pick<AutomationExecutionGate, 'runExclusive'>;
}

const LABEL = 'Keep Creative Treatment';
function equal(left: unknown, right: unknown): boolean { return JSON.stringify(left) === JSON.stringify(right); }

/** Dispatch only closed local derivations; never publish a supplied preview directly. */
export function executeCreativeCandidateKeepV1(input: CreativeCandidateKeepInputV1, ports: CreativeCandidateKeepPortsV1): Promise<CreativeCorrectionKeepResultV1> {
  return input.kind === 'initial' || input.kind === 'whole-photo' || input.kind === 'whole-photo-continuation'
    ? executeCreativeWholePhotoKeepV1(input, ports) : executeCreativeInstrumentKeepV1(input, ports);
}

/** A whole-photo Keep uses the existing model command: no raster is copied or baked. */
async function executeCreativeWholePhotoKeepV1(
  supplied: WholePhotoKeepInput,
  ports: CreativeCandidateKeepPortsV1,
): Promise<CreativeCorrectionKeepResultV1> {
  const input = Object.freeze({ ...supplied });
  const refused = (reason: CreativeRefusalCodeV1): CreativeCorrectionKeepResultV1 => Object.freeze({ code: 'refused', reason });
  if (!/^[a-f0-9]{64}$/.test(input.actionDigest)) return refused('invalid-input');
  const expected = input.kind === 'whole-photo-continuation' ? input.derivation.currentDocument : input.derivation.sourceDocument;
  const initialHistory = useEditorStore.getState().history;
  let attempted = false;
  const notify = (reason: CreativeCorrectionRecoveryV1['reason']) => {
    try { ports.onRecovery({ phase: 'publication', reason, resourceState: 'installed' }); } catch { /* Reporting has no mutation authority. */ }
  };
  const current = (): boolean => {
    try { return ports.admissionIsCurrent() && ports.host.sourceHeadIsCurrent(input.head) && !input.signal?.aborted
      && useEditorStore.getState().document === expected && useEditorStore.getState().history === initialHistory; }
    catch { return false; }
  };
  if (!current()) return refused(input.signal?.aborted ? 'cancelled' : 'stale-document');
  try {
    return await (ports.gate ?? automationExecutionGate).runExclusive(async () => {
      if (!current()) return refused(input.signal?.aborted ? 'cancelled' : 'stale-document');
      const evidenceData = () => JSON.stringify({ candidate: input.candidate, derivation: input.derivation,
        preview: input.previewDocument, evidence: input.evidence });
      const evidence = evidenceData();
      const { candidate } = input;
      if ((input.kind === 'initial' ? candidate.intent.kind !== 'initial' : candidate.intent.kind !== 'whole-photo') || candidate.region !== null
        || candidate.ownership.correctionLayerId !== null || candidate.ownership.correctionEffectId !== null
        || candidate.ownership.regionAcceptanceId !== null
        || candidate.identity.source.documentId !== expected.id || candidate.identity.source.revision !== expected.revision
        || !equal(input.evidence.candidate, candidate.identity) || input.evidence.recipeDigest !== candidate.recipeDigest
        || !equal(input.evidence.source, candidate.identity.source) || input.evidence.kind !== 'whole-photo-exact') return refused('stale-candidate');
      if (input.kind === 'initial' ? !equal(candidate.intent, input.derivation.intent)
        : candidate.intent.kind !== 'whole-photo' || !equal(candidate.intent.treatment, input.derivation.treatment)) return refused('unsupported-intent');
      if (!ports.host.displayedCandidateIsCurrent(input.frame, input.head, candidate.identity.candidateId, candidate.identity.sequence)
        || !ports.host.displayedCandidateMatchesDocument(input.frame, input.previewDocument)) return refused('preview-mismatch');
      const built = input.kind === 'initial' ? buildCreativeInitialDocumentV1(input.derivation)
        : input.kind === 'whole-photo-continuation' ? buildCreativeWholePhotoContinuationDocumentV1(input.derivation)
          : buildCreativeTypedCandidateDocumentV1(input.derivation);
      if (!built.ok) return refused(built.code);
      if (!equal(built.document, input.previewDocument)) return refused('preview-mismatch');
      if (candidate.ownership.baseLayerId !== built.sourceLayerId || !built.affectedEffectNodeIds.includes(candidate.ownership.baseEffectId)) return refused('ownership-changed');
      const slots = built.document.layers[0]!.effects.map(effect => ({ layerId: built.sourceLayerId, effectId: effect.id,
        role: effect.type === 'color-temperature' ? 'whole-photo-temperature' : effect.type === 'exposure' ? 'whole-photo-exposure'
          : effect.type === 'brightness-contrast' ? 'whole-photo-contrast' : 'whole-photo-clarity' }));
      if (input.kind !== 'initial' && (candidate.ownership.operation !== 'whole-photo-catalog'
        || !equal(candidate.ownership.ownedEffects, slots))) return refused('ownership-changed');
      if (candidate.ownership.ownedEffects && !equal(candidate.ownership.ownedEffects, slots)) return refused('ownership-changed');
      if (!admitDocumentByteGrowth({ beforeDocument: expected, afterDocument: built.document,
        historyBytes: initialHistory.estimatedMemoryBytes }).admitted) return refused('capacity-refused');
      const afterEvidence = JSON.stringify(built.document);
      const active = () => current() && evidenceData() === evidence && JSON.stringify(built.document) === afterEvidence;
      const release = ports.host.releaseForKeep(input.frame, input.head, candidate.identity.candidateId, candidate.identity.sequence);
      if (!release || !ports.host.consumeKeepRelease(release, input.head, candidate.identity.candidateId, candidate.identity.sequence)) return refused('preview-mismatch');
      const published: { value: ExactAgentPublication | null; checkpoint: AgentMutationCheckpoint | null } = { value: null, checkpoint: null };
      attempted = true;
      const result = await executeExactAgentDocumentCommand({ expectedDocument: expected, label: LABEL,
        executionAuthority: AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE, signal: input.signal, assertActive: active,
        build: () => ({ ok: true, after: built.document, receipt: { candidateId: candidate.identity.candidateId,
          revisionBefore: expected.revision, revisionAfter: expected.revision + 1 } }),
        onExactPublication: publication => {
          published.value = publication;
          const command = commandPublishedForDocument(publication.published);
          if (command) {
            const checkpoint = captureAgentMutationCheckpoint({ beforeDocument: expected, afterDocument: publication.published,
              beforeHistory: publication.historyBefore, state: { document: publication.published, history: publication.historyAfter },
              expectedCommand: command, actionDigest: input.actionDigest });
            if (checkpoint.ok) published.checkpoint = checkpoint.checkpoint;
          }
          ports.onPublication?.(publication);
        },
      });
      if (result.code === 'committed' && published.value) {
        if (!published.checkpoint) notify('checkpoint-unavailable');
        return Object.freeze({ code: 'committed', publication: published.value, checkpoint: published.checkpoint, recoveryRequired: !published.checkpoint });
      }
      if (result.code === 'commit-state-uncertain' || published.value) {
        notify('publication-uncertain'); return Object.freeze({ code: 'uncertain', resources: null });
      }
      return refused(input.signal?.aborted ? 'cancelled' : 'atomic-commit-unavailable');
    }, { signal: input.signal });
  } catch {
    if (attempted && (useEditorStore.getState().document !== expected || useEditorStore.getState().history !== initialHistory)) {
      notify('publication-uncertain'); return Object.freeze({ code: 'uncertain', resources: null });
    }
    return refused(input.signal?.aborted ? 'cancelled' : 'atomic-commit-unavailable');
  }
}

/** Both branches require a two-region composition proof, including later warmth changes. */
async function executeCreativeInstrumentKeepV1(
  supplied: InstrumentKeepInput,
  ports: CreativeCandidateKeepPortsV1,
): Promise<CreativeCorrectionKeepResultV1> {
  const input = Object.freeze({ ...supplied });
  const refused = (reason: CreativeRefusalCodeV1): CreativeCorrectionKeepResultV1 => Object.freeze({ code: 'refused', reason });
  const regional = ports.regional;
  if (!regional || !/^[a-f0-9]{64}$/.test(input.actionDigest)) return refused('invalid-input');
  const expected = input.derivation.currentDocument;
  const history = useEditorStore.getState().history;
  const owner: { value: CreativeCorrectionResourceOwnerV1 | null } = { value: null };
  let attempted = false;
  const sourceCurrent = () => ports.host.sourceHeadIsCurrent(input.head) && !input.signal?.aborted
    && useEditorStore.getState().document === expected && useEditorStore.getState().history === history;
  const current = () => ports.admissionIsCurrent() && sourceCurrent();
  const notify = (reason: CreativeCorrectionRecoveryV1['reason']) => {
    try { ports.onRecovery({ phase: 'publication', reason, resourceState: 'unknown' }); } catch { /* Reporting never grants authority. */ }
  };
  try {
    if (!current()) return refused(input.signal?.aborted ? 'cancelled' : 'stale-document');
    return await (ports.gate ?? automationExecutionGate).runExclusive(async () => {
      if (!current()) return refused(input.signal?.aborted ? 'cancelled' : 'stale-document');
      const evidenceData = () => JSON.stringify({ candidate: input.candidate, derivation: input.derivation,
        preview: input.previewDocument, pair: input.previewOwnership, exposure: input.previewExposure, inherited: input.previewInheritedEffectIds });
      const evidence = evidenceData();
      const { candidate, derivation } = input;
      const pair = derivation.ownership;
      const parents = regional.provisionalParents;
      const parent = input.kind === 'provisional-instrument-correction'
        ? parents?.resolveProvisionalInstrumentParent(input.provisionalParent) : null;
      if (input.kind === 'provisional-instrument-correction' && (!parents || !parent
        || !parents.provisionalInstrumentParentIsCurrent(input.provisionalParent, parent, input.head)
        || !equal(parent, input.derivation.provisionalInstrument)
        || parent.parentCandidate.candidateId !== candidate.identity.parentCandidateId
        || parent.parentCandidate.referenceCandidateId !== candidate.identity.referenceCandidateId
        || parent.parentCandidate.sessionId !== candidate.identity.sessionId
        || parent.parentCandidate.sequence >= candidate.identity.sequence || parent.parentCandidate.intentRevision >= candidate.identity.intentRevision
        || !equal(parent.parentCandidate.source, candidate.identity.source))) return refused('stale-candidate');
      const parentEvidence = JSON.stringify(parent);
      const parentCurrent = () => {
        if (input.kind !== 'provisional-instrument-correction') return true;
        const resolved = parents?.resolveProvisionalInstrumentParent(input.provisionalParent);
        return !!parents && !!resolved && parents.provisionalInstrumentParentIsCurrent(input.provisionalParent, resolved, input.head)
          && JSON.stringify(resolved) === parentEvidence;
      };
      const accepted = regional.regions.resolveRegion(input.region);
      const proof = regional.composition.resolveCompositionProof(input.compositionProof);
      if (!accepted || !candidate.region || !regional.regions.regionIsCurrent(input.region, accepted.binding)
        || !equal(candidate.region, accepted.binding) || !equal(derivation.region, accepted.binding)) return refused('stale-region');
      if (!proof || !regional.composition.compositionProofIsCurrent(input.compositionProof, proof)
        || !equal(proof.candidate, candidate.identity) || proof.recipeDigest !== candidate.recipeDigest
        || proof.maskDigest !== accepted.binding.maskDigest || proof.regionAcceptanceId !== accepted.binding.acceptanceId
        || proof.referenceCandidateId !== candidate.identity.referenceCandidateId
        || proof.parentCandidateId !== candidate.identity.parentCandidateId) return refused('preservation-unverifiable');
      if (candidate.identity.source.documentId !== expected.id || candidate.identity.source.revision !== expected.revision
        || candidate.ownership.operation !== 'light-balance' || !equal(candidate.intent, derivation.intent)
        || candidate.ownership.semanticEditId !== derivation.intent.semanticEditId
        || candidate.ownership.referenceCandidateId !== derivation.intent.referenceCandidateId
        || candidate.ownership.regionAcceptanceId !== accepted.binding.acceptanceId
        || candidate.ownership.baseLayerId !== pair.baseLayerId || candidate.ownership.baseEffectId !== pair.baseEffectId
        || candidate.ownership.correctionLayerId !== input.previewOwnership.correctionLayerId
        || candidate.ownership.correctionEffectId !== input.previewOwnership.correctionEffectId) return refused('ownership-changed');
      if (input.kind === 'light-balance' ? candidate.intent.kind !== 'light-balance'
        || candidate.regionalTemperaturePermille !== input.derivation.temperaturePermille
        : candidate.intent.kind !== 'correction' || (input.kind === 'instrument-correction'
          ? !input.derivation.retainedInstrument || expected.layers.length !== 2 || !!input.derivation.provisionalInstrument
          : !input.derivation.provisionalInstrument || (expected.layers.length !== 1 && expected.layers.length !== 2) || !!input.derivation.retainedInstrument)) return refused('unsupported-intent');
      const exposure = input.kind === 'light-balance' ? input.derivation
        : input.kind === 'instrument-correction' ? input.derivation.retainedInstrument!
          : input.derivation.provisionalInstrumentOutputEffects ?? input.derivation.provisionalInstrument!;
      const slots = candidate.ownership.ownedEffects;
      if (!slots || slots.filter(slot => slot.role === 'inside-exposure').length !== 1
        || slots.filter(slot => slot.role === 'outside-exposure').length !== 1
        || !slots.some(slot => slot.role === 'inside-exposure' && slot.layerId === input.previewOwnership.correctionLayerId && slot.effectId === input.previewExposure.insideExposureEffectId)
        || !slots.some(slot => slot.role === 'outside-exposure' && slot.layerId === pair.baseLayerId && slot.effectId === input.previewExposure.outsideExposureEffectId)
        || new Set(slots.map(slot => slot.effectId)).size !== slots.length
        || slots.some(slot => !findLayerById(input.previewDocument.layers, slot.layerId)?.effects.some(effect => effect.id === slot.effectId))) return refused('ownership-changed');
      if (!ports.host.displayedCandidateIsCurrent(input.frame, input.head, candidate.identity.candidateId, candidate.identity.sequence)
        || !ports.host.displayedCandidateMatchesDocument(input.frame, input.previewDocument)) return refused('preview-mismatch');
      const built = input.kind === 'light-balance' ? buildCreativeInstrumentDocumentV1(input.derivation)
        : buildCreativeCorrectionDocumentV1(input.derivation);
      if (!built.ok) return refused(built.code);
      const matches = () => creativeInstrumentCommitMatchesPreviewV1(input.previewDocument, built.document,
        input.previewOwnership, pair, input.previewExposure, exposure, input.previewInheritedEffectIds, derivation.correctionInheritedEffectIds);
      if (!matches()) return refused('preview-mismatch');
      const first = expected.layers.length === 1;
      if (first ? input.previewOwnership.correctionLayerId === pair.correctionLayerId
        || input.previewOwnership.correctionEffectId === pair.correctionEffectId
        : !equal(input.previewOwnership, pair) || !equal(input.previewExposure, {
          insideExposureEffectId: exposure.insideExposureEffectId, outsideExposureEffectId: exposure.outsideExposureEffectId })) return refused('ownership-changed');
      // Base-layer owned slots retain their identities, even on the first pair Keep.
      if (input.previewExposure.outsideExposureEffectId !== exposure.outsideExposureEffectId) return refused('ownership-changed');
      if (!admitDocumentByteGrowth({ beforeDocument: expected, afterDocument: built.document,
        historyBytes: history.estimatedMemoryBytes + (first ? accepted.approvedAlpha8.byteLength : 0) }).admitted) return refused('capacity-refused');
      const afterEvidence = JSON.stringify(built.document);
      const proofEvidence = JSON.stringify(proof);
      const regionBinding = structuredClone(accepted.binding);
      const active = () => {
        const liveProof = regional.composition.resolveCompositionProof(input.compositionProof);
        return ports.admissionIsCurrent() && (!owner.value || owner.value.verifyInstalled())
          && regional.regions.regionIsCurrent(input.region, regionBinding) && liveProof !== null
          && regional.composition.compositionProofIsCurrent(input.compositionProof, liveProof)
          && JSON.stringify(liveProof) === proofEvidence && parentCurrent() && matches() && sourceCurrent()
          && evidenceData() === evidence && JSON.stringify(built.document) === afterEvidence;
      };
      if (first) {
        const layer = findLayerById(built.document.layers, pair.correctionLayerId);
        if (!layer || built.sourceLayerId !== pair.baseLayerId || built.correctionLayerId !== pair.correctionLayerId) return refused('ownership-changed');
        owner.value = createCreativeCorrectionResourceOwnerV1({ sourceLayerId: pair.baseLayerId, correctionLayer: layer, region: accepted }, regional.resources);
        if (!owner.value) return refused('atomic-commit-unavailable');
      }
      const release = ports.host.releaseForKeep(input.frame, input.head, candidate.identity.candidateId, candidate.identity.sequence);
      if (!release || !ports.host.consumeKeepRelease(release, input.head, candidate.identity.candidateId, candidate.identity.sequence)) {
        owner.value?.disposeRetainedData(); return refused('preview-mismatch');
      }
      if (owner.value && !owner.value.prepare()) {
        if (owner.value.isBlocked()) return Object.freeze({ code: 'uncertain', resources: owner.value });
        owner.value.disposeRetainedData(); return refused('atomic-commit-unavailable');
      }
      const published: { value: ExactAgentPublication | null; checkpoint: AgentMutationCheckpoint | null } = { value: null, checkpoint: null };
      attempted = true;
      const result = await executeExactAgentDocumentCommand({ expectedDocument: expected, label: LABEL,
        executionAuthority: AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE, signal: input.signal, assertActive: active,
        build: () => ({ ok: true, after: built.document, receipt: { candidateId: candidate.identity.candidateId,
          revisionBefore: expected.revision, revisionAfter: expected.revision + 1, maskDigest: accepted.binding.maskDigest } }),
        ...(owner.value ? { resourceRedo: owner.value.redo, resourceUndo: owner.value.undo,
          resourceMemoryBytes: owner.value.retainedMemoryBytes, resourceDisposeRetainedData: owner.value.disposeRetainedData } : {}),
        onExactPublication: publication => {
          published.value = publication;
          const command = commandPublishedForDocument(publication.published);
          if (command) {
            const checkpoint = captureAgentMutationCheckpoint({ beforeDocument: expected, afterDocument: publication.published,
              beforeHistory: publication.historyBefore, state: { document: publication.published, history: publication.historyAfter },
              expectedCommand: command, actionDigest: input.actionDigest });
            if (checkpoint.ok) published.checkpoint = checkpoint.checkpoint;
          }
          ports.onPublication?.(publication);
        },
      });
      if (result.code === 'committed' && published.value) {
        const resourceLost = owner.value !== null && !owner.value.verifyInstalled();
        const recoveryRequired = !published.checkpoint || resourceLost;
        if (recoveryRequired) notify(resourceLost ? 'resource-unavailable' : 'checkpoint-unavailable');
        return Object.freeze({ code: 'committed', publication: published.value, checkpoint: published.checkpoint, recoveryRequired });
      }
      if (result.code === 'commit-state-uncertain' || published.value) {
        notify('publication-uncertain'); return Object.freeze({ code: 'uncertain', resources: owner.value });
      }
      if (owner.value && !owner.value.rollbackUnpublished()) return Object.freeze({ code: 'uncertain', resources: owner.value });
      owner.value?.disposeRetainedData(); return refused(input.signal?.aborted ? 'cancelled' : 'atomic-commit-unavailable');
    }, { signal: input.signal });
  } catch {
    if (attempted && (useEditorStore.getState().document !== expected || useEditorStore.getState().history !== history)) {
      notify('publication-uncertain'); return Object.freeze({ code: 'uncertain', resources: owner.value });
    }
    if (owner.value && !owner.value.rollbackUnpublished()) return Object.freeze({ code: 'uncertain', resources: owner.value });
    owner.value?.disposeRetainedData(); return refused(input.signal?.aborted ? 'cancelled' : 'atomic-commit-unavailable');
  }
}
