import { matchesGeneralImageMethodRegionPreparationCapability } from './methodRegionPreparationProtocol';
import type { GeneralImageMethodRegionPreparationCapability } from './methodRegionPreparationTypes';
import type { GeneralImageMethodVersion } from './methodTypes';

export interface GeneralImageMethodRetrievalContext {
  readonly goal: string;
  readonly referenceCount?: number;
  readonly supportsRegions?: boolean;
  readonly methodRegionPreparation?: GeneralImageMethodRegionPreparationCapability;
}

const COMMON_WORDS = new Set([
  'about', 'after', 'also', 'and', 'are', 'before', 'but', 'can', 'create', 'develop', 'does', 'each',
  'edit', 'for', 'from', 'have', 'image', 'into', 'its', 'keep', 'method', 'more', 'new', 'only', 'original',
  'other', 'photo', 'preserve', 'requested', 'result', 'reusable', 'source', 'such', 'than', 'that', 'the',
  'their', 'then', 'this', 'through', 'using', 'with', 'will', 'while', 'your',
]);
const NEGATIONS = new Set(['no', 'not', 'without', 'never', 'avoid', 'except', 'excluding']);

function normalizeWord(word: string): string {
  return word.length > 3 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word;
}

function tokens(text: string): string[] {
  return text.normalize('NFKC').toLowerCase().replace(/don['’]t/g, 'do not').match(/[\p{L}\p{N}]+|[.!?;,]/gu) ?? [];
}

function goalTerms(goal: string): Set<string> {
  const terms = new Set<string>();
  let negated = 0;
  for (const token of tokens(goal)) {
    if (/^[.!?;,]$/.test(token)) { negated = 0; continue; }
    if (NEGATIONS.has(token)) { negated = 3; continue; }
    const word = normalizeWord(token);
    if (!negated && word.length > 2 && !COMMON_WORDS.has(token) && !COMMON_WORDS.has(word)) terms.add(word);
    if (negated > 0) negated--;
  }
  return terms;
}

function overlap(goal: ReadonlySet<string>, field: string): number {
  const matches = new Set<string>();
  for (const token of tokens(field)) {
    const word = normalizeWord(token);
    if (goal.has(word)) matches.add(word);
  }
  return matches.size;
}

/** Known missing structural inputs exclude automatic selection, never establish semantic suitability. */
export function hasKnownImageMethodStructuralIncompatibility(method: GeneralImageMethodVersion, context: GeneralImageMethodRetrievalContext): boolean {
  if (context.referenceCount === 0 && method.definition.referenceSlots.some(slot => slot.required)) return true;
  const artifact = method.definition.artifact;
  if (method.definition.regionPreparation) {
    return context.methodRegionPreparation !== undefined
      && !matchesGeneralImageMethodRegionPreparationCapability(method.definition, context.methodRegionPreparation);
  }
  return context.supportsRegions === false && (artifact.kind === 'composition'
    || (artifact.kind === 'image-service' && artifact.target === 'region-required'));
}

/** Ranking is only a local retrieval hint; each selected method still requires task-specific admission and review. */
export function rankImageMethods(methods: readonly GeneralImageMethodVersion[], context: GeneralImageMethodRetrievalContext): readonly GeneralImageMethodVersion[] {
  const goal = goalTerms(context.goal);
  return methods.map(method => {
    const definition = method.definition;
    const requiredReferences = definition.referenceSlots.filter(slot => slot.required).length;
    const missingReferences = context.referenceCount !== undefined && Number.isSafeInteger(context.referenceCount) && context.referenceCount >= 0
      ? (requiredReferences > 0 && context.referenceCount === 0 ? 1 : 0) : 0;
    const unavailableRegion = context.supportsRegions === false && definition.artifact.kind === 'composition';
    const score = overlap(goal, definition.name) * 4 + overlap(goal, definition.purpose) * 3
      + overlap(goal, definition.appliesWhen) * 2 + overlap(goal, definition.guidance)
      - overlap(goal, definition.excludes) - missingReferences * 6 - (unavailableRegion ? 6 : 0);
    return { method, score };
  }).sort((left, right) => right.score - left.score
    || (left.method.methodId < right.method.methodId ? -1 : left.method.methodId > right.method.methodId ? 1 : 0)
    || (left.method.contentDigest < right.method.contentDigest ? -1 : left.method.contentDigest > right.method.contentDigest ? 1 : 0))
    .map(item => item.method);
}
