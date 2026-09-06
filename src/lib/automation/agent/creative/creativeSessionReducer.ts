import {
  CREATIVE_MAX_CORRECTIONS_V1,
  CREATIVE_MAX_INTENT_CHARACTERS_V1,
  CREATIVE_SESSION_VERSION_V1,
  type CreativeCandidateRecordV1,
  type CreativeRegionBindingRefV1,
  type CreativeSessionEventV1,
  type CreativeSessionIdentityV1,
  type CreativeSessionStateV1,
  type CreativeSourceStampV1,
} from './creativeSessionTypes';
import {
  creativeCandidateIdentitiesMatchV1,
  creativeCounterIsValidV1,
  creativeIdentifierIsValidV1,
  creativeSourceStampsMatchV1,
  parseCreativeIntentV1,
  parseCreativeSourceStampV1,
} from './creativeSessionValidation';

/** sessionId must be fresh for every runtime session, including reload/restart. */
export function createCreativeSessionV1(identity: CreativeSessionIdentityV1, source: CreativeSourceStampV1): CreativeSessionStateV1 | null {
  const parsed = parseCreativeSourceStampV1(source);
  if (!parsed || !creativeIdentifierIsValidV1(identity.sessionId) || !creativeIdentifierIsValidV1(identity.assignmentId)
    || !creativeCounterIsValidV1(identity.generation) || identity.documentId !== parsed.documentId) return null;
  return Object.freeze({
    version: CREATIVE_SESSION_VERSION_V1, identity: Object.freeze({ ...identity }), durability: 'ephemeral', executionAuthority: 'none',
    phase: 'draft', source: parsed, intent: null, sequence: 0, correctionCount: 0, pending: null,
    referenceCandidateId: null, currentCandidate: null, region: null, ownership: null, committedOwnership: null, accepting: null, refusal: null,
  });
}

function updated(state: CreativeSessionStateV1, changes: Partial<CreativeSessionStateV1>): CreativeSessionStateV1 {
  return Object.freeze({ ...state, ...changes });
}
function frozenRegion(region: CreativeRegionBindingRefV1): CreativeRegionBindingRefV1 {
  return Object.freeze({ ...region, source: Object.freeze({ ...region.source }) });
}
function frozenCandidate(candidate: CreativeCandidateRecordV1): CreativeCandidateRecordV1 {
  return Object.freeze({ ...candidate,
    identity: Object.freeze({ ...candidate.identity, source: Object.freeze({ ...candidate.identity.source }) }),
    intent: Object.freeze({ ...candidate.intent }), ownership: Object.freeze({ ...candidate.ownership }),
    region: candidate.region ? frozenRegion(candidate.region) : null,
  });
}
function candidateAgrees(state: CreativeSessionStateV1, candidate: CreativeCandidateRecordV1): boolean {
  if (!state.pending || !creativeCandidateIdentitiesMatchV1(state.pending, candidate.identity)
    || !state.intent || JSON.stringify(parseCreativeIntentV1(candidate.intent)) !== JSON.stringify(state.intent.intent)) return false;
  const { ownership, region } = candidate;
  if (ownership.referenceCandidateId !== candidate.identity.referenceCandidateId || ownership.operation !== 'color-temperature'
    || ownership.status !== 'candidate' || !creativeIdentifierIsValidV1(candidate.recipeDigest)
    || !creativeIdentifierIsValidV1(ownership.semanticEditId) || !creativeIdentifierIsValidV1(ownership.baseLayerId)
    || !creativeIdentifierIsValidV1(ownership.baseEffectId) || !creativeIdentifierIsValidV1(ownership.nodeFingerprint)) return false;
  if (candidate.intent.kind === 'initial') return region === null && ownership.regionAcceptanceId === null
    && ownership.correctionLayerId === null && ownership.correctionEffectId === null;
  return region !== null && state.region !== null && region.acceptanceId === state.region.acceptanceId
    && region.maskDigest === state.region.maskDigest && ownership.regionAcceptanceId === region.acceptanceId
    && ownership.semanticEditId === state.ownership?.semanticEditId && ownership.baseLayerId === state.ownership.baseLayerId
    && ownership.baseEffectId === state.ownership.baseEffectId && creativeIdentifierIsValidV1(ownership.correctionLayerId)
    && creativeIdentifierIsValidV1(ownership.correctionEffectId)
    && (state.ownership.correctionLayerId === null || state.ownership.correctionLayerId === ownership.correctionLayerId)
    && (state.ownership.correctionEffectId === null || state.ownership.correctionEffectId === ownership.correctionEffectId);
}

