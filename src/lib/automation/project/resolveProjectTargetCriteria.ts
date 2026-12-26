/** Which photos of a project the rules pick. Apart from the rules' own file, which reading a stored job needs. */
import type { LibraryDocumentRef } from '@/lib/library/types';
import { hasLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import { countNoun } from '@/lib/shell/copyFormat';

import {
  CONTROL_OR_BIDI,
  PROJECT_TARGET_CRITERIA_V1_MAX_CANDIDATES,
  canonicalProjectTargetCriteriaV1Json,
  createProjectTargetCriteriaV1,
  fingerprintProjectTargetCriteriaV1,
  frozen,
  ownData,
  ownPlainRecord,
  safeInteger,
  strictArray,
  type Comparison,
  type ProjectTargetCriteriaResolutionV1,
  type ProjectTargetPredicateV1,
  type SortOrder,
} from './projectTargetCriteria';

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
    missingThumbnail: !hasLibraryThumbnail(thumbnail),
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
