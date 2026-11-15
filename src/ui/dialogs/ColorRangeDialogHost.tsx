import { useCallback, useEffect, useRef, useState } from 'react';

import type { ColorRangeSettings } from '@/lib/color/colorRange';
import type { PixelBuffer } from '@/lib/export/encode';
import { combineSelectionsOwned, type Selection } from '@/model/Selection';
import { attachCombinedSelectionBlockSummary } from '@/model/selectionBlockSummary';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { ColorRangeDialog } from '@/ui/dialogs/ColorRangeDialog';
import { COLOR_RANGE_SAMPLE_ERROR } from './colorRangeDialogCopy';
import {
  colorRangeSelectionFromPixels,
  useColorRangeDialogStore,
} from '@/ui/dialogs/colorRangeDialogStore';

/** Live-preview debounce; a full-document by-colour scan is CPU work. */
const COLOR_RANGE_PREVIEW_DEBOUNCE_MS = 150;

/**
 * Store-owned Select ▸ Color Range lifecycle. MenuBar mounts this component
 * with zero props; the presentational leaf stays independently testable.
 */
export function ColorRangeDialogHost() {
  const actions = useCanvasActions();
  const documentHeight = useEditorStore((state) => state.document?.height ?? null);
  const documentWidth = useEditorStore((state) => state.document?.width ?? null);
  const open = useColorRangeDialogStore((state) => state.open);
  const previewBounds = useColorRangeDialogStore((state) => state.previewBounds);
  const session = useColorRangeDialogStore((state) => state.session);
  const settings = useColorRangeDialogStore((state) => state.settings);
  const closeDialog = useColorRangeDialogStore((state) => state.closeDialog);
  const setOpen = useColorRangeDialogStore((state) => state.setOpen);
  const setPreviewBounds = useColorRangeDialogStore((state) => state.setPreviewBounds);
  const updateSettings = useColorRangeDialogStore((state) => state.updateSettings);
  const [submitError, setSubmitError] = useState<{ message: string; session: number } | null>(null);
  // One composite readback per dialog session when running on the sync fallback.
  const pixelsRef = useRef<PixelBuffer | null>(null);
  const submitAbortRef = useRef<AbortController | null>(null);
  const hostActiveRef = useRef(false);

  const computeSelection = useCallback((nextSettings: ColorRangeSettings): Selection | null => {
    if (!useEditorStore.getState().document) {
      return null;
    }

    const pixels = pixelsRef.current ?? actions?.sampleMergedPixels() ?? null;

    if (!pixels) {
      return null;
    }

    pixelsRef.current = pixels;
    return colorRangeSelectionFromPixels(pixels, nextSettings);
  }, [actions]);

  useEffect(() => {
    pixelsRef.current = null;
    submitAbortRef.current?.abort();
    submitAbortRef.current = null;
  }, [open, session]);

  const handleOpenChange = useCallback((nextOpen: boolean) => {
    if (!nextOpen) {
      submitAbortRef.current?.abort();
      submitAbortRef.current = null;
      setSubmitError(null);
    }
    setOpen(nextOpen);
  }, [setOpen]);

  const handleSettingsChange = useCallback((patch: Partial<ColorRangeSettings>) => {
    setSubmitError(null);
    updateSettings(patch);
  }, [updateSettings]);

  // Presentation-only canvas preview. document.selection and History move
  // exactly once, when the operator submits.
  useEffect(() => {
    if (!open) {
      actions?.previewSelectionOverlay(null);
      return;
    }

    const computeAsync = actions?.computeColorRangeSelectionAsync;
    if (!computeAsync) {
      const timer = window.setTimeout(() => {
        const selection = computeSelection(settings);
        actions?.previewSelectionOverlay(selection);
        setPreviewBounds(selection?.bounds ?? null);
      }, COLOR_RANGE_PREVIEW_DEBOUNCE_MS);

      return () => window.clearTimeout(timer);
    }

    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void computeAsync(settings, controller.signal).then((selection) => {
        if (controller.signal.aborted) {
          return;
        }
        const liveStore = useColorRangeDialogStore.getState();
        if (!liveStore.open || liveStore.session !== session) {
          return;
        }
        actions.previewSelectionOverlay(selection);
        setPreviewBounds(selection?.bounds ?? null);
      });
    }, COLOR_RANGE_PREVIEW_DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [actions, computeSelection, open, session, setPreviewBounds, settings]);

  useEffect(() => {
    // Development StrictMode probes effects with setup → cleanup → setup.
    // Defer the durable store reset so the second setup can reclaim this Host;
    // a real last unmount still closes the dialog in the following microtask.
    hostActiveRef.current = true;
    return () => {
      hostActiveRef.current = false;
      pixelsRef.current = null;
      submitAbortRef.current?.abort();
      submitAbortRef.current = null;
      const sessionAtUnmount = useColorRangeDialogStore.getState().session;
      queueMicrotask(() => {
        const store = useColorRangeDialogStore.getState();

        if (!hostActiveRef.current && store.session === sessionAtUnmount) {
          store.closeDialog();
        }
      });
    };
  }, []);

  const submit = useCallback(() => {
    setSubmitError(null);
    const computeAsync = actions?.computeColorRangeSelectionAsync;

    if (!computeAsync) {
      const selection = computeSelection(settings);

      if (selection) {
        useEditorStore.getState().applySelection(selection, settings.mode, 'Color range select');
        closeDialog();
        return;
      }

      setSubmitError({ message: COLOR_RANGE_SAMPLE_ERROR, session });
      actions?.showToast(COLOR_RANGE_SAMPLE_ERROR, 'error');
      return;
    }

    const expectedDocument = useEditorStore.getState().document;
    if (!expectedDocument) {
      setSubmitError({ message: COLOR_RANGE_SAMPLE_ERROR, session });
      actions?.showToast(COLOR_RANGE_SAMPLE_ERROR, 'error');
      return;
    }

    submitAbortRef.current?.abort();
    const controller = new AbortController();
    submitAbortRef.current = controller;

    void computeAsync(settings, controller.signal).then((selection) => {
      if (controller.signal.aborted || submitAbortRef.current !== controller) {
        return;
      }
      submitAbortRef.current = null;
      const store = useEditorStore.getState();
      if (!selection || store.document !== expectedDocument) {
        if (!selection) {
          setSubmitError({ message: COLOR_RANGE_SAMPLE_ERROR, session });
          actions.showToast(COLOR_RANGE_SAMPLE_ERROR, 'error');
        }
        return;
      }

      const combined = combineSelectionsOwned(
        expectedDocument.selection,
        selection,
        settings.mode,
        expectedDocument.width,
        expectedDocument.height,
      );
      attachCombinedSelectionBlockSummary(expectedDocument.selection, selection, combined, settings.mode);
      store.setSelectionDirect(combined, 'Color range select');
      closeDialog();
    });
  }, [actions, closeDialog, computeSelection, session, settings]);

  return (
    <ColorRangeDialog
      documentHeight={documentHeight}
      documentWidth={documentWidth}
      onOpenChange={handleOpenChange}
      onSettingsChange={handleSettingsChange}
      onSubmit={submit}
      open={open}
      previewBounds={previewBounds}
      settings={settings}
      submitError={open && submitError?.session === session ? submitError.message : null}
    />
  );
}
