import {
  CREATIVE_INITIAL_TEMPLATE_V1,
  type CreativeCompileResultV1,
  type CreativeCorrectionCompileContextV1,
  type CreativeCorrectionBindingV1,
  type CreativeCorrectionPhraseV1,
  type CreativeRefusalCodeV1,
} from './creativeSessionTypes';
import { creativeSourceStampsMatchV1, parseCreativeIntentV1 } from './creativeSessionValidation';

const INITIAL_PHRASES = new Set(['make this feel like the end of a summer evening', 'make this feel like a summer evening', 'warm evening', 'make it warmer', 'add warmth']);
const LESS_PHRASES = new Set(['less', 'less here', 'less warmth here', 'less orange here', 'less warmth', 'less orange', 'less orange on her face', 'the background is good. less orange on her face']);
const MORE_PHRASES = new Set(['more', 'more here', 'more warmth here', 'more warmth', 'warmer here']);
const PRESERVATION_SUFFIX = /(?:,? (?:keep|preserve) (?:outside|the background)(?: unchanged)?)$/u;

function refused(reason: CreativeRefusalCodeV1): CreativeCompileResultV1 {
  return Object.freeze({ code: 'refused', reason });
}
function phrase(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2000 || /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f]/u.test(value)) return null;
  return value.normalize('NFKC').trim().toLowerCase().replace(/[.!]$/u, '');
}

/** A deliberately closed local grammar, not an open-ended language model. */
export function compileCreativeInitialIntentV1(input: unknown): CreativeCompileResultV1 {
  const parsed = parseCreativeIntentV1(input);
  if (parsed?.kind === 'initial' || parsed?.kind === 'whole-photo') return Object.freeze({ code: 'compiled', request: parsed });
  const text = phrase(input);
  return text !== null && INITIAL_PHRASES.has(text)
    ? Object.freeze({ code: 'compiled', request: Object.freeze({ kind: 'initial', templateId: CREATIVE_INITIAL_TEMPLATE_V1 }) })
    : refused('unsupported-intent');
}

/** The host proves source resources; this checks only its already-local mapping. */
export function creativeCorrectionContextRefusalV1(context: CreativeCorrectionCompileContextV1): CreativeRefusalCodeV1 | null {
  const { parent, ownership, region, source } = context;
  if (source.documentId !== parent.identity.source.documentId || source.documentId !== region.source.documentId) return 'stale-document';
  if (ownership.status === 'candidate' && !creativeSourceStampsMatchV1(source, parent.identity.source)) return 'stale-document';
  if (parent.identity.referenceCandidateId !== ownership.referenceCandidateId
    || region.referenceCandidateId !== ownership.referenceCandidateId) return 'stale-reference';
  const owned = parent.ownership;
  if (ownership.operation !== owned.operation || JSON.stringify(ownership.ownedEffects ?? []) !== JSON.stringify(owned.ownedEffects ?? []) || owned.semanticEditId !== ownership.semanticEditId
    || owned.baseLayerId !== ownership.baseLayerId || owned.baseEffectId !== ownership.baseEffectId
    || owned.correctionLayerId !== ownership.correctionLayerId || owned.correctionEffectId !== ownership.correctionEffectId
    || owned.nodeFingerprint !== ownership.nodeFingerprint) return 'ownership-changed';
  if (ownership.regionAcceptanceId !== null && ownership.regionAcceptanceId !== region.acceptanceId) return 'stale-region';
  return null;
}

/** Produces absolute input unchanged or a phrase token; numerical mapping is CC4's. */
export function compileCreativeCorrectionIntentV1(input: unknown, context: CreativeCorrectionCompileContextV1): CreativeCompileResultV1 {
  const invalid = creativeCorrectionContextRefusalV1(context);
  if (invalid) return refused(invalid);
  const binding: CreativeCorrectionBindingV1 = Object.freeze({
    semanticEditId: context.ownership.semanticEditId,
    regionAcceptanceId: context.region.acceptanceId,
    parentCandidateId: context.parent.identity.candidateId,
    referenceCandidateId: context.parent.identity.referenceCandidateId,
  });
  const parsed = parseCreativeIntentV1(input);
  if (parsed?.kind === 'correction') {
    if (parsed.semanticEditId !== binding.semanticEditId) return refused('ownership-changed');
    if (parsed.regionAcceptanceId !== binding.regionAcceptanceId) return refused('stale-region');
    if (parsed.referenceCandidateId !== binding.referenceCandidateId) return refused('stale-reference');
    if (parsed.parentCandidateId !== binding.parentCandidateId) return refused('stale-candidate');
    return Object.freeze({ code: 'compiled', request: parsed });
  }
  const text = phrase(input)?.replace(PRESERVATION_SUFFIX, '') ?? null;
  const direction = text !== null && LESS_PHRASES.has(text) ? 'less' : text !== null && MORE_PHRASES.has(text) ? 'more' : null;
  if (!direction) return refused('unsupported-intent');
  const request: CreativeCorrectionPhraseV1 = Object.freeze({ ...binding, kind: 'correction-phrase', direction, target: 'region', preservation: 'keep-complement' });
  return Object.freeze({ code: 'compiled', request });
}

/** Explicit two-region input: validates ownership and absolute sliders, never maps pixels. */
export function compileCreativeLightBalanceIntentV1(input: unknown, context: CreativeCorrectionCompileContextV1): CreativeCompileResultV1 {
  const invalid = creativeCorrectionContextRefusalV1(context);
  if (invalid) return refused(invalid);
  const parsed = parseCreativeIntentV1(input);
  if (parsed?.kind !== 'light-balance') return refused('unsupported-intent');
  if (parsed.semanticEditId !== context.ownership.semanticEditId) return refused('ownership-changed');
  if (parsed.regionAcceptanceId !== context.region.acceptanceId) return refused('stale-region');
  if (parsed.referenceCandidateId !== context.parent.identity.referenceCandidateId) return refused('stale-reference');
  if (parsed.parentCandidateId !== context.parent.identity.candidateId) return refused('stale-candidate');
  return Object.freeze({ code: 'compiled', request: parsed });
}
