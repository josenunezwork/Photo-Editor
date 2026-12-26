/**
 * Per-step contexts while recording (plan rec-automate, rec-wire follow-up 1). Each new history entry at index i gets
 * the context of the document just before it: its layers and the active selection. Pure: the host feeds it store
 * transitions. The role atlas of a step is read from the before-document's pixels by the host, which hands it in
 * with `setRecordedStepAtlasV1` keyed by that document's revision; a step without one keeps role rules off and
 * selection, canvas and text rules on.
 */

import type { PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
import type { RecordedStepContextsV1 } from '@/lib/automation/recorded/recordedGeneralize';
import { buildRecordedStepContextV1, withRecordedAreaV1, type RecordedContextDocumentV1, type RecordedStepContextV1 } from '@/lib/automation/recorded/recordedStepContext';
import { layerContentBounds } from '@/lib/layer/layerContentBounds';
import type { Document } from '@/model/Document';
import type { Command } from '@/state/history';
import { maskOriginOf } from '@/state/maskOrigins';

import type { RecordedChangeV1 } from './recordedHandWork';

export interface RecordedContextCaptureV1 {
  readonly documentId: string;
  readonly contexts: Map<number, RecordedStepContextV1>;
  /** What each context was built from, so it can be rebuilt with its atlas; follows the context through re-alignment. */
  readonly inputs: WeakMap<RecordedStepContextV1, Readonly<{ document: Document; revision: number }>>;
  /** Role atlases by before-document revision. */
  readonly atlases: Map<number, PartAtlas>;
  /** The photo before and after each command. */
  readonly changes: WeakMap<Command, RecordedChangeV1>;
}

/**
 * `entries`: the undo stack when the recording starts. A look already in it may be tuned while recording, and its area
 * is the selection its mask was made from, so those entries get their context now.
 */
export function startRecordedContextCaptureV1(documentId: string, entries: readonly Command[] = []): RecordedContextCaptureV1 {
  const capture: RecordedContextCaptureV1 = { documentId, contexts: new Map(), inputs: new WeakMap(), atlases: new Map(), changes: new WeakMap() };
  entries.forEach((entry, index) => {
    const before = maskOriginOf(entry)?.before;
    if (before?.id === documentId) captureContext(capture, index, before);
  });
  return capture;
}

function captureContext(capture: RecordedContextCaptureV1, index: number, document: Document): void {
  try {
    const context = buildRecordedStepContextV1(contextDocumentOf(document), document.selection, null);
    capture.inputs.set(context, { document, revision: document.revision });
    capture.contexts.set(index, context);
  } catch {
    // A document the context builder refuses leaves the step as recorded.
  }
}

/** The recording as it stands, whatever is done to the photo next. One past its last entry is the photo as it is now. */
export function standingRecordedCaptureV1(capture: RecordedContextCaptureV1, length: number, now: Document): RecordedContextCaptureV1 {
  const kept = { ...capture, atlases: new Map(capture.atlases), contexts: new Map(capture.contexts) };
  captureContext(kept, length, now);
  return kept;
}

/** The role atlas read from the pixels of `documentId` at `revision`; used by the step that starts from it. */
export function setRecordedStepAtlasV1(capture: RecordedContextCaptureV1, documentId: string, revision: number, atlas: PartAtlas): void {
  if (documentId !== capture.documentId) return;
  capture.atlases.set(revision, atlas);
}

/** Whether the newest command took the place of the one before it, as each step of one drag of a slider does. */
function replacesTop(old: readonly (Command | undefined)[], next: readonly (Command | undefined)[]): boolean {
  const oldTop = old.at(-1), newTop = next.at(-1), key = newTop?.coalesceKey;
  return old.length > 0 && next.length === old.length && oldTop !== newTop && Boolean(key) && oldTop?.coalesceKey === key
    && old.slice(0, -1).every((entry, index) => entry === next[index]);
}

/**
 * Keeps what the newest command changed. `settled` is the photo as it was when the undo stack last changed: a drag, and
 * a command's own document, are shown before the stack has the command.
 */
export function observeRecordedChangeV1({ changes }: RecordedContextCaptureV1, before: Readonly<{ entries: readonly Command[]; settled: Document }>,
  after: Readonly<{ entries: readonly Command[]; document: Document }>): void {
  const top = after.entries.at(-1), old = before.entries.at(-1);
  if (!top || changes.has(top) || before.entries.includes(top)) return;
  const was = replacesTop(before.entries, after.entries) && old ? changes.get(old)?.before : before.settled;
  if (was) changes.set(top, { before: was, after: after.document });
}

/** One side of a store transition; `entries` is the undo stack, used to tell a cap trim from a coalesced replace. */
export type RecordedTransitionSideV1 = Readonly<{ document: Document | null; length: number; entries?: readonly unknown[] }>;

/**
 * One store transition. A push (length n → n+1) records the before-document at index n; an undo or a branch drops
 * every context at or past the new length, so a redone or replaced entry never keeps a stale context.
 */
export function observeRecordedTransitionV1(
  capture: RecordedContextCaptureV1,
  beforeState: RecordedTransitionSideV1,
  after: RecordedTransitionSideV1,
): void {
  let before = beforeState;
  // Revisions only grow along one line of history: an atlas above the state now shown was read from a state that
  // was undone, and a later edit will reuse its number for different pixels.
  const shown = after.document?.id === capture.documentId ? after.document.revision : undefined;
  if (shown !== undefined) {
    for (const revision of [...capture.atlases.keys()]) {
      if (revision > shown) capture.atlases.delete(revision);
    }
  }
  if (!(before.entries && after.entries)) {
    for (const index of [...capture.contexts.keys()]) {
      if (index >= after.length) capture.contexts.delete(index);
    }
  }
  if (before.entries && after.entries) {
    const old = before.entries as readonly (Command | undefined)[];
    const next = after.entries as readonly (Command | undefined)[];
    if (replacesTop(old, next)) return;
    // Otherwise re-align by entry identity: old index -> entry -> new index; evicted entries drop their context.
    const realigned: Array<readonly [number, RecordedStepContextV1]> = [];
    for (const [index, context] of capture.contexts) {
      const entry = old[index];
      const moved = entry === undefined ? -1 : next.indexOf(entry);
      if (moved >= 0) realigned.push([moved, context]);
    }
    capture.contexts.clear();
    for (const [index, context] of realigned) capture.contexts.set(index, context);
    const top = next[next.length - 1];
    if (!top || old.includes(top)) return;
    // The store publishes a command's document before its History entry, so `before.document` is already the result. A
    // mask made from the selection may have cleared it, so that entry keeps the document it was made on.
    before = { document: maskOriginOf(top)?.before ?? before.document, length: next.length - 1 };
  } else if (after.length !== before.length + 1) return;
  const document = before.document;
  if (!document || document.id !== capture.documentId || after.document?.id !== capture.documentId) return;
  captureContext(capture, before.length, document);
}

/** The layer facts the context reads, in its own size convention. A text layer is as large as the photo: its words say where it is. */
export function contextDocumentOf(document: Document): RecordedContextDocumentV1 {
  return {
    width: document.width,
    height: document.height,
    layers: document.layers.map((layer) => {
      const words = layer.text ? layerContentBounds(layer) : null;
      return {
        type: words ? 'text' : layer.type, visible: layer.visible, opacity: layer.opacity, blendMode: layer.blendMode,
        offset: words ? { x: words.x, y: words.y } : { x: layer.offset.x, y: layer.offset.y },
        size: words ? { width: words.w, height: words.h } : { width: layer.size.w, height: layer.size.h },
      };
    }),
  };
}

/** The photo as a run gets it: without the looks, masks, words, shapes and logos put on it. `key` is one for as long as nothing of it moves. */
export interface RecordedBarePhotoV1 {
  readonly document: Document;
  readonly key: string;
}

/** `putOn`: the pictures a person put on the photo. */
export function recordedBarePhotoV1(document: Document, putOn: ReadonlySet<string>): RecordedBarePhotoV1 {
  const layers = document.layers.filter((layer) => layer.type === 'raster' && layer.visible && !layer.text && !layer.vector && !putOn.has(layer.id))
    .map((layer) => ({ ...layer, effects: [], hasMask: false, parentId: null, styles: [] }));
  const key = JSON.stringify([document.width, document.height, ...layers.map(({ id, offset, quad, rotation, size }) => [id, offset, quad, rotation, size])]);
  return { document: { ...document, layers }, key };
}

/** The recorded texts, by the History index each repeats, and the photo it was put on. */
export function recordedTextPhotosV1(capture: RecordedContextCaptureV1, texts: ReadonlySet<number>, putOn: ReadonlySet<string>): readonly Readonly<{ index: number; key: string; revision: number }>[] {
  return [...capture.contexts].flatMap(([index, context]) => {
    const input = texts.has(index) ? capture.inputs.get(context) : undefined;
    return input ? [{ index, key: recordedBarePhotoV1(input.document, putOn).key, revision: input.revision }] : [];
  });
}

export function recordedContextsOfV1(capture: RecordedContextCaptureV1): RecordedStepContextsV1 {
  const out = new Map<number, RecordedStepContextV1>();
  for (const [index, context] of capture.contexts) {
    const input = capture.inputs.get(context);
    if (!input) {
      out.set(index, context);
      continue;
    }
    const { document: { selection }, document, revision } = input, atlas = capture.atlases.get(revision) ?? null;
    try {
      out.set(index, withRecordedAreaV1(atlas ? buildRecordedStepContextV1(contextDocumentOf(document), selection, atlas) : context, selection, atlas));
    } catch {
      out.set(index, context);
    }
  }
  return out;
}
