import { useSyncExternalStore } from 'react';
import { useEditorStore } from '@/state/editorStore';
import { ASK_REFERENCE_DROP_COPY } from './askReferenceDropCopy';
import { forgetAskTurnImage, noteAskTurnImage, openAskTurnImage } from './askTurnInputs';

/**
 * One local logo or reference image attached in Ask's composer for the open photo.
 *
 * While the person is writing it is "staged": the composer shows it and can remove it. Sending the message also
 * marks it "submitted", bound to those exact words, so the engine panel that the same message opens can take it
 * once. The pill stays until that take: a message answered on the device never uses the image, so the composer
 * keeps it and, after a short wait, says so. The engine mounts its panel after an asynchronous import, which is why
 * the hand-off cannot be a plain clear on submit. Nothing here reads pixels, writes History or sends anything: the
 * engine's Send card still decides what leaves the device.
 */
export interface AskReferenceAttachment {
  readonly file: File;
  readonly name: string;
  readonly width: number;
  readonly height: number;
}

export const ASK_REFERENCE_ATTACHMENT_COPY = Object.freeze({
  attachTooltip: 'Add a logo or an image to work from',
  remove: (name: string) => `Remove ${name}`,
  dropHere: 'Drop to add this image',
  /** Shown under a pill whose image nothing took, so it never left the composer; the next request may still take it. */
  unused: 'Stayed on this device. Only the image engine uses images.',
  unreadable: (name: string) => `Couldn’t read ${name} as an image.`,
  /** Said instead of reading a file over ASK_REFERENCE_ATTACHMENT_MAX_BYTES; keep the number in step with that limit. */
  tooLarge: (name: string) => `${name} is over 32 MB. Add a smaller image.`,
});

/**
 * How long after a send the composer waits for the engine to take the image before saying it was not used. The take
 * still works after this; it only decides when the line appears.
 */
export const ASK_REFERENCE_UNUSED_AFTER_MS = 2500;

/** The engine refuses larger reference files, so the composer refuses them before showing them as attached. */
export const ASK_REFERENCE_ATTACHMENT_MAX_BYTES = 32 * 1024 * 1024;

/** What the person said the attached image is for, by one tap beside the pill. */
export type AskReferenceUse = keyof typeof ASK_REFERENCE_DROP_COPY.uses;
export const ASK_REFERENCE_USES: readonly AskReferenceUse[] = Object.freeze(['match-look', 'background', 'insert']);

/**
 * Where Send would take the words in the box right now, as the host reads it for its route line: `engine` when the
 * image engine would answer (and so take the attached image), `device` when Ask answers here, null when not known.
 * `ask`: the line under the box says that the image goes, and the press sends it. `ask-unsaid`: it would go, and no line has said so yet.
 */
export type AskReferenceRoute = 'engine' | 'device' | 'ask' | 'ask-unsaid' | null;

/**
 * The pill's second line. It is said only for a route the host has read; an unknown route says nothing rather than
 * promise the image stays here, because the engine may still take it after the person's own Start.
 */
export function askReferenceRouteLine(route: AskReferenceRoute | undefined): string | null {
  if (route === 'engine') return ASK_REFERENCE_DROP_COPY.sent;
  if (route === 'device') return ASK_REFERENCE_DROP_COPY.stays;
  if (route === 'ask') return ASK_REFERENCE_DROP_COPY.goes;
  return null;
}

type Slot<T> = Readonly<{ documentId: string } & T> | null;

interface AskReferenceAttachmentRawState {
  /** `askedFor`: the box had asked for an image for these `words`, while it said `box`, when this one was added. */
  readonly staged: Slot<{ attachment: AskReferenceAttachment; unused?: boolean; use?: AskReferenceUse; askedFor?: Readonly<{ words: string; box: string }> }>;
  /** `turn` is the thread's record of this send (`askTurnInputs`), which says whether the image went once that is known. */
  readonly submitted: Slot<{ attachment: AskReferenceAttachment; words: string; turn: number }>;
}

