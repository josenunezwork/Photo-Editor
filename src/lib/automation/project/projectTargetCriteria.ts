/**
 * A deliberately small, local-only target selector for a future Project Mission.
 *
 * This is a *proposal/review* data model. It has no provider, filesystem, or
 * execution dependency, and a fingerprint is only a correlation aid: it is not
 * an approval, authentication, or execution token.
 */
import type { LibraryDocumentRef } from '@/lib/library/types';
import { isBoundedLocalLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import { countNoun } from '@/lib/shell/copyFormat';

export const PROJECT_TARGET_CRITERIA_V1_MAX_PREDICATES = 12;
/** Maximum number of resolved/frozen targets. A project may contain more local documents. */
export const PROJECT_TARGET_CRITERIA_V1_MAX_CANDIDATES = 1000;
export const PROJECT_TARGET_CRITERIA_V1_MAX_TITLE_CHARS = 128;

type MatchMode = 'all' | 'any';
type SortOrder = 'project-order' | 'rating-desc' | 'added-newest' | 'title-asc';
type Comparison = 'eq' | 'gte' | 'lte';
type TitleComparison = 'equals' | 'contains' | 'starts-with' | 'ends-with';

export type ProjectTargetPredicateV1 =
  | Readonly<{ field: 'rating'; operator: Comparison; value: number }>
  | Readonly<{ field: 'rating'; operator: 'unset' }>
  | Readonly<{
      field: 'flag';
      operator: 'eq';
      value: 'pick' | 'reject' | 'unflagged';
    }>
  | Readonly<{ field: 'title'; operator: TitleComparison; value: string }>
  | Readonly<{
      field: 'width' | 'height' | 'layer-count';
      operator: Comparison;
      value: number;
    }>
  | Readonly<{
      field: 'orientation';
      operator: 'eq';
      value: 'landscape' | 'portrait' | 'square';
    }>
  | Readonly<{
      field: 'source-kind';
      operator: 'eq';
      value: 'handle' | 'snapshot';
    }>
  | Readonly<{
      field: 'megapixels' | 'aspect-ratio';
      operator: Exclude<Comparison, 'eq'>;
      value: number;
    }>;

/** Closed proposal shape. IDs, paths, treatment, scripts, and executor fields are intentionally absent. */
export interface ProjectTargetCriteriaV1 {
  readonly match: MatchMode;
  readonly predicates: readonly ProjectTargetPredicateV1[];
  readonly order: SortOrder;
  /** `null` means all matching local candidates; numbers are bounded to 1..1000. */
  readonly take: number | null;
}

export interface ProjectTargetCriteriaParseResult {
  readonly criteria: ProjectTargetCriteriaV1 | null;
  readonly errors: readonly string[];
}

export interface ProjectTargetCriteriaCountsV1 {
  readonly candidate: number;
  readonly eligible: number;
  readonly matched: number;
  readonly selected: number;
  readonly overflow: number;
  readonly unavailable: number;
  readonly missingThumbnail: number;
}

export interface ProjectTargetCriteriaResolutionV1 {
  readonly criteria: ProjectTargetCriteriaV1;
  readonly criteriaJson: string;
  /** Correlation-only fingerprint. Never use as approval, authentication, or execution authority. */
  readonly criteriaFingerprint: string;
  readonly selectedIds: readonly string[];
  readonly counts: ProjectTargetCriteriaCountsV1;
}

const OWN = Object.prototype.hasOwnProperty;
const CONTROL_OR_BIDI =
  /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u;
const PATH_LIKE =
  /[\\/]|(?:^|\s)~|(?:^|[^.])\.\.(?:[^.]|$)|^[A-Za-z]:|^[A-Za-z][A-Za-z0-9+.-]*:\/\//u;
const SORT_ORDERS = new Set<SortOrder>([
  'project-order',
  'rating-desc',
  'added-newest',
  'title-asc',
]);
const MATCH_MODES = new Set<MatchMode>(['all', 'any']);
const COMPARISONS = new Set<Comparison>(['eq', 'gte', 'lte']);

function ownPlainRecord(value: unknown): Record<string, unknown> | null {
  try {
    if (
      value === null ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      Object.getPrototypeOf(value) !== Object.prototype ||
      Object.getOwnPropertySymbols(value).length !== 0
    )
      return null;
    const descriptors = Object.getOwnPropertyDescriptors(value);
    if (
      !Object.values(descriptors).every(
        (descriptor) =>
          'value' in descriptor &&
          descriptor.get === undefined &&
          descriptor.set === undefined,
      )
    )
      return null;
    return value as Record<string, unknown>;
  } catch {
    return null;
  }
}

function strictArray(
  value: unknown,
  maximum: number,
): readonly unknown[] | null {
  try {
    if (
      !Array.isArray(value) ||
      Object.getPrototypeOf(value) !== Array.prototype ||
      Object.getOwnPropertySymbols(value).length !== 0
    )
      return null;
    const descriptors = Object.getOwnPropertyDescriptors(value);
    const length = Object.getOwnPropertyDescriptor(value, 'length');
    if (
      !length ||
      !('value' in length) ||
      length.get !== undefined ||
      length.set !== undefined ||
      !safeInteger(length.value, 0, maximum)
    )
      return null;
    const names = Object.getOwnPropertyNames(value);
    if (names.length !== length.value + 1 || !names.includes('length'))
      return null;
    const items: unknown[] = [];
    for (let index = 0; index < length.value; index += 1) {
      const descriptor = descriptors[index.toString()];
      if (
        !descriptor ||
        !('value' in descriptor) ||
        descriptor.get !== undefined ||
        descriptor.set !== undefined
      )
        return null;
      items.push(descriptor.value);
    }
    return Object.freeze(items);
  } catch {
    return null;
  }
}

function exactKeys(
  record: Record<string, unknown>,
  keys: readonly string[],
): boolean {
  try {
    const actual = Object.keys(record);
    return (
      actual.length === keys.length &&
      keys.every((key) => OWN.call(record, key))
    );
  } catch {
    return false;
  }
}

function safeInteger(
  value: unknown,
  minimum: number,
  maximum: number,
): value is number {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= minimum &&
    value <= maximum
  );
}