/** Pure coordination only. A transition into accepting never grants permission. */
export function reduceCreativeSessionV1(state: CreativeSessionStateV1, event: CreativeSessionEventV1): CreativeSessionStateV1 {
  switch (event.type) {
    case 'stop':
      return state.phase === 'stopped' || state.phase === 'recovery-required' ? state
        : updated(state, { phase: 'stopped', sequence: state.sequence + 1, pending: null, refusal: 'cancelled' });
    case 'source-changed': {
      const source = parseCreativeSourceStampV1(event.source);
      if (!source || creativeSourceStampsMatchV1(state.source, source)) return state;
      return updated(state, { source, phase: state.phase === 'recovery-required' ? 'recovery-required' : state.phase === 'stopped' ? 'stopped' : 'stale',
        sequence: state.sequence + 1, pending: null, refusal: 'stale-document' });
    }
    case 'request': {
      if (['accepting', 'stale', 'stopped', 'recovery-required'].includes(state.phase) || state.accepting) return state;
      const { candidate, intent } = event;
      const parsed = parseCreativeIntentV1(intent.intent);
      if (!parsed || intent.userText.length > CREATIVE_MAX_INTENT_CHARACTERS_V1
        || !creativeCounterIsValidV1(intent.revision) || intent.revision !== (state.intent?.revision ?? 0) + 1
        || intent.previousRevision !== (state.intent?.revision ?? null)
        || candidate.sessionId !== state.identity.sessionId || !creativeIdentifierIsValidV1(candidate.candidateId)
        || !creativeIdentifierIsValidV1(candidate.referenceCandidateId) || candidate.candidateId === state.currentCandidate?.identity.candidateId
        || candidate.intentRevision !== intent.revision || candidate.sequence !== state.sequence + 1
        || !creativeSourceStampsMatchV1(candidate.source, state.source)) return state;
      if (parsed.kind === 'initial') {
        if (state.referenceCandidateId !== null || candidate.parentCandidateId !== null || candidate.referenceCandidateId !== candidate.candidateId) return state;
      } else {
        if (!state.currentCandidate || !state.region || !state.ownership || state.correctionCount >= CREATIVE_MAX_CORRECTIONS_V1
          || candidate.parentCandidateId !== state.currentCandidate.identity.candidateId || parsed.parentCandidateId !== candidate.parentCandidateId
          || candidate.referenceCandidateId !== state.referenceCandidateId || parsed.referenceCandidateId !== state.referenceCandidateId
          || parsed.regionAcceptanceId !== state.region.acceptanceId || parsed.semanticEditId !== state.ownership.semanticEditId) return state;
      }
      return updated(state, { phase: 'computing', sequence: candidate.sequence, pending: Object.freeze({ ...candidate, source: Object.freeze({ ...candidate.source }) }),
        intent: Object.freeze({ ...intent, intent: parsed }), refusal: null });
    }
    case 'candidate-ready': {
      if (state.phase !== 'computing' || !candidateAgrees(state, event.candidate)) return state;
      const candidate = frozenCandidate(event.candidate);
      return updated(state, { phase: 'preview-ready', pending: null, currentCandidate: candidate,
        referenceCandidateId: state.referenceCandidateId ?? event.candidate.identity.referenceCandidateId,
        ownership: candidate.ownership, refusal: null,
        correctionCount: state.correctionCount + (event.candidate.intent.kind === 'correction' ? 1 : 0) });
    }
    case 'candidate-refused':
      if (state.phase !== 'computing' || !state.pending || !creativeCandidateIdentitiesMatchV1(state.pending, event.candidate)) return state;
      return updated(state, { phase: 'draft', pending: null, refusal: event.reason });
    case 'region-accepted': {
      if (!['preview-ready', 'kept'].includes(state.phase) || !state.currentCandidate || !state.ownership
        || state.ownership.regionAcceptanceId !== null || event.binding.referenceCandidateId !== state.referenceCandidateId
        || !creativeSourceStampsMatchV1(event.binding.source, state.currentCandidate.identity.source) || !creativeIdentifierIsValidV1(event.binding.acceptanceId)
        || !creativeIdentifierIsValidV1(event.binding.maskDigest) || !Number.isSafeInteger(event.binding.width) || event.binding.width <= 0
        || !Number.isSafeInteger(event.binding.height) || event.binding.height <= 0 || event.binding.sourceGridMapping !== 'identity-v1') return state;
      return updated(state, { region: frozenRegion(event.binding), refusal: null });
    }
    case 'region-invalidated':
      return state.region?.acceptanceId !== event.acceptanceId ? state : updated(state, { region: null,
        phase: state.phase === 'stopped' || state.phase === 'recovery-required' ? state.phase : 'stale',
        sequence: state.sequence + 1, pending: null, refusal: 'stale-region' });
    case 'accept-started':
      if (state.phase !== 'preview-ready' || !state.currentCandidate || state.currentCandidate.intent.kind !== 'correction'
        || !state.region || !creativeCandidateIdentitiesMatchV1(state.currentCandidate.identity, event.candidate)
        || !creativeCandidateIdentitiesMatchV1(event.proof.candidate, event.candidate)
        || event.proof.recipeDigest !== state.currentCandidate.recipeDigest || event.proof.referenceCandidateId !== state.referenceCandidateId
        || event.proof.parentCandidateId !== event.candidate.parentCandidateId || event.proof.regionAcceptanceId !== state.region.acceptanceId
        || event.proof.maskDigest !== state.region.maskDigest || !creativeIdentifierIsValidV1(event.proof.proofDigest)) return state;
      return updated(state, { phase: 'accepting', accepting: state.currentCandidate, refusal: null });
    case 'accept-finished': {
      const accepting = state.accepting;
      if (!accepting || !creativeCandidateIdentitiesMatchV1(accepting.identity, event.candidate)) return state;
      if (event.outcome.code === 'uncertain') return updated(state, { phase: 'recovery-required', accepting: null, pending: null, refusal: 'commit-uncertain' });
      if (event.outcome.code === 'refused') return updated(state, { accepting: null,
        phase: state.phase === 'stopped' || state.phase === 'stale' ? state.phase : 'preview-ready', refusal: event.outcome.reason });
      const { source, ownership } = event.outcome;
      const parsed = parseCreativeSourceStampV1(source);
      const prior = accepting.ownership;
      const remap = event.outcome.identityRemap;
      const pairMatches = (pair: { readonly baseLayerId: string; readonly baseEffectId: string; readonly correctionLayerId: string | null; readonly correctionEffectId: string | null }, mapping: typeof prior) =>
        pair.baseLayerId === mapping.baseLayerId && pair.baseEffectId === mapping.baseEffectId
        && pair.correctionLayerId === mapping.correctionLayerId && pair.correctionEffectId === mapping.correctionEffectId;
      const validRemap = remap !== undefined && state.committedOwnership === null
        && remap.candidateId === accepting.identity.candidateId && pairMatches(remap.from, prior) && pairMatches(remap.to, ownership)
        && remap.to.baseLayerId === remap.from.baseLayerId
        && Object.values(remap.to).every(creativeIdentifierIsValidV1)
        && new Set(Object.values(remap.to)).size === 4;
      const identityProven = remap === undefined ? pairMatches(ownership, prior) && ownership.nodeFingerprint === prior.nodeFingerprint : validRemap;
      if (!parsed || parsed.documentId !== state.identity.documentId || parsed.revision !== accepting.identity.source.revision + 1
        || ownership.status !== 'committed' || ownership.semanticEditId !== prior.semanticEditId
        || ownership.referenceCandidateId !== state.referenceCandidateId || !identityProven || !creativeIdentifierIsValidV1(ownership.nodeFingerprint)
        || ownership.regionAcceptanceId !== prior.regionAcceptanceId || !creativeIdentifierIsValidV1(event.outcome.commandId)) {
        return updated(state, { phase: 'recovery-required', accepting: null, refusal: 'commit-uncertain' });
      }
      // A later manual edit is the current source, even if an earlier Keep succeeded.
      const sourceStillCurrent = creativeSourceStampsMatchV1(state.source, accepting.identity.source);
      const owned = Object.freeze({ ...ownership });
      return updated(state, { accepting: null, ownership: owned, committedOwnership: owned, currentCandidate: frozenCandidate({ ...accepting, ownership: owned }),
        source: sourceStillCurrent ? parsed : state.source,
        phase: state.phase === 'stopped' ? 'stopped' : sourceStillCurrent ? 'kept' : 'stale',
        refusal: sourceStillCurrent ? null : 'stale-document' });
    }
  }
}
