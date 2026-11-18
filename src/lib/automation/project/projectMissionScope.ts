/**
 * Frozen, local-only provenance for a reviewed Project Mission selection.
 *
 * A scope records what the local matcher selected at review time. It is not an
 * instruction, entitlement, approval, or runtime resolver: callers must
 * validate it against the current Library project before displaying it again.
 * In particular, this is not execution approval and does not bind a project
 * version, a source file, or preview bytes. Those require their own later,
 * separately-consented execution-time checks.
 */
import { hasLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import type { LibraryDocumentRef } from '@/lib/library/types';

import {
  createProjectTargetCriteriaV1,
  fingerprintProjectTargetCriteriaV1,
  resolveProjectTargetCriteriaV1,
  type ProjectTargetCriteriaV1,
} from './projectTargetCriteria';

export const PROJECT_MISSION_SCOPE_V1_KIND = 'project-mission-scope';
export const PROJECT_MISSION_SCOPE_V1_VERSION = 1;
export const PROJECT_MISSION_SCOPE_V1_MAX_DOCUMENT_REFS = 1000;

export interface ProjectMissionScopeV1 {
  readonly kind: typeof PROJECT_MISSION_SCOPE_V1_KIND;
  readonly version: typeof PROJECT_MISSION_SCOPE_V1_VERSION;
  /** Closed, local matcher AST only. Natural-language text is intentionally absent. */
  readonly criteria: ProjectTargetCriteriaV1;
  /** Correlation-only criteria digest. It is never authority. */
  readonly criteriaFingerprint: string;
  readonly selectedTargetCount: number;
  /** Exact selected document reference IDs, normalized to current project order. */
  readonly documentRefIds: readonly string[];
  /** A selected member with a bounded local preview for the later, separately-consented canary. */
  readonly representativeDocumentRefId: string;
}

export interface ProjectMissionScopeParseResult {
  readonly scope: ProjectMissionScopeV1 | null;
  readonly errors: readonly string[];
}

const OWN = Object.prototype.hasOwnProperty;
const CONTROL_OR_BIDI =
  /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u;

function frozen<T extends object>(value: T): Readonly<T> {
  return Object.freeze(value);
}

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
          descriptor.enumerable &&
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

/**
 * A closed record must not conceal fields behind non-enumerable properties at
 * any nested level. Read descriptors only: never invoke a getter while
 * validating untrusted provenance.
 */
function enumerableDataTree(value: unknown, seen = new Set<object>()): boolean {
  try {
    if (value === null || typeof value !== 'object') return true;
    if (seen.has(value)) return false;
    seen.add(value);
    if (Object.getOwnPropertySymbols(value).length !== 0) return false;
    const descriptors = Object.getOwnPropertyDescriptors(value);
    for (const [key, descriptor] of Object.entries(descriptors)) {
      if (Array.isArray(value) && key === 'length') continue;
      if (
        !descriptor.enumerable ||
        !('value' in descriptor) ||
        descriptor.get !== undefined ||
        descriptor.set !== undefined ||
        !enumerableDataTree(descriptor.value, seen)
      )
        return false;
    }
    return true;
  } catch {
    return false;
  }
}

function ownData(record: Record<string, unknown>, key: string): unknown {
  try {
    const descriptor = Object.getOwnPropertyDescriptor(record, key);
    return descriptor && 'value' in descriptor ? descriptor.value : undefined;
  } catch {
    return undefined;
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
      !Number.isSafeInteger(length.value) ||
      length.value < 0 ||
      length.value > maximum
    )
      return null;
    const names = Object.getOwnPropertyNames(value);
    if (names.length !== length.value + 1 || !names.includes('length'))
      return null;
    const detached: unknown[] = [];
    for (let index = 0; index < length.value; index += 1) {
      const descriptor = descriptors[index.toString()];
      if (
        !descriptor ||
        !descriptor.enumerable ||
        !('value' in descriptor) ||
        descriptor.get !== undefined ||
        descriptor.set !== undefined
      )
        return null;
      detached.push(descriptor.value);
    }
    return frozen(detached);
  } catch {
    return null;
  }
}

function validDocumentRefId(value: unknown): value is string {
  // `createId('library-doc-ref')` creates either a UUID suffix or the local
  // Date.now()/Math.random() fallback suffix. Scope provenance accepts only
  // that opaque, locally-created reference grammar; arbitrary identifiers are
  // never a substitute for a project document reference.
  return (
    typeof value === 'string' &&
    value.length <= 256 &&
    !CONTROL_OR_BIDI.test(value) &&
    /^library-doc-ref-(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-z]+-[0-9a-z]+)$/u.test(
      value,
    )
  );
}

