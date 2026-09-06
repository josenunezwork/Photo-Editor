import { CREATIVE_MAX_CANDIDATES_V1, type CreativeRetainedDirectionsEventV1, type CreativeRetainedDirectionsStateV1 } from './creativeSessionTypes';
import { creativeCounterIsValidV1, creativeIdentifierIsValidV1 } from './creativeSessionValidation';

export function createCreativeRetainedDirectionsV1(referenceCandidateId: string): CreativeRetainedDirectionsStateV1 | null {
  return creativeIdentifierIsValidV1(referenceCandidateId) ? Object.freeze({ referenceCandidateId, items: Object.freeze([]), selectedCandidateId: null }) : null;
}

/** Keeps only inert audition identities. Selecting never starts a new reference. */
export function reduceCreativeRetainedDirectionsV1(state: CreativeRetainedDirectionsStateV1, event: CreativeRetainedDirectionsEventV1): CreativeRetainedDirectionsStateV1 {
  if (event.type === 'retain') {
    const item = event.direction;
    if (item.referenceCandidateId !== state.referenceCandidateId || item.candidateId === state.referenceCandidateId
      || !creativeIdentifierIsValidV1(item.candidateId) || !creativeIdentifierIsValidV1(item.parentCandidateId)
      || !creativeCounterIsValidV1(item.sequence) || !['warm-color', 'tonal-contrast', 'soft-detail'].includes(item.directionId)
      || state.items.some((known) => known.candidateId === item.candidateId) || state.items.length >= CREATIVE_MAX_CANDIDATES_V1) return state;
    return Object.freeze({ ...state, items: Object.freeze([...state.items, Object.freeze({ ...item })]) });
  }
  if (!state.items.some((item) => item.candidateId === event.candidateId)) return state;
  if (event.type === 'select') return state.selectedCandidateId === event.candidateId ? state : Object.freeze({ ...state, selectedCandidateId: event.candidateId });
  return Object.freeze({ ...state, items: Object.freeze(state.items.filter((item) => item.candidateId !== event.candidateId)), selectedCandidateId: state.selectedCandidateId === event.candidateId ? null : state.selectedCandidateId });
}
