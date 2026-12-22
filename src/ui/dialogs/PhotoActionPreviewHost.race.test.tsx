// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const canvasActionsMock = vi.hoisted(() => ({
  current: null as {
    sampleActiveLayerPixels?: (maxEdge?: number) => {
      pixels: { width: number; height: number; data: Uint8Array };
      sourceWidth: number;
      sourceHeight: number;
    } | null;
  } | null,
}));

vi.mock('@/ui/canvas/CanvasActionsContext', () => ({
  useOptionalCanvasActions: () => canvasActionsMock.current,
}));

import { useEditorStore } from '@/state/editorStore';
import type { WholeLayerFilterWorkerHost } from '@/ui/canvas/pixelOps/wholeLayerFilterWorkerHost';

import { PhotoActionPreviewHost } from './PhotoActionPreviewHost';
import { downsamplePreviewRgba, scalePhotoActionPreviewParams } from './photoActionPreviewParams';
import { passTime, skippableClock } from '@/test/skippableClock';

function sample(width: number, height: number, fill = 120) {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = fill;
    data[i + 1] = fill;
    data[i + 2] = fill;
    data[i + 3] = 255;
  }
  return { pixels: { width, height, data }, sourceWidth: width, sourceHeight: height };
}

describe('PhotoActionPreviewHost unmount-race and tiny-layer behavior', () => {
  beforeEach(() => {
    canvasActionsMock.current = null;
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    canvasActionsMock.current = null;
    useEditorStore.getState().setDocument(null);
  });

  it('disposes a lazily created worker host if the dialog cancels and unmounts before creation settles', async () => {
    canvasActionsMock.current = { sampleActiveLayerPixels: () => sample(32, 24, 100) };
    let resolveHost!: (host: WholeLayerFilterWorkerHost) => void;
    const dispose = vi.fn();
    const run = vi.fn();

    const { unmount } = render(
      <PhotoActionPreviewHost
        createWorkerHost={() => new Promise<WholeLayerFilterWorkerHost>((resolve) => { resolveHost = resolve; })}
        label="Surface Blur"
        method="surfaceBlur"
        values={{ radius: 4, rangeSigma: 30 }}
      />,
    );

    unmount();

    await act(async () => {
      resolveHost({
        generation: 0,
        busy: false,
        nextIdentity: () => ({ requestId: 1, generation: 0, documentId: 'd', layerId: 'l', revision: 0 }),
        run,
        cancel: vi.fn(),
        dispose,
      } as unknown as WholeLayerFilterWorkerHost);
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(dispose).toHaveBeenCalledTimes(1);
    });
    expect(run).not.toHaveBeenCalled();
  });

  it('runs a quick draft of new settings before a slow refined frame of older ones, and never shows the older refine', async () => {
    // 400x300 sample: drafts run at 256x192, refines at the full 400x300.
    canvasActionsMock.current = { sampleActiveLayerPixels: () => sample(400, 300, 90) };
    type Outcome = { kind: 'ok'; width: number; height: number; data: Uint8ClampedArray } | { kind: 'cancelled'; reason: string };
    const jobs: { width: number; params: Record<string, unknown>; settle: (outcome: Outcome) => void }[] = [];
    let pending: ((outcome: Outcome) => void) | null = null;
    const cancel = vi.fn(() => { pending?.({ kind: 'cancelled', reason: 'cancelled' }); });
    const host = {
      generation: 0,
      busy: false,
      nextIdentity: () => ({ requestId: 1, generation: 0, documentId: 'd', layerId: 'l', revision: 0 }),
      run: vi.fn((input: { width: number; height: number; params: Record<string, unknown> }) => new Promise<Outcome>((resolve) => {
        const settle = (outcome: Outcome) => { if (pending === settle) pending = null; resolve(outcome); };
        pending = settle;
        jobs.push({ width: input.width, params: input.params, settle });
      })),
      cancel,
      dispose: vi.fn(),
    } as unknown as WholeLayerFilterWorkerHost;
    const ok = (width: number, height: number): Outcome => ({ kind: 'ok', width, height, data: new Uint8ClampedArray(width * height * 4) });
    const sleep = (ms: number) => act(() => new Promise<void>((resolve) => { window.setTimeout(resolve, ms); }));
    const older = { radius: 2, rangeSigma: 30 };
    const newer = { radius: 5, rangeSigma: 30 };

    const { container, rerender } = render(
      <PhotoActionPreviewHost createWorkerHost={() => Promise.resolve(host)} label="Surface Blur" method="surfaceBlur" values={older} />,
    );
    const canvas = () => container.querySelector('[data-photo-action-preview]')!;
    await waitFor(() => expect(jobs).toHaveLength(1));
    expect(jobs[0]!.width).toBe(256);
    // Input pauses: the refine of the older settings is queued behind the running draft, then starts.
    await sleep(130);
    await act(async () => { jobs[0]!.settle(ok(256, 192)); });
    await waitFor(() => expect(jobs).toHaveLength(2));
    expect(jobs[1]!.width).toBe(400);
    expect(canvas().getAttribute('data-photo-action-preview-tier')).toBe('draft');

    // The person moves the slider while that slow refine runs, then pauses long enough for a new refine timer.
    rerender(<PhotoActionPreviewHost createWorkerHost={() => Promise.resolve(host)} label="Surface Blur" method="surfaceBlur" values={newer} />);
    await sleep(130);
    // A refine that was not stopped finishes late with the older settings.
    await act(async () => { jobs[1]!.settle(ok(400, 300)); });

    await waitFor(() => expect(jobs).toHaveLength(3));
    // Next is a quick draft of the newer settings, not a slow refine.
    expect(jobs[2]!.width).toBe(256);
    expect(jobs[2]!.params).toEqual(scalePhotoActionPreviewParams('surfaceBlur', newer, 400, 256));
    // The older refine never reached the preview, and a cancel is not an error.
    expect(canvas().getAttribute('data-photo-action-preview-tier')).toBe('draft');
    expect(canvas().getAttribute('data-photo-action-preview-seq')).toBe('1');
    expect(container.querySelector('[data-photo-action-preview-error]')).toBeNull();
    expect(cancel).toHaveBeenCalledTimes(1);

    // Once that draft lands, the newer settings are refined.
    await act(async () => { jobs[2]!.settle(ok(256, 192)); });
    await waitFor(() => expect(jobs).toHaveLength(4));
    expect(jobs[3]!.width).toBe(400);
    expect(jobs[3]!.params).toEqual(scalePhotoActionPreviewParams('surfaceBlur', newer, 400, 400));
    await act(async () => { jobs[3]!.settle(ok(400, 300)); });
    await waitFor(() => expect(canvas().getAttribute('data-photo-action-preview-tier')).toBe('refined'));
    expect(jobs).toHaveLength(4);
  });

  it('keeps the queued draft of new settings when the refine timer fires behind a busy worker', async () => {
    skippableClock();
    canvasActionsMock.current = { sampleActiveLayerPixels: () => sample(400, 300, 90) };
    type Outcome = { kind: 'ok'; width: number; height: number; data: Uint8ClampedArray };
    const jobs: { width: number; params: Record<string, unknown>; settle: (outcome: Outcome) => void }[] = [];
    const host = {
      generation: 0,
      busy: false,
      nextIdentity: () => ({ requestId: 1, generation: 0, documentId: 'd', layerId: 'l', revision: 0 }),
      run: vi.fn((input: { width: number; params: Record<string, unknown> }) => new Promise<Outcome>((resolve) => {
        jobs.push({ width: input.width, params: input.params, settle: resolve });
      })),
      cancel: vi.fn(),
      dispose: vi.fn(),
    } as unknown as WholeLayerFilterWorkerHost;
    const ok = (width: number, height: number): Outcome => ({ kind: 'ok', width, height, data: new Uint8ClampedArray(width * height * 4) });
    const newer = { radius: 5, rangeSigma: 30 };

    const { rerender } = render(
      <PhotoActionPreviewHost createWorkerHost={() => Promise.resolve(host)} label="Surface Blur" method="surfaceBlur" values={{ radius: 2, rangeSigma: 30 }} />,
    );
    await waitFor(() => expect(jobs).toHaveLength(1));
    // New settings arrive while the first draft still runs, then input pauses past the refine delay.
    rerender(<PhotoActionPreviewHost createWorkerHost={() => Promise.resolve(host)} label="Surface Blur" method="surfaceBlur" values={newer} />);
    await act(() => passTime(130));
    await act(async () => { jobs[0]!.settle(ok(256, 192)); });

    await waitFor(() => expect(jobs).toHaveLength(2));
    expect(jobs[1]!.width).toBe(256);
    expect(jobs[1]!.params).toEqual(scalePhotoActionPreviewParams('surfaceBlur', newer, 400, 256));
    // A running draft is never cancelled.
    expect(host.cancel).not.toHaveBeenCalled();
    await act(async () => { jobs[1]!.settle(ok(256, 192)); });
    await waitFor(() => expect(jobs).toHaveLength(3));
    expect(jobs[2]!.width).toBe(400);
    expect(jobs[2]!.params).toEqual(scalePhotoActionPreviewParams('surfaceBlur', newer, 400, 400));
  });

  it('handles 1x1, 1x8, and 8x1 tiny layers and 0x0 empty samples cleanly', () => {
    canvasActionsMock.current = { sampleActiveLayerPixels: () => sample(0, 0) };
    const { container, unmount } = render(
      <PhotoActionPreviewHost
        label="Surface Blur"
        method="surfaceBlur"
        values={{ radius: 4, rangeSigma: 30 }}
      />,
    );
    expect(container.querySelector('[data-photo-action-preview]')).toBeNull();
    unmount();

    for (const [w, h] of [[1, 1], [1, 8], [8, 1], [1000, 1], [1, 1000]] as const) {
      const src = { width: w, height: h, data: new Uint8Array(w * h * 4).fill(180) };
      const down = downsamplePreviewRgba(src, 256);
      expect(down.width).toBeGreaterThanOrEqual(1);
      expect(down.height).toBeGreaterThanOrEqual(1);
      expect(down.data.byteLength).toBe(down.width * down.height * 4);
    }

    // Extreme or non-positive sizes do not produce NaN or throw in param scaling.
    expect(scalePhotoActionPreviewParams('surfaceBlur', { radius: 4, rangeSigma: 30 }, 0, 256)).toEqual({
      radius: 4,
      rangeSigma: 30,
    });
    expect(scalePhotoActionPreviewParams('surfaceBlur', { radius: 4, rangeSigma: 30 }, 4000, 0)).toEqual({
      radius: 4,
      rangeSigma: 30,
    });
  });
});
