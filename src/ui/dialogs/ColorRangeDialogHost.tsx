import { colorRangeSelectionFromPixels } from './colorRangeSelection';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { rgbaToHex } from '@/lib/color/color';
import { MAX_COLOR_RANGE_SAMPLES, type ColorRangeSample, type ColorRangeSettings } from '@/lib/color/colorRange';
import type { PixelBuffer } from '@/lib/export/exportFormats';
import { combineSelectionsOwned, type Selection } from '@/model/Selection';
import { attachCombinedSelectionBlockSummary } from '@/model/selectionBlockSummary';
import { useEditorStore } from '@/state/editorStore';
import { publishSelectionOverlayActive } from '@/lib/shell/canvasDraftPresence';
import { pixelFailureReason } from '@/state/graphicsMemoryNotice';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { canvasCursor } from '@/ui/canvas/cursors/canvasCursors';
import { samplePixels } from '@/ui/canvas/pixelOps/coverage';
import { ColorRangeDialog, type ColorPickKind, type PickModifiers } from '@/ui/dialogs/ColorRangeDialog';
import {
  COLOR_RANGE_COMPUTE_ERROR,
  COLOR_RANGE_DOCUMENT_CHANGED_ERROR,
  COLOR_RANGE_NO_MATCH_ERROR,
  COLOR_RANGE_SAMPLE_ERROR,
} from './colorRangeDialogCopy';
import {
  useColorRangeDialogStore,
} from '@/ui/dialogs/colorRangeDialogStore';
import { isOverCanvas, isPhotoSheetBackdrop, photoPointAt } from '@/ui/dialogs/photoSheet';

/** Live-preview debounce; a full-document by-colour scan is CPU work. */
const COLOR_RANGE_PREVIEW_DEBOUNCE_MS = 80;
/** Twice the dialog preview's width, for a 2x screen. */
const PREVIEW_PHOTO_EDGE = 640;

type EditorDocument = NonNullable<ReturnType<typeof useEditorStore.getState>['document']>;

function colorRangeMaskKey(settings: ColorRangeSettings): string {
  return `${settings.color}:${settings.criterion}:${settings.threshold}:${settings.feather}:${settings.antialias ? 1 : 0}:${(settings.samples ?? []).map(({ color, take }) => (take ? '-' : '+') + color).join('')}`;
}

/**
 * Store-owned Select ▸ Color Range lifecycle. MenuBar mounts this component
 * with zero props; the presentational leaf stays independently testable.
 */
