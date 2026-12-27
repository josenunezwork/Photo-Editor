// @vitest-environment jsdom

/**
 * Blur/Sharpen frame cost on a large photo, driven through the real gesture.
 *
 * Every pointer sample used to copy the whole stroke-start photo into a fresh
 * full-size buffer, re-convolve the stroke's entire cumulative dirty rect and
 * upload all of it, after a whole-photo readback on press — so a 16 MP photo
 * froze and each move grew slower as the stroke lengthened. A frame must now
 * read and convolve only the pixels whose coverage changed, and the uploads
 * must still assemble exactly the image a single whole-stroke convolve gives.
 */

import { act, renderHook } from '@testing-library/react';
import { useRef, type PointerEvent } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { createBlankDocument } from '@/model/Document';
import { activeLayerOf, createRasterLayer } from '@/model/Layer';
import { rasterizeRectangle } from '@/model/Selection';
import { type LayerResourceBridge, useEditorStore } from '@/state/editorStore';
import { strokeCoverageSource, strokeDirtyRect, type BrushStroke } from '@/tools/paint/brush';
import { convolveKernel, convolveStroke, type ConvolveMode } from '@/tools/paint/convolve';
import * as steadyLoad from '@/ui/canvas/hand/steadyLoad';
import { paintStrokeCopy } from '@/ui/layout/paintStrokeCopy';
import { toolOptionsBarCopy } from '@/ui/layout/toolOptionsBarCopy';
import {
  useCanvasInteraction,
  useCanvasInteractionState,
  type CanvasInteractionPorts,
} from './useCanvasInteraction';

const WIDTH = 1200;
const HEIGHT = 900;
const LAYER_ID = 'convolve-photo';
const BRUSH_SIZE = 96;
const START = { x: 150, y: 150 };
const END = { x: 1050, y: 750 };
const MOVES = 30;

interface Rect { x: number; y: number; w: number; h: number }

function photoPixels(): Uint8Array {
  const pixels = new Uint8Array(WIDTH * HEIGHT * 4);
  for (let y = 0; y < HEIGHT; y += 1) {
    for (let x = 0; x < WIDTH; x += 1) {
      const index = (y * WIDTH + x) * 4;
      pixels[index] = (x * 37 + y * 11) & 255;
      pixels[index + 1] = ((x >> 1) * 13 + y * 29) & 255;
      pixels[index + 2] = (x * y + 71) & 255;
      pixels[index + 3] = 200 + ((x + y) % 56);
    }
  }
  return pixels;
}

function packRegion(source: Uint8Array, rect: Rect): Uint8Array {
  const data = new Uint8Array(rect.w * rect.h * 4);
  for (let row = 0; row < rect.h; row += 1) {
    const start = ((rect.y + row) * WIDTH + rect.x) * 4;
    data.set(source.subarray(start, start + rect.w * 4), row * rect.w * 4);
  }
  return data;
}

/**
 * An 8-bit sRGB stand-in for the GPU drawable: replace-mode region writes land
 * byte for byte, so the assembled layer can be compared with the CPU reference.
 */
function createPixelBackend(original: Uint8Array, rasterSource: boolean, regionSeam = true) {
  const drawables = new Map<string, Uint8Array>([[LAYER_ID, original.slice()]]);
  const uploads: Rect[] = [];
  const sourceReads: Rect[] = [];
  const copy = (from: string, to: string) => {
    const pixels = drawables.get(from);
    if (pixels) drawables.set(to, pixels.slice());
  };
  const bridge = {
    createLayer: vi.fn(),
    duplicateLayer: vi.fn(),
    disposeLayer: vi.fn(),
    disposeBackup: vi.fn((id: string) => { drawables.delete(id); }),
    flipLayer: vi.fn(),
    rotateLayer: vi.fn(),
    clearLayer: vi.fn(),
    createMask: vi.fn(),
    deleteMask: vi.fn(),
    copyLayer: vi.fn(copy),
    restoreLayer: vi.fn(copy),
    replaceLayer: vi.fn(copy),
    copyMask: vi.fn(),
    restoreMask: vi.fn(),
    replaceMask: vi.fn(),
    uploadMask: vi.fn(),
    applyMask: vi.fn(),
    applyCoverage: vi.fn(),
    applyCoverageRegion: vi.fn<LayerResourceBridge['applyCoverageRegion']>(),
    applyImage: vi.fn<LayerResourceBridge['applyImage']>((id, _kind, width, height, pixels, _opacity, replace) => {
      if (replace && pixels.byteLength === width * height * 4) drawables.set(id, pixels.slice());
    }),
    applyImageRegion: vi.fn<NonNullable<LayerResourceBridge['applyImageRegion']>>((id, _kind, _sourceId, width, _height, rect, pixels, _opacity, replace) => {
      const target = drawables.get(id);
      if (!regionSeam || !target || !replace || pixels.byteLength !== rect.w * rect.h * 4) return false;
      uploads.push({ ...rect });
      for (let row = 0; row < rect.h; row += 1) {
        target.set(pixels.subarray(row * rect.w * 4, (row + 1) * rect.w * 4), ((rect.y + row) * width + rect.x) * 4);
      }
      return true;
    }),
    applyDisplacementWarp: vi.fn(),
    resampleDrawable: vi.fn(),
    invalidateEffectCache: vi.fn(),
    invalidateEffectCaches: vi.fn(),
    captureHistogram: vi.fn(() => null),
    captureCompositeSample: vi.fn(() => null),
    getPerfStats: vi.fn(() => null),
    runBenchmark: vi.fn(() => null),
  } satisfies LayerResourceBridge;
  const readLayerPixelsSrgb = vi.fn(() => {
    if (rasterSource) throw new Error('Whole-photo readback on press');
    return { width: WIDTH, height: HEIGHT, data: drawables.get(LAYER_ID)!.slice() };
  });
  const createRasterStrokeSource = vi.fn((_document: unknown, _layer: unknown, _merged: boolean, backupId: string) => ({
    width: WIDTH,
    height: HEIGHT,
    readRegion: (rect: Rect) => {
      sourceReads.push({ ...rect });
      return { width: rect.w, height: rect.h, data: packRegion(drawables.get(backupId)!, rect) };
    },
    dispose: vi.fn(),
  }));
  const compositor = {
    readLayerPixelsSrgb,
    ...(rasterSource ? { createRasterStrokeSource } : {}),
  } as unknown as Compositor;
  return { bridge, compositor, drawables, uploads, sourceReads, readLayerPixelsSrgb };
}

