import { useCallback, useLayoutEffect, useRef, useState } from 'react';

import { exportSourceMatches, type ExportSourceExpectation, type ExportSourceSummary } from '@/lib/export/exportSource';
import { activeLayerOf } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

export interface ExportDialogVisit { readonly active: boolean }
export interface ExportSourceReview {
  readonly generation: number;
  readonly summary: Readonly<ExportSourceSummary>;
  readonly expectation: ExportSourceExpectation;
}
interface OwnedReview extends ExportSourceReview {
  expectation: Omit<ExportSourceExpectation, 'retired'> & { retired: boolean };
}

function captureSource(generation: number): OwnedReview | null {
  const { document, documentReplacementEpoch } = useEditorStore.getState();
  if (!document) return null;
  const layer = activeLayerOf(document);
  return {
    generation,
    expectation: { document: new WeakRef(document), replacementEpoch: documentReplacementEpoch, retired: false },
    summary: Object.freeze({
      documentId: document.id, documentRevision: document.revision, documentName: document.name,
      documentWidth: document.width, documentHeight: document.height, documentDpi: document.dpi,
      activeLayerId: layer?.id ?? null, activeLayerName: layer?.name ?? null,
      activeLayerExportable: Boolean(layer && layer.type !== 'adjustment'), hasSelection: Boolean(document.selection?.bounds),
    }),
  };
}

/** The scoped observer retires even an away-and-back source before React can batch it away. */
export function useExportSourceReview(open: boolean, visit: ExportDialogVisit, onRetire: () => void) {
  const currentRef = useRef<OwnedReview | null>(null);
  const generationRef = useRef(0);
  const [view, setView] = useState<{ review: ExportSourceReview | null; stale: boolean; capturedVisit: ExportDialogVisit | null }>({ review: null, stale: false, capturedVisit: null });

  const retire = useCallback(() => {
    const current = currentRef.current;
    if (!current || current.expectation.retired) return;
    current.expectation.retired = true;
    onRetire();
    setView((view) => ({ ...view, review: current, stale: true }));
  }, [onRetire]);

  const refresh = useCallback(() => {
    if (!open || !visit.active) return;
    const previous = currentRef.current;
    if (previous) previous.expectation.retired = true;
    onRetire();
    const review = captureSource(++generationRef.current);
    currentRef.current = review;
    setView({ review, stale: false, capturedVisit: visit });
  }, [onRetire, open, visit]);

  useLayoutEffect(() => {
    if (!open || !visit.active) return;
    let bridgeLost = useEditorStore.getState().resourceBridge === null;
    const unsubscribe = useEditorStore.subscribe((state) => {
      const current = currentRef.current;
      if (current && !exportSourceMatches(current.expectation, state.document, state.documentReplacementEpoch)) { retire(); return; }
      if (state.resourceBridge === null) { bridgeLost = true; return; }
      if (bridgeLost) { bridgeLost = false; refresh(); }
    });
    refresh();
    return () => {
      unsubscribe();
      const current = currentRef.current;
      if (current) current.expectation.retired = true;
      currentRef.current = null;
      onRetire();
    };
  }, [onRetire, open, refresh, retire, visit]);

  const isCurrent = useCallback((review: ExportSourceReview | null): review is ExportSourceReview => {
    const state = useEditorStore.getState();
    return open && visit.active && review !== null && review === currentRef.current
      && exportSourceMatches(review.expectation, state.document, state.documentReplacementEpoch);
  }, [open, visit]);

  return { ...view, refresh, isCurrent };
}