export function ColorRangeDialogHost() {
  const actions = useCanvasActions();
  const sampleMergedPixels = actions?.sampleMergedPixels;
  const computeAsync = actions?.computeColorRangeSelectionAsync;
  const previewSelectionOverlay = actions?.previewSelectionOverlay;
  const documentHeight = useEditorStore((state) => state.document?.height ?? null);
  const documentName = useEditorStore((state) => state.document?.name ?? null);
  const documentWidth = useEditorStore((state) => state.document?.width ?? null);
  // Re-run the live preview when the photo changes under the open dialog (an Ask Keep, say).
  const liveDocument = useEditorStore((state) => state.document);
  const open = useColorRangeDialogStore((state) => state.open);
  const previewBounds = useColorRangeDialogStore((state) => state.previewBounds);
  const session = useColorRangeDialogStore((state) => state.session);
  const settings = useColorRangeDialogStore((state) => state.settings);
  const closeDialog = useColorRangeDialogStore((state) => state.closeDialog);
  const setOpen = useColorRangeDialogStore((state) => state.setOpen);
  const setPreviewBounds = useColorRangeDialogStore((state) => state.setPreviewBounds);
  const updateSettings = useColorRangeDialogStore((state) => state.updateSettings);
  const [submitError, setSubmitError] = useState<{ message: string; session: number } | null>(null);
  // In-memory match preview derived directly from the live preview selection (zero extra worker calls).
  const [previewState, setPreviewState] = useState<{ ready: boolean; selection: Selection | null }>({
    ready: false,
    selection: null,
  });
  // One composite readback per document while running on the sync fallback;
  // a different document object means the pixels are stale and get resampled.
  const pixelsRef = useRef<{ document: EditorDocument; pixels: PixelBuffer } | null>(null);
  const previewTimerRef = useRef<number | null>(null);
  const previewAbortRef = useRef<AbortController | null>(null);
  const latestPreviewRef = useRef<{
    document: EditorDocument;
    maskKey: string;
    selection: Selection;
    session: number;
  } | null>(null);
  const submitAbortRef = useRef<AbortController | null>(null);
  // Mirrors submitAbortRef for rendering: Select Colors is refused while a submit computes.
  const [submitting, setSubmitting] = useState(false);
  const [showOverlay, setShowOverlay] = useState(true);
  // Follows the ref when a match arrives, so "nothing matches" is never said of a color still being looked for.
  const touchedRef = useRef(false);
  const [untouched, setUntouched] = useState(true);
  /** A color was picked in this visit; until then the reference is only the foreground color. */
  const colorChosenRef = useRef(false);
  const [pickAs, setPickAs] = useState<ColorPickKind>('new');
  const pickAsRef = useRef(pickAs);
  pickAsRef.current = pickAs;
  const [photo, setPhoto] = useState<PixelBuffer | null>(null);
  const hostActiveRef = useRef(false);
  // The scan reads only these fields; Combine is applied at commit, so changing it keeps the scan.
  const { antialias, color, criterion, feather, samples, threshold } = settings;
  const scanSettings = useMemo<ColorRangeSettings>(
    () => ({ antialias, color, criterion, feather, mode: 'replace', samples, threshold }),
    [antialias, color, criterion, feather, samples, threshold],
  );

  const abortSubmit = useCallback(() => {
    submitAbortRef.current?.abort();
    submitAbortRef.current = null;
    setSubmitting(false);
  }, []);

  const cancelPendingPreview = useCallback(() => {
    if (previewTimerRef.current !== null) {
      window.clearTimeout(previewTimerRef.current);
      previewTimerRef.current = null;
    }
    previewAbortRef.current?.abort();
    previewAbortRef.current = null;
  }, []);

  const readPhoto = useCallback((): PixelBuffer | null => {
    const document = useEditorStore.getState().document;
    if (!document) {
      return null;
    }
    const cached = pixelsRef.current?.document === document ? pixelsRef.current.pixels : null;
    const pixels = cached ?? sampleMergedPixels?.() ?? null;
    if (pixels) {
      pixelsRef.current = { document, pixels };
    }
    return pixels;
  }, [sampleMergedPixels]);

  const computeSelection = useCallback((nextSettings: ColorRangeSettings): Selection | null => {
    const pixels = readPhoto();
    return pixels ? colorRangeSelectionFromPixels(pixels, nextSettings) : null;
  }, [readPhoto]);

  useEffect(() => {
    publishSelectionOverlayActive('color-range', open);
    return () => publishSelectionOverlayActive('color-range', false);
  }, [open]);

  useEffect(() => {
    pixelsRef.current = null;
    latestPreviewRef.current = null;
    setPreviewState({ ready: false, selection: null });
    setShowOverlay(true);
    touchedRef.current = false;
    colorChosenRef.current = false;
    setUntouched(true);
    setPickAs('new');
    cancelPendingPreview();
    abortSubmit();
  }, [abortSubmit, cancelPendingPreview, open, session]);

  const handleOpenChange = useCallback((nextOpen: boolean) => {
    if (!nextOpen) {
      cancelPendingPreview();
      latestPreviewRef.current = null;
      setPreviewState({ ready: false, selection: null });
      abortSubmit();
      setSubmitError(null);
    }
    setOpen(nextOpen);
  }, [abortSubmit, cancelPendingPreview, setOpen]);

  const handleSettingsChange = useCallback((patch: Partial<ColorRangeSettings>) => {
    abortSubmit();
    setSubmitError(null);
    touchedRef.current = true;
    if (patch.color !== undefined) colorChosenRef.current = true;
    updateSettings(patch);
  }, [abortSubmit, updateSettings]);

  /**
   * The color at a document point, averaged as the Eyedropper is set to, becomes the reference, or one more color to
   * add or take away. A drag changes the color its press picked; `press` is null for the moves of a drag.
   */
  const pickedRef = useRef<{ as: ColorPickKind; before: readonly ColorRangeSample[] }>({ as: 'new', before: [] });
  const pickColor = useCallback((x: number, y: number, press: PickModifiers | null) => {
    if (press) {
      const { samples: before = [] } = useColorRangeDialogStore.getState().settings;
      const asked: ColorPickKind = press.altKey ? 'take' : press.shiftKey ? 'add' : pickAsRef.current;
      // With no color chosen yet there is nothing to add to: the first click chooses it. A full list changes its last color.
      pickedRef.current = { as: colorChosenRef.current ? asked : 'new', before: before.slice(0, MAX_COLOR_RANGE_SAMPLES - 1) };
    }
    const pixels = readPhoto();
    const color = pixels && samplePixels(pixels, x, y, useEditorStore.getState().toolOptions.pickerSampleSize);
    if (!color || color.a <= 0) {
      return;
    }
    const hex = rgbaToHex(color);
    const { as, before } = pickedRef.current;
    const now = useColorRangeDialogStore.getState().settings;
    if (as === 'new') {
      // The first pick counts even where it is the foreground color the window opened with.
      if (!colorChosenRef.current || hex !== now.color || now.samples?.length) handleSettingsChange({ color: hex, samples: [] });
      return;
    }
    const last = now.samples?.at(-1);
    if (now.samples?.length !== before.length + 1 || last?.color !== hex) {
      handleSettingsChange({ samples: [...before, { color: hex, take: as === 'take' }] });
    }
  }, [handleSettingsChange, readPhoto]);

  // A press or drag on the photo chooses the color. The modal's clear backdrop covers the canvas, so these listen ahead
  // of it: stopping the press here is also what keeps the dialog from reading it as a press outside and closing.
  useEffect(() => {
    if (!open) {
      return undefined;
    }
    let picking = false;
    const pickUnder = (event: PointerEvent, press: PickModifiers | null) => {
      const point = photoPointAt(event.clientX, event.clientY);
      if (point) {
        pickColor(point.x, point.y, press);
      }
    };
    const press = (event: PointerEvent) => {
      if (!isPhotoSheetBackdrop(event.target) || !isOverCanvas(event.clientX, event.clientY)) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (event.button === 0) {
        picking = true;
        pickUnder(event, event);
      }
    };
    const move = (event: PointerEvent) => {
      if (picking) {
        pickUnder(event, null);
      }
      if (isPhotoSheetBackdrop(event.target)) {
        event.target.style.cursor = photoPointAt(event.clientX, event.clientY)
          ? canvasCursor('cursor-picker-tool', { tool: 'picker' }) ?? 'crosshair' : '';
      }
    };
    const release = () => { picking = false; };
    // Keeps focus, and any number being typed, in the sheet.
    const keepFocus = (event: MouseEvent) => {
      if (isPhotoSheetBackdrop(event.target) && isOverCanvas(event.clientX, event.clientY)) {
        event.preventDefault();
      }
    };
    window.addEventListener('pointerdown', press, true);
    window.addEventListener('mousedown', keepFocus, true);
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', release, true);
    window.addEventListener('pointercancel', release, true);
    return () => {
      window.removeEventListener('pointerdown', press, true);
      window.removeEventListener('mousedown', keepFocus, true);
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', release, true);
      window.removeEventListener('pointercancel', release, true);
    };
  }, [open, pickColor]);

  useEffect(() => {
    setPhoto(open && liveDocument ? sampleMergedPixels?.(PREVIEW_PHOTO_EDGE) ?? null : null);
  }, [liveDocument, open, sampleMergedPixels]);

  // Presentation-only canvas preview. document.selection and History move
  // exactly once, when the operator submits.
  useEffect(() => {
    if (!open || !liveDocument) {
      cancelPendingPreview();
      latestPreviewRef.current = null;
      setPreviewState({ ready: false, selection: null });
      return;
    }

    if (!computeAsync) {
      const timer = window.setTimeout(() => {
        const selection = computeSelection(scanSettings);
        setPreviewBounds(selection?.bounds ?? null);
        setPreviewState({ ready: selection !== null, selection });
        setUntouched(!touchedRef.current);
      }, COLOR_RANGE_PREVIEW_DEBOUNCE_MS);

      return () => window.clearTimeout(timer);
    }

    cancelPendingPreview();
    const controller = new AbortController();
    previewAbortRef.current = controller;
    const maskKey = colorRangeMaskKey(scanSettings);
    const timer = window.setTimeout(() => {
      previewTimerRef.current = null;
      if (controller.signal.aborted || submitAbortRef.current !== null) {
        return;
      }
      const expectedDocument = useEditorStore.getState().document;
      if (!expectedDocument) {
        return;
      }
      void computeAsync(scanSettings, controller.signal).then((selection) => {
        if (controller.signal.aborted || submitAbortRef.current !== null) {
          return;
        }
        const liveStore = useColorRangeDialogStore.getState();
        if (!liveStore.open || liveStore.session !== session || useEditorStore.getState().document !== expectedDocument) {
          return;
        }
        if (selection) {
          latestPreviewRef.current = {
            document: expectedDocument,
            maskKey,
            selection,
            session,
          };
        }
        setPreviewBounds(selection?.bounds ?? null);
        setPreviewState({ ready: selection !== null, selection });
        setUntouched(!touchedRef.current);
      }).catch(() => {
        // A failed preview leaves the last overlay; OK recomputes and reports.
      });
    }, COLOR_RANGE_PREVIEW_DEBOUNCE_MS);
    previewTimerRef.current = timer;

    return () => {
      if (previewTimerRef.current === timer) {
        window.clearTimeout(timer);
        previewTimerRef.current = null;
      }
      if (previewAbortRef.current === controller) {
        previewAbortRef.current = null;
      }
      controller.abort();
    };
  }, [computeAsync, cancelPendingPreview, computeSelection, liveDocument, open, scanSettings, session, setPreviewBounds]);

  // Keep the live canvas marching-ants overlay in sync with both the resolved preview and the eye toggle
  // so hiding/restoring the overlay never re-runs the worker or flashes ants back on after a slider edit.
  useEffect(() => {
    previewSelectionOverlay?.(open && liveDocument && showOverlay ? previewState.selection : null);
  }, [liveDocument, open, previewSelectionOverlay, previewState.selection, showOverlay]);

  useEffect(() => {
    // Development StrictMode probes effects with setup → cleanup → setup.
    // Defer the durable store reset so the second setup can reclaim this Host;
    // a real last unmount still closes the dialog in the following microtask.
    hostActiveRef.current = true;
    return () => {
      hostActiveRef.current = false;
      pixelsRef.current = null;
      latestPreviewRef.current = null;
      cancelPendingPreview();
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
  }, [cancelPendingPreview]);

  // An empty match would replace or clear the selection with nothing to show for it, so no combine mode commits one.
  const refuseEmptyMatch = useCallback((selection: Selection): boolean => {
    if (selection.bounds !== null) {
      return false;
    }
    setSubmitError({ message: COLOR_RANGE_NO_MATCH_ERROR, session });
    return true;
  }, [session]);

  const commitResolvedSelection = useCallback((
    expectedDocument: EditorDocument,
    selection: Selection,
  ) => {
    if (refuseEmptyMatch(selection)) {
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
    useEditorStore.getState().setSelectionDirect(combined, 'Color range select');
    closeDialog();
  }, [closeDialog, refuseEmptyMatch, settings.mode]);

  const submit = useCallback(() => {
    // A second press or Enter while computing would throw the work away and start over.
    if (submitAbortRef.current !== null) {
      return;
    }
    setSubmitError(null);
    cancelPendingPreview();

    if (!computeAsync) {
      const selection = computeSelection(settings);

      if (selection) {
        if (refuseEmptyMatch(selection)) {
          return;
        }
        useEditorStore.getState().applySelection(selection, settings.mode, 'Color range select');
        closeDialog();
        return;
      }

      setSubmitError({ message: COLOR_RANGE_SAMPLE_ERROR, session });
      return;
    }

    const expectedDocument = useEditorStore.getState().document;
    if (!expectedDocument) {
      setSubmitError({ message: COLOR_RANGE_SAMPLE_ERROR, session });
      return;
    }

    const cachedPreview = latestPreviewRef.current;
    if (
      cachedPreview
      && cachedPreview.document === expectedDocument
      && cachedPreview.session === session
      && cachedPreview.maskKey === colorRangeMaskKey(settings)
    ) {
      commitResolvedSelection(expectedDocument, cachedPreview.selection);
      return;
    }

    const controller = new AbortController();
    submitAbortRef.current = controller;
    setSubmitting(true);

    const fail = (message: string) => {
      setSubmitError({ message, session });
    };

    void computeAsync(settings, controller.signal).then((selection) => {
      if (controller.signal.aborted || submitAbortRef.current !== controller) {
        return;
      }
      submitAbortRef.current = null;
      setSubmitting(false);
      if (!selection) {
        fail(pixelFailureReason(COLOR_RANGE_SAMPLE_ERROR, 'other'));
        return;
      }
      if (useEditorStore.getState().document !== expectedDocument) {
        // The mask was computed from the old photo; say so instead of doing nothing.
        fail(COLOR_RANGE_DOCUMENT_CHANGED_ERROR);
        return;
      }

      commitResolvedSelection(expectedDocument, selection);
    }, () => {
      if (controller.signal.aborted || submitAbortRef.current !== controller) {
        return;
      }
      submitAbortRef.current = null;
      setSubmitting(false);
      fail(COLOR_RANGE_COMPUTE_ERROR);
    });
  }, [computeAsync, cancelPendingPreview, closeDialog, commitResolvedSelection, computeSelection, refuseEmptyMatch, session, settings]);

  return (
    <ColorRangeDialog
      documentHeight={documentHeight}
      documentName={documentName}
      documentWidth={documentWidth}
      onOpenChange={handleOpenChange}
      onPickAsChange={setPickAs}
      onPickColor={pickColor}
      onSettingsChange={handleSettingsChange}
      onShowOverlayChange={setShowOverlay}
      onSubmit={submit}
      open={open}
      photo={photo}
      pickAs={pickAs}
      previewBounds={previewBounds}
      previewReady={open && previewState.ready}
      previewSelection={open ? previewState.selection : null}
      settings={settings}
      showOverlay={showOverlay}
      submitting={open && submitting}
      untouched={untouched}
      submitError={open && submitError?.session === session ? submitError.message : null}
    />
  );
}