function normalizeLiteral(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const normalized = value.normalize('NFC');
  if (
    normalized.length === 0 ||
    normalized.length > PROJECT_TARGET_CRITERIA_V1_MAX_TITLE_CHARS ||
    CONTROL_OR_BIDI.test(normalized) ||
    PATH_LIKE.test(normalized)
  )
    return null;
  return normalized;
}

/** Locale-independent NFC/case fold: review results do not depend on host locale. */
function foldTitle(value: string): string {
  return value.normalize('NFC').toLowerCase();
}

/** Locale-independent code-point ordering, with project position as its stable tie-breaker. */
function compareCodePointText(left: string, right: string): number {
  const leftPoints = Array.from(foldTitle(left));
  const rightPoints = Array.from(foldTitle(right));
  const length = Math.min(leftPoints.length, rightPoints.length);
  for (let index = 0; index < length; index += 1) {
    const difference =
      leftPoints[index].codePointAt(0)! - rightPoints[index].codePointAt(0)!;
    if (difference !== 0) return difference;
  }
  return leftPoints.length - rightPoints.length;
}

function frozen<T extends object>(value: T): Readonly<T> {
  return Object.freeze(value);
}

function parsePredicate(
  value: unknown,
  index: number,
  errors: string[],
): ProjectTargetPredicateV1 | null {
  const record = ownPlainRecord(value);
  const path = `predicates[${index}]`;
  const rawField = record && ownData(record, 'field');
  const rawOperator = record && ownData(record, 'operator');
  const rawValue = record && ownData(record, 'value');
  if (
    !record ||
    typeof rawField !== 'string' ||
    typeof rawOperator !== 'string'
  ) {
    errors.push(`${path} must be a plain predicate record.`);
    return null;
  }
  const field = rawField;
  const operator = rawOperator;
  if (
    field === 'rating' &&
    operator === 'unset' &&
    exactKeys(record, ['field', 'operator'])
  )
    return frozen({ field, operator });
  if (
    field === 'rating' &&
    COMPARISONS.has(operator as Comparison) &&
    exactKeys(record, ['field', 'operator', 'value']) &&
    safeInteger(rawValue, 1, 5)
  )
    return frozen({ field, operator: operator as Comparison, value: rawValue });
  if (
    field === 'flag' &&
    operator === 'eq' &&
    exactKeys(record, ['field', 'operator', 'value']) &&
    (rawValue === 'pick' || rawValue === 'reject' || rawValue === 'unflagged')
  )
    return frozen({
      field,
      operator,
      value: rawValue as 'pick' | 'reject' | 'unflagged',
    });
  if (
    field === 'title' &&
    (operator === 'equals' ||
      operator === 'contains' ||
      operator === 'starts-with' ||
      operator === 'ends-with') &&
    exactKeys(record, ['field', 'operator', 'value'])
  ) {
    const literal = normalizeLiteral(rawValue);
    if (literal !== null) return frozen({ field, operator, value: literal });
  }
  if (
    (field === 'width' || field === 'height') &&
    COMPARISONS.has(operator as Comparison) &&
    exactKeys(record, ['field', 'operator', 'value']) &&
    safeInteger(rawValue, 0, 16_384)
  )
    return frozen({ field, operator: operator as Comparison, value: rawValue });
  if (
    field === 'layer-count' &&
    COMPARISONS.has(operator as Comparison) &&
    exactKeys(record, ['field', 'operator', 'value']) &&
    safeInteger(rawValue, 0, 1024)
  )
    return frozen({ field, operator: operator as Comparison, value: rawValue });
  if (
    field === 'orientation' &&
    operator === 'eq' &&
    exactKeys(record, ['field', 'operator', 'value']) &&
    (rawValue === 'landscape' ||
      rawValue === 'portrait' ||
      rawValue === 'square')
  )
    return frozen({
      field,
      operator,
      value: rawValue as 'landscape' | 'portrait' | 'square',
    });
  if (
    field === 'source-kind' &&
    operator === 'eq' &&
    exactKeys(record, ['field', 'operator', 'value']) &&
    (rawValue === 'handle' || rawValue === 'snapshot')
  )
    return frozen({
      field,
      operator,
      value: rawValue as 'handle' | 'snapshot',
    });
  if (
    (field === 'megapixels' || field === 'aspect-ratio') &&
    (operator === 'gte' || operator === 'lte') &&
    exactKeys(record, ['field', 'operator', 'value']) &&
    typeof rawValue === 'number' &&
    Number.isFinite(rawValue) &&
    rawValue > 0 &&
    rawValue <= (field === 'megapixels' ? 268_435_456 : 16_384)
  )
    return frozen({ field, operator, value: rawValue });
  errors.push(`${path} is unsupported or out of bounds.`);
  return null;
}

