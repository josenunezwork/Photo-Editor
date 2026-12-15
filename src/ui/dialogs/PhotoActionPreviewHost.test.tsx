// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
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
  WholeLayerFilterWorkerRunInput,
} from '@/ui/canvas/pixelOps/wholeLayerFilterWorkerHost';

import { PhotoActionPreviewHost } from './PhotoActionPreviewHost';

function makeSample(width: number, height: number) {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 120;
    data[i + 1] = 90;
    data[i + 2] = 60;
    data[i + 3] = 255;
  }
  return {
    pixels: { width, height, data },
    sourceWidth: 6048,
    sourceHeight: 4024,
  };
}

describe('PhotoActionPreviewHost', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    canvasActionsMock.current = null;
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    canvasActionsMock.current = null;
  });

  it('renders an immediate 256 px draft preview, coalesces rapid slider drags, refines at 640 px after release, writes zero History, and disposes on unmount', async () => {
    const runs: WholeLayerFilterWorkerRunInput[] = [];
    const resolvers: Array<() => void> = [];
    let disposed = 0;
    let nextReq = 0;

    const fakeHost = {
      get generation() { return 0; },
      get busy() { return resolvers.length > 0; },
      nextIdentity(documentId: string, layerId: string, revision: number) {
        nextReq += 1;
        return { requestId: nextReq, generation: 0, documentId, layerId, revision };
      },
      run(input: WholeLayerFilterWorkerRunInput) {
        runs.push(input);
        return new Promise((resolve) => {
          resolvers.push(() => {
            resolve({
              kind: 'ok' as const,
              width: input.width,
              height: input.height,
              data: new Uint8ClampedArray(input.width * input.height * 4),
            });
          });
        });
      },
      cancel() { /* unused */ },
      dispose() { disposed += 1; },
    } as unknown as WholeLayerFilterWorkerHost;

    const sampleActiveLayerPixels = vi.fn(() => makeSample(640, 426));
    canvasActionsMock.current = { sampleActiveLayerPixels };
    const historyBefore = useEditorStore.getState().history.undoStack.length;

    const { rerender, unmount } = render(
      <PhotoActionPreviewHost
        createWorkerHost={() => Promise.resolve(fakeHost)}
        label="Painterly"
        method="oilPaintImage"
        values={{ radius: 6, tensorRadius: 2, anisotropy: 2 }}
      />,
    );

    expect(sampleActiveLayerPixels).toHaveBeenCalledTimes(1);
    const canvas = screen.getByLabelText('Painterly live preview');
    expect(canvas.getAttribute('data-photo-action-preview-ready')).toBe('false');

    // Flush lazy worker host promise so initial draft job is posted.
    await act(async () => {
      await Promise.resolve();
    });
    expect(runs).toHaveLength(1);
    expect(runs[0]?.width).toBe(256);

    // Settle initial draft job -> preview becomes ready at draft tier.
    await act(async () => {
      resolvers.shift()?.();
      await Promise.resolve();
    });
    expect(canvas.getAttribute('data-photo-action-preview-ready')).toBe('true');
    expect(canvas.getAttribute('data-photo-action-preview-tier')).toBe('draft');
    expect(canvas.getAttribute('data-photo-action-preview-seq')).toBe('1');

    // Simulate three rapid slider drag updates before the refine debounce fires:
    // the first starts immediately, while intermediate updates coalesce to the latest value.
    rerender(
      <PhotoActionPreviewHost
        createWorkerHost={() => Promise.resolve(fakeHost)}
        label="Painterly"
        method="oilPaintImage"
        values={{ radius: 3, tensorRadius: 2, anisotropy: 2 }}
      />,
    );
    await act(async () => { await Promise.resolve(); });
    expect(runs).toHaveLength(2);

    rerender(
      <PhotoActionPreviewHost
        createWorkerHost={() => Promise.resolve(fakeHost)}
        label="Painterly"
        method="oilPaintImage"
        values={{ radius: 5, tensorRadius: 2, anisotropy: 4 }}
      />,
    );
    rerender(
      <PhotoActionPreviewHost
        createWorkerHost={() => Promise.resolve(fakeHost)}
        label="Painterly"
        method="oilPaintImage"
        values={{ radius: 8, tensorRadius: 2, anisotropy: 5 }}
      />,
    );

    // Settle the in-flight drag job -> only the latest coalesced drag value (anisotropy: 5) runs next.
    await act(async () => {
      resolvers.shift()?.();
      await Promise.resolve();
    });
    expect(runs).toHaveLength(3);
    expect(runs[2]?.width).toBe(256);
    expect(runs[2]?.params.anisotropy).toBe(5);

    await act(async () => {
      resolvers.shift()?.();
      await Promise.resolve();
    });
    expect(canvas.getAttribute('data-photo-action-preview-tier')).toBe('draft');
    expect(canvas.getAttribute('data-photo-action-preview-seq')).toBe('3');

    // Advance past the 90 ms release debounce -> 640 px refined job runs.
    await act(async () => {
      vi.advanceTimersByTime(100);
      await Promise.resolve();
    });
    expect(runs).toHaveLength(4);
    expect(runs[3]?.width).toBe(640);
    expect(runs[3]?.params.anisotropy).toBe(5);

    await act(async () => {
      resolvers.shift()?.();
      await Promise.resolve();
    });
    expect(canvas.getAttribute('data-photo-action-preview-tier')).toBe('refined');
    expect(canvas.getAttribute('data-photo-action-preview-seq')).toBe('4');

    // Preview never writes History, ignores unrelated CanvasActions identity churn, and disposes on close.
    canvasActionsMock.current = { sampleActiveLayerPixels };
    rerender(
      <PhotoActionPreviewHost
        createWorkerHost={() => Promise.resolve(fakeHost)}
        label="Painterly"
        method="oilPaintImage"
        values={{ radius: 8, tensorRadius: 2, anisotropy: 5 }}
      />,
    );
    expect(canvas.getAttribute('data-photo-action-preview-ready')).toBe('true');
    expect(canvas.getAttribute('data-photo-action-preview-tier')).toBe('refined');
    expect(useEditorStore.getState().history.undoStack.length).toBe(historyBefore);
    expect(sampleActiveLayerPixels).toHaveBeenCalledTimes(1);

    unmount();
    expect(disposed).toBe(1);
  });
  describe('first frame paint', () => {
    const painted: Array<{ width: number; height: number; first: number }> = [];

    beforeEach(() => {
      painted.length = 0;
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
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    it('paints the unfiltered draft on mount even when the worker never answers', async () => {
      canvasActionsMock.current = { sampleActiveLayerPixels: () => makeSample(640, 426) };
      render(
        <PhotoActionPreviewHost
          createWorkerHost={() => new Promise<WholeLayerFilterWorkerHost>(() => undefined)}
          label="Painterly"
          method="oilPaintImage"
          values={{ radius: 6 }}
        />,
      );
      await act(async () => { await Promise.resolve(); });
      expect(painted).toHaveLength(1);
      expect(painted[0]).toEqual({ width: 256, height: 170, first: 120 });
    });

    it('lets a worker result replace the draft frame', async () => {
      canvasActionsMock.current = { sampleActiveLayerPixels: () => makeSample(640, 426) };
      const host = {
        generation: 0,
        busy: false,
        nextIdentity: (d: string, l: string, r: number) => ({ requestId: 1, generation: 0, documentId: d, layerId: l, revision: r }),
        run: (input: WholeLayerFilterWorkerRunInput) => Promise.resolve({
          kind: 'ok' as const,
          width: input.width,
          height: input.height,
          data: new Uint8ClampedArray(input.width * input.height * 4).fill(7),
        }),
        cancel() { /* unused */ },
        dispose() { /* unused */ },
      } as unknown as WholeLayerFilterWorkerHost;
      render(
        <PhotoActionPreviewHost
          createWorkerHost={() => Promise.resolve(host)}
          label="Painterly"
          method="oilPaintImage"
          values={{ radius: 6 }}
        />,
      );
      await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
      expect(painted[0]?.first).toBe(120);
      expect(painted[painted.length - 1]?.first).toBe(7);
    });

    it('lets the person hold to compare original without losing a late refined worker frame', async () => {
      canvasActionsMock.current = { sampleActiveLayerPixels: () => makeSample(640, 426) };
      const pendingResolvers: Array<(fill: number) => void> = [];
      let reqId = 0;
      const host = {
        generation: 0,
        busy: false,
        nextIdentity: (d: string, l: string, r: number) => {
          reqId += 1;
          return { requestId: reqId, generation: 0, documentId: d, layerId: l, revision: r };
        },
        run: (input: WholeLayerFilterWorkerRunInput) => new Promise((resolve) => {
          pendingResolvers.push((fill) => {
            resolve({
              kind: 'ok' as const,
              width: input.width,
              height: input.height,
              data: new Uint8ClampedArray(input.width * input.height * 4).fill(fill),
            });
          });
        }),
        cancel() { /* unused */ },
        dispose() { /* unused */ },
      } as unknown as WholeLayerFilterWorkerHost;

      render(
        <PhotoActionPreviewHost
          createWorkerHost={() => Promise.resolve(host)}
          label="Painterly"
          method="oilPaintImage"
          values={{ radius: 6 }}
        />,
      );

      // Compare control stays hidden until the first filtered frame arrives.
      expect(screen.queryByRole('button', { name: 'Hold to compare original' })).toBeNull();

      // Resolve initial draft worker frame (pixel value 7).
      await act(async () => { await Promise.resolve(); });
      await act(async () => {
        pendingResolvers.shift()?.(7);
        await Promise.resolve();
      });

      const compare = screen.getByRole('button', { name: 'Hold to compare original' });
      expect(compare.getAttribute('data-photo-action-preview-compare')).toBe('filtered');
      expect(painted[painted.length - 1]?.first).toBe(7);

      // Press and hold Original -> paints unfiltered 640px sample (pixel value 120).
      fireEvent.pointerDown(compare, { button: 0, pointerId: 1 });
      expect(compare.getAttribute('data-photo-action-preview-compare')).toBe('original');
      expect(compare.getAttribute('aria-pressed')).toBe('true');
      expect(painted[painted.length - 1]).toEqual({ width: 640, height: 426, first: 120 });

      // While still holding Original, the debounced refined worker frame completes (pixel value 42).
      // It must NOT overwrite the held Original view yet.
      await act(async () => {
        vi.advanceTimersByTime(100);
        await Promise.resolve();
      });
      await act(async () => {
        pendingResolvers.shift()?.(42);
        await Promise.resolve();
      });
      expect(painted[painted.length - 1]?.first).toBe(120);

      // Releasing Original immediately paints the newly arrived refined frame (42).
      fireEvent.pointerUp(compare, { button: 0, pointerId: 1 });
      expect(compare.getAttribute('data-photo-action-preview-compare')).toBe('filtered');
      expect(compare.getAttribute('aria-pressed')).toBe('false');
      expect(painted[painted.length - 1]).toEqual({ width: 640, height: 426, first: 42 });

      // Keyboard Space hold also toggles original and restores filtered on keyup.
      fireEvent.keyDown(compare, { key: ' ' });
      expect(compare.getAttribute('data-photo-action-preview-compare')).toBe('original');
      expect(painted[painted.length - 1]?.first).toBe(120);
      fireEvent.keyUp(compare, { key: ' ' });
      expect(compare.getAttribute('data-photo-action-preview-compare')).toBe('filtered');
      expect(painted[painted.length - 1]?.first).toBe(42);
    });
  });
});
