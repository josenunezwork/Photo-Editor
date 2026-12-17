import type { LibraryDocumentRef, LibraryDocumentSource } from '@/lib/library/types';

export type ProjectSavedSource = 'any' | 'snapshot' | 'handle' | 'remote-pending' | 'remote-handle';
export type ProjectSnapshotStructure = 'any' | 'editable' | 'flattened' | 'unspecified';
export type ProjectRecordedVersions = 'any' | 'recorded' | 'none';

export interface ProjectSourceCriteria {
  source: ProjectSavedSource;
  structure: ProjectSnapshotStructure;
  versions: ProjectRecordedVersions;
}

export interface ProjectSourceInventory {
  snapshots: number;
  linkedFiles: number;
  cloudPlaceholders: number;
  otherDeviceFiles: number;
  editableSnapshots: number;
  flattenedSnapshots: number;
  unspecifiedSnapshots: number;
  withVersions: number;
  withoutVersions: number;
}

/** Classifies stored source metadata; it proves neither readability nor Cloud availability. */
export function projectSavedSourceKind(source: LibraryDocumentSource): Exclude<ProjectSavedSource, 'any'> {
  // A desktop folder file is a linked file, like a handle.
  return source.kind === 'placeholder' ? source.reason : source.kind === 'folder' ? 'handle' : source.kind;
}

export function matchesProjectSource(ref: LibraryDocumentRef, criteria: ProjectSourceCriteria): boolean {
  if (criteria.source !== 'any' && projectSavedSourceKind(ref.source) !== criteria.source) return false;
  if (criteria.structure !== 'any') {
    if (ref.source.kind !== 'snapshot' || (ref.source.fidelity ?? 'unspecified') !== criteria.structure) return false;
  }
  const recorded = (ref.versions?.length ?? 0) > 0;
  return criteria.versions === 'any' || (criteria.versions === 'recorded' ? recorded : !recorded);
}

/** Whole-project scalar counts never retain handles, snapshot resources or version records. */
export function projectSourceInventory(refs: readonly LibraryDocumentRef[]): ProjectSourceInventory {
  const inventory: ProjectSourceInventory = {
    snapshots: 0, linkedFiles: 0, cloudPlaceholders: 0, otherDeviceFiles: 0,
    editableSnapshots: 0, flattenedSnapshots: 0, unspecifiedSnapshots: 0, withVersions: 0, withoutVersions: 0,
  };
  for (const ref of refs) {
    switch (projectSavedSourceKind(ref.source)) {
      case 'snapshot': inventory.snapshots++; break;
      case 'handle': inventory.linkedFiles++; break;
      case 'remote-pending': inventory.cloudPlaceholders++; break;
      case 'remote-handle': inventory.otherDeviceFiles++; break;
    }
    if (ref.source.kind === 'snapshot') {
      switch (ref.source.fidelity) {
        case 'editable': inventory.editableSnapshots++; break;
        case 'flattened': inventory.flattenedSnapshots++; break;
        default: inventory.unspecifiedSnapshots++;
      }
    }
    if ((ref.versions?.length ?? 0) > 0) inventory.withVersions++;
    else inventory.withoutVersions++;
  }
  return inventory;
}
