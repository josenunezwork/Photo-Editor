// @vitest-environment jsdom
import { colorRangeSelectionFromPixels } from './colorRangeSelection';
import { readFileSync } from 'node:fs';

import { StrictMode } from 'react';

import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ColorRangeSettings } from '@/lib/color/colorRange';

const canvasActionsMock = vi.hoisted(() => ({
  current: null as null | {
    computeColorRangeSelectionAsync?: (
      settings: ColorRangeSettings,
      signal: AbortSignal,
    ) => Promise<import('@/model/Selection').Selection | null>;
    previewSelectionOverlay: (selection: unknown) => void;
    sampleMergedPixels: () => { width: number; height: number; data: Uint8Array } | null;
    showToast: (message: string, tone?: string) => void;
  },
}));

const dialogPropsMock = vi.hoisted(() => ({
  current: null as null | {
    documentName?: string | null;
    onOpenChange: (open: boolean) => void;
    onSettingsChange: (patch: Partial<ColorRangeSettings>) => void;
    onShowOverlayChange?: (show: boolean) => void;
    onSubmit: () => void;
    open: boolean;
    previewBounds: { x: number; y: number; w: number; h: number } | null;
    previewReady?: boolean;
    previewSelection?: import('@/model/Selection').Selection | null;
    settings: ColorRangeSettings;
    showOverlay?: boolean;
    submitError: string | null;
  },
}));

vi.mock('@/ui/canvas/CanvasActionsContext', () => ({
  useCanvasActions: () => canvasActionsMock.current,
}));
vi.mock('@/ui/dialogs/ColorRangeDialog', () => ({
  ColorRangeDialog: (props: NonNullable<typeof dialogPropsMock.current>) => {
    dialogPropsMock.current = props;
    return null;
  },
}));

import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { ColorRangeDialogHost } from '@/ui/dialogs/ColorRangeDialogHost';
import {
  COLOR_RANGE_COMPUTE_ERROR,
  COLOR_RANGE_DOCUMENT_CHANGED_ERROR,
  COLOR_RANGE_NO_MATCH_ERROR,
  COLOR_RANGE_SAMPLE_ERROR,
} from '@/ui/dialogs/colorRangeDialogCopy';
import {
  openColorRangeDialog,
  useColorRangeDialogStore,
} from '@/ui/dialogs/colorRangeDialogStore';

/** Left half red, right half white. */
function splitPixels(width: number, height: number) {
  const data = new Uint8Array(width * height * 4);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      const red = x < width / 2;
      data[index] = 255;
      data[index + 1] = red ? 0 : 255;
      data[index + 2] = red ? 0 : 255;
      data[index + 3] = 255;
    }
  }

  return { data, height, width };
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  useColorRangeDialogStore.setState({ open: false, previewBounds: null, session: 0 });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  canvasActionsMock.current = null;
  dialogPropsMock.current = null;
  useEditorStore.setState({ document: null });
  vi.clearAllMocks();
});

