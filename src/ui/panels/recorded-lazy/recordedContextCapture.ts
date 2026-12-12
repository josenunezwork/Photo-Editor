/**
 * Per-step contexts while recording (plan rec-automate, rec-wire follow-up 1). Each new history entry at index i gets
 * the context of the document just before it: its layers and the active selection. Pure: the host feeds it store
 * transitions. The role atlas is not computed here (it needs segmentation); a null atlas keeps role rules off and
 * selection, canvas and text rules on.
 */

import type { RecordedStepContextsV1 } from '@/lib/automation/recorded/recordedGeneralize';
import { buildRecordedStepContextV1, type RecordedContextDocumentV1, type RecordedStepContextV1 } from '@/lib/automation/recorded/recordedStepContext';
import type { Document } from '@/model/Document';
import type { Command } from '@/state/history';

export interface RecordedContextCaptureV1 {
  readonly documentId: string;
  readonly contexts: Map<number, RecordedStepContextV1>;
}

export function startRecordedContextCaptureV1(documentId: string): RecordedContextCaptureV1 {
  return { documentId, contexts: new Map() };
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
    before = { document: before.document, length: next.length - 1 };
  } else if (after.length !== before.length + 1) return;
  const document = before.document;
  if (!document || document.id !== capture.documentId || after.document?.id !== capture.documentId) return;
  try {
    capture.contexts.set(before.length, buildRecordedStepContextV1(contextDocumentOf(document), document.selection, null));
  } catch {
    // A document the context builder refuses leaves the step as recorded.
  }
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
  return new Map(capture.contexts);
}
