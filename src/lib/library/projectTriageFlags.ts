import type { LibraryDocumentRef, LibraryProject } from './types';
import { photoMeasurementSourceKey } from './photoMeasurementCache';

export interface TriageFlagTarget { readonly id: string; readonly sourceKey: string; readonly previous: LibraryDocumentRef['flag']; readonly fileKey: string | null }
export interface TriageFlagChange { readonly createdAt: number; readonly targets: readonly TriageFlagTarget[]; readonly flag: 'pick' | 'reject' }

export function captureTriageFlagChange(project: LibraryProject, ids: readonly string[], flag: 'pick' | 'reject'): TriageFlagChange | null {
  const byId = new Map(project.documents.map(photo => [photo.id, photo]));
  const targets = ids.map(id => byId.get(id));
  if (targets.length === 0 || targets.some(photo => !photo)) return null;
  return { createdAt: project.createdAt, flag, targets: targets.map(photo => ({ id: photo!.id, sourceKey: photoMeasurementSourceKey(photo!), previous: photo!.flag, fileKey: photo!.photoMeasurements?.fileKey ?? null })) };
}

/** A whole-set compare-and-swap preserves every prior flag, or refuses without publishing a partial set. */
export function applyTriageFlagChange(project: LibraryProject, change: TriageFlagChange, undo = false): LibraryProject | null {
  const byId = new Map(project.documents.map(item => [item.id, item]));
  if (project.createdAt !== change.createdAt || change.targets.some(target => {
    const photo = byId.get(target.id);
    return !photo || photoMeasurementSourceKey(photo) !== target.sourceKey || (photo.photoMeasurements?.fileKey ?? null) !== target.fileKey
      || photo.flag !== (undo ? change.flag : target.previous);
  })) return null;
  const targets = new Map(change.targets.map(target => [target.id, target]));
  return { ...project, updatedAt: Date.now(), documents: project.documents.map(photo => {
    const target = targets.get(photo.id);
    if (!target) return photo;
    const next = { ...photo }, flag = undo ? target.previous : change.flag;
    if (flag === undefined) delete next.flag; else next.flag = flag;
    return next;
  }) };
}