describe('ColorRangeDialogHost', () => {
  it('keeps an in-flight selection preview through a thumbnail refresh', async () => {
    let finish!: (selection: import('@/model/Selection').Selection | null) => void;
    const compute = vi.fn((_settings: ColorRangeSettings, _signal: AbortSignal) => new Promise<import('@/model/Selection').Selection | null>(resolve => { finish = resolve; }));
    const preview = vi.fn();
    canvasActionsMock.current = { computeColorRangeSelectionAsync: compute, previewSelectionOverlay: preview, sampleMergedPixels: vi.fn(), showToast: vi.fn() };
    useEditorStore.setState({ document: createBlankDocument(16, 8, 'Preview') });
    openColorRangeDialog();
    const { rerender } = render(<ColorRangeDialogHost />);
    await act(async () => { vi.advanceTimersByTime(200); });
    expect(compute).toHaveBeenCalledOnce();
    canvasActionsMock.current = { ...canvasActionsMock.current };
    rerender(<ColorRangeDialogHost />);
    expect(compute.mock.calls[0]![1].aborted).toBe(false);
    const selection = colorRangeSelectionFromPixels(splitPixels(16, 8), useColorRangeDialogStore.getState().settings);
    await act(async () => finish(selection));
    expect(preview).toHaveBeenCalledWith(selection);
    expect(compute).toHaveBeenCalledOnce();
  });

  it('keeps an already-open dialog live through the StrictMode effect replay', async () => {
    const previewSelectionOverlay = vi.fn();
    const sampleMergedPixels = vi.fn(() => splitPixels(16, 8));
    canvasActionsMock.current = { previewSelectionOverlay, sampleMergedPixels, showToast: vi.fn() };
    useEditorStore.setState({ document: createBlankDocument(16, 8, 'Color range StrictMode') });

    act(() => {
      expect(openColorRangeDialog()).toBe(true);
    });
    render(
      <StrictMode>
        <ColorRangeDialogHost />
      </StrictMode>,
    );
    await act(async () => {
      await Promise.resolve();
    });

    expect(useColorRangeDialogStore.getState().open).toBe(true);
    await act(async () => {
      vi.advanceTimersByTime(200);
    });
    expect(sampleMergedPixels).toHaveBeenCalledTimes(1);
  });

  it('invalidates its one-readback cache for every explicit open request', async () => {
    const previewSelectionOverlay = vi.fn();
    const sampleMergedPixels = vi.fn(() => splitPixels(16, 8));
    canvasActionsMock.current = { previewSelectionOverlay, sampleMergedPixels, showToast: vi.fn() };
    useEditorStore.setState({ document: createBlankDocument(16, 8, 'Color range host') });
    useEditorStore.getState().setForegroundColor('#ff0000');
    render(<ColorRangeDialogHost />);

    act(() => {
      expect(openColorRangeDialog()).toBe(true);
    });
    await act(async () => {
      vi.advanceTimersByTime(200);
    });

    expect(sampleMergedPixels).toHaveBeenCalledTimes(1);
    expect(dialogPropsMock.current?.documentName).toBe('Color range host');
    expect(dialogPropsMock.current?.previewBounds).toEqual({ h: 8, w: 8, x: 0, y: 0 });
    expect(dialogPropsMock.current?.previewReady).toBe(true);
    expect(dialogPropsMock.current?.previewSelection?.bounds).toEqual({ h: 8, w: 8, x: 0, y: 0 });

    // A second command while already open starts a new seeded session. The
    // previous PixelBuffer must not survive merely because `open` stayed true.
    act(() => {
      expect(openColorRangeDialog()).toBe(true);
    });
    await act(async () => {
      vi.advanceTimersByTime(200);
    });

    expect(sampleMergedPixels).toHaveBeenCalledTimes(2);
  });

  it('keeps settings and selection untouched after a failed sample, then retries the readback', async () => {
    const pixels = splitPixels(16, 8);
    const sampleMergedPixels = vi.fn<() => typeof pixels | null>()
      .mockReturnValueOnce(null)
      .mockReturnValueOnce(null)
      .mockReturnValue(pixels);
    canvasActionsMock.current = {
      previewSelectionOverlay: vi.fn(),
      sampleMergedPixels,
      showToast: vi.fn(),
    };
    useEditorStore.setState({ document: createBlankDocument(16, 8, 'Color range retry') });
    useEditorStore.getState().setForegroundColor('#ff0000');
    render(<ColorRangeDialogHost />);

    act(() => {
      openColorRangeDialog();
    });
    await act(async () => {
      vi.advanceTimersByTime(200);
    });
    act(() => {
      dialogPropsMock.current?.onSubmit();
    });

    expect(dialogPropsMock.current?.submitError).toBe(COLOR_RANGE_SAMPLE_ERROR);
    expect(useEditorStore.getState().document?.selection).toBeNull();
    expect(useColorRangeDialogStore.getState().open).toBe(true);
    expect(sampleMergedPixels).toHaveBeenCalledTimes(2);

    act(() => {
      dialogPropsMock.current?.onSettingsChange({ threshold: 24 });
    });
    expect(dialogPropsMock.current?.submitError).toBeNull();
    expect(dialogPropsMock.current?.settings.threshold).toBe(24);

    act(() => {
      dialogPropsMock.current?.onSubmit();
    });

    expect(sampleMergedPixels).toHaveBeenCalledTimes(3);
    expect(useEditorStore.getState().document?.selection?.bounds).not.toBeNull();
    expect(useColorRangeDialogStore.getState().open).toBe(false);
  });

  it('clears preview state on close and resets the global open flag on unmount', async () => {
    const previewSelectionOverlay = vi.fn();
    canvasActionsMock.current = {
      previewSelectionOverlay,
      sampleMergedPixels: vi.fn(() => splitPixels(16, 8)),
      showToast: vi.fn(),
    };
    useEditorStore.setState({ document: createBlankDocument(16, 8, 'Color range lifetime') });
    const mounted = render(<ColorRangeDialogHost />);

    act(() => {
      openColorRangeDialog();
    });
    await act(async () => {
      vi.advanceTimersByTime(200);
    });
    expect(useColorRangeDialogStore.getState().previewBounds).not.toBeNull();

    act(() => {
      dialogPropsMock.current?.onOpenChange(false);
    });
    expect(useColorRangeDialogStore.getState().open).toBe(false);
    expect(useColorRangeDialogStore.getState().previewBounds).toBeNull();
    expect(dialogPropsMock.current?.previewSelection).toBeNull();
    expect(dialogPropsMock.current?.previewReady).toBe(false);
    const previewCalls = previewSelectionOverlay.mock.calls;
    expect(previewCalls[previewCalls.length - 1]?.[0]).toBeNull();

    act(() => {
      openColorRangeDialog();
    });
    expect(useColorRangeDialogStore.getState().open).toBe(true);
    mounted.unmount();
    await act(async () => {
      await Promise.resolve();
    });
    expect(useColorRangeDialogStore.getState().open).toBe(false);
  });

  it('keeps the shared headless math pure with respect to dialog state', () => {
    const before = useColorRangeDialogStore.getState();
    const selection = colorRangeSelectionFromPixels(splitPixels(16, 8), {
      antialias: true,
      color: '#ff0000',
      criterion: 'composite',
      feather: 0,
      mode: 'replace',
      threshold: 15,
    });

    expect(selection.bounds).toEqual({ h: 8, w: 8, x: 0, y: 0 });
    expect(useColorRangeDialogStore.getState().open).toBe(before.open);
    expect(useColorRangeDialogStore.getState().session).toBe(before.session);
    expect(useColorRangeDialogStore.getState().settings).toBe(before.settings);
  });

  it('prevents the debounced preview timer from cancelling an in-flight async submit and reuses warm previews', async () => {
    const pixels = splitPixels(16, 8);
    let activeJobCancel: (() => void) | null = null;
    const computeColorRangeSelectionAsync = vi.fn(
      (nextSettings: ColorRangeSettings, signal: AbortSignal) => new Promise<import('@/model/Selection').Selection | null>((resolve) => {
        // Mirror WandSelectWorkerHost: starting a newer worker job supersedes any in-flight job.
        activeJobCancel?.();
        let settled = false;
        const cancel = () => {
          if (settled) return;
          settled = true;
          resolve(null);
        };
        activeJobCancel = cancel;
        signal.addEventListener('abort', cancel, { once: true });
        window.setTimeout(() => {
          if (settled || signal.aborted) return;
          settled = true;
          activeJobCancel = null;
          resolve(colorRangeSelectionFromPixels(pixels, nextSettings));
        }, 220);
      }),
    );

    canvasActionsMock.current = {
      computeColorRangeSelectionAsync,
      previewSelectionOverlay: vi.fn(),
      sampleMergedPixels: vi.fn(() => pixels),
      showToast: vi.fn(),
    };
    useEditorStore.setState({ document: createBlankDocument(16, 8, 'Async color range') });
    useEditorStore.getState().setForegroundColor('#ff0000');
    render(<ColorRangeDialogHost />);

    // Case 1: Immediate submit before the 150 ms preview debounce timer fires.
    act(() => {
      openColorRangeDialog();
    });
    act(() => {
      dialogPropsMock.current?.onSubmit();
    });
    await act(async () => {
      vi.advanceTimersByTime(260);
      await Promise.resolve();
    });

    expect(computeColorRangeSelectionAsync).toHaveBeenCalledTimes(1);
    expect(useColorRangeDialogStore.getState().open).toBe(false);
    expect(useEditorStore.getState().document?.selection?.bounds).toEqual({ h: 8, w: 8, x: 0, y: 0 });

    // Case 2: Reopen, let live preview finish, then submit reuses the resolved mask with zero extra worker runs.
    useEditorStore.getState().selectNone();
    act(() => {
      openColorRangeDialog();
    });
    await act(async () => {
      vi.advanceTimersByTime(400);
      await Promise.resolve();
    });
    expect(computeColorRangeSelectionAsync).toHaveBeenCalledTimes(2);
    expect(dialogPropsMock.current?.previewBounds).toEqual({ h: 8, w: 8, x: 0, y: 0 });
    expect(dialogPropsMock.current?.previewReady).toBe(true);
    expect(dialogPropsMock.current?.previewSelection?.bounds).toEqual({ h: 8, w: 8, x: 0, y: 0 });

    act(() => {
      dialogPropsMock.current?.onSubmit();
    });
    expect(computeColorRangeSelectionAsync).toHaveBeenCalledTimes(2);
    expect(useColorRangeDialogStore.getState().open).toBe(false);
    expect(useEditorStore.getState().document?.selection?.bounds).toEqual({ h: 8, w: 8, x: 0, y: 0 });
  });

  it('shows an error and keeps the dialog open when the async submit rejects', async () => {
    const compute = vi.fn((_settings: ColorRangeSettings, _signal: AbortSignal) => Promise.reject(new Error('worker died')));
    const showToast = vi.fn();
    canvasActionsMock.current = { computeColorRangeSelectionAsync: compute, previewSelectionOverlay: vi.fn(), sampleMergedPixels: vi.fn(), showToast };
    useEditorStore.setState({ document: createBlankDocument(16, 8, 'Rejecting compute') });
    render(<ColorRangeDialogHost />);
    act(() => { openColorRangeDialog(); });
    await act(async () => {
      dialogPropsMock.current?.onSubmit();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(compute).toHaveBeenCalledOnce();
    expect(dialogPropsMock.current?.submitError).toBe(COLOR_RANGE_COMPUTE_ERROR);
    expect(showToast).toHaveBeenCalledWith(COLOR_RANGE_COMPUTE_ERROR, 'error');
    expect(useColorRangeDialogStore.getState().open).toBe(true);
    expect(useEditorStore.getState().document?.selection).toBeNull();
  });

  it.each([
    ['sync', 'replace'], ['sync', 'intersect'], ['async', 'replace'], ['async', 'add'], ['async', 'subtract'], ['async', 'intersect'], ['warm preview', 'replace'],
  ] as const)('refuses an empty match (%s, %s) and keeps the existing selection', async (path, mode) => {
    const pixels = splitPixels(16, 8);
    canvasActionsMock.current = {
      ...(path === 'sync' ? {} : {
        computeColorRangeSelectionAsync: async (next: ColorRangeSettings) => colorRangeSelectionFromPixels(pixels, next),
      }),
      previewSelectionOverlay: vi.fn(),
      sampleMergedPixels: vi.fn(() => pixels),
      showToast: vi.fn(),
    };
    useEditorStore.setState({ document: createBlankDocument(16, 8, 'Empty match') });
    render(<ColorRangeDialogHost />);
    act(() => { openColorRangeDialog(); });
    const redHalf = colorRangeSelectionFromPixels(pixels, { ...useColorRangeDialogStore.getState().settings, color: '#ff0000' });
    act(() => { useEditorStore.getState().setSelectionDirect(redHalf, 'Prior selection'); });
    const before = useEditorStore.getState();
    act(() => { dialogPropsMock.current?.onSettingsChange({ antialias: false, color: '#00ff00', feather: 4, mode, threshold: 0 }); });
    if (path === 'warm preview') {
      await act(async () => { vi.advanceTimersByTime(200); await Promise.resolve(); });
      expect(dialogPropsMock.current?.previewReady).toBe(true);
    }
    await act(async () => { dialogPropsMock.current?.onSubmit(); await Promise.resolve(); });

    expect(dialogPropsMock.current?.submitError).toBe(COLOR_RANGE_NO_MATCH_ERROR);
    expect(useColorRangeDialogStore.getState().open).toBe(true);
    expect(useEditorStore.getState().document).toBe(before.document);
    expect(useEditorStore.getState().history).toBe(before.history);

    // Any change clears the refusal, and a color that matches still applies.
    act(() => { dialogPropsMock.current?.onSettingsChange({ color: '#ffffff', feather: 0, mode: 'replace' }); });
    expect(dialogPropsMock.current?.submitError).toBeNull();
    await act(async () => { dialogPropsMock.current?.onSubmit(); await Promise.resolve(); });
    expect(useEditorStore.getState().document?.selection?.bounds).toEqual({ h: 8, w: 8, x: 8, y: 0 });
  });

  it('says the photo changed and applies nothing when the document is swapped mid-compute', async () => {
    let finish!: (selection: import('@/model/Selection').Selection | null) => void;
    const compute = vi.fn((_settings: ColorRangeSettings, _signal: AbortSignal) => new Promise<import('@/model/Selection').Selection | null>(resolve => { finish = resolve; }));
    const showToast = vi.fn();
    canvasActionsMock.current = { computeColorRangeSelectionAsync: compute, previewSelectionOverlay: vi.fn(), sampleMergedPixels: vi.fn(), showToast };
    useEditorStore.setState({ document: createBlankDocument(16, 8, 'Before Keep') });
    useEditorStore.getState().setForegroundColor('#ff0000');
    render(<ColorRangeDialogHost />);
    act(() => { openColorRangeDialog(); });
    act(() => { dialogPropsMock.current?.onSubmit(); });
    expect(compute).toHaveBeenCalledOnce();

    const swapped = createBlankDocument(16, 8, 'After Keep');
    act(() => { useEditorStore.setState({ document: swapped }); });
    const selection = colorRangeSelectionFromPixels(splitPixels(16, 8), useColorRangeDialogStore.getState().settings);
    await act(async () => { finish(selection); await Promise.resolve(); });

    expect(dialogPropsMock.current?.submitError).toBe(COLOR_RANGE_DOCUMENT_CHANGED_ERROR);
    expect(showToast).toHaveBeenCalledWith(COLOR_RANGE_DOCUMENT_CHANGED_ERROR, 'error');
    expect(useColorRangeDialogStore.getState().open).toBe(true);
    expect(useEditorStore.getState().document).toBe(swapped);
    expect(useEditorStore.getState().document?.selection).toBeNull();
  });

  it('resamples a swapped document before the sync fallback applies', async () => {
    const before = splitPixels(16, 8);
    // After the swap the whole photo is red: a selection from the old pixels would cover only the left half.
    const after = splitPixels(16, 8);
    for (let index = 0; index < after.data.length; index += 4) {
      after.data[index + 1] = 0;
      after.data[index + 2] = 0;
    }
    const sampleMergedPixels = vi.fn<() => typeof before | null>().mockReturnValueOnce(before).mockReturnValue(after);
    canvasActionsMock.current = { previewSelectionOverlay: vi.fn(), sampleMergedPixels, showToast: vi.fn() };
    useEditorStore.setState({ document: createBlankDocument(16, 8, 'Sync before') });
    useEditorStore.getState().setForegroundColor('#ff0000');
    render(<ColorRangeDialogHost />);
    act(() => { openColorRangeDialog(); });
    await act(async () => { vi.advanceTimersByTime(200); });
    expect(sampleMergedPixels).toHaveBeenCalledTimes(1);
    expect(dialogPropsMock.current?.documentName).toBe('Sync before');
    expect(dialogPropsMock.current?.previewBounds).toEqual({ h: 8, w: 8, x: 0, y: 0 });
    expect(dialogPropsMock.current?.previewReady).toBe(true);
    expect(dialogPropsMock.current?.previewSelection?.bounds).toEqual({ h: 8, w: 8, x: 0, y: 0 });

    act(() => { useEditorStore.setState({ document: createBlankDocument(16, 8, 'Sync after') }); });
    act(() => { dialogPropsMock.current?.onSubmit(); });

    expect(sampleMergedPixels.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(useColorRangeDialogStore.getState().open).toBe(false);
    expect(useEditorStore.getState().document?.selection?.bounds).toEqual({ h: 8, w: 16, x: 0, y: 0 });
  });

  it('hides and restores the live canvas selection overlay when toggling Selection overlay without re-running compute', async () => {
    const pixels = splitPixels(16, 8);
    const computeColorRangeSelectionAsync = vi.fn(
      async (nextSettings: ColorRangeSettings, _signal: AbortSignal) => colorRangeSelectionFromPixels(pixels, nextSettings),
    );
    const previewSelectionOverlay = vi.fn();
    canvasActionsMock.current = {
      computeColorRangeSelectionAsync,
      previewSelectionOverlay,
      sampleMergedPixels: vi.fn(() => pixels),
      showToast: vi.fn(),
    };
    useEditorStore.setState({ document: createBlankDocument(16, 8, 'Overlay toggle') });
    useEditorStore.getState().setForegroundColor('#ff0000');
    render(<ColorRangeDialogHost />);

    act(() => {
      openColorRangeDialog();
    });
    await act(async () => {
      vi.advanceTimersByTime(200);
      await Promise.resolve();
    });

    const initialSelection = dialogPropsMock.current?.previewSelection ?? null;
    const initialSettings = dialogPropsMock.current?.settings;
    expect(initialSelection?.bounds).toEqual({ h: 8, w: 8, x: 0, y: 0 });
    expect(dialogPropsMock.current?.showOverlay).toBe(true);
    expect(previewSelectionOverlay).toHaveBeenLastCalledWith(initialSelection);
    expect(computeColorRangeSelectionAsync).toHaveBeenCalledTimes(1);

    // Hide the overlay: live canvas marching ants clear while previewBounds and settings remain untouched.
    act(() => {
      dialogPropsMock.current?.onShowOverlayChange?.(false);
    });
    expect(dialogPropsMock.current?.showOverlay).toBe(false);
    expect(previewSelectionOverlay).toHaveBeenLastCalledWith(null);
    expect(dialogPropsMock.current?.previewBounds).toEqual({ h: 8, w: 8, x: 0, y: 0 });
    expect(dialogPropsMock.current?.settings).toEqual(initialSettings);
    expect(computeColorRangeSelectionAsync).toHaveBeenCalledTimes(1);

    // Restoring the overlay puts the exact selection back on the canvas without re-running the worker.
    act(() => {
      dialogPropsMock.current?.onShowOverlayChange?.(true);
    });
    expect(dialogPropsMock.current?.showOverlay).toBe(true);
    expect(previewSelectionOverlay).toHaveBeenLastCalledWith(initialSelection);
    expect(computeColorRangeSelectionAsync).toHaveBeenCalledTimes(1);

    // Recomputing while hidden must not flash the canvas overlay back on; reopening resets overlay to visible.
    act(() => {
      dialogPropsMock.current?.onShowOverlayChange?.(false);
    });
    act(() => {
      dialogPropsMock.current?.onSettingsChange({ threshold: 24 });
    });
    await act(async () => {
      vi.advanceTimersByTime(200);
      await Promise.resolve();
    });
    expect(computeColorRangeSelectionAsync).toHaveBeenCalledTimes(2);
    expect(previewSelectionOverlay).toHaveBeenLastCalledWith(null);

    act(() => {
      openColorRangeDialog();
    });
    expect(dialogPropsMock.current?.showOverlay).toBe(true);
  });

  it('reuses the colour scan when only Combine changes, then applies the chosen mode', async () => {
    const pixels = splitPixels(16, 8);
    const computeColorRangeSelectionAsync = vi.fn(
      async (nextSettings: ColorRangeSettings, _signal: AbortSignal) => colorRangeSelectionFromPixels(pixels, nextSettings),
    );
    canvasActionsMock.current = {
      computeColorRangeSelectionAsync,
      previewSelectionOverlay: vi.fn(),
      sampleMergedPixels: vi.fn(() => pixels),
      showToast: vi.fn(),
    };
    useEditorStore.setState({ document: createBlankDocument(16, 8, 'Combine reuse') });
    useEditorStore.getState().setForegroundColor('#ff0000');
    render(<ColorRangeDialogHost />);
    act(() => {
      openColorRangeDialog();
    });
    // The photo already has the white right half selected.
    const settings = useColorRangeDialogStore.getState().settings;
    const whiteHalf = colorRangeSelectionFromPixels(pixels, { ...settings, color: '#ffffff' });
    act(() => {
      useEditorStore.getState().setSelectionDirect(whiteHalf, 'Prior selection');
    });
    await act(async () => {
      vi.advanceTimersByTime(200);
      await Promise.resolve();
    });
    const scannedPreview = dialogPropsMock.current?.previewSelection ?? null;
    expect(scannedPreview?.bounds).toEqual({ h: 8, w: 8, x: 0, y: 0 });
    expect(computeColorRangeSelectionAsync).toHaveBeenCalledTimes(1);

    for (const mode of ['add', 'subtract', 'intersect', 'add'] as const) {
      act(() => {
        dialogPropsMock.current?.onSettingsChange({ mode });
      });
      await act(async () => {
        vi.advanceTimersByTime(200);
        await Promise.resolve();
      });
      expect(dialogPropsMock.current?.previewSelection).toBe(scannedPreview);
      expect(dialogPropsMock.current?.previewReady).toBe(true);
    }
    expect(computeColorRangeSelectionAsync).toHaveBeenCalledTimes(1);
    expect(computeColorRangeSelectionAsync.mock.calls[0]![1].aborted).toBe(false);

    act(() => {
      dialogPropsMock.current?.onSubmit();
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(computeColorRangeSelectionAsync).toHaveBeenCalledTimes(1);
    // Add: red left half joined with the white right half covers the photo.
    expect(useEditorStore.getState().document?.selection?.bounds).toEqual({ h: 8, w: 16, x: 0, y: 0 });
    expect(useColorRangeDialogStore.getState().open).toBe(false);

    // Changing the sampled colour still rescans.
    act(() => {
      openColorRangeDialog();
    });
    await act(async () => {
      vi.advanceTimersByTime(200);
      await Promise.resolve();
    });
    act(() => {
      dialogPropsMock.current?.onSettingsChange({ color: '#ffffff' });
    });
    await act(async () => {
      vi.advanceTimersByTime(200);
      await Promise.resolve();
    });
    expect(computeColorRangeSelectionAsync).toHaveBeenCalledTimes(3);
  });
});

// UX9 G9. Every ToggleGroup in ColorRangeDialog was 28 px tall on a touch screen, half
// the 44 px this dialog's own buttons honour. The primitive's default stays put
// for the 40 px tool options bar, so each dialog call site opts in explicitly —
// and a new group added later has to opt in too.
describe('ColorRangeDialog coarse-pointer targets', () => {
  it('opts every one of its toggle groups into the 44px floor', () => {
    const source = readFileSync('src/ui/dialogs/ColorRangeDialog.tsx', 'utf8');
    const groups = source.split('<ToggleGroup').slice(1);

    expect(groups.length).toBe(2);
    for (const group of groups) {
      expect(group.slice(0, group.indexOf('/>'))).toContain('coarse="floor"');
    }
  });
});