/** Parses a closed, data-only criteria proposal. No parsing branch reads inherited or accessor data. */
export function parseProjectTargetCriteriaV1(
  value: unknown,
): ProjectTargetCriteriaParseResult {
  const record = ownPlainRecord(value);
  if (!record || !exactKeys(record, ['match', 'predicates', 'order', 'take']))
    return frozen({
      criteria: null,
      errors: frozen([
        'Project target criteria must be a closed plain record.',
      ]),
    });
  const errors: string[] = [];
  const match = ownData(record, 'match');
  const order = ownData(record, 'order');
  const take = ownData(record, 'take');
  const rawPredicates = ownData(record, 'predicates');
  if (!MATCH_MODES.has(match as MatchMode))
    errors.push('match must be all or any.');
  if (!SORT_ORDERS.has(order as SortOrder))
    errors.push('order is unsupported.');
  if (!(take === null || safeInteger(take, 1, 1000)))
    errors.push('take must be null or an integer from 1 through 1000.');
  const predicateValues = strictArray(
    rawPredicates,
    PROJECT_TARGET_CRITERIA_V1_MAX_PREDICATES,
  );
  if (!predicateValues)
    errors.push(
      `predicates must be a dense array of at most ${PROJECT_TARGET_CRITERIA_V1_MAX_PREDICATES}.`,
    );
  const predicates =
    predicateValues?.map((predicate, index) =>
      parsePredicate(predicate, index, errors),
    ) ?? [];
  if (errors.length > 0 || predicates.some((predicate) => predicate === null))
    return frozen({ criteria: null, errors: frozen([...errors]) });
  return frozen({
    criteria: frozen({
      match: match as MatchMode,
      predicates: frozen(predicates as ProjectTargetPredicateV1[]),
      order: order as SortOrder,
      take: take as number | null,
    }),
    errors: frozen([]),
  });
}

export function createProjectTargetCriteriaV1(
  value: unknown,
): ProjectTargetCriteriaV1 {
  const parsed = parseProjectTargetCriteriaV1(value);
  if (!parsed.criteria) throw new TypeError(parsed.errors.join(' '));
  return parsed.criteria;
}

