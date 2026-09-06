import type { Document } from '@/model/Document';
import { commandPublishedForDocument, useEditorStore } from '@/state/editorStore';
import { admitDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { executeExactAgentDocumentCommand, type ExactAgentPublication } from '@/lib/automation/agent/execution/agentExactStoreCommand';
import { captureAgentMutationCheckpoint, type AgentMutationCheckpoint } from '@/lib/automation/agent/run/agentMutationCheckpoint';
import { AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE, automationExecutionGate, type AutomationExecutionGate } from '@/lib/automation/recipe/executionGate';
import { buildCreativeInitialDocumentV1 } from './candidateInitialDocumentV1';
import { buildCreativeTypedCandidateDocumentV1 } from './candidateDerivationDirectionsV1';
import type { CreativeCandidateHostPortV1, CreativeCandidateRecordV1, CreativeDisplayedCandidateHandleV1,
  CreativeInitialDocumentInputV1, CreativeRefusalCodeV1, CreativeSourceHeadHandleV1,
  CreativeTypedCandidateDocumentInputV1, CreativeWholePhotoExactEvidenceV1 } from './creativeSessionTypes';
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
export type CreativeCandidateKeepInputV1 = CreativeCandidateKeepCommonV1 & (
  | Readonly<{ kind: 'initial'; derivation: CreativeInitialDocumentInputV1; evidence: CreativeWholePhotoExactEvidenceV1 }>
  | Readonly<{ kind: 'whole-photo'; derivation: CreativeTypedCandidateDocumentInputV1; evidence: CreativeWholePhotoExactEvidenceV1 }>
);
export interface CreativeCandidateKeepPortsV1 {
  readonly host: CreativeCandidateHostPortV1;
  /** Exact alpha, supported source shape, renderer generation and allocation admission. */
  readonly admissionIsCurrent: () => boolean;
  readonly onRecovery: (recovery: CreativeCorrectionRecoveryV1) => void;
  readonly onPublication?: (publication: ExactAgentPublication) => void;
  readonly gate?: Pick<AutomationExecutionGate, 'runExclusive'>;
}

const LABEL = 'Keep Creative Treatment';
function equal(left: unknown, right: unknown): boolean { return JSON.stringify(left) === JSON.stringify(right); }

/** A whole-photo Keep uses the existing model command: no raster is copied or baked. */
export async function executeCreativeCandidateKeepV1(
  supplied: CreativeCandidateKeepInputV1,
  ports: CreativeCandidateKeepPortsV1,
): Promise<CreativeCorrectionKeepResultV1> {
  const input = Object.freeze({ ...supplied });
  const refused = (reason: CreativeRefusalCodeV1): CreativeCorrectionKeepResultV1 => Object.freeze({ code: 'refused', reason });
  if (!/^[a-f0-9]{64}$/.test(input.actionDigest)) return refused('invalid-input');
  const expected = input.derivation.sourceDocument;
  const initialHistory = useEditorStore.getState().history;
  let attempted = false;
  const notify = (reason: CreativeCorrectionRecoveryV1['reason']) => {
    try { ports.onRecovery({ phase: 'publication', reason, resourceState: 'installed' }); } catch { /* Reporting has no mutation authority. */ }
  };
  const current = (): boolean => {
    try { return !input.signal?.aborted && useEditorStore.getState().document === expected
      && useEditorStore.getState().history === initialHistory && ports.host.sourceHeadIsCurrent(input.head) && ports.admissionIsCurrent(); }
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
      if (input.kind !== candidate.intent.kind || candidate.region !== null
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
        : buildCreativeTypedCandidateDocumentV1(input.derivation);
      if (!built.ok) return refused(built.code);
      if (!equal(built.document, input.previewDocument)) return refused('preview-mismatch');
      if (candidate.ownership.baseLayerId !== built.sourceLayerId || !built.affectedEffectNodeIds.includes(candidate.ownership.baseEffectId)) return refused('ownership-changed');
      const slots = built.document.layers[0]!.effects.map(effect => ({ layerId: built.sourceLayerId, effectId: effect.id,
        role: effect.type === 'color-temperature' ? 'whole-photo-temperature' : effect.type === 'exposure' ? 'whole-photo-exposure'
          : effect.type === 'brightness-contrast' ? 'whole-photo-contrast' : 'whole-photo-clarity' }));
      if (input.kind === 'whole-photo' && (candidate.ownership.operation !== 'whole-photo-catalog'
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
        executionAuthority: AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE, assertActive: active,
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
