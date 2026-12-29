import { appendProjectDocuments, loadProjectStrict, refsWithLibraryThumbnailDataUrls, removeProjectDocumentsWithTileIntegrity, type ProjectMutationResult } from './libraryDb';
import { addedPhotoMark, type ProjectChange, type ProjectChangeUndo } from './projectChangeUndo';
import { TILE_EXPLICIT_DELETE_GRACE_MS } from './tileIntegrity';
import type { LibraryDocumentRef, LibraryProject } from './types';

/** Redo needs each photo's small picture in memory; an import above this is taken out without one. */
const MOST_FOR_REDO = 500;
/** Ends before the photos' pixels may be swept (`pixelsStay`), so Redo never puts back a photo without its picture. */
const REDO_MS = TILE_EXPLICIT_DELETE_GRACE_MS - 5_000;
const REDO_TOO_LATE = 'Too late to bring these photos back. Add them again.';

let takenOut: { readonly refs: ReadonlyMap<string, LibraryDocumentRef>; readonly until: number } = { refs: new Map(), until: 0 };

interface Settled { readonly outcome: ProjectChangeUndo; readonly result?: ProjectMutationResult }

/**
 * Undo of photos added to a project, and Redo when `change` is that Undo backwards. Only a photo still as it was added
 * goes: one that was edited, rated or named since stays, because its work would go with it.
 */
export async function undoAddedPhotos(change: ProjectChange): Promise<Settled> {
  const none = { restored: 0, changedSince: 0, missing: 0 };
  const project = await loadProjectStrict(change.projectId);
  if (!project || project.createdAt !== change.createdAt) return { outcome: { status: 'gone', ...none } };
  if (project.deletedAt !== undefined) return { outcome: { status: 'deleted', ...none } };
  return change.changes[0]?.after === null ? putBack(project, change) : takeOut(project, change);
}

async function takeOut(project: LibraryProject, change: ProjectChange): Promise<Settled> {
  const marks = new Map(change.changes.map(({ id, after }) => [id, after]));
  const here = project.documents.filter(ref => marks.has(ref.id));
  const asAdded = here.filter(ref => addedPhotoMark(ref) === marks.get(ref.id));
  const missing = marks.size - here.length;
  if (asAdded.length === 0) return { outcome: { status: 'done', restored: 0, changedSince: here.length, missing } };
  const kept = asAdded.length <= MOST_FOR_REDO ? await refsWithLibraryThumbnailDataUrls(asAdded) : [];
  const ids = new Set(asAdded.map(ref => ref.id));
  let moved = false;
  try {
    const now = Date.now();
    const result = await removeProjectDocumentsWithTileIntegrity(project.id, [...ids], now, now, stored => {
      moved = stored.documents.some(ref => ids.has(ref.id) && addedPhotoMark(ref) !== marks.get(ref.id));
      if (moved) throw new Error('A photo changed while it was being taken out.');
    }, true);
    if (result.status === 'missing') return { outcome: { status: 'gone', restored: 0, changedSince: 0, missing: 0 }, result };
    takenOut = { refs: new Map(kept.map(ref => [ref.id, ref])), until: now + REDO_MS };
    return { outcome: { status: 'done', restored: result.removedIds.length, changedSince: here.length - asAdded.length, missing }, result };
  } catch (error) {
    if (!moved) throw error;
    return { outcome: { status: 'done', restored: 0, changedSince: here.length, missing } };
  }
}

async function putBack(project: LibraryProject, change: ProjectChange): Promise<Settled> {
  const refs = change.changes.flatMap(({ id }) => takenOut.refs.get(id) ?? []);
  if (refs.length !== change.changes.length || Date.now() > takenOut.until) {
    return { outcome: { status: 'done', restored: 0, changedSince: 0, missing: change.changes.length, said: REDO_TOO_LATE } };
  }
  const result = await appendProjectDocuments(project.id, refs, Date.now(), 'not-the-person');
  return { outcome: { status: 'done', restored: result.status === 'changed' ? refs.length : 0, changedSince: 0, missing: 0 }, result };
}
