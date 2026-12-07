import type { LibraryDocumentRef, LibraryProject } from './types';
import { photoMeasurementSourceKey } from './photoMeasurementCache';

export interface TriageFlagTarget { readonly id: string; readonly sourceKey: string; readonly previous: LibraryDocumentRef['flag']; readonly fileKey: string | null }
export interface TriageFlagChange { readonly createdAt: number; readonly targets: readonly TriageFlagTarget[]; readonly flag: 'pick' | 'reject' }

/** Indexes unique refs by id and marks legacy shared ids null so one validation never authorizes writing two refs. */
function uniquePhotosById(documents: readonly LibraryDocumentRef[]): ReadonlyMap<string, LibraryDocumentRef | null> {
  const byId = new Map<string, LibraryDocumentRef | null>();
  for (const photo of documents) byId.set(photo.id, byId.has(photo.id) ? null : photo);
  return byId;
}

export function captureTriageFlagChange(project: LibraryProject, ids: readonly string[], flag: 'pick' | 'reject'): TriageFlagChange | null {
  if (ids.length === 0 || new Set(ids).size !== ids.length) return null;
  const byId = uniquePhotosById(project.documents);
  const targets: TriageFlagTarget[] = [];
  for (const id of ids) {
    const photo = byId.get(id);
    if (!photo) return null;
    targets.push({ id: photo.id, sourceKey: photoMeasurementSourceKey(photo), previous: photo.flag, fileKey: photo.photoMeasurements?.fileKey ?? null });
  }
  return { createdAt: project.createdAt, flag, targets };
}

/** A whole-set compare-and-swap preserves every prior flag, or refuses without publishing a partial set. */
export function applyTriageFlagChange(project: LibraryProject, change: TriageFlagChange, undo = false): LibraryProject | null {
  if (project.createdAt !== change.createdAt || change.targets.length === 0
    || new Set(change.targets.map(target => target.id)).size !== change.targets.length) return null;
  const byId = uniquePhotosById(project.documents);
  if (change.targets.some(target => {
    const photo = byId.get(target.id);
    return !photo || photoMeasurementSourceKey(photo) !== target.sourceKey || (photo.photoMeasurements?.fileKey ?? null) !== target.fileKey
      || photo.flag !== (undo ? change.flag : target.previous);
  })) return null;
  const targets = new Map(change.targets.map(target => [target.id, target]));
  return { ...project, updatedAt: Math.max(Date.now(), project.updatedAt + 1), documents: project.documents.map(photo => {
    const target = targets.get(photo.id);
    if (!target) return photo;
    const next = { ...photo }, flag = undo ? target.previous : change.flag;
    if (flag === undefined) delete next.flag; else next.flag = flag;
    return next;
  }) };
}