/** Stable JSON for cache/review correlation only. It contains criteria, never document IDs or pixels. */
export function canonicalProjectTargetCriteriaV1Json(value: unknown): string {
  const criteria = createProjectTargetCriteriaV1(value);
  return JSON.stringify({
    match: criteria.match,
    order: criteria.order,
    predicates: criteria.predicates,
    take: criteria.take,
  });
}

function fnv1a64(source: string): string {
  let hash = 0xcbf29ce484222325n;
  for (let index = 0; index < source.length; index += 1) {
    hash ^= BigInt(source.charCodeAt(index));
    hash = BigInt.asUintN(64, hash * 0x100000001b3n);
  }
  return hash.toString(16).padStart(16, '0');
}

/** Deterministic correlation aid only; it is not authority, approval, or authentication. */
export function fingerprintProjectTargetCriteriaV1(value: unknown): string {
  return `project-target-criteria-v1:${fnv1a64(canonicalProjectTargetCriteriaV1Json(value))}`;
}

type LocalDocument = Readonly<{
  id: string;
  title: string;
  width: number;
  height: number;
  layerCount: number;
  rating: number | null;
  flag: 'pick' | 'reject' | 'unflagged';
  sourceKind: 'handle' | 'snapshot';
  addedAt: number;
  missingThumbnail: boolean;
  index: number;
}>;

function ownData(record: Record<string, unknown>, key: string): unknown {
  try {
    const descriptor = Object.getOwnPropertyDescriptor(record, key);
    return descriptor && 'value' in descriptor ? descriptor.value : undefined;
  } catch {
    return undefined;
  }
}

function detachCandidate(value: unknown, index: number): LocalDocument | null {
  const record = ownPlainRecord(value);
  if (!record) return null;
  const source = ownPlainRecord(ownData(record, 'source'));
  const sourceKind = source && ownData(source, 'kind');
  if (sourceKind !== 'handle' && sourceKind !== 'snapshot') return null;
  const id = ownData(record, 'id');
  const title = ownData(record, 'title');
  const width = ownData(record, 'width');
  const height = ownData(record, 'height');
  const layerCount = ownData(record, 'layerCount');
  const addedAt = ownData(record, 'addedAt');
  if (
    typeof id !== 'string' ||
    id.length === 0 ||
    id.length > 256 ||
    CONTROL_OR_BIDI.test(id) ||
    typeof title !== 'string' ||
    !safeInteger(width, 0, 16_384) ||
    !safeInteger(height, 0, 16_384) ||
    !safeInteger(layerCount, 0, 1024) ||
    !safeInteger(addedAt, 0, Number.MAX_SAFE_INTEGER)
  )
    return null;
  const rawRating = ownData(record, 'rating');
  const rating = safeInteger(rawRating, 1, 5) ? rawRating : null;
  const rawFlag = ownData(record, 'flag');
  const flag =
    rawFlag === 'pick' || rawFlag === 'reject' ? rawFlag : 'unflagged';
  const thumbnail = ownData(record, 'thumbnail');
  // Keep this count aligned with the preview authority used by Project Mission.
  // This is a pure data-URL/size check; it never fetches or decodes a thumbnail.
  return frozen({
    id,
    title: title.normalize('NFC'),
    width,
    height,
    layerCount,
    rating,
    flag,
    sourceKind,
    addedAt,
    missingThumbnail: !isBoundedLocalLibraryThumbnail(thumbnail),
    index,
  });
}

function compareNumber(
  actual: number,
  operator: Comparison,
  expected: number,
): boolean {
  return operator === 'eq'
    ? actual === expected
    : operator === 'gte'
      ? actual >= expected
      : actual <= expected;
}