function pointer(type: 'pointerdown' | 'pointerup' | 'pointermove', x: number, y: number): PointerEvent<HTMLElement> {
  const target = document.createElement('div');
  target.getBoundingClientRect = () => new DOMRect(0, 0, WIDTH, HEIGHT);
  target.setPointerCapture = vi.fn();
  target.releasePointerCapture = vi.fn();
  target.hasPointerCapture = vi.fn(() => true);
  return {
    type,
    button: 0,
    buttons: type === 'pointerup' ? 0 : 1,
    clientX: x,
    clientY: y,
    altKey: false,
    currentTarget: target,
    pointerId: 41,
    pointerType: 'mouse',
    pressure: 0.5,
    preventDefault: vi.fn(),
  } as unknown as PointerEvent<HTMLElement>;
}

function useHarness(
  compositor: Compositor,
  schedulePaintFrameFlush?: (flush: () => void) => void,
  showToast: CanvasInteractionPorts['showToast'] = vi.fn(),
  activeTool: CanvasInteractionPorts['activeTool'] = 'blurSharpen',
  straightPaintGesture?: CanvasInteractionPorts['straightPaintGesture'],
) {
  const state = useCanvasInteractionState();
  const editor = useEditorStore();
  const container = document.createElement('div');
  container.getBoundingClientRect = () => new DOMRect(0, 0, WIDTH, HEIGHT);
  container.hasPointerCapture = vi.fn(() => false);
  container.releasePointerCapture = vi.fn();
  const containerRef = useRef(container);
  const compositorRef = useRef<Compositor | null>(compositor);
  const dirtyRef = useRef(false);
  const tabOperationBusyRef = useRef(false);
  const ports: CanvasInteractionPorts = {
    state,
    containerRef,
    compositorRef,
    dirtyRef,
    tabOperationBusyRef,
    document: editor.document,
    viewport: editor.viewport,
    activeTool,
    activeEditTarget: editor.activeEditTarget,
    toolOptions: editor.toolOptions,
    foregroundColor: editor.foregroundColor,
    backgroundColor: editor.backgroundColor,
    showRulers: false,
    showGuides: false,
    snapToGuides: false,
    openImageInDocumentTab: async () => undefined,
    showToast,
    setCursor: editor.setCursor,
    beginInlineTextEdit: vi.fn(() => false),
    commitInlineTextEdit: vi.fn(),
    inlineTextEdit: null,
    showZoomReadout: vi.fn(),
    setViewport: editor.setViewport,
    zoomAtPoint: editor.zoomAtPoint,
    addGuide: editor.addGuide,
    moveGuide: editor.moveGuide,
    deleteGuide: editor.deleteGuide,
    applySelection: editor.applySelection,
    previewDocument: editor.previewDocument,
    commitDocumentChange: editor.commitDocumentChange,
    executeManualDocumentGeometry: vi.fn(),
    commitCompletedResourceCommand: editor.commitCompletedResourceCommand,
    setForegroundColor: editor.setForegroundColor,
    setBackgroundColor: editor.setBackgroundColor,
    recordPickedColor: editor.recordPickedColor,
    activeRasterLayer: (source) => activeLayerOf(source),
    schedulePaintFrameFlush,
    straightPaintGesture,
  };
  return { api: useCanvasInteraction(ports), convolveRef: state.convolveRef };
}

function openPhoto(backend: { bridge: LayerResourceBridge }, mode: ConvolveMode) {
  const layer = createRasterLayer({ id: LAYER_ID, name: 'Photo', width: WIDTH, height: HEIGHT });
  useEditorStore.getState().setDocument(null);
  useEditorStore.setState({
    resourceBridge: backend.bridge,
    viewport: { zoom: 1, panX: 0, panY: 0 },
    toolOptions: {
      ...useEditorStore.getState().toolOptions,
      brushSize: BRUSH_SIZE,
      brushHardness: 50,
      brushOpacity: 100,
      brushSmoothing: 0,
      blurSharpenMode: mode,
      blurSharpenRate: 50,
    },
  });
  act(() => {
    useEditorStore.getState().setDocument({ ...createBlankDocument(WIDTH, HEIGHT, 'Convolve'), layers: [layer], activeLayerId: layer.id });
    useEditorStore.setState({ activeEditTarget: { layerId: layer.id, kind: 'layer' } });
  });
}

/**
 * One diagonal stroke; returns the live stroke so the test can rebuild the reference.
 * `afterMove` runs after each pointer move, inside the gesture.
 */
