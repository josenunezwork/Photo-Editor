/**
 * Per-step contexts while recording (plan rec-automate, rec-wire follow-up 1). Each new history entry at index i gets
 * the context of the document just before it: its layers and the active selection. Pure: the host feeds it store
 * transitions. The role atlas of a step is read from the before-document's pixels by the host, which hands it in
 * with `setRecordedStepAtlasV1` keyed by that document's revision; a step without one keeps role rules off and
 * selection, canvas and text rules on.
 */

import type { PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
import { adjustmentLayerAddedByV1 } from '@/lib/automation/recorded/recordedFromHistory';
import type { RecordedStepContextsV1 } from '@/lib/automation/recorded/recordedGeneralize';
import { buildRecordedStepContextV1, type RecordedContextDocumentV1, type RecordedStepContextV1 } from '@/lib/automation/recorded/recordedStepContext';
import { readHistoryRecipeMintTransitionV1 } from '@/lib/automation/recipe/historyRecipeMintWitness';
import type { Document } from '@/model/Document';
import type { Command } from '@/state/history';

export interface RecordedContextCaptureV1 {
  readonly documentId: string;
  readonly contexts: Map<number, RecordedStepContextV1>;
  /** What each context was built from, so it can be rebuilt with its atlas; follows the context through re-alignment. */
  readonly inputs: WeakMap<RecordedStepContextV1, Readonly<{ document: Document; revision: number }>>;
  /** Role atlases by before-document revision. */
  readonly atlases: Map<number, PartAtlas>;
}

/**
 * `entries`: the undo stack when the recording starts. Looks already in it may be tuned while recording, and where they
 * apply was set when they were added, so those entries get their context now.
 */
export function startRecordedContextCaptureV1(documentId: string, entries: readonly Command[] = []): RecordedContextCaptureV1 {
  const capture: RecordedContextCaptureV1 = { documentId, contexts: new Map(), inputs: new WeakMap(), atlases: new Map() };
  entries.forEach((entry, index) => {
    if (!adjustmentLayerAddedByV1(entry)) return;
    const before = readHistoryRecipeMintTransitionV1(entry.recipeMintWitness, entry)?.before;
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

/** The role atlas read from the pixels of `documentId` at `revision`; used by the step that starts from it. */
export function setRecordedStepAtlasV1(capture: RecordedContextCaptureV1, documentId: string, revision: number, atlas: PartAtlas): void {
  if (documentId !== capture.documentId) return;
  capture.atlases.set(revision, atlas);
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
    // A coalesced push replaces the top entry in place (same key, everything below identical): keep every context.
    if (old.length > 0 && next.length === old.length) {
      const oldTop = old[old.length - 1];
      const newTop = next[next.length - 1];
      const key = newTop?.coalesceKey;
      if (oldTop !== newTop && key && oldTop?.coalesceKey === key && old.slice(0, -1).every((entry, i) => entry === next[i])) return;
    }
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
    // The store publishes a command's document before its History entry, so `before.document` is already the result. That
    // only loses something when the command cleared the selection (a new adjustment layer takes it as its mask).
    const minted = before.document?.selection ? null : readHistoryRecipeMintTransitionV1(top.recipeMintWitness, top)?.before;
    before = { document: minted?.selection ? minted : before.document, length: next.length - 1 };
  } else if (after.length !== before.length + 1) return;
  const document = before.document;
  if (!document || document.id !== capture.documentId || after.document?.id !== capture.documentId) return;
  captureContext(capture, before.length, document);
}

/** The layer facts the context reads, in its own size convention. */
export function contextDocumentOf(document: Document): RecordedContextDocumentV1 {
  return {
    width: document.width,
    height: document.height,
    layers: document.layers.map((layer) => ({
      type: layer.type, visible: layer.visible, opacity: layer.opacity, blendMode: layer.blendMode,
      offset: { x: layer.offset.x, y: layer.offset.y }, size: { width: layer.size.w, height: layer.size.h },
    })),
  };
}

export function recordedContextsOfV1(capture: RecordedContextCaptureV1): RecordedStepContextsV1 {
  const out = new Map<number, RecordedStepContextV1>();
  for (const [index, context] of capture.contexts) {
    const input = capture.inputs.get(context);
    const atlas = input ? capture.atlases.get(input.revision) : undefined;
    if (!input || !atlas) {
      out.set(index, context);
      continue;
    }
    try {
      out.set(index, buildRecordedStepContextV1(contextDocumentOf(input.document), input.document.selection, atlas));
    } catch {
      out.set(index, context);
    }
  }
  return out;
}
