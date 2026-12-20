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