const EMPTY: AskReferenceAttachmentRawState = Object.freeze({ staged: null, submitted: null });
let state: AskReferenceAttachmentRawState = EMPTY;
const listeners = new Set<() => void>();
let unsubscribeDocument: (() => void) | null = null;
let watchedDocumentId: string | null = null;
let unusedTimer: ReturnType<typeof setTimeout> | null = null;
// Bumped by every stage or removal, so a file still being read for a drop never lands over a newer choice.
let attachSequence = 0;
/** The hand-off the engine's panel took last, for a Send card that closed unsent before it had read the image. */
let lastTaken: AskReferenceAttachmentRawState['submitted'] = null;
/** The request refused because its words mean an image and none is there for it, with the box's words at that moment. */
let missing: Slot<{ words: string; box: string }> = null;
/** The box's words when a use last wrote its sentence into them: their "this image" is an added one, whatever else they say. */
let written: Slot<{ text: string }> = null;

function stopUnusedTimer(): void {
  if (unusedTimer !== null) clearTimeout(unusedTimer);
  unusedTimer = null;
}

function emit(): void {
  for (const listener of [...listeners]) listener();
}

function write(next: AskReferenceAttachmentRawState): void {
  if (next.staged === state.staged && next.submitted === state.submitted) return;
  // A hand-off dropped here was never taken; `takeAskReference` notes its take after its own write.
  if (state.submitted && next.submitted !== state.submitted) noteAskTurnImage(state.submitted.turn, 'left');
  state = next.staged === null && next.submitted === null ? EMPTY : next;
  emit();
}

function clearMissing(): void {
  if (missing === null) return;
  missing = null;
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
    lastTaken = written = null;
    clearMissing();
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
  attachSequence += 1;
  watchDocument();
  const askedFor = missing?.documentId === documentId ? Object.freeze({ words: missing.words, box: missing.box }) : undefined;
  clearMissing();
  write({ staged: Object.freeze({ documentId, attachment: Object.freeze({ ...attachment }), askedFor }), submitted: null });
}

/** Removes the attachment for one document, or every attachment when no document is named. */
export function clearAskReference(documentId?: string | null): void {
  attachSequence += 1;
  if (documentId === undefined) { write(EMPTY); return; }
  write({
    staged: state.staged?.documentId === documentId ? null : state.staged,
    submitted: state.submitted?.documentId === documentId ? null : state.submitted,
  });
}

/**
 * Called by the composer on every send, whatever the message turns out to be. If an image is attached, the engine
 * may take it for exactly these words; the pill stays until it does. When nothing takes it within
 * ASK_REFERENCE_UNUSED_AFTER_MS the pill is marked unused, so the composer can say the image was not used. A send
 * without an attachment drops any earlier hand-off, so a second request never inherits the first one's image.
 */
export function handoffAskReferenceOnSubmit(documentId: string | null, words: string): void {
  stopUnusedTimer();
  clearMissing();
  const staged = documentId !== null && state.staged?.documentId === documentId ? state.staged : null;
  if (!staged) { forgetAskTurnImage(); write({ staged: state.staged, submitted: null }); return; }
  const submitted = Object.freeze({ documentId: staged.documentId, attachment: staged.attachment, words,
    turn: openAskTurnImage(staged.documentId, words, staged.attachment.name) });
  write({ staged: staged.unused ? Object.freeze({ documentId: staged.documentId, attachment: staged.attachment, use: staged.use }) : staged, submitted });
  unusedTimer = setTimeout(() => {
    unusedTimer = null;
    const current = state.staged;
    if (state.submitted !== submitted || current?.attachment !== submitted.attachment) return;
    noteAskTurnImage(submitted.turn, 'left');
    write({ staged: Object.freeze({ ...current, unused: true }), submitted });
  }, ASK_REFERENCE_UNUSED_AFTER_MS);
}

/** The press with these words sent nothing, and they stand in the box still: their image was not handed over either. */
export function withdrawAskReference(documentId: string | null, words: string): void {
  if (!peekAskReference(documentId, words)) return;
  stopUnusedTimer();
  forgetAskTurnImage();
  write({ staged: state.staged, submitted: null });
}

