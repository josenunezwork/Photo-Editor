import { useEffect } from 'react';

import type { LibraryProject } from '@/lib/library/types';
import type { Document } from '@/model/Document';
import type { DocumentIdentityWeakMap } from '@/model/selectionMask8';
import { recoveryCopyHoldsDocument, useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';

interface SavedMarks<Opened, Saved> {
  /** The documents that are a project photo as it was opened, each with the version it came from. */
  readonly opened: DocumentIdentityWeakMap<Opened>;
  readonly readSave: (document: Document, projects: readonly LibraryProject[]) => Saved | null;
  readonly recordSave: (document: Document, save: Saved) => void;
}

/**
 * That a photo is as its project holds it (as opened, or as last saved there) is marked on the Document object. A click
 * in Layers, and Undo back to that picture, publish a new object for it, which takes the mark over here. Without this,
 * closing a project photo nobody changed asks about unsaved changes.
 */
export function useSavedProjectPhotoMark<Opened, Saved>({ opened, readSave, recordSave }: SavedMarks<Opened, Saved>): void {
  useEffect(() => {
    // Weak: while Undo can still reach one of these pictures, History holds its document.
    let marked: WeakRef<Document>[] = [];
    const saveOf = (document: Document) => readSave(document, useLibraryStore.getState().projects);
    const isMarked = (document: Document) => opened.has(document) || saveOf(document) !== null;
    return useEditorStore.subscribe(({ document, dirty }, { document: left, dirty: wasDirty }) => {
      if (document === left && dirty === wasDirty) return;
      if (left && left !== document && isMarked(left)) {
        marked = [...marked.filter((ref) => ref.deref() && ref.deref() !== left), new WeakRef(left)];
      }
      if (!document || marked.length === 0 || isMarked(document)) return;
      // Newest first: the same picture may have been opened and later saved.
      const same = marked.map((ref) => ref.deref()).reverse()
        .find((candidate) => candidate !== undefined && recoveryCopyHoldsDocument(document, candidate));
      if (!same) return;
      const version = opened.get(same);
      const save = saveOf(same);
      // Undo publishes the picture first and calls it clean after; a layer hidden and shown again stays a change.
      if (version !== undefined && !dirty) opened.set(document, version);
      if (save !== null) recordSave(document, save);
    });
  }, [opened, readSave, recordSave]);
}
