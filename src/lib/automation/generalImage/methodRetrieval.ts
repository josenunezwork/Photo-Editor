import { inspectGeneralImageMethodCompatibility } from './methodCompatibility';
import type { GeneralImageMethodRegionPreparationCapability, GeneralImageMethodPreparedReferenceCapability } from './methodRegionPreparationTypes';
import type { GeneralImageMethodSupportSetCapability } from './methodSupportSetPreparationTypes';
import { GENERAL_IMAGE_METHOD_SCHEMA_V6, type GeneralImageMethodVersion, type GeneralImageSelectedMethodEvidence } from './methodTypes';

export interface GeneralImageMethodRetrievalContext {
  readonly goal: string;
  readonly referenceCount?: number;
  readonly supportsRegions?: boolean;
  readonly methodSupportSet?: GeneralImageMethodSupportSetCapability;
  readonly methodPreparedReference?: GeneralImageMethodPreparedReferenceCapability;
  readonly methodRegionPreparation?: GeneralImageMethodRegionPreparationCapability;
}

const COMMON_WORDS = new Set([
  'about', 'after', 'also', 'and', 'are', 'before', 'but', 'can', 'create', 'develop', 'does', 'each',
  'edit', 'for', 'from', 'have', 'image', 'into', 'its', 'keep', 'method', 'more', 'new', 'only', 'original',
  'other', 'photo', 'preserve', 'requested', 'result', 'reusable', 'source', 'such', 'than', 'that', 'the',
  'their', 'then', 'this', 'through', 'using', 'with', 'will', 'while', 'your',
]);
const CLAUSE_RESTARTS = new Set(['but', 'instead', 'however']);
const NEGATIONS = new Set(['no', 'not', 'without', 'never', 'avoid', 'except', 'exclude', 'excludes', 'excluding']);
const EXCLUSION_LISTS = new Set(['exclude', 'excludes', 'excluding']);

function normalizeWord(word: string): string {
  return word.length > 3 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word;
}

function tokens(text: string): string[] {
  return text.normalize('NFKC').toLowerCase().replace(/don['’]t/g, 'do not').replace(/[\r\n]+/g, ';').match(/[\p{L}\p{N}]+|[.!?;,]/gu) ?? [];
}

function goalTerms(goal: string, respectNegation = true, metadata = false): Set<string> {
  const terms = new Set<string>();
  let negated = false;
  let exclusionList = false;
  for (const token of tokens(goal)) {
    // A metadata exclusion can enumerate several objects; its commas do not make later objects applicable.
    if (token === ',' && exclusionList) continue;
    if (/^[.!?;,]$/.test(token) || CLAUSE_RESTARTS.has(token)) { negated = false; exclusionList = false; continue; }
    if (NEGATIONS.has(token)) { negated = respectNegation; exclusionList = metadata && respectNegation && EXCLUSION_LISTS.has(token); continue; }
    const word = normalizeWord(token);
    if (!negated && word.length > 2 && !COMMON_WORDS.has(token) && !COMMON_WORDS.has(word)) terms.add(word);
  }
  return terms;
}

// Cache lexical metadata only; capability readiness and source-bound evidence must stay live.
const fieldTermCache = new Map<string, ReadonlySet<string>>();
function fieldTerms(field: string, respectNegation: boolean): ReadonlySet<string> {
  const key = `${respectNegation}:${field}`;
  const cached = fieldTermCache.get(key);
  if (cached) return cached;
  const terms = goalTerms(field, respectNegation, true);
  if (field.length <= 1200) {
    if (fieldTermCache.size >= 128) fieldTermCache.delete(fieldTermCache.keys().next().value!);
    fieldTermCache.set(key, terms);
  }
  return terms;
}

function overlap(goal: ReadonlySet<string>, field: string, respectNegation = true): number {
  const terms = fieldTerms(field, respectNegation);
  let matches = 0;
  for (const term of terms) if (goal.has(term)) matches++;
  // Unmatched qualifiers reduce an over-specific description's retrieval weight, not its authority.
  return terms.size ? matches / Math.sqrt(terms.size) : 0;
}

/** Tokenizes a goal or description string into normalized non-stopword stems, respecting negations. */
export function extractGoalTerms(goal: string, respectNegation = true): ReadonlySet<string> {
  return goalTerms(goal, respectNegation, false);
}

/** Known missing structural inputs exclude automatic selection, never establish semantic suitability. */
export function hasKnownImageMethodStructuralIncompatibility(method: GeneralImageMethodVersion, context: GeneralImageMethodRetrievalContext): boolean {
  return inspectGeneralImageMethodCompatibility(method, context).state === 'unavailable';
}

/**
 * True when a selected Look's name and description go to the planner: a recipe always, any other kind once a test on
 * this project qualified it. The engine picks what to send with this, and the Send card says so with the same call.
 */
export function plannerReceivesImageMethod(method: GeneralImageMethodVersion, evidence: readonly GeneralImageSelectedMethodEvidence[]): boolean {
  return method.definition.schema === GENERAL_IMAGE_METHOD_SCHEMA_V6
    || evidence.some(item => item.methodId === method.methodId && item.contentDigest === method.contentDigest && item.qualification !== undefined);
}

/** Ranking is only a local retrieval hint; each selected method still requires task-specific admission and review. */
export function rankImageMethods(methods: readonly GeneralImageMethodVersion[], context: GeneralImageMethodRetrievalContext): readonly GeneralImageMethodVersion[] {
  const goal = goalTerms(context.goal);
  return methods.map(method => {
    const definition = method.definition;
    const unavailableInputs = inspectGeneralImageMethodCompatibility(method, context).checks
      .filter(item => item.state === 'unavailable').length;
    const score = overlap(goal, definition.name) * 4 + overlap(goal, definition.purpose) * 3
      + overlap(goal, definition.appliesWhen) * 2 + overlap(goal, definition.guidance)
      - overlap(goal, definition.excludes, false) - unavailableInputs * 6;
    return { method, score };
  }).sort((left, right) => right.score - left.score
    || (left.method.methodId < right.method.methodId ? -1 : left.method.methodId > right.method.methodId ? 1 : 0)
    || (left.method.contentDigest < right.method.contentDigest ? -1 : left.method.contentDigest > right.method.contentDigest ? 1 : 0))
    .map(item => item.method);
}
