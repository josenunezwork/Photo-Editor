import type { Document } from '@/model/Document';

/**
 * The file each open photo came from, so that Before can show the photo as it was opened and not only the edited one
 * without its effects. A `File` is a reference: nothing is decoded until a person compares.
 */
export interface OpenedPhoto {
  readonly file: File;
  readonly width: number;
  readonly height: number;
  readonly revision: number;
}

const openedPhotos = new Map<string, OpenedPhoto>();

/** The first file counts: saving, or going back to the saved copy, does not change what the photo came as. */
export function recordOpenedPhoto({ id, width, height, revision }: Pick<Document, 'id' | 'width' | 'height' | 'revision'>, file: File): void {
  if (!openedPhotos.has(id)) openedPhotos.set(id, { file, width, height, revision });
}

export const openedPhotoOf = (documentId: string | undefined): OpenedPhoto | null => openedPhotos.get(documentId ?? '') ?? null;

/** A file that can no longer be read leaves Before to the effects alone, as for a document that came from no file. */
export function forgetOpenedPhoto(documentId: string): void {
  openedPhotos.delete(documentId);
}

/** Keeps only open documents, so a closed tab never holds its file. */
export function pruneOpenedPhotos(liveDocumentIds: ReadonlySet<string>): void {
  for (const id of [...openedPhotos.keys()]) if (!liveDocumentIds.has(id)) openedPhotos.delete(id);
}