function drawStroke(
  compositor: Compositor,
  schedulePaintFrameFlush?: (flush: () => void) => void,
  afterMove?: (step: number) => void,
  showToast?: CanvasInteractionPorts['showToast'],
): BrushStroke {
  const { result, unmount } = renderHook(() => useHarness(compositor, schedulePaintFrameFlush, showToast));
  let stroke: BrushStroke | null = null;
  act(() => result.current.api.onPointerDown(pointer('pointerdown', START.x, START.y)));
  for (let step = 1; step <= MOVES; step += 1) {
    const t = step / MOVES;
    act(() => result.current.api.onPointerMove(pointer('pointermove', START.x + (END.x - START.x) * t, START.y + (END.y - START.y) * t)));
    stroke ??= result.current.convolveRef.current?.stroke ?? null;
    afterMove?.(step);
  }
  act(() => result.current.api.endPointer(pointer('pointerup', END.x, END.y)));
  unmount();
  if (!stroke) throw new Error('The Blur/Sharpen gesture did not start.');
  return stroke;
}

/** The largest region one move may touch: a few overlapping dabs a step apart, plus the kernel ring. */
function frameAreaLimit(): number {
  const step = Math.hypot(END.x - START.x, END.y - START.y) / MOVES;
  const side = BRUSH_SIZE + 2 * step + 8;
  return side * side;
}

