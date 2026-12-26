/** Makes a scope, and checks one against the project as it is now. Apart from the scope's own file, which reading a stored job needs. */
import { hasLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import type { LibraryDocumentRef } from '@/lib/library/types';

import {
  PROJECT_MISSION_SCOPE_V1_KIND,
  PROJECT_MISSION_SCOPE_V1_VERSION,
  createDetachedProjectMissionScopeV1,
  frozen,
  ownData,
  ownPlainRecord,
  strictArray,
  validDocumentRefId,
  type ProjectMissionScopeV1,
} from './projectMissionScope';
import { createProjectTargetCriteriaV1, fingerprintProjectTargetCriteriaV1 } from './projectTargetCriteria';
import { resolveProjectTargetCriteriaV1 } from './resolveProjectTargetCriteria';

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