/** Parses and detaches the closed record, but deliberately does not resolve it. */
export function parseProjectMissionScopeV1(
  value: unknown,
): ProjectMissionScopeParseResult {
  const record = ownPlainRecord(value);
  const required = [
    'kind',
    'version',
    'criteria',
    'criteriaFingerprint',
    'selectedTargetCount',
    'documentRefIds',
    'representativeDocumentRefId',
  ] as const;
  if (!record || !enumerableDataTree(value) || !exactKeys(record, required))
    return frozen({
      scope: null,
      errors: frozen(['Project Mission scope must be a closed plain record.']),
    });
  const kind = ownData(record, 'kind');
  const version = ownData(record, 'version');
  const criteriaInput = ownData(record, 'criteria');
  const criteriaFingerprint = ownData(record, 'criteriaFingerprint');
  const selectedTargetCount = ownData(record, 'selectedTargetCount');
  const representativeDocumentRefId = ownData(
    record,
    'representativeDocumentRefId',
  );
  const ids = strictArray(
    ownData(record, 'documentRefIds'),
    PROJECT_MISSION_SCOPE_V1_MAX_DOCUMENT_REFS,
  );
  const errors: string[] = [];
  if (
    kind !== PROJECT_MISSION_SCOPE_V1_KIND ||
    version !== PROJECT_MISSION_SCOPE_V1_VERSION
  )
    errors.push('Project Mission scope kind or version is unsupported.');
  let criteria: ProjectTargetCriteriaV1 | null = null;
  try {
    criteria = createProjectTargetCriteriaV1(criteriaInput);
  } catch {
    errors.push('Project Mission scope criteria are invalid.');
  }
  if (
    typeof criteriaFingerprint !== 'string' ||
    !criteria ||
    criteriaFingerprint !== fingerprintProjectTargetCriteriaV1(criteria)
  )
    errors.push(
      'Project Mission scope criteria fingerprint does not match its criteria.',
    );
  if (
    typeof selectedTargetCount !== 'number' ||
    !Number.isSafeInteger(selectedTargetCount) ||
    selectedTargetCount < 1 ||
    selectedTargetCount > PROJECT_MISSION_SCOPE_V1_MAX_DOCUMENT_REFS
  )
    errors.push('Project Mission scope target count is out of bounds.');
  if (
    !ids ||
    !ids.every(validDocumentRefId) ||
    new Set(ids).size !== ids.length
  )
    errors.push(
      'Project Mission scope document references must be a dense, distinct ID list.',
    );
  if (ids && selectedTargetCount !== ids.length)
    errors.push(
      'Project Mission scope target count must equal its document reference count.',
    );
  if (
    !validDocumentRefId(representativeDocumentRefId) ||
    !ids?.includes(representativeDocumentRefId)
  )
    errors.push(
      'Project Mission scope representative must be a selected document reference.',
    );
  if (
    errors.length > 0 ||
    !criteria ||
    !ids ||
    typeof criteriaFingerprint !== 'string' ||
    typeof selectedTargetCount !== 'number' ||
    typeof representativeDocumentRefId !== 'string'
  )
    return frozen({ scope: null, errors: frozen(errors) });
  return frozen({
    scope: frozen({
      kind: PROJECT_MISSION_SCOPE_V1_KIND,
      version: PROJECT_MISSION_SCOPE_V1_VERSION,
      criteria,
      criteriaFingerprint,
      selectedTargetCount,
      documentRefIds: frozen([...ids] as string[]),
      representativeDocumentRefId,
    }),
    errors: frozen([]),
  });
}

export function createDetachedProjectMissionScopeV1(
  value: unknown,
): ProjectMissionScopeV1 {
  const parsed = parseProjectMissionScopeV1(value);
  if (!parsed.scope) throw new TypeError(parsed.errors.join(' '));
  return parsed.scope;
}

/** Stable audit/correlation material only; it contains no project identity, goal, provider data, or previews. */
export function canonicalProjectMissionScopeV1Json(value: unknown): string {
  const scope = createDetachedProjectMissionScopeV1(value);
  return JSON.stringify({
    kind: scope.kind,
    version: scope.version,
    criteria: scope.criteria,
    criteriaFingerprint: scope.criteriaFingerprint,
    selectedTargetCount: scope.selectedTargetCount,
    documentRefIds: scope.documentRefIds,
    representativeDocumentRefId: scope.representativeDocumentRefId,
  });
}

