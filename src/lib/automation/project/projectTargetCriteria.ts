/**
 * A deliberately small, local-only target selector for a future Project Mission.
 *
 * This is a *proposal/review* data model. It has no provider, filesystem, or
 * execution dependency, and a fingerprint is only a correlation aid: it is not
 * an approval, authentication, or execution token.
 */
import { fnv1a64 } from '@/lib/automation/core/fnv1a64';

export const PROJECT_TARGET_CRITERIA_V1_MAX_PREDICATES = 12;
/** Maximum number of resolved/frozen targets. A project may contain more local documents. */
export const PROJECT_TARGET_CRITERIA_V1_MAX_CANDIDATES = 1000;
export const PROJECT_TARGET_CRITERIA_V1_MAX_TITLE_CHARS = 128;

type MatchMode = 'all' | 'any';
export type SortOrder = 'project-order' | 'rating-desc' | 'added-newest' | 'title-asc';
export type Comparison = 'eq' | 'gte' | 'lte';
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
export const CONTROL_OR_BIDI =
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

export function ownPlainRecord(value: unknown): Record<string, unknown> | null {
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

export function strictArray(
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

export function safeInteger(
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

export function frozen<T extends object>(value: T): Readonly<T> {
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

/** Deterministic correlation aid only; it is not authority, approval, or authentication. */
export function fingerprintProjectTargetCriteriaV1(value: unknown): string {
  return `project-target-criteria-v1:${fnv1a64(canonicalProjectTargetCriteriaV1Json(value))}`;
}

export function ownData(record: Record<string, unknown>, key: string): unknown {
  try {
    const descriptor = Object.getOwnPropertyDescriptor(record, key);
    return descriptor && 'value' in descriptor ? descriptor.value : undefined;
  } catch {
    return undefined;
  }
}
