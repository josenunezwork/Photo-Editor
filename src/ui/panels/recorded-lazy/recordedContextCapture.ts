/**
 * Per-step contexts while recording (plan rec-automate, rec-wire follow-up 1). Each new history entry at index i gets
 * the context of the document just before it: its layers and the active selection. Pure: the host feeds it store
 * transitions. The role atlas is not computed here (it needs segmentation); a null atlas keeps role rules off and
 * selection, canvas and text rules on.
 */

import type { RecordedStepContextsV1 } from '@/lib/automation/recorded/recordedGeneralize';
import { buildRecordedStepContextV1, type RecordedContextDocumentV1, type RecordedStepContextV1 } from '@/lib/automation/recorded/recordedStepContext';
import type { Document } from '@/model/Document';

export interface RecordedContextCaptureV1 {
  readonly documentId: string;
  readonly contexts: Map<number, RecordedStepContextV1>;
}

export function startRecordedContextCaptureV1(documentId: string): RecordedContextCaptureV1 {
  return { documentId, contexts: new Map() };
}

/**
 * One store transition. A push (length n → n+1) records the before-document at index n; an undo or a branch drops
 * every context at or past the new length, so a redone or replaced entry never keeps a stale context.
 */
export function observeRecordedTransitionV1(
  capture: RecordedContextCaptureV1,
  beforeState: Readonly<{ document: Document | null; length: number }>,
  after: Readonly<{ document: Document | null; length: number }>,
): void {
  let before = beforeState;
  for (const index of [...capture.contexts.keys()]) {
    if (index >= after.length) capture.contexts.delete(index);
  }
  // A push at the history cap drops the oldest entry: the length stays, so every context moves down one.
  if (before.length > 0 && after.length === before.length) {
    const shifted = [...capture.contexts].filter(([index]) => index > 0).map(([index, context]) => [index - 1, context] as const);
    capture.contexts.clear();
    for (const [index, context] of shifted) capture.contexts.set(index, context);
    before = { document: before.document, length: before.length - 1 };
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