function predicateMatches(
  predicate: ProjectTargetPredicateV1,
  document: LocalDocument,
): boolean {
  switch (predicate.field) {
    case 'rating':
      return predicate.operator === 'unset'
        ? document.rating === null
        : document.rating !== null &&
            compareNumber(document.rating, predicate.operator, predicate.value);
    case 'flag':
      return document.flag === predicate.value;
    case 'title': {
      const title = foldTitle(document.title);
      const literal = foldTitle(predicate.value);
      return predicate.operator === 'equals'
        ? title === literal
        : predicate.operator === 'contains'
          ? title.includes(literal)
          : predicate.operator === 'starts-with'
            ? title.startsWith(literal)
            : title.endsWith(literal);
    }
    case 'width':
      return compareNumber(document.width, predicate.operator, predicate.value);
    case 'height':
      return compareNumber(
        document.height,
        predicate.operator,
        predicate.value,
      );
    case 'layer-count':
      return compareNumber(
        document.layerCount,
        predicate.operator,
        predicate.value,
      );
    case 'orientation':
      return (
        predicate.value ===
        (document.width === document.height
          ? 'square'
          : document.width > document.height
            ? 'landscape'
            : 'portrait')
      );
    case 'source-kind':
      return document.sourceKind === predicate.value;
    case 'megapixels':
      return predicate.operator === 'gte'
        ? (document.width * document.height) / 1_000_000 >= predicate.value
        : (document.width * document.height) / 1_000_000 <= predicate.value;
    case 'aspect-ratio': {
      const ratio =
        document.height === 0 ? 0 : document.width / document.height;
      return predicate.operator === 'gte'
        ? ratio >= predicate.value
        : ratio <= predicate.value;
    }
  }
}

function sortDocuments(
  documents: LocalDocument[],
  order: SortOrder,
): LocalDocument[] {
  return [...documents].sort((left, right) => {
    const primary =
      order === 'rating-desc'
        ? (right.rating ?? 0) - (left.rating ?? 0)
        : order === 'added-newest'
          ? right.addedAt - left.addedAt
          : order === 'title-asc'
            ? compareCodePointText(left.title, right.title)
            : 0;
    return primary || left.index - right.index;
  });
}

/** Resolves only local project metadata. It neither opens files nor calls a provider. */
export function resolveProjectTargetCriteriaV1(
  criteriaInput: unknown,
  documentsInput: readonly LibraryDocumentRef[],
): ProjectTargetCriteriaResolutionV1 {
  const criteria = createProjectTargetCriteriaV1(criteriaInput);
  // Project membership is local metadata rather than an execution budget. Keep the
  // dense-own-data check, but do not reject a large project before its local rules
  // have had a chance to narrow it to the frozen target cap.
  const documents = strictArray(documentsInput, Number.MAX_SAFE_INTEGER);
  if (!documents)
    throw new TypeError('Project documents must be a dense local data array.');
  const eligible: LocalDocument[] = [];
  let unavailable = 0;
  let missingThumbnail = 0;
  documents.forEach((document, index) => {
    const detached = detachCandidate(document, index);
    if (!detached) {
      unavailable += 1;
      missingThumbnail += 1;
      return;
    }
    if (detached.missingThumbnail) missingThumbnail += 1;
    eligible.push(detached);
  });
  const distinctIds = new Set(eligible.map((document) => document.id));
  if (distinctIds.size !== eligible.length)
    throw new TypeError(
      'Project documents must not contain duplicate document reference IDs.',
    );
  const matched = eligible.filter(
    (document) =>
      criteria.predicates.length === 0 ||
      (criteria.match === 'all'
        ? criteria.predicates.every((predicate) =>
            predicateMatches(predicate, document),
          )
        : criteria.predicates.some((predicate) =>
            predicateMatches(predicate, document),
          )),
  );
  const ordered = sortDocuments(matched, criteria.order);
  if (
    criteria.take === null &&
    ordered.length > PROJECT_TARGET_CRITERIA_V1_MAX_CANDIDATES
  ) {
    throw new RangeError(
      `Local rules matched ${countNoun(ordered.length, 'image')}, exceeding the ${PROJECT_TARGET_CRITERIA_V1_MAX_CANDIDATES}-target Batch Treatment cap. Narrow the local rules or set Maximum matches to ${PROJECT_TARGET_CRITERIA_V1_MAX_CANDIDATES} or fewer before continuing.`,
    );
  }
  const selected =
    criteria.take === null ? ordered : ordered.slice(0, criteria.take);
  const criteriaJson = canonicalProjectTargetCriteriaV1Json(criteria);
  return frozen({
    criteria,
    criteriaJson,
    criteriaFingerprint: fingerprintProjectTargetCriteriaV1(criteria),
    selectedIds: frozen(selected.map((document) => document.id)),
    counts: frozen({
      candidate: documents.length,
      eligible: eligible.length,
      matched: matched.length,
      selected: selected.length,
      overflow: matched.length - selected.length,
      unavailable,
      missingThumbnail,
    }),
  });
}
