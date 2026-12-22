// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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

import { BEFORE_HOLD_MS } from '@/ui/primitives/beforeCompare';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import type { Selection } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { mergeInsideSelection } from '@/ui/canvas/pixelOps/wholeLayerFilterMerge';
import {
  WholeLayerFilterWorkerHost,
  type WholeLayerFilterWorkerRunInput,
} from '@/ui/canvas/pixelOps/wholeLayerFilterWorkerHost';
import type { WholeLayerFilterWorkerCoverage } from '@/ui/canvas/pixelOps/wholeLayerFilterWorkerProtocol';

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
  it('says it is updating only when the frame lags the settings, and stops once it lands', async () => {
    canvasActionsMock.current = { sampleActiveLayerPixels: () => makeSample(64, 48) };
    const resolvers: Array<() => void> = [];
    const host = {
      generation: 0,
      busy: false,
      nextIdentity: (d: string, l: string, r: number) => ({ requestId: 1, generation: 0, documentId: d, layerId: l, revision: r }),
      run: (input: WholeLayerFilterWorkerRunInput) => new Promise((resolve) => {
        resolvers.push(() => resolve({ kind: 'ok', width: input.width, height: input.height, data: new Uint8ClampedArray(input.width * input.height * 4) }));
      }),
      cancel() { /* unused */ },
      dispose() { /* unused */ },
    } as unknown as WholeLayerFilterWorkerHost;
    const { container } = render(
      <PhotoActionPreviewHost createWorkerHost={() => Promise.resolve(host)} label="Denoise" method="denoiseImage" values={{ patchRadius: 2, searchRadius: 5, h: 32 }} />,
    );
    const busy = () => container.querySelector('[data-photo-action-preview-busy]');
    await act(async () => { await Promise.resolve(); });
    expect(busy()).toBeNull();
    act(() => { vi.advanceTimersByTime(399); });
    expect(busy()).toBeNull();
    act(() => { vi.advanceTimersByTime(1); });
    expect(busy()?.textContent).toBe('Updating…');
    await act(async () => { resolvers.shift()?.(); await Promise.resolve(); });
    expect(busy()).toBeNull();
    expect(container.querySelector('[aria-busy]')).toBeNull();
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

      const rendered = render(
        <PhotoActionPreviewHost
          createWorkerHost={() => Promise.resolve(host)}
          label="Painterly"
          method="oilPaintImage"
          values={{ radius: 6 }}
        />,
      );

      // Compare control stays hidden until the first filtered frame arrives.
      expect(screen.queryByRole('button', { name: 'Before' })).toBeNull();

      // Resolve initial draft worker frame (pixel value 7).
      await act(async () => { await Promise.resolve(); });
      await act(async () => {
        pendingResolvers.shift()?.(7);
        await Promise.resolve();
      });

      const compare = screen.getByRole('button', { name: 'Before' });
      expect(compare.getAttribute('data-photo-action-preview-compare')).toBe('after');
      expect(painted[painted.length - 1]?.first).toBe(7);

      // Press and hold Original -> paints unfiltered 640px sample (pixel value 120).
      fireEvent.pointerDown(compare, { button: 0, pointerId: 1 });
      expect(compare.getAttribute('data-photo-action-preview-compare')).toBe('before');
      expect(compare.getAttribute('aria-pressed')).toBe('true');
      expect(painted[painted.length - 1]).toEqual({ width: 640, height: 426, first: 120 });
      expect(document.querySelector('[data-before-pill]')!.textContent).toBe('Before');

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

      vi.advanceTimersByTime(BEFORE_HOLD_MS);
      // Releasing a hold immediately paints the newly arrived refined frame (42).
      fireEvent.pointerUp(compare, { button: 0, pointerId: 1 });
      expect(compare.getAttribute('data-photo-action-preview-compare')).toBe('after');
      expect(compare.getAttribute('aria-pressed')).toBe('false');
      expect(painted[painted.length - 1]).toEqual({ width: 640, height: 426, first: 42 });

      // Keyboard Space hold also toggles original and restores filtered on keyup.
      fireEvent.keyDown(compare, { key: ' ' });
      expect(compare.getAttribute('data-photo-action-preview-compare')).toBe('before');
      expect(painted[painted.length - 1]?.first).toBe(120);
      vi.advanceTimersByTime(BEFORE_HOLD_MS);
      fireEvent.keyUp(compare, { key: ' ' });
      expect(compare.getAttribute('data-photo-action-preview-compare')).toBe('after');
      expect(painted[painted.length - 1]?.first).toBe(42);
      expect(document.querySelector('[data-before-pill]')).toBeNull();

      // A click stays, and a changed setting goes back to its effect.
      fireEvent.pointerDown(compare, { button: 0, pointerId: 1 });
      fireEvent.pointerUp(compare, { button: 0, pointerId: 1 });
      expect(compare.getAttribute('aria-pressed')).toBe('true');
      rendered.rerender(<PhotoActionPreviewHost createWorkerHost={() => Promise.resolve(host)} label="Painterly" method="oilPaintImage" values={{ radius: 7 }} />);
      expect(compare.getAttribute('aria-pressed')).toBe('false');
      expect(painted[painted.length - 1]?.first).toBe(42);
    });
  });

  describe('selection-clipped preview', () => {
    afterEach(() => {
      useEditorStore.setState({ document: null });
    });

    function setDocumentWithSelection(layerOffsetX = 0) {
      const width = 40;
      const height = 20;
      const layer = createRasterLayer({ name: 'Photo', width, height, offset: { x: layerOffsetX, y: 0 } });
      const data = new Float32Array(width * height);
      for (let y = 0; y < height; y += 1) {
        for (let x = 10; x < 30; x += 1) data[y * width + x] = 1;
      }
      const selection: Selection = {
        id: 'sel',
        width,
        height,
        data,
        bounds: { x: 10, y: 0, w: 20, h: height },
      } as Selection;
      const doc = {
        ...createDocument({
          name: 'Selection Preview',
          width,
          height,
          layers: [layer],
          activeLayerId: layer.id,
        }),
        selection,
      };
      useEditorStore.setState({ document: doc });
      return { width, height };
    }

    it.each([
      ['denoiseImage', { patchRadius: 2, searchRadius: 5, h: 32 }],
      ['oilPaintImage', { radius: 6, tensorRadius: 2, anisotropy: 2 }],
    ] as const)('%s: blends preview output inside the active selection using the same host coverage path', async (method, values) => {
      const { width, height } = setDocumentWithSelection(0);
      const src = new Uint8Array(width * height * 4);
      for (let i = 0; i < src.length; i += 4) {
        src[i] = 100; src[i + 1] = 100; src[i + 2] = 100; src[i + 3] = 255;
      }
      canvasActionsMock.current = {
        sampleActiveLayerPixels: () => ({ pixels: { width, height, data: src }, sourceWidth: width, sourceHeight: height }),
      };

      const paintedFrames: Uint8ClampedArray[] = [];
      class FakeImageData {
        constructor(public data: Uint8ClampedArray, public width: number, public height: number) {}
      }
      vi.stubGlobal('ImageData', FakeImageData);
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => ({
        putImageData(image: { data: Uint8ClampedArray }) {
          paintedFrames.push(image.data.slice());
        },
      })) as never);

      // Fake worker that replaces every pixel with 200 and honours worker-side `coverage` so
      // `mergeInsideSelection`'s boundary is exact.
      const host = new WholeLayerFilterWorkerHost(() => {
        const listeners: Array<(event: { data: unknown }) => void> = [];
        return {
          addEventListener(_type: string, fn: (event: { data: unknown }) => void) { listeners.push(fn); },
          removeEventListener() { /* unused */ },
          postMessage(msg: {
            identity: unknown;
            width: number;
            height: number;
            pixels: ArrayBuffer;
            coverage?: WholeLayerFilterWorkerCoverage;
          }) {
            const out = new Uint8ClampedArray(msg.width * msg.height * 4).fill(200);
            for (let i = 3; i < out.length; i += 4) out[i] = 255;
            const merged = msg.coverage
              ? mergeInsideSelection(new Uint8ClampedArray(msg.pixels), out, msg.width, {
                  rect: msg.coverage.rect,
                  bytes: msg.coverage.bytes ? new Uint8Array(msg.coverage.bytes) : null,
                })
              : out;
            queueMicrotask(() => {
              for (const fn of listeners) {
                fn({ data: { kind: 'ok', identity: msg.identity, width: msg.width, height: msg.height, pixels: merged.buffer } });
              }
            });
          },
          terminate() { /* unused */ },
        } as unknown as Worker;
      }, { hardwareConcurrency: 1 });

      try {
        render(
          <PhotoActionPreviewHost
            createWorkerHost={() => Promise.resolve(host)}
            label="Filter"
            method={method}
            values={values}
          />,
        );

        await act(async () => {
          await Promise.resolve();
          await Promise.resolve();
          await Promise.resolve();
        });

        const last = paintedFrames[paintedFrames.length - 1];
        expect(last).toBeDefined();
        // Outside selection (x=5): unchanged original (100). Inside selection (x=15): filtered (200).
        expect(last![(5 * width + 5) * 4]).toBe(100);
        expect(last![(5 * width + 15) * 4]).toBe(200);
        expect(last![(5 * width + 35) * 4]).toBe(100);
      } finally {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
      }
    });

    it('keeps whole-layer coverage for unclipped filters and reports none when selection misses the layer', async () => {
      const runs: WholeLayerFilterWorkerRunInput[] = [];
      const makeSpyHost = () => ({
        generation: 0,
        busy: false,
        nextIdentity: (d: string, l: string, r: number) => ({ requestId: 1, generation: 0, documentId: d, layerId: l, revision: r }),
        run: (input: WholeLayerFilterWorkerRunInput) => {
          runs.push(input);
          return Promise.resolve({ kind: 'failed' as const, reason: 'stopped' });
        },
        cancel() { /* unused */ },
        dispose() { /* unused */ },
      }) as unknown as WholeLayerFilterWorkerHost;

      // Unclipped filter with active selection -> 'whole'
      const { width, height } = setDocumentWithSelection(0);
      canvasActionsMock.current = {
        sampleActiveLayerPixels: () => ({ pixels: { width, height, data: new Uint8Array(width * height * 4) }, sourceWidth: width, sourceHeight: height }),
      };
      const first = render(
        <PhotoActionPreviewHost
          createWorkerHost={() => Promise.resolve(makeSpyHost())}
          label="Pixel Sort"
          method="pixelSortImage"
          values={{ direction: 'horizontal', low: 60, high: 200, ascending: true }}
        />,
      );
      await act(async () => { await Promise.resolve(); });
      expect(runs[0]?.coverage).toBe('whole');
      first.unmount();

      // Clipped filter whose selection misses the moved layer -> 'none'
      setDocumentWithSelection(40);
      render(
        <PhotoActionPreviewHost
          createWorkerHost={() => Promise.resolve(makeSpyHost())}
          label="Surface Blur"
          method="surfaceBlur"
          values={{ radius: 4, rangeSigma: 30 }}
        />,
      );
      await act(async () => { await Promise.resolve(); });
      expect(runs[1]?.coverage).toBe('none');
    });
  });

  describe('preview errors and checkerboard backing', () => {
    beforeEach(() => {
      vi.useRealTimers();
    });

    it('draws the transparency pattern behind the picture only, in the picture\'s own shape', () => {
      canvasActionsMock.current = { sampleActiveLayerPixels: () => makeSample(640, 426) };
      render(
        <PhotoActionPreviewHost
          createWorkerHost={() => new Promise<WholeLayerFilterWorkerHost>(() => undefined)}
          label="Surface Blur"
          method="surfaceBlur"
          values={{ radius: 4, rangeSigma: 30 }}
        />,
      );
      const canvas = screen.getByLabelText('Surface Blur live preview');
      expect(canvas.className).toContain('checkerboard');
      expect(Number(canvas.style.aspectRatio.split('/')[0])).toBeCloseTo(640 / 426, 3);
      expect(canvas.closest('[data-photo-action-preview-container="true"]')?.className).not.toContain('checkerboard');
    });

    it('shows a visible status notice when the worker host fails to initialize', async () => {
      canvasActionsMock.current = { sampleActiveLayerPixels: () => makeSample(640, 426) };
      render(
        <PhotoActionPreviewHost
          createWorkerHost={() => Promise.reject(new Error('worker init failed'))}
          label="Surface Blur"
          method="surfaceBlur"
          values={{ radius: 4, rangeSigma: 30 }}
        />,
      );

      const status = await screen.findByRole('status');
      expect(status.textContent).toBe('Live preview unavailable — applying the filter still works.');
    });

    it('shows a visible status notice when host.run fails and clears it on the next ok frame', async () => {
      canvasActionsMock.current = { sampleActiveLayerPixels: () => makeSample(640, 426) };
      let shouldFail = true;
      let nextReq = 0;
      const host = {
        generation: 0,
        busy: false,
        nextIdentity: (d: string, l: string, r: number) => {
          nextReq += 1;
          return { requestId: nextReq, generation: 0, documentId: d, layerId: l, revision: r };
        },
        run: (input: WholeLayerFilterWorkerRunInput) => Promise.resolve(
          shouldFail
            ? { kind: 'failed' as const, reason: 'The selection does not overlap the active layer.' }
            : {
                kind: 'ok' as const,
                width: input.width,
                height: input.height,
                data: new Uint8ClampedArray(input.width * input.height * 4),
              },
        ),
        cancel() { /* unused */ },
        dispose() { /* unused */ },
      } as unknown as WholeLayerFilterWorkerHost;

      const { rerender } = render(
        <PhotoActionPreviewHost
          createWorkerHost={() => Promise.resolve(host)}
          label="Surface Blur"
          method="surfaceBlur"
          values={{ radius: 4, rangeSigma: 30 }}
        />,
      );

      const status = await screen.findByRole('status');
      expect(status.textContent).toBe('The selection does not overlap the active layer.');

      shouldFail = false;
      rerender(
        <PhotoActionPreviewHost
          createWorkerHost={() => Promise.resolve(host)}
          label="Surface Blur"
          method="surfaceBlur"
          values={{ radius: 5, rangeSigma: 30 }}
        />,
      );

      await waitFor(() => {
        expect(screen.queryByRole('status')).toBeNull();
        expect(screen.getByLabelText('Surface Blur live preview').getAttribute('data-photo-action-preview-ready')).toBe('true');
      });
    });
  });
});
