import { appendProjectDocuments, loadProjectStrict, refsWithLibraryThumbnailDataUrls, removeProjectDocumentsWithTileIntegrity, type ProjectMutationResult } from './libraryDb';
import { addedPhotoMark, invertedChange, type ProjectChange, type ProjectChangeUndo } from './projectChangeUndo';
import { openProjectPhotos } from './projectPhotoOpenLock';
import { TILE_UNDO_GRACE_MS } from './tileIntegrity';
import type { LibraryProject } from './types';

/** Ends before the photos' pixels may be swept, so Redo never puts back a photo without its picture. */
const REDO_MS = TILE_UNDO_GRACE_MS - 5 * 60_000;
const REDO_TOO_LATE = 'Too late to bring these photos back. Add them again.';
const openInEditor = (count: number) => `Nothing undone: ${count === 1 ? 'one of these photos is' : `${count} of these photos are`} open in the editor. Close ${count === 1 ? 'it' : 'them'} there, then undo again.`;

interface Settled { readonly outcome: ProjectChangeUndo; readonly result?: ProjectMutationResult }
const NONE = { restored: 0, changedSince: 0, missing: 0 };

/**
 * Undo of photos added to a project, and Redo when `change` is that Undo backwards. Only a photo still as it was added
 * goes: one that was edited, rated or named since stays, because its work would go with it. While one of them is open
 * in the editor none goes: its work may not be saved yet, and nothing stored would show it.
 */
export async function undoAddedPhotos(change: ProjectChange): Promise<Settled> {
  const project = await loadProjectStrict(change.projectId);
  if (!project || project.createdAt !== change.createdAt) return { outcome: { status: 'gone', ...NONE } };
  if (project.deletedAt !== undefined) return { outcome: { status: 'deleted', ...NONE } };
  return change.changes[0]?.after === null ? putBack(project, change) : takeOut(project, change);
}

async function takeOut(project: LibraryProject, change: ProjectChange): Promise<Settled> {
  const marks = new Map(change.changes.map(({ id, after }) => [id, after]));
  const here = project.documents.filter(ref => marks.has(ref.id));
  const asAdded = here.filter(ref => addedPhotoMark(ref) === marks.get(ref.id));
  const missing = marks.size - here.length;
  const nothing = { outcome: { status: 'done', restored: 0, changedSince: here.length, missing } } as const;
  if (asAdded.length === 0) return nothing;
  const held = (count: number): Settled => ({ outcome: { status: 'done', ...NONE, said: openInEditor(count), staysNewest: true } });
  const ids = new Set(asAdded.map(ref => ref.id));
  const open = await openProjectPhotos(project.id, [...ids]);
  if (open.length > 0) return held(open.length);
  const kept = await refsWithLibraryThumbnailDataUrls(asAdded);
  let moved = false;
  try {
    const now = Date.now();
    const result = await removeProjectDocumentsWithTileIntegrity(project.id, [...ids], now, now, stored => {
      moved = stored.documents.some(ref => ids.has(ref.id) && addedPhotoMark(ref) !== marks.get(ref.id));
      if (moved) throw new Error('A photo changed while it was being taken out.');
    }, TILE_UNDO_GRACE_MS);
    if (result.status === 'missing') return { outcome: { status: 'gone', ...NONE }, result };
    const gone = new Set(result.removedIds);
    const step: ProjectChange = { ...change, changes: change.changes.filter(({ id }) => gone.has(id)),
      takenOut: { refs: kept.filter(ref => gone.has(ref.id)), until: now + REDO_MS } };
    return { outcome: { status: 'done', restored: gone.size, changedSince: here.length - asAdded.length, missing, step }, result };
  } catch (error) {
    if (!moved) throw error;
    return nothing;
  }
}

async function putBack(project: LibraryProject, change: ProjectChange): Promise<Settled> {
  const { takenOut, ...added } = change;
  const here = new Set(project.documents.map(ref => ref.id));
  if (!takenOut || Date.now() > takenOut.until) return { outcome: { status: 'done', ...NONE, missing: change.changes.length, said: REDO_TOO_LATE } };
  if (takenOut.refs.some(ref => here.has(ref.id))) return { outcome: { status: 'done', ...NONE, changedSince: change.changes.length } };
  const result = await appendProjectDocuments(project.id, takenOut.refs, Date.now(), 'not-the-person');
  return { outcome: { status: 'done', ...NONE, restored: result.status === 'changed' ? takenOut.refs.length : 0, step: invertedChange(added) }, result };
}