/** The sent attachment for this document and these words, without taking it. */
export function peekAskReference(documentId: string | null, words: string): AskReferenceAttachment | null {
  const submitted = state.submitted;
  if (!documentId || !submitted || submitted.documentId !== documentId || !sameWords(submitted.words, words)) return null;
  return submitted.attachment;
}

/**
 * Returns the sent attachment for this document and these words once, and forgets it. Being taken is the only way
 * a send clears the composer's pill; a different image attached since then stays.
 */
export function takeAskReference(documentId: string | null, words: string): AskReferenceAttachment | null {
  const attachment = peekAskReference(documentId, words);
  if (!attachment) return null;
  const turn = state.submitted!.turn;
  lastTaken = state.submitted;
  stopUnusedTimer();
  write({ staged: state.staged?.attachment === attachment ? null : state.staged, submitted: null });
  noteAskTurnImage(turn, 'waiting');
  return attachment;
}

/**
 * Hands the image that went with `takenFor` over once more, now for `words`: its Send card closed unsent before the
 * image was read, so the card that opens again reads it itself. An image that was read comes back with the card instead.
 */
export function handBackAskReference(documentId: string | null, takenFor: string, words: string): void {
  if (documentId === null || lastTaken?.documentId !== documentId || !sameWords(lastTaken.words, takenFor) || peekAskReference(documentId, words)) return;
  write({ staged: state.staged, submitted: Object.freeze({ ...lastTaken, words }) });
}

/** Whether these words are a part of the message the image in the box was sent with, which Ask answered without it. */
function isPartOfSent(words: string): boolean {
  const { staged, submitted } = state;
  return submitted !== null && submitted.attachment === staged?.attachment && submitted.words.toLowerCase().includes(words.trim().toLowerCase());
}

/**
 * Whether the image in the box goes with `words` that leave for the engine while the box says `box`: they are the box's
 * own, a part of the message it was sent with, or the request the box asked for it for. In an empty box no words claim
 * it, so there a request that is `without` one takes it. Never give it to any other request: the words it was added for
 * would then go, and could start at once, without it.
 */
function boxImageGoesWith(documentId: string | null, words: string, box: string, without: boolean): boolean {
  const { staged } = state;
  if (documentId === null || staged?.documentId !== documentId || !words.trim()) return false;
  return sameWords(words, box) || isPartOfSent(words) || staged.askedFor?.box === box && sameWords(staged.askedFor.words, words)
    || without && !box.trim();
}

/**
 * Whether there is an added image for `words` that mean one: it went with these very words, it goes with them from the
 * box, or it can be handed back from the Send card `takenFor` was sent with. Changes nothing.
 */
export function hasAskReferenceFor(documentId: string | null, words: string, box: string, takenFor?: string): boolean {
  return peekAskReference(documentId, words) !== null || boxImageGoesWith(documentId, words, box, true)
    || takenFor !== undefined && documentId !== null && lastTaken?.documentId === documentId && sameWords(lastTaken.words, takenFor);
}

/** Lets the image in the box go to the engine with words that were not sent from the box as they are, when it goes with them. */
export function carryAskReference(documentId: string | null, words: string, box: string, without: boolean): void {
  if (peekAskReference(documentId, words) || !boxImageGoesWith(documentId, words, box, without)) return;
  if (isPartOfSent(words)) write({ staged: state.staged, submitted: Object.freeze({ ...state.submitted!, words }) });
  else handoffAskReferenceOnSubmit(documentId, words);
}

/** The host refused `words` that mean an image and have none: the box asks for it until an image is added or what it says (`box`) changes. */
export function askForReference(documentId: string | null, words: string, box: string): void {
  if (documentId === null) return;
  watchDocument();
  missing = Object.freeze({ documentId, words, box });
  emit();
}

/** Whether the box still holds the words it was refused with, so it asks for the image they mean. */
export function useAskReferenceMissing(documentId: string | null, box: string): boolean {
  const asked = useSyncExternalStore(subscribe, () => missing, () => missing);
  return documentId !== null && asked?.documentId === documentId && asked.box === box;
}

