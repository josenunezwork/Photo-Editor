import { projectPhotoSelection, subscribeProjectPhotoSelection } from './projectPhotoSelection';
import type { LibraryDocumentRef } from './types';

/**
 * Session-only note of why a held photo was handed to Ask, so Ask can name the reason instead of starting blank.
 * One note per project, in this tab's memory only: nothing is stored and nothing leaves the device. A note stops
 * counting once the selection moves to other photos or the photo gets a new saved head.
 */
export interface ProjectAskFixNote {
  readonly projectId: string;
  readonly documentRefId: string;
  /** The need-a-check group kind the strip and Review showed for this photo. */
  readonly kind: string;
  /** The photo's saved head when the note was written (`projectAskFixHeadKey`); null when it had none. */
  readonly head: string | null;
  /** The run whose Review card sent the photo, so Ask's Back to Review returns to that run. */
  readonly jobId?: string;
  /** Total photos in the need-you group when opened from "Fix with Ask" on a group of more than one photo. */
  readonly groupCount?: number;
  /** The need-you row's own reason heading (for example "Too small") for that group. */
  readonly groupReasonLabel?: string;
}

const notes = new Map<string, ProjectAskFixNote>();
let noteRevision = 0;
const listeners = new Set<() => void>();

function changed(): void {
  noteRevision += 1;
  listeners.forEach(listener => listener());
}

/** The same three fields Review's Fix ledger compares (`projectMethodFixHead`), as one comparable key. */
export function projectAskFixHeadKey(ref: LibraryDocumentRef): string | null {
  if (ref.source.kind === 'placeholder') return null;
  const tile = ref.source.kind === 'snapshot' ? ref.source.tileDocumentId : '';
  return JSON.stringify([tile, ref.revisionAtAdd ?? null, ref.versions?.length ?? 0]);
}

export function rememberProjectAskFixNote(note: ProjectAskFixNote): void {
  notes.set(note.projectId, { ...note });
  changed();
}

export function clearProjectAskFixNote(projectId: string): void {
  if (notes.delete(projectId)) changed();
}

/** The note for this photo while it still applies; a note whose photo has a new saved head is dropped. */
export function projectAskFixNoteFor(projectId: string, photo: LibraryDocumentRef): ProjectAskFixNote | null {
  const note = notes.get(projectId);
  if (!note || note.documentRefId !== photo.id) return null;
  if (note.head !== null && projectAskFixHeadKey(photo) !== note.head) {
    notes.delete(projectId);
    noteRevision += 1;
    return null;
  }
  return note;
}

export function projectAskFixNoteRevision(): number { return noteRevision; }
export function subscribeProjectAskFixNote(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Test seam: forgets every note. */
export function resetProjectAskFixNotes(): void {
  if (notes.size === 0) return;
  notes.clear();
  changed();
}

// Selecting other photos ends the note: Ask is now about them. An emptied selection leaves it, since Ask then covers
// the whole project and a note shows only while exactly its photo is targeted.
subscribeProjectPhotoSelection(() => {
  let dropped = false;
  for (const [projectId, note] of [...notes]) {
    const ids = projectPhotoSelection(projectId);
    if (ids.length === 0 || (ids.length === 1 && ids[0] === note.documentRefId)) continue;
    notes.delete(projectId);
    dropped = true;
  }
  if (dropped) changed();
});
