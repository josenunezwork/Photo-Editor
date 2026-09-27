import { useCallback, useEffect, useRef, useState } from 'react';

import type { ColorRangeSettings } from '@/lib/color/colorRange';
import type { PixelBuffer } from '@/lib/export/encode';
import type { Selection } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { ColorRangeDialog } from '@/ui/dialogs/ColorRangeDialog';
import {
  colorRangeSelectionFromPixels,
  useColorRangeDialogStore,
} from '@/ui/dialogs/colorRangeDialogStore';

/** Live-preview debounce; a full-document by-colour scan is CPU work. */
const COLOR_RANGE_PREVIEW_DEBOUNCE_MS = 150;
const COLOR_RANGE_SAMPLE_ERROR = 'Color Range needs a rendered document to sample.';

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
  // One composite readback per dialog session; parameter tweaks reuse it.
  const pixelsRef = useRef<PixelBuffer | null>(null);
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
  }, [open, session]);

  const handleOpenChange = useCallback((nextOpen: boolean) => {
    if (!nextOpen) {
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

    const timer = window.setTimeout(() => {
      const selection = computeSelection(settings);
      actions?.previewSelectionOverlay(selection);
      setPreviewBounds(selection?.bounds ?? null);
    }, COLOR_RANGE_PREVIEW_DEBOUNCE_MS);

    return () => window.clearTimeout(timer);
  }, [actions, computeSelection, open, session, setPreviewBounds, settings]);

  useEffect(() => {
    // Development StrictMode probes effects with setup → cleanup → setup.
    // Defer the durable store reset so the second setup can reclaim this Host;
    // a real last unmount still closes the dialog in the following microtask.
    hostActiveRef.current = true;
    return () => {
      hostActiveRef.current = false;
      pixelsRef.current = null;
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
    const selection = computeSelection(settings);

    if (selection) {
      useEditorStore.getState().applySelection(selection, settings.mode, 'Color range select');
      closeDialog();
      return;
    }

    setSubmitError({ message: COLOR_RANGE_SAMPLE_ERROR, session });
    actions?.showToast(COLOR_RANGE_SAMPLE_ERROR, 'error');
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
