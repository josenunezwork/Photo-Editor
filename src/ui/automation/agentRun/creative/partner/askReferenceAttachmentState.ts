import { useSyncExternalStore } from 'react';
import { useEditorStore } from '@/state/editorStore';

/**
 * One local logo or reference image attached in Ask's composer for the open photo.
 *
 * It lives in two places in turn. While the person is writing it is "staged": the composer shows it and can remove
 * it. Sending the message moves it to "submitted", bound to those exact words, so the engine panel that the same
 * message opens can take it once. The engine mounts its panel after an asynchronous import, which is why the
 * hand-off cannot be a plain clear on submit. Nothing here reads pixels, writes History or sends anything: the
 * engine's Send card still decides what leaves the device.
 */
export interface AskReferenceAttachment {
  readonly file: File;
  readonly name: string;
  readonly width: number;
  readonly height: number;
}

export const ASK_REFERENCE_ATTACHMENT_COPY = Object.freeze({
  attach: 'Attach Reference Image',
  attachTooltip: 'Attach a logo or reference image for this request',
  remove: (name: string) => `Remove ${name}`,
  dropHere: 'Drop to use as reference',
});

/** The engine refuses larger reference files, so the composer refuses them before showing them as attached. */
export const ASK_REFERENCE_ATTACHMENT_MAX_BYTES = 32 * 1024 * 1024;

type Slot<T> = Readonly<{ documentId: string } & T> | null;

interface AskReferenceAttachmentRawState {
  readonly staged: Slot<{ attachment: AskReferenceAttachment }>;
  readonly submitted: Slot<{ attachment: AskReferenceAttachment; words: string }>;
}

const EMPTY: AskReferenceAttachmentRawState = Object.freeze({ staged: null, submitted: null });
let state: AskReferenceAttachmentRawState = EMPTY;
const listeners = new Set<() => void>();
let unsubscribeDocument: (() => void) | null = null;
let watchedDocumentId: string | null = null;

function emit(): void {
  for (const listener of [...listeners]) listener();
}

function write(next: AskReferenceAttachmentRawState): void {
  if (next.staged === state.staged && next.submitted === state.submitted) return;
  state = next.staged === null && next.submitted === null ? EMPTY : next;
  emit();
}

function sameWords(left: string, right: string): boolean {
  return left.trim() === right.trim();
}

/**
 * Watching starts with the first attachment, so importing this module costs nothing. Any change of the open document
 * drops both slots: switching away and back must not bring an old attachment back for a different request.
 */
function watchDocument(): void {
  if (unsubscribeDocument) return;
  watchedDocumentId = useEditorStore.getState().document?.id ?? null;
  unsubscribeDocument = useEditorStore.subscribe(next => {
    const id = next.document?.id ?? null;
    if (id === watchedDocumentId) return;
    watchedDocumentId = id;
    write(EMPTY);
  });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function getState(): AskReferenceAttachmentRawState {
  return state;
}

/** Attaches one image for this document; a second one replaces the first, and an unsent earlier hand-off is dropped. */
export function stageAskReference(documentId: string, attachment: AskReferenceAttachment): void {
  if (!documentId) return;
  watchDocument();
  write({ staged: Object.freeze({ documentId, attachment: Object.freeze({ ...attachment }) }), submitted: null });
}

/** Removes the attachment for one document, or every attachment when no document is named. */
export function clearAskReference(documentId?: string | null): void {
  if (documentId === undefined) { write(EMPTY); return; }
  write({
    staged: state.staged?.documentId === documentId ? null : state.staged,
    submitted: state.submitted?.documentId === documentId ? null : state.submitted,
  });
}

/**
 * Called by the composer on every send, whatever the message turns out to be. The visible attachment leaves the
 * composer at once; if one was attached, the engine may take it for exactly these words. A send without an
 * attachment drops any earlier hand-off, so a second request never inherits the first one's image.
 */
export function handoffAskReferenceOnSubmit(documentId: string | null, words: string): void {
  const staged = documentId !== null && state.staged?.documentId === documentId ? state.staged : null;
  write({
    staged: staged ? null : state.staged,
    submitted: staged ? Object.freeze({ documentId: staged.documentId, attachment: staged.attachment, words }) : null,
  });
}

/** The sent attachment for this document and these words, without taking it. */
export function peekAskReference(documentId: string | null, words: string): AskReferenceAttachment | null {
  const submitted = state.submitted;
  if (!documentId || !submitted || submitted.documentId !== documentId || !sameWords(submitted.words, words)) return null;
  return submitted.attachment;
}

/** Returns the sent attachment for this document and these words once, and forgets it. */
export function takeAskReference(documentId: string | null, words: string): AskReferenceAttachment | null {
  const attachment = peekAskReference(documentId, words);
  if (attachment) write({ staged: state.staged, submitted: null });
  return attachment;
}

/** What the composer shows as attached for this document. */
export function useStagedAskReference(documentId: string | null): AskReferenceAttachment | null {
  const raw = useSyncExternalStore(subscribe, getState, getState);
  return documentId !== null && raw.staged?.documentId === documentId ? raw.staged.attachment : null;
}

/** Test cleanup: forgets every attachment and stops watching the open document. */
export function resetAskReferenceAttachmentState(): void {
  unsubscribeDocument?.();
  unsubscribeDocument = null;
  watchedDocumentId = null;
  write(EMPTY);
}

function readPngSize(bytes: Uint8Array): { width: number; height: number } | null {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 24 || signature.some((value, index) => bytes[index] !== value)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

async function readHeader(file: File): Promise<Uint8Array> {
  const blob = file.slice(0, 24);
  if (typeof blob.arrayBuffer === 'function') return new Uint8Array(await blob.arrayBuffer());
  // Older test DOMs lack Blob.arrayBuffer; FileReader reads the same bytes.
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

/**
 * The image's size for the attachment label, decoded on the device. Returns null for anything that is not a
 * readable image of an admissible size; returns 0 × 0 only where the browser cannot decode (test DOMs) and the
 * file is not a PNG, in which case the label simply omits the size.
 */
export async function readAskReferenceImageDimensions(file: File): Promise<{ width: number; height: number } | null> {
  if (!file.type.startsWith('image/') || file.size <= 0 || file.size > ASK_REFERENCE_ATTACHMENT_MAX_BYTES) return null;
  if (typeof createImageBitmap === 'function') {
    let bitmap: ImageBitmap | null = null;
    try {
      bitmap = await createImageBitmap(file);
      return bitmap.width >= 1 && bitmap.height >= 1 ? { width: bitmap.width, height: bitmap.height } : null;
    } catch {
      return null;
    } finally {
      bitmap?.close();
    }
  }
  try {
    return readPngSize(await readHeader(file)) ?? { width: 0, height: 0 };
  } catch {
    return null;
  }
}
