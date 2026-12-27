import { afterEach, expect, it, vi } from 'vitest';

import { createBlankDocument, type Document } from '@/model/Document';
import { activeLayerOf } from '@/model/Layer';
import { rasterizeRectangle } from '@/model/Selection';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type * as Fill from '@/ui/canvas/pixelOps/selectionFillWorkerFactory';

import { previewContentAware } from './fillPaint';

vi.mock('@/ui/canvas/pixelOps/selectionFillWorkerFactory', async () => {
  const { enlargedFillCoverage, prepareSelectionFill } = await import('@/ui/canvas/pixelOps/selectionFill');
  return {
    createSelectionFillWorker: () => { throw new Error('no worker here'); },
    enlargedFillCoverage,
    prepareSelectionFill: (...[layer, source, selection, kind]: Parameters<typeof Fill.prepareSelectionFill>) => prepareSelectionFill(layer, source, selection, kind),
    // The fill of the small copy: red.
    runSelectionFillWorker: (_create: unknown, { pixels }: { pixels: Uint8ClampedArray }) => (
      Promise.resolve({ kind: 'ok', pixels: pixels.map((value, n) => (n % 4 === 3 ? value : n % 4 === 0 ? 200 : 0)) })
    ),
  };
});

const initial = useEditorStore.getState();
afterEach(() => { useEditorStore.setState(initial); });

it('shows a Content-Aware Fill in the selection alone: the rest of the photo keeps its own pixels', async () => {
  const blank = createBlankDocument(400, 200);
  const layer = activeLayerOf(blank)!;
  const applyImageRegion = vi.fn<NonNullable<LayerResourceBridge['applyImageRegion']>>(() => true);
  useEditorStore.setState({
    document: { ...blank, selection: rasterizeRectangle({ x: 100, y: 60, w: 40, h: 30 }, { height: 200, width: 400 }) },
    resourceBridge: { applyImageRegion, disposeLayer: vi.fn(), duplicateLayer: vi.fn() } as unknown as LayerResourceBridge,
  });
  let shown: Document | null = null;
  const actions = {
    previewTransientDocument: (request: { previewDocument?: Document }) => { shown = request.previewDocument ?? null; return { code: 'shown', leaseToken: 'lease' }; },
    // A quarter of the layer's size.
    sampleActiveLayerPixels: () => ({ pixels: { data: new Uint8Array(100 * 50 * 4).fill(255), height: 50, width: 100 } }),
  } as unknown as CanvasActions;

  expect(await previewContentAware(actions, 100, new AbortController().signal)).toHaveProperty('dispose');
  expect(activeLayerOf(shown!)?.sourceSize).toEqual(layer.sourceSize);
  expect(applyImageRegion).toHaveBeenCalledTimes(1);
  const [, , from, width, height, rect, patch] = applyImageRegion.mock.calls[0]!;
  expect([from, width, height, rect]).toEqual([layer.id, 400, 200, { x: 100, y: 60, w: 40, h: 30 }]);
  expect([...patch.subarray(0, 4)]).toEqual([200, 0, 0, 255]);
});

it('shows the grown soft rim in the Content-Aware Fill dialog preview when softRim expands the hole', async () => {
  const blank = createBlankDocument(640, 640);
  const applyImageRegion = vi.fn<NonNullable<LayerResourceBridge['applyImageRegion']>>(() => true);
  const selRect = { x: 204, y: 204, w: 232, h: 232 };
  useEditorStore.setState({
    document: { ...blank, selection: rasterizeRectangle(selRect, { height: 640, width: 640 }) },
    resourceBridge: { applyImageRegion, disposeLayer: vi.fn(), duplicateLayer: vi.fn() } as unknown as LayerResourceBridge,
  });
  const sw = 320, sh = 320, cx = 160, cy = 160, stainR = 72, fade = 22;
  const sky = new Uint8Array(sw * sh * 4);
  for (let y = 0; y < sh; y += 1) for (let x = 0; x < sw; x += 1) {
    const d = Math.hypot(x - cx, y - cy);
    const a = d >= stainR ? 0 : d <= stainR - fade ? 1 : (stainR - d) / fade;
    sky.set([Math.round(150 * (1 - a) + 142 * a), Math.round(182 * (1 - a) + 144 * a), Math.round(218 * (1 - a) + 146 * a), 255], (y * sw + x) * 4);
  }
  const actions = {
    previewTransientDocument: () => ({ code: 'shown', leaseToken: 'lease' }),
    sampleActiveLayerPixels: () => ({ pixels: { data: sky, height: sh, width: sw } }),
  } as unknown as CanvasActions;

  expect(await previewContentAware(actions, 320, new AbortController().signal)).toHaveProperty('dispose');
  expect(applyImageRegion).toHaveBeenCalledTimes(1);
  const rect = applyImageRegion.mock.calls[0]![5]!;
  expect(rect.x).toBeLessThan(selRect.x);
  expect(rect.w).toBeGreaterThan(selRect.w);
});
