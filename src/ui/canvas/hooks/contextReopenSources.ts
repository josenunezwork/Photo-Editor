/**
 * What each open document was opened from, kept only until a raw GPU
 * checkpoint covers it.
 *
 * A WebGL context loss in the first moments after an open (before the first
 * resource checkpoint) used to leave the tab degraded: its pixels lived only on
 * the lost context. A clean tab that was opened from a file, the sample or a
 * new canvas can be rebuilt from that source instead, so the open path records
 * a lightweight reference here: the `File`/`Blob` itself, the sample, or the
 * new-canvas size and fill. Never a pixel copy. Layered files (a `.gimpshop`
 * project, OpenRaster, PSD or a layered TIFF) record their `File` the same way
 * and re-decode every layer and mask on restore.
 *
 * The map lives in memory only. It is never persisted, never serialized, and an
 * entry leaves as soon as a checkpoint covers its document or its document is
 * no longer open (pruned on every record and every checkpoint).
 *
 * Recording is all an open needs, so this file loads with the page. Decoding and
 * uploading a source again is `contextRestoreSource.ts`, fetched when a context is lost.
 */

import type { Document as EditorDocument } from '@/model/Document';
import type { ContextReopenGpu, PreparedContextReopen } from './contextRestoreSource';

export type ContextReopenSource =
  | { readonly kind: 'image'; readonly file: File; readonly allowTextureLimitResize?: boolean }
  | { readonly kind: 'sample' }
  | { readonly kind: 'blank'; readonly width: number; readonly height: number; readonly fill: readonly [number, number, number, number] }
  /** A drawing opened as shapes: its document says how to draw it again. */
  | { readonly kind: 'drawing'; readonly document: EditorDocument }
  | { readonly kind: 'project'; readonly file: File }
  | { readonly kind: 'openraster'; readonly file: File }
  | { readonly kind: 'photoshop'; readonly file: File; readonly layeredTiff: boolean;
    /** It opened as its finished picture, because its layers look different here. */
    readonly isOnePicture?: boolean };

export interface RecordedContextReopenSource {
  readonly documentId: string;
  /** The document revision it landed at; any later revision means the tab is no longer the opened one. */
  readonly revision: number;
  readonly source: ContextReopenSource;
}

const sources = new Map<string, RecordedContextReopenSource>();

export function recordContextReopenSource(document: Pick<EditorDocument, 'id' | 'revision'>, source: ContextReopenSource): void {
  sources.set(document.id, { documentId: document.id, revision: document.revision, source });
}

export function contextReopenSourceFor(documentId: string): RecordedContextReopenSource | null {
  return sources.get(documentId) ?? null;
}

/** Drops the sources of documents a checkpoint now covers. */
export function forgetContextReopenSources(documentIds: Iterable<string>): void {
  for (const id of documentIds) sources.delete(id);
}

/** Keeps only the sources of documents still open, so a closed or replaced tab never holds its file. */
export function pruneContextReopenSources(liveDocumentIds: ReadonlySet<string>): void {
  for (const id of [...sources.keys()]) {
    if (!liveDocumentIds.has(id)) sources.delete(id);
  }
}

export function contextReopenSourceCount(): number {
  return sources.size;
}

export function clearContextReopenSources(): void {
  sources.clear();
}

let restoring: typeof import('./contextRestoreSource') | null = null;

/** Decodes a recorded source. See `contextRestoreSource.ts`. */
export async function prepareContextReopen(
  source: ContextReopenSource, options: { readonly maxTextureSize: number; readonly deepSource?: boolean },
): Promise<PreparedContextReopen> {
  restoring = await import('./contextRestoreSource');
  return restoring.prepareContextReopen(source, options);
}

/** Only a prepared source can be installed, so the code that prepared it is already here. */
export function installPreparedReopen(prepared: PreparedContextReopen, document: EditorDocument, gpu: ContextReopenGpu): void {
  if (!restoring) throw new Error('No source was prepared for this document.');
  restoring.installPreparedReopen(prepared, document, gpu);
}

export function releasePreparedContextReopen(prepared: PreparedContextReopen): void {
  restoring?.releasePreparedContextReopen(prepared);
}
