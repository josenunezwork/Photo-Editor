// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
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
import type {
  WholeLayerFilterWorkerHost,
  WholeLayerFilterWorkerOutcome,
  WholeLayerFilterWorkerRunInput,
} from '@/ui/canvas/pixelOps/wholeLayerFilterWorkerHost';

import { PhotoActionPreviewHost } from './PhotoActionPreviewHost';
import { downsamplePreviewRgba, scalePhotoActionPreviewParams } from './photoActionPreviewParams';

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

describe('PhotoActionPreviewHost race, cancel, and tiny-layer behavior', () => {
  const painted: Array<{ width: number; height: number; first: number }> = [];

  beforeEach(() => {
    vi.useFakeTimers();
    painted.length = 0;
    canvasActionsMock.current = null;
    class FakeImageData {
      constructor(public data: Uint8ClampedArray, public width: number, public height: number) {}
    }
    vi.stubGlobal('ImageData', FakeImageData);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => ({
      putImageData(image: { data: Uint8ClampedArray; width: number; height: number }) {
        painted.push({ width: image.width, height: image.height, first: image.data[0] ?? -1 });
      },
    })) as never);
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    canvasActionsMock.current = null;
    useEditorStore.getState().setDocument(null);
  });

  // Real defect: PhotoActionPreviewHost.tsx:222-270 does not cancel an in-flight worker job when
  // `method` changes (and MenuBar.tsx:4923 mounts PhotoActionPreviewHost without `key={method}`).
  // When the previous filter's worker resolves after `method` switches, it paints the old filter's
  // pixels onto the new filter's canvas and marks the new filter's preview ready.
  it.fails('does not paint a stale filter preview result after switching to another filter method', async () => {
    canvasActionsMock.current = { sampleActiveLayerPixels: () => sample(32, 24, 100) };

    const pending: Array<{
      input: WholeLayerFilterWorkerRunInput;
      resolve: (outcome: WholeLayerFilterWorkerOutcome) => void;
    }> = [];
    let req = 0;
    let generation = 0;

    const cancelPending = (reason: string) => {
      generation += 1;
      while (pending.length > 0) {
        pending.shift()!.resolve({ kind: 'cancelled', reason });
      }
    };

    const fakeHost = {
      get generation() { return generation; },
      get busy() { return pending.length > 0; },
      nextIdentity(documentId: string, layerId: string, revision: number) {
        req += 1;
        return { requestId: req, generation, documentId, layerId, revision };
      },
      run(input: WholeLayerFilterWorkerRunInput) {
        return new Promise<WholeLayerFilterWorkerOutcome>((resolve) => {
          pending.push({ input, resolve });
        });
      },
      cancel: cancelPending,
      dispose() {
        cancelPending('disposed');
      },
    } as unknown as WholeLayerFilterWorkerHost;

    const { rerender } = render(
      <PhotoActionPreviewHost
        createWorkerHost={() => Promise.resolve(fakeHost)}
        label="Surface Blur"
        method="surfaceBlur"
        values={{ radius: 4, rangeSigma: 30 }}
      />,
    );

    await act(async () => { await Promise.resolve(); });
    expect(pending).toHaveLength(1);
    expect(pending[0]!.input.method).toBe('surfaceBlur');

    // Switch filter method while the first filter's worker job is still in flight.
    rerender(
      <PhotoActionPreviewHost
        createWorkerHost={() => Promise.resolve(fakeHost)}
        label="Painterly"
        method="oilPaintImage"
        values={{ radius: 6, tensorRadius: 2, anisotropy: 2 }}
      />,
    );

    const canvas = screen.getByLabelText('Painterly live preview');
    expect(canvas.getAttribute('data-photo-action-preview-ready')).toBe('false');

    // Now the stale `surfaceBlur` job finishes with distinct pixel value 77.
    const firstJob = pending.shift();
    await act(async () => {
      firstJob?.resolve({
        kind: 'ok',
        width: firstJob.input.width,
        height: firstJob.input.height,
        data: new Uint8ClampedArray(firstJob.input.width * firstJob.input.height * 4).fill(77),
      });
      await Promise.resolve();
    });

    // The new filter's preview must NOT show the old filter's pixel value 77 or mark itself ready.
    expect(painted.at(-1)?.first).not.toBe(77);
    expect(canvas.getAttribute('data-photo-action-preview-ready')).toBe('false');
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

    expect(dispose).toHaveBeenCalledTimes(1);
    expect(run).not.toHaveBeenCalled();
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