describe('Blur/Sharpen frames on a large photo', () => {
  beforeEach(() => {
    useEditorStore.getState().setDocument(null);
  });

  it.each(['blur', 'sharpen'] as const)('%s reads, convolves and uploads only the pixels each move changed', (mode) => {
    const original = photoPixels();
    const backend = createPixelBackend(original, true);
    openPhoto(backend, mode);

    const stroke = drawStroke(backend.compositor);

    // No whole-photo readback on press: the stroke-start pixels come from the backup on demand.
    expect(backend.readLayerPixelsSrgb).not.toHaveBeenCalled();
    expect(backend.sourceReads.length).toBeGreaterThan(0);
    for (const read of backend.sourceReads) expect(read.w * read.h).toBeLessThan((WIDTH * HEIGHT) / 4);

    // Each frame is bounded by the brush, not by how long the stroke has become.
    const dirty = strokeDirtyRect(stroke)!;
    expect(dirty.w * dirty.h).toBeGreaterThan(frameAreaLimit() * 8);
    expect(backend.uploads.length).toBeGreaterThan(MOVES / 2);
    const largest = Math.max(...backend.uploads.map((rect) => rect.w * rect.h));
    expect(largest).toBeLessThanOrEqual(frameAreaLimit());

    // The frames assemble exactly what one whole-stroke convolve of the pristine photo gives.
    const expected = convolveStroke(original, WIDTH, HEIGHT, strokeCoverageSource(stroke), dirty, convolveKernel(mode, 50, WIDTH, HEIGHT));
    const actual = backend.drawables.get(LAYER_ID)!;
    expect(actual.length).toBe(expected.length);
    expect(Buffer.from(actual).equals(Buffer.from(expected))).toBe(true);

    expect(useEditorStore.getState().history.undoStack.at(-1)?.label).toBe(mode === 'blur' ? 'Blur stroke' : 'Sharpen stroke');
    act(() => useEditorStore.getState().undo());
    expect(Buffer.from(backend.drawables.get(LAYER_ID)!).equals(Buffer.from(original))).toBe(true);
  });

  it('keeps frames bounded when the compositor can only read the whole layer', () => {
    const original = photoPixels();
    const backend = createPixelBackend(original, false);
    openPhoto(backend, 'blur');

    const stroke = drawStroke(backend.compositor);

    expect(backend.readLayerPixelsSrgb).toHaveBeenCalledOnce();
    const largest = Math.max(...backend.uploads.map((rect) => rect.w * rect.h));
    expect(largest).toBeLessThanOrEqual(frameAreaLimit());
    const expected = convolveStroke(original, WIDTH, HEIGHT, strokeCoverageSource(stroke), strokeDirtyRect(stroke), convolveKernel('blur', 50, WIDTH, HEIGHT));
    expect(Buffer.from(backend.drawables.get(LAYER_ID)!).equals(Buffer.from(expected))).toBe(true);
  });

  it('coalesces the samples of one display frame and settles the queued frame on release', () => {
    const original = photoPixels();
    const backend = createPixelBackend(original, true);
    openPhoto(backend, 'blur');
    let queued: (() => void) | null = null;
    const uploadsPerFrame: number[] = [];

    const stroke = drawStroke(backend.compositor, (flush) => { queued = flush; }, (step) => {
      // Two pointer samples per display frame; the last frame stays queued until release.
      if (step % 2 === 1 || step === MOVES) return;
      const before = backend.uploads.length;
      const flush = queued;
      queued = null;
      act(() => flush?.());
      uploadsPerFrame.push(backend.uploads.length - before);
    });

    // The press uploads at once; later samples upload only when the display frame runs, once each.
    expect(uploadsPerFrame.length).toBe(MOVES / 2 - 1);
    expect(Math.max(...uploadsPerFrame)).toBe(1);
    expect(backend.uploads.length).toBeLessThanOrEqual(1 + MOVES / 2);
    expect(queued).not.toBeNull();
    const expected = convolveStroke(original, WIDTH, HEIGHT, strokeCoverageSource(stroke), strokeDirtyRect(stroke), convolveKernel('blur', 50, WIDTH, HEIGHT));
    expect(Buffer.from(backend.drawables.get(LAYER_ID)!).equals(Buffer.from(expected))).toBe(true);
    expect(useEditorStore.getState().history.undoStack.at(-1)?.label).toBe('Blur stroke');
  });

  it('rewrites the whole drawable and keeps whole-layer history when the region seam refuses', () => {
    const original = photoPixels();
    const backend = createPixelBackend(original, true, false);
    openPhoto(backend, 'sharpen');

    const stroke = drawStroke(backend.compositor);

    expect(backend.uploads).toEqual([]);
    expect(backend.bridge.applyImage).toHaveBeenCalled();
    const expected = convolveStroke(original, WIDTH, HEIGHT, strokeCoverageSource(stroke), strokeDirtyRect(stroke), convolveKernel('sharpen', 50, WIDTH, HEIGHT));
    expect(Buffer.from(backend.drawables.get(LAYER_ID)!).equals(Buffer.from(expected))).toBe(true);
    act(() => useEditorStore.getState().undo());
    expect(Buffer.from(backend.drawables.get(LAYER_ID)!).equals(Buffer.from(original))).toBe(true);
  });

  it.each(['blur', 'sharpen'] as const)('routes %s through applyGpuBrushDabs with zero CPU readbacks and commits tight tile history', (mode) => {
    const original = photoPixels();
    const backend = createPixelBackend(original, true);
    const applyGpuBrushDabs = vi.fn<NonNullable<LayerResourceBridge['applyGpuBrushDabs']>>((layerId, _kind, _backupId, _key, width, _height, rect) => {
      const target = backend.drawables.get(layerId);
      if (!target) return false;
      // Mutate a pixel inside the written rect so tile-history pruning sees a real change.
      const idx = (rect.y * width + rect.x) * 4;
      target[idx] = (target[idx]! + 17) & 255;
      return true;
    });
    const captureTileRects: Array<readonly { x: number; y: number; width: number; height: number }[]> = [];
    const packTiles = (sourceId: string, rects: readonly { x: number; y: number; width: number; height: number }[]) => (
      rects.map((r) => ({
        role: 'resource-color' as const,
        storage: 'rgba8' as const,
        x: r.x,
        y: r.y,
        width: r.width,
        height: r.height,
        glY: HEIGHT - (r.y + r.height),
        data: packRegion(backend.drawables.get(sourceId)!, { x: r.x, y: r.y, w: r.width, h: r.height }),
      }))
    );
    const captureDrawableTiles = vi.fn<NonNullable<LayerResourceBridge['captureDrawableTiles']>>((_layerId, _kind, sourceId, rects) => (
      packTiles(sourceId, rects)
    ));
    const captureDrawableTilePair = vi.fn<NonNullable<LayerResourceBridge['captureDrawableTilePair']>>((_layerId, _kind, beforeId, afterId, rects) => {
      captureTileRects.push(rects);
      return { before: packTiles(beforeId, rects), after: packTiles(afterId, rects) };
    });
    const restoreDrawableTilesChecked = vi.fn<NonNullable<LayerResourceBridge['restoreDrawableTilesChecked']>>((layerId, _kind, desired) => {
      const target = backend.drawables.get(layerId);
      if (!target) return false;
      for (const tile of desired) {
        const bytes = tile.data as Uint8Array;
        for (let row = 0; row < tile.height; row += 1) {
          target.set(bytes.subarray(row * tile.width * 4, (row + 1) * tile.width * 4), ((tile.y + row) * WIDTH + tile.x) * 4);
        }
      }
      return true;
    });
    const loadGpuPaint = vi.fn(async () => true);
    const gpuBridge: LayerResourceBridge = {
      ...backend.bridge,
      applyGpuBrushDabs,
      captureDrawableTiles,
      captureDrawableTilePair,
      restoreDrawableTilesChecked,
    };
    const gpuCompositor = {
      ...backend.compositor,
      loadGpuPaint,
      adoptCachedCompositeRevision: vi.fn(),
    } as unknown as Compositor;

    openPhoto({ bridge: gpuBridge }, mode);
    // Brush Opacity scales Blur/Sharpen strength on both GPU and CPU paths.
    useEditorStore.setState({ toolOptions: { ...useEditorStore.getState().toolOptions, brushOpacity: 35 } });

    drawStroke(gpuCompositor);

    expect(loadGpuPaint).toHaveBeenCalled();
    expect(backend.readLayerPixelsSrgb).not.toHaveBeenCalled();
    expect(backend.sourceReads).toEqual([]);
    expect(backend.uploads).toEqual([]);
    expect(applyGpuBrushDabs.mock.calls.length).toBeGreaterThan(MOVES / 2);

    const expectedEffect = { type: 'convolve', mode, ...convolveKernel(mode, 50, WIDTH, HEIGHT) };
    expect(applyGpuBrushDabs.mock.calls[0]?.[8]).toBe(true); // restyle on opening frame
    expect(applyGpuBrushDabs.mock.calls[1]?.[8]).toBe(false); // incremental on subsequent frames
    for (const call of applyGpuBrushDabs.mock.calls) {
      expect(call[10]).toBeCloseTo(0.35, 6);
      expect(call[13]).toEqual(expectedEffect);
    }

    expect(captureDrawableTilePair).toHaveBeenCalled();
    const capturedTiles = captureTileRects.flat();
    expect(capturedTiles.length).toBeGreaterThan(0);
    const capturedArea = capturedTiles.reduce((sum, r) => sum + r.width * r.height, 0);
    expect(capturedArea).toBeLessThan((WIDTH * HEIGHT) / 2);
    expect(useEditorStore.getState().history.undoStack.at(-1)?.label).toBe(mode === 'blur' ? 'Blur stroke' : 'Sharpen stroke');
    act(() => useEditorStore.getState().undo());
    expect(Buffer.from(backend.drawables.get(LAYER_ID)!).equals(Buffer.from(original))).toBe(true);
  });

  it('passes translation-only selection clips to GPU dabs and falls back to CPU for rotated selection or perspective quad layers', () => {
    const original = photoPixels();
    const selection = rasterizeRectangle({ x: 100, y: 100, w: 600, h: 500 }, { width: WIDTH, height: HEIGHT, antialias: false });

    // 1. Translation-only layer + selection -> GPU with selectionClip
    const gpuBackend = createPixelBackend(original, true);
    const gpuDabs = vi.fn<NonNullable<LayerResourceBridge['applyGpuBrushDabs']>>(() => true);
    openPhoto({ ...gpuBackend, bridge: { ...gpuBackend.bridge, applyGpuBrushDabs: gpuDabs } }, 'blur');
    act(() => {
      const doc = useEditorStore.getState().document!;
      useEditorStore.getState().setDocument({ ...doc, selection });
    });
    drawStroke(gpuBackend.compositor);
    expect(gpuDabs).toHaveBeenCalled();
    expect(gpuDabs.mock.calls[0]?.[14]).toEqual({ selection, shiftX: 0, shiftY: 0 });
    expect(gpuBackend.uploads).toEqual([]);

    // 2. Rotated layer + selection -> CPU fallback
    const rotBackend = createPixelBackend(original, true);
    const rotDabs = vi.fn<NonNullable<LayerResourceBridge['applyGpuBrushDabs']>>(() => true);
    openPhoto({ ...rotBackend, bridge: { ...rotBackend.bridge, applyGpuBrushDabs: rotDabs } }, 'blur');
    act(() => {
      const doc = useEditorStore.getState().document!;
      const layer = doc.layers[0]!;
      useEditorStore.getState().setDocument({ ...doc, selection, layers: [{ ...layer, rotation: 0.25 }] });
    });
    drawStroke(rotBackend.compositor);
    expect(rotDabs).not.toHaveBeenCalled();
    expect(rotBackend.uploads.length).toBeGreaterThan(0);

    // 3. Perspective-quad layer -> CPU fallback
    const quadBackend = createPixelBackend(original, true);
    const quadDabs = vi.fn<NonNullable<LayerResourceBridge['applyGpuBrushDabs']>>(() => true);
    openPhoto({ ...quadBackend, bridge: { ...quadBackend.bridge, applyGpuBrushDabs: quadDabs } }, 'sharpen');
    act(() => {
      const doc = useEditorStore.getState().document!;
      const layer = doc.layers[0]!;
      useEditorStore.getState().setDocument({
        ...doc,
        layers: [{ ...layer, quad: { corners: [{ x: 0, y: 0 }, { x: WIDTH, y: 0 }, { x: WIDTH, y: HEIGHT }, { x: 0, y: HEIGHT }] } }],
      });
    });
    drawStroke(quadBackend.compositor);
    expect(quadDabs).not.toHaveBeenCalled();
    expect(quadBackend.uploads.length).toBeGreaterThan(0);
  });

  it('falls back cleanly to CPU when applyGpuBrushDabs refuses on frame 1 or mid-stroke without losing dabs', () => {
    const original = photoPixels();

    // Case A: frame-1 refusal (e.g. loadGpuPaint has not finished yet)
    const frame1Backend = createPixelBackend(original, true);
    const frame1Dabs = vi.fn<NonNullable<LayerResourceBridge['applyGpuBrushDabs']>>(() => false);
    openPhoto({ ...frame1Backend, bridge: { ...frame1Backend.bridge, applyGpuBrushDabs: frame1Dabs } }, 'blur');
    const frame1Stroke = drawStroke(frame1Backend.compositor);
    expect(frame1Dabs).toHaveBeenCalledOnce();
    const expected1 = convolveStroke(original, WIDTH, HEIGHT, strokeCoverageSource(frame1Stroke), strokeDirtyRect(frame1Stroke), convolveKernel('blur', 50, WIDTH, HEIGHT));
    expect(Buffer.from(frame1Backend.drawables.get(LAYER_ID)!).equals(Buffer.from(expected1))).toBe(true);
    act(() => useEditorStore.getState().undo());
    expect(Buffer.from(frame1Backend.drawables.get(LAYER_ID)!).equals(Buffer.from(original))).toBe(true);

    // Case B: frame 1 succeeds on GPU, frame 2 refuses -> retires GPU and recomputes cumulative stroke on CPU
    const midBackend = createPixelBackend(original, true);
    let callIndex = 0;
    const midDabs = vi.fn<NonNullable<LayerResourceBridge['applyGpuBrushDabs']>>((layerId, _kind, _backupId, _key, width, _height, rect) => {
      callIndex += 1;
      if (callIndex === 1) {
        const target = midBackend.drawables.get(layerId)!;
        const idx = (rect.y * width + rect.x) * 4;
        target[idx] = 255;
        return true;
      }
      return false;
    });
    openPhoto({ ...midBackend, bridge: { ...midBackend.bridge, applyGpuBrushDabs: midDabs } }, 'sharpen');
    const midStroke = drawStroke(midBackend.compositor);
    expect(midDabs).toHaveBeenCalledTimes(2);
    const expected2 = convolveStroke(original, WIDTH, HEIGHT, strokeCoverageSource(midStroke), strokeDirtyRect(midStroke), convolveKernel('sharpen', 50, WIDTH, HEIGHT));
    expect(Buffer.from(midBackend.drawables.get(LAYER_ID)!).equals(Buffer.from(expected2))).toBe(true);
    act(() => useEditorStore.getState().undo());
    expect(Buffer.from(midBackend.drawables.get(LAYER_ID)!).equals(Buffer.from(original))).toBe(true);
  });

  it('honors brushOpacity on CPU Blur/Sharpen and discards 0% opacity strokes with no History entry', () => {
    const original = photoPixels();
    const cpuBackend = createPixelBackend(original, true);
    openPhoto(cpuBackend, 'blur');
    useEditorStore.setState({ toolOptions: { ...useEditorStore.getState().toolOptions, brushOpacity: 40 } });

    const halfStroke = drawStroke(cpuBackend.compositor);
    const expected40 = convolveStroke(original, WIDTH, HEIGHT, strokeCoverageSource(halfStroke), strokeDirtyRect(halfStroke), convolveKernel('blur', 50, WIDTH, HEIGHT), 0.4);
    const expected100 = convolveStroke(original, WIDTH, HEIGHT, strokeCoverageSource(halfStroke), strokeDirtyRect(halfStroke), convolveKernel('blur', 50, WIDTH, HEIGHT), 1);
    const actual40 = cpuBackend.drawables.get(LAYER_ID)!;
    expect(Buffer.from(actual40).equals(Buffer.from(expected40))).toBe(true);
    expect(Buffer.from(actual40).equals(Buffer.from(expected100))).toBe(false);
    expect(useEditorStore.getState().history.undoStack.map((entry) => entry.label)).toEqual(['Blur stroke']);
    act(() => useEditorStore.getState().undo());
    expect(Buffer.from(cpuBackend.drawables.get(LAYER_ID)!).equals(Buffer.from(original))).toBe(true);

    // 0% opacity leaves pixels unchanged, pushes no History step, and shows the zero-opacity info toast.
    const zeroBackend = createPixelBackend(original, true);
    const showToast = vi.fn();
    openPhoto(zeroBackend, 'sharpen');
    useEditorStore.setState({ toolOptions: { ...useEditorStore.getState().toolOptions, brushOpacity: 0 } });

    drawStroke(zeroBackend.compositor, undefined, undefined, showToast);

    expect(Buffer.from(zeroBackend.drawables.get(LAYER_ID)!).equals(Buffer.from(original))).toBe(true);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(showToast).toHaveBeenCalledWith(toolOptionsBarCopy.zeroOpacityNoPaint, 'info');
  });

  it.each(['smudge', 'blurSharpen'] as const)('refuses %s cleanly while the WebGL context is lost, at press or mid-stroke, with one notice and no History step', (tool) => {
    const original = photoPixels();
    let lost = true;
    const backend = createPixelBackend(original, true);
    const compositor = Object.assign(Object.create(backend.compositor), {
      ...backend.compositor,
      isContextLost: () => lost,
      createRasterStrokeSource: (...args: Parameters<Compositor['createRasterStrokeSource']>) => {
        if (lost) throw new Error('Clone source is unavailable.');
        return backend.compositor.createRasterStrokeSource(...args);
      },
    }) as Compositor;
    openPhoto(backend, 'blur');
    const showToast = vi.fn();

    // Case 1: context already lost before pointerdown.
    const { result, unmount } = renderHook(() => useHarness(compositor, undefined, showToast, tool));
    act(() => result.current.api.onPointerDown(pointer('pointerdown', START.x, START.y)));
    expect(showToast).toHaveBeenCalledWith(paintStrokeCopy.displayUnavailable, 'info');
    expect(backend.uploads).toHaveLength(0);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    unmount();

    // Case 2: context lost mid-stroke between pointerdown and pointermove/pointerup.
    lost = false;
    showToast.mockClear();
    const { result: result2, unmount: unmount2 } = renderHook(() => useHarness(compositor, undefined, showToast, tool));
    act(() => result2.current.api.onPointerDown(pointer('pointerdown', START.x, START.y)));
    lost = true;
    const uploadsBeforeLoss = backend.uploads.length;
    expect(() => {
      act(() => result2.current.api.onPointerMove(pointer('pointermove', START.x + 24, START.y + 24)));
      act(() => result2.current.api.endPointer(pointer('pointerup', START.x + 24, START.y + 24)));
    }).not.toThrow();
    expect(backend.uploads.length).toBe(uploadsBeforeLoss);
    expect(showToast).toHaveBeenCalledWith(paintStrokeCopy.displayUnavailable, 'info');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    unmount2();
  });

  function splitEdgePixels(): Uint8Array {
    const pixels = new Uint8Array(WIDTH * HEIGHT * 4);
    for (let y = 0; y < HEIGHT; y += 1) {
      for (let x = 0; x < WIDTH; x += 1) {
        const i = (y * WIDTH + x) * 4;
        if (x < 400) {
          const grain = ((x + y) & 1) ? 16 : -16;
          pixels[i] = 220 + grain;
          pixels[i + 1] = 214 + grain;
          pixels[i + 2] = 202 + grain;
        } else {
          const stripe = (x % 4 < 2) ? 24 : 72;
          pixels[i] = stripe;
          pixels[i + 1] = Math.round(stripe * 0.7);
          pixels[i + 2] = Math.round(stripe * 0.5);
        }
        pixels[i + 3] = 255;
      }
    }
    return pixels;
  }

  function withSteadyCompositor(backend: ReturnType<typeof createPixelBackend>, readCounts?: { composite: number }) {
    const readComposite = (rx: number, ry: number, rw: number, rh: number) => {
      if (readCounts) readCounts.composite += 1;
      const src = backend.drawables.get(LAYER_ID)!;
      const data = new Uint8ClampedArray(rw * rh * 4);
      for (let row = 0; row < rh; row += 1) {
        const start = ((ry + row) * WIDTH + rx) * 4;
        data.set(src.subarray(start, start + rw * 4), row * rw * 4);
      }
      return { width: rw, height: rh, data };
    };
    const readSample = (r: { x: number; y: number; width: number; height: number }, maxPx: number) => {
      if (readCounts) readCounts.composite += 1;
      const src = backend.drawables.get(LAYER_ID)!;
      const scale = r.width * r.height > maxPx ? Math.sqrt(maxPx / (r.width * r.height)) : 1;
      const sw = Math.max(1, Math.round(r.width * scale));
      const sh = Math.max(1, Math.round(r.height * scale));
      const data = new Uint8ClampedArray(sw * sh * 4);
      for (let y = 0; y < sh; y += 1) {
        const sy = Math.min(HEIGHT - 1, r.y + Math.floor((y + 0.5) * (r.height / sh)));
        for (let x = 0; x < sw; x += 1) {
          const sx = Math.min(WIDTH - 1, r.x + Math.floor((x + 0.5) * (r.width / sw)));
          const s = (sy * WIDTH + sx) * 4;
          const d = (y * sw + x) * 4;
          data[d] = src[s]!; data[d + 1] = src[s + 1]!; data[d + 2] = src[s + 2]!; data[d + 3] = src[s + 3]!;
        }
      }
      return { width: sw, height: sh, data };
    };
    return Object.assign(Object.create(backend.compositor), {
      ...backend.compositor,
      isContextLost: () => false,
      readCompositeRegionPixelsSrgb: (_doc: unknown, r: Rect) => readComposite(r.x, r.y, r.w, r.h),
      captureCompositeRectSample: (_doc: unknown, r: { x: number; y: number; width: number; height: number }, maxPx: number) => readSample(r, maxPx),
    }) as Compositor;
  }

  it('Steady Blur bypasses GPU dabs, keeps blur inside edge, skips throwaway pre-refine flush, and rolls back cleanly on Undo and Esc', async () => {
    await steadyLoad.loadSteadyRuntime();
    const original = splitEdgePixels();
    const backend = createPixelBackend(original, true);
    const gpuDabs = vi.fn<NonNullable<LayerResourceBridge['applyGpuBrushDabs']>>(() => true);
    const readCounts = { composite: 0 };
    const compositor = withSteadyCompositor(backend, readCounts);
    openPhoto({ bridge: { ...backend.bridge, applyGpuBrushDabs: gpuDabs } }, 'blur');
    useEditorStore.setState({
      hubOpen: false,
      viewport: { zoom: 0.25, panX: 0, panY: 0 },
      toolOptions: { ...useEditorStore.getState().toolOptions, blurSharpenSteady: true, blurSharpenRate: 100, brushSize: 80, brushOpacity: 100 },
    });

    const { result, unmount } = renderHook(() => useHarness(compositor));
    // Stroke crosses x=400 edge from light side (340) into dark striped side (460).
    act(() => result.current.api.onPointerDown(pointer('pointerdown', 340 * 0.25, 450 * 0.25)));
    act(() => result.current.api.onPointerMove(pointer('pointermove', 460 * 0.25, 450 * 0.25)));
    const uploadsBeforeRelease = backend.uploads.length;
    // Release with needsFullSizeRefine=true (zoom 0.25 straddles edge): must NOT do a throwaway flush before async refine.
    act(() => result.current.api.endPointer(pointer('pointerup', 460 * 0.25, 450 * 0.25)));
    expect(backend.uploads.length).toBe(uploadsBeforeRelease);
    expect(gpuDabs).not.toHaveBeenCalled();

    // Wait for async refine + chunked sparse upload to settle and commit History.
    await vi.waitFor(() => {
      expect(useEditorStore.getState().history.undoStack.map((e) => e.label)).toEqual(['Blur stroke']);
    });
    const after = backend.drawables.get(LAYER_ID)!;
    let insideDiff = 0;
    let outsideMaxDiff = 0;
    for (let y = 430; y <= 470; y += 1) {
      for (let x = 330; x <= 470; x += 1) {
        const i = (y * WIDTH + x) * 4;
        const d = Math.abs(after[i]! - original[i]!) + Math.abs(after[i + 1]! - original[i + 1]!) + Math.abs(after[i + 2]! - original[i + 2]!);
        if (x <= 396) insideDiff += d;
        if (x >= 404) outsideMaxDiff = Math.max(outsideMaxDiff, d);
      }
    }
    expect(insideDiff).toBeGreaterThan(200);
    expect(outsideMaxDiff).toBe(0);

    // Undo restores original pixels cleanly.
    act(() => useEditorStore.getState().undo());
    expect(Buffer.from(backend.drawables.get(LAYER_ID)!).equals(Buffer.from(original))).toBe(true);

    // Esc mid-stroke restores original pixels and leaves History untouched.
    act(() => result.current.api.onPointerDown(pointer('pointerdown', 340 * 0.25, 450 * 0.25)));
    act(() => result.current.api.onPointerMove(pointer('pointermove', 460 * 0.25, 450 * 0.25)));
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(Buffer.from(backend.drawables.get(LAYER_ID)!).equals(Buffer.from(original))).toBe(true);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    unmount();
  });

  it('holds off committing unmasked blur during cold-start steadyRuntime load and commits masked blur once loaded', async () => {
    const realRuntime = await steadyLoad.loadSteadyRuntime();
    let resolveLoad!: (rt: typeof realRuntime) => void;
    const delayed = new Promise<typeof realRuntime>((resolve) => { resolveLoad = resolve; });
    const ifLoadedSpy = vi.spyOn(steadyLoad, 'steadyRuntimeIfLoaded').mockReturnValue(null);
    const loadSpy = vi.spyOn(steadyLoad, 'loadSteadyRuntime').mockReturnValue(delayed);
    try {
      const original = splitEdgePixels();
      const backend = createPixelBackend(original, true);
      const compositor = withSteadyCompositor(backend);
      openPhoto(backend, 'blur');
      useEditorStore.setState({
        toolOptions: { ...useEditorStore.getState().toolOptions, blurSharpenSteady: true, blurSharpenRate: 100, brushSize: 80 },
      });

      const { result, unmount } = renderHook(() => useHarness(compositor));
      // Quick drag across x=400 edge and pointerup BEFORE steadyRuntime resolves.
      act(() => result.current.api.onPointerDown(pointer('pointerdown', 350, 450)));
      act(() => result.current.api.onPointerMove(pointer('pointermove', 450, 450)));
      act(() => result.current.api.endPointer(pointer('pointerup', 450, 450)));

      // No unmasked pixels uploaded and no unmasked History commit while runtime is still loading.
      expect(backend.uploads).toHaveLength(0);
      expect(Buffer.from(backend.drawables.get(LAYER_ID)!).equals(Buffer.from(original))).toBe(true);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

      // Now runtime resolves: async finish builds the edge-keep mask and commits masked blur with zero spill past x=400.
      ifLoadedSpy.mockReturnValue(realRuntime);
      resolveLoad(realRuntime);
      await vi.waitFor(() => {
        expect(useEditorStore.getState().history.undoStack.map((e) => e.label)).toEqual(['Blur stroke']);
      });
      const after = backend.drawables.get(LAYER_ID)!;
      let insideDiff = 0;
      let outsideMaxDiff = 0;
      for (let y = 430; y <= 470; y += 1) {
        for (let x = 330; x <= 470; x += 1) {
          const i = (y * WIDTH + x) * 4;
          const d = Math.abs(after[i]! - original[i]!) + Math.abs(after[i + 1]! - original[i + 1]!) + Math.abs(after[i + 2]! - original[i + 2]!);
          if (x <= 396) insideDiff += d;
          if (x >= 404) outsideMaxDiff = Math.max(outsideMaxDiff, d);
        }
      }
      expect(insideDiff).toBeGreaterThan(200);
      expect(outsideMaxDiff).toBe(0);
      unmount();
    } finally {
      ifLoadedSpy.mockRestore();
      loadSpy.mockRestore();
    }
  });

  it('skips building the Steady edge-keep mask when Strength is 0%', async () => {
    await steadyLoad.loadSteadyRuntime();
    const original = splitEdgePixels();
    const backend = createPixelBackend(original, true);
    const readCounts = { composite: 0 };
    const compositor = withSteadyCompositor(backend, readCounts);
    openPhoto(backend, 'blur');
    useEditorStore.setState({
      toolOptions: { ...useEditorStore.getState().toolOptions, blurSharpenSteady: true, blurSharpenRate: 0 },
    });

    const { result, unmount } = renderHook(() => useHarness(compositor));
    act(() => result.current.api.onPointerDown(pointer('pointerdown', 350, 450)));
    act(() => result.current.api.onPointerMove(pointer('pointermove', 450, 450)));
    act(() => result.current.api.endPointer(pointer('pointerup', 450, 450)));

    expect(readCounts.composite).toBe(0);
    expect(Buffer.from(backend.drawables.get(LAYER_ID)!).equals(Buffer.from(original))).toBe(true);
    unmount();
  });

  it('cancels an in-flight Steady refine on the first Escape even when straightPaintGesture is armed', async () => {
    const realRuntime = await steadyLoad.loadSteadyRuntime();
    let resolveLoad!: (rt: typeof realRuntime) => void;
    const delayed = new Promise<typeof realRuntime>((resolve) => { resolveLoad = resolve; });
    const ifLoadedSpy = vi.spyOn(steadyLoad, 'steadyRuntimeIfLoaded').mockReturnValue(null);
    const loadSpy = vi.spyOn(steadyLoad, 'loadSteadyRuntime').mockReturnValue(delayed);
    try {
      const original = splitEdgePixels();
      const backend = createPixelBackend(original, true);
      const compositor = withSteadyCompositor(backend);
      openPhoto(backend, 'blur');
      useEditorStore.setState({
        toolOptions: { ...useEditorStore.getState().toolOptions, blurSharpenSteady: true, blurSharpenRate: 100, brushSize: 80 },
      });
      const retire = vi.fn(() => true);
      const straight = { prepare: () => null, move: () => undefined, leave: () => undefined, finished: () => undefined, retire, preview: { anchor: null, endpoint: null } };

      const { result, unmount } = renderHook(() => useHarness(compositor, undefined, undefined, 'blurSharpen', straight as never));
      act(() => result.current.api.onPointerDown(pointer('pointerdown', 350, 450)));
      act(() => result.current.api.onPointerMove(pointer('pointermove', 450, 450)));
      act(() => result.current.api.endPointer(pointer('pointerup', 450, 450)));

      // First Escape must cancel the pending refine rather than being swallowed by straightPaintGesture.retire().
      act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
      expect(retire).not.toHaveBeenCalled();

      ifLoadedSpy.mockReturnValue(realRuntime);
      resolveLoad(realRuntime);
      await Promise.resolve();
      await Promise.resolve();

      expect(Buffer.from(backend.drawables.get(LAYER_ID)!).equals(Buffer.from(original))).toBe(true);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
      unmount();
    } finally {
      ifLoadedSpy.mockRestore();
      loadSpy.mockRestore();
    }
  });
});