/** What the composer shows as attached for this document. */
export function useStagedAskReference(documentId: string | null): AskReferenceAttachment | null {
  const raw = useSyncExternalStore(subscribe, getState, getState);
  return documentId !== null && raw.staged?.documentId === documentId ? raw.staged.attachment : null;
}

/** Whether the attached image went with a send that was answered without it (for example on the device). */
export function useAskReferenceUnused(documentId: string | null): boolean {
  const raw = useSyncExternalStore(subscribe, getState, getState);
  return documentId !== null && raw.staged?.documentId === documentId && raw.staged.unused === true;
}

/** The use last chosen for the attached image of this document, or null. */
export function useAskReferenceUse(documentId: string | null): AskReferenceUse | null {
  const raw = useSyncExternalStore(subscribe, getState, getState);
  return documentId !== null && raw.staged?.documentId === documentId ? raw.staged.use ?? null : null;
}

const USE_SENTENCES: readonly string[] = ASK_REFERENCE_USES.map(use => ASK_REFERENCE_DROP_COPY.uses[use].sentence);

/**
 * The box's words after choosing a use. An empty box, or one holding only another use's sentence, becomes this use's
 * sentence; words the person wrote themselves are kept and the sentence follows them.
 */
export function askReferenceUseText(use: AskReferenceUse, current: string): string {
  const sentence = ASK_REFERENCE_DROP_COPY.uses[use].sentence;
  const own = current.trim();
  if (own.length === 0 || USE_SENTENCES.includes(own)) return sentence;
  return `${own}${/[.!?]$/.test(own) ? '' : '.'} ${sentence}`;
}

/**
 * One tap on a use: remembers it on the attached image and writes its sentence into the box through `setText`, then
 * puts the caret at the end of `field` once the box has re-rendered. It never sends and never hands the image over:
 * the person's own Send does that. Returns false, writing nothing, when no image is attached for this document.
 */
export function chooseAskReferenceUse(documentId: string | null, use: AskReferenceUse, current: string, setText: (text: string) => void,
  field?: HTMLTextAreaElement | null): boolean {
  const staged = state.staged;
  if (documentId === null || staged?.documentId !== documentId) return false;
  if (staged.use !== use) write({ staged: Object.freeze({ ...staged, use }), submitted: state.submitted });
  const text = askReferenceUseText(use, current);
  written = Object.freeze({ documentId, text });
  setText(text);
  if (field) {
    const place = () => {
      if (!field.isConnected) return;
      field.focus({ preventScroll: true });
      field.setSelectionRange(field.value.length, field.value.length);
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(place); else place();
  }
  return true;
}

/** Whether these are the words a use wrote for an image added to this document, so they mean it even once it is removed. */
export function writtenForReference(documentId: string | null, words: string): boolean {
  return documentId !== null && written?.documentId === documentId && sameWords(written.text, words);
}

export type AskReferenceAttachOutcome = 'staged' | 'unreadable' | 'too-large' | 'superseded';

/**
 * Attaches a file handed over outside the composer (a drop on Ask's panel or on "Add to Ask" over the photo). The size
 * is read on the device first; a stage, a removal or another open photo in the meantime wins, and the file is dropped.
 */
export async function attachAskReferenceFile(documentId: string, file: File): Promise<AskReferenceAttachOutcome> {
  const sequence = ++attachSequence;
  if (file.size > ASK_REFERENCE_ATTACHMENT_MAX_BYTES) return 'too-large';
  const size = await readAskReferenceImageDimensions(file).catch(() => null);
  const open = useEditorStore.getState().document?.id ?? null;
  if (sequence !== attachSequence || (open !== null && open !== documentId)) return 'superseded';
  if (!size) return 'unreadable';
  const name = file.name || 'image';
  stageAskReference(documentId, { file, name, width: size.width, height: size.height });
  return 'staged';
}

/** Test cleanup: forgets every attachment and stops watching the open document. */
export function resetAskReferenceAttachmentState(): void {
  stopUnusedTimer();
  unsubscribeDocument?.();
  unsubscribeDocument = null;
  watchedDocumentId = null;
  lastTaken = written = null;
  clearMissing();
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