type CurrentProjectDocument = Readonly<{
  id: string;
  previewAvailable: boolean;
}>;

function detachCurrentProjectDocuments(
  value: readonly LibraryDocumentRef[],
): readonly CurrentProjectDocument[] {
  // Project membership is local inspection input, not frozen execution
  // authority. A dense project may therefore be larger than the mission cap;
  // the criteria resolver still rejects an unbounded match over 1,000 and the
  // parsed scope keeps its exact frozen ID list at that cap.
  const documents = strictArray(value, Number.MAX_SAFE_INTEGER);
  if (!documents)
    throw new TypeError('Project documents must be a dense local data array.');
  const detached: CurrentProjectDocument[] = [];
  for (const document of documents) {
    const record = ownPlainRecord(document);
    const id = record && ownData(record, 'id');
    const thumbnail = record && ownData(record, 'thumbnail');
    if (!record || !validDocumentRefId(id))
      throw new TypeError(
        'Project documents must expose plain data document reference IDs.',
      );
    detached.push(
      frozen({
        id,
        // A stored thumbnail is named by reference in project reads; it is a preview all the same.
        previewAvailable: hasLibraryThumbnail(thumbnail),
      }),
    );
  }
  if (new Set(detached.map((document) => document.id)).size !== detached.length)
    throw new TypeError(
      'Project documents must not contain duplicate document reference IDs.',
    );
  return frozen(detached);
}

function projectOrderedSelection(
  selectedIds: readonly string[],
  documents: readonly CurrentProjectDocument[],
): readonly string[] {
  const selected = new Set(selectedIds);
  return frozen(
    documents.reduce<string[]>((ids, document) => {
      if (selected.has(document.id)) ids.push(document.id);
      return ids;
    }, []),
  );
}

/**
 * Revalidates frozen provenance against the current local project. It never
 * performs an external call and never grants permission to execute a mission.
 * It does not bind a project version, source file, or preview bytes.
 */
export function validateProjectMissionScopeV1(
  value: unknown,
  documents: readonly LibraryDocumentRef[],
): ProjectMissionScopeV1 {
  const scope = createDetachedProjectMissionScopeV1(value);
  const detachedDocuments = detachCurrentProjectDocuments(documents);
  const resolution = resolveProjectTargetCriteriaV1(scope.criteria, documents);
  const expectedIds = projectOrderedSelection(
    resolution.selectedIds,
    detachedDocuments,
  );
  if (
    expectedIds.length !== scope.selectedTargetCount ||
    expectedIds.length !== scope.documentRefIds.length ||
    expectedIds.some((id, index) => id !== scope.documentRefIds[index])
  )
    throw new TypeError(
      'Project Mission scope no longer matches the current project selection.',
    );
  const representative = detachedDocuments.find(
    (document) => document.id === scope.representativeDocumentRefId,
  );
  if (
    !representative ||
    !expectedIds.includes(representative.id) ||
    !representative.previewAvailable
  )
    throw new TypeError(
      'Project Mission scope representative is not a current selected document with a bounded local preview.',
    );
  return scope;
}

/** Constructs detached provenance from the exact current local matcher result. */
export function createProjectMissionScopeV1(
  criteriaInput: unknown,
  representativeDocumentRefId: string,
  documents: readonly LibraryDocumentRef[],
): ProjectMissionScopeV1 {
  const criteria = createProjectTargetCriteriaV1(criteriaInput);
  const detachedDocuments = detachCurrentProjectDocuments(documents);
  const resolution = resolveProjectTargetCriteriaV1(criteria, documents);
  const documentRefIds = projectOrderedSelection(
    resolution.selectedIds,
    detachedDocuments,
  );
  const candidate = {
    kind: PROJECT_MISSION_SCOPE_V1_KIND,
    version: PROJECT_MISSION_SCOPE_V1_VERSION,
    criteria,
    criteriaFingerprint: fingerprintProjectTargetCriteriaV1(criteria),
    selectedTargetCount: documentRefIds.length,
    documentRefIds,
    representativeDocumentRefId,
  };
  return validateProjectMissionScopeV1(candidate, documents);
}
