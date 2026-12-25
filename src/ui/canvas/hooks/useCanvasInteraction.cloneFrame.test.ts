// @vitest-environment jsdom

import { act, renderHook } from '@testing-library/react';
import { useRef, type PointerEvent } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { createBlankDocument } from '@/model/Document';
import { activeLayerOf, createRasterLayer, type Layer } from '@/model/Layer';
import { createEmptySelection, createSelectionFromNormalizedMask } from '@/model/Selection';
import { type LayerResourceBridge, useEditorStore } from '@/state/editorStore';
import {
  beginBrushStroke,
  extendBrushStroke,
  strokeDirtyRect,
  type BrushOptions,
  type BrushStroke,
} from '@/tools/paint/brush';
import type { CloneSession } from '@/ui/canvas/hooks/interactionTypes';
import type { DrawableTarget } from '@/ui/canvas/pixelOps/coverage';
import { clonePixelsFromStroke } from '@/ui/canvas/pixelOps/strokeSamples';

import {
  useCanvasInteraction,
  useCanvasInteractionState,
  type CanvasInteractionPorts,
} from './useCanvasInteraction';
import { applyCloneFrame } from './layerSessionMachines';

const WIDTH = 640;
const HEIGHT = 480;
const LAYER_ID = 'clone-photo';
const OPTIONS: BrushOptions = { size: 32, hardness: 80, opacity: 100, flow: 100, spacing: 25, kind: 'brush' };

interface Rect { x: number; y: number; w: number; h: number }

function harness(selected: 'nothing-under-stroke' | 'everything') {
  const selection = selected === 'everything'
    ? createSelectionFromNormalizedMask(WIDTH, HEIGHT, new Float32Array(WIDTH * HEIGHT).fill(1), 0, { x: 0, y: 0, w: WIDTH, h: HEIGHT })
    : createEmptySelection(WIDTH, HEIGHT);
  const stroke = beginBrushStroke(WIDTH, HEIGHT, { x: 0, y: 0 }, { x: 300, y: 200, pressure: 1 }, OPTIONS, selection);
  extendBrushStroke(stroke, { x: 420, y: 230, pressure: 1 }, OPTIONS, selection);
  const readRegion = vi.fn((rect: Rect) => ({ width: rect.w, height: rect.h, data: new Uint8Array(rect.w * rect.h * 4).fill(200) }));
  const session = {
    mode: 'clone',
    width: WIDTH,
    height: HEIGHT,
    backupId: 'backup',
    stroke,
    sourceSnapshot: { width: WIDTH, height: HEIGHT, readRegion, dispose: () => {} },
    sourcePixels: { width: WIDTH, height: HEIGHT, data: new Uint8Array(0) },
    destPixels: null,
    outputPixels: new Uint8Array(0),
    sampleOffset: { x: -150, y: -100 },
    sampleSpace: 'layer',
    layerGeometry: { offset: { x: 0, y: 0 }, rotation: 0, size: { w: WIDTH, h: HEIGHT }, sourceSize: { w: WIDTH, h: HEIGHT } },
    gpuClone: null,
  } as unknown as CloneSession;
  const ports = {
    applyImage: vi.fn(),
    applyImageRegion: vi.fn(() => true),
    restoreTarget: vi.fn(),
    toolOptions: { brushOpacity: 100 },
  } as unknown as Parameters<typeof applyCloneFrame>[0];
  const target = { kind: 'layer', width: WIDTH, height: HEIGHT } as unknown as DrawableTarget;
  return { session, ports, target, readRegion };
}

/** Deterministic straight-alpha srcOver of one pixel over `backup`, used to verify region vs whole-stroke parity. */
function compositeRegionOverBackup(
  destination: Uint8Array,
  backup: Uint8Array,
  width: number,
  rect: Rect,
  paint: Uint8Array,
  opacity: number,
): void {
  for (let row = 0; row < rect.h; row += 1) {
    for (let col = 0; col < rect.w; col += 1) {
      const pi = (row * rect.w + col) * 4;
      const di = ((rect.y + row) * width + (rect.x + col)) * 4;
      const sa = ((paint[pi + 3]! / 255) * opacity);
      const da = backup[di + 3]! / 255;
      const outA = sa + da * (1 - sa);
      if (outA <= 0) {
        destination[di] = 0;
        destination[di + 1] = 0;
        destination[di + 2] = 0;
        destination[di + 3] = 0;
      } else {
        for (let c = 0; c < 3; c += 1) {
          const sv = paint[pi + c]! / 255;
          const dv = backup[di + c]! / 255;
          destination[di + c] = Math.round(((sv * sa + dv * da * (1 - sa)) / outA) * 255);
        }
        destination[di + 3] = Math.round(outA * 255);
      }
    }
  }
}

function makePatternPixels(width: number, height: number): Uint8Array {
  const pixels = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      pixels[i] = (x * 29 + y * 13) & 255;
      pixels[i + 1] = (x * 7 + y * 41) & 255;
      pixels[i + 2] = ((x ^ y) * 17 + 53) & 255;
      pixels[i + 3] = 180 + ((x + y) % 76);
    }
  }
  return pixels;
}

function packRegion(source: Uint8Array, width: number, rect: Rect): Uint8Array {
  const data = new Uint8Array(rect.w * rect.h * 4);
  for (let row = 0; row < rect.h; row += 1) {
    const start = ((rect.y + row) * width + rect.x) * 4;
    data.set(source.subarray(start, start + rect.w * 4), row * rect.w * 4);
  }
  return data;
}

function createCloneBackend(original: Uint8Array, options: { regionSeam?: boolean; refuseAfterUploads?: number } = {}) {
  const drawables = new Map<string, Uint8Array>([[LAYER_ID, original.slice()]]);
  const uploads: Rect[] = [];
  const sourceReads: Rect[] = [];
  const disposedSnapshots: number[] = [];
  const regionSeam = options.regionSeam ?? true;
  const refuseAfterUploads = options.refuseAfterUploads ?? Infinity;

  const copy = (from: string, to: string) => {
    const pixels = drawables.get(from);
    if (pixels) drawables.set(to, pixels.slice());
  };

  const bridge: LayerResourceBridge = {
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
    applyImage: vi.fn<LayerResourceBridge['applyImage']>((id, _kind, width, height, pixels, opacity) => {
      const target = drawables.get(id);
      if (!target || pixels.byteLength !== width * height * 4) return;
      const base = target.slice();
      compositeRegionOverBackup(target, base, width, { x: 0, y: 0, w: width, h: height }, pixels, opacity);
    }),
    applyImageRegion: vi.fn<NonNullable<LayerResourceBridge['applyImageRegion']>>((id, _kind, sourceId, width, _height, rect, pixels, opacity) => {
      const target = drawables.get(id);
      const backup = drawables.get(sourceId);
      if (!regionSeam || uploads.length >= refuseAfterUploads || !target || !backup || pixels.byteLength !== rect.w * rect.h * 4) {
        return false;
      }
      uploads.push({ ...rect });
      compositeRegionOverBackup(target, backup, width, rect, pixels, opacity);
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
  };

  let snapshotCounter = 0;
  let disposed = false;
  const createRasterStrokeSource = vi.fn((_document: unknown, _layer: unknown, _merged: boolean, backupId: string) => {
    const id = ++snapshotCounter;
    disposed = false;
    return {
      width: WIDTH,
      height: HEIGHT,
      readRegion: (rect: Rect) => {
        if (disposed) throw new Error('Read from disposed sourceSnapshot');
        sourceReads.push({ ...rect });
        return { width: rect.w, height: rect.h, data: packRegion(drawables.get(backupId)!, WIDTH, rect) };
      },
      dispose: vi.fn(() => {
        disposed = true;
        disposedSnapshots.push(id);
      }),
    };
  });

  const compositor = {
    readLayerRegionPixelsSrgb: vi.fn(() => ({ width: 1, height: 1, data: new Uint8Array([0, 0, 0, 255]) })),
    readLayerPixelsSrgb: vi.fn(() => ({ width: WIDTH, height: HEIGHT, data: drawables.get(LAYER_ID)!.slice() })),
    readCompositePixelsSrgb: vi.fn(() => ({ width: WIDTH, height: HEIGHT, data: drawables.get(LAYER_ID)!.slice() })),
    createRasterStrokeSource,
  } as unknown as Compositor;

  return { bridge, compositor, drawables, uploads, sourceReads, disposedSnapshots };
}

function pointer(type: 'pointerdown' | 'pointerup' | 'pointermove' | 'pointercancel', x: number, y: number): PointerEvent<HTMLElement> {
  const target = document.createElement('div');
  target.getBoundingClientRect = () => new DOMRect(0, 0, WIDTH, HEIGHT);
  target.setPointerCapture = vi.fn();
  target.releasePointerCapture = vi.fn();
  target.hasPointerCapture = vi.fn(() => true);
  return {
    type,
    button: 0,
    buttons: type === 'pointerup' || type === 'pointercancel' ? 0 : 1,
    clientX: x,
    clientY: y,
    altKey: false,
    currentTarget: target,
    pointerId: 51,
    pointerType: 'mouse',
    pressure: 0.5,
    preventDefault: vi.fn(),
  } as unknown as PointerEvent<HTMLElement>;
}

function useCloneHarness(compositor: Compositor, schedulePaintFrameFlush?: (flush: () => void) => void) {
  const state = useCanvasInteractionState();
  const editor = useEditorStore();
  const container = document.createElement('div');
  container.getBoundingClientRect = () => new DOMRect(0, 0, WIDTH, HEIGHT);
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
    activeTool: 'clone',
    activeEditTarget: editor.activeEditTarget,
    toolOptions: editor.toolOptions,
    foregroundColor: editor.foregroundColor,
    backgroundColor: editor.backgroundColor,
    showRulers: false,
    showGuides: false,
    snapToGuides: false,
    openImageInDocumentTab: async () => undefined,
    showToast: vi.fn(),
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
  };
  return { api: useCanvasInteraction(ports), cloneRef: state.cloneRef };
}

function openClonePhoto(
  backend: ReturnType<typeof createCloneBackend>,
  opts: {
    selection: ReturnType<typeof createSelectionFromNormalizedMask>;
    sourcePoint: { x: number; y: number };
    sampleMerged?: boolean;
    brushOpacity?: number;
    brushSize?: number;
    rotation?: number;
    quad?: Layer['quad'];
  },
) {
  const layer = {
    ...createRasterLayer({ id: LAYER_ID, name: 'Photo', width: WIDTH, height: HEIGHT }),
    rotation: opts.rotation ?? 0,
    ...(opts.quad ? { quad: opts.quad } : {}),
  };
  const doc = {
    ...createBlankDocument(WIDTH, HEIGHT, 'Clone'),
    layers: [layer],
    activeLayerId: layer.id,
    selection: opts.selection,
  };
  useEditorStore.getState().setDocument(null);
  useEditorStore.setState({
    resourceBridge: backend.bridge,
    viewport: { zoom: 1, panX: 0, panY: 0 },
    toolOptions: {
      ...useEditorStore.getState().toolOptions,
      brushSize: opts.brushSize ?? 48,
      brushHardness: 60,
      brushOpacity: opts.brushOpacity ?? 70,
      brushFlow: 80,
      brushSpacing: 20,
      brushSmoothing: 0,
      cloneSampleMerged: opts.sampleMerged ?? false,
      cloneAligned: false,
    },
  });
  act(() => {
    useEditorStore.getState().setDocument(doc);
    useEditorStore.setState({ activeEditTarget: { layerId: layer.id, kind: 'layer' } });
    useEditorStore.getState().setCloneSource({ documentId: doc.id, point: opts.sourcePoint });
  });
}

describe('applyCloneFrame inside a selection', () => {
  beforeEach(() => {
    useEditorStore.getState().setDocument(null);
  });

  it('does no GPU work while every dab is clipped away by the selection', () => {
    const { session, ports, target, readRegion } = harness('nothing-under-stroke');

    applyCloneFrame(ports, session, target);
    applyCloneFrame(ports, session, target);

    // Uncovered, each frame used to read the whole source back from the GPU, restore the
    // drawable and upload a transparent whole-drawable image.
    expect(readRegion).not.toHaveBeenCalled();
    expect(ports.restoreTarget).not.toHaveBeenCalled();
    expect(ports.applyImage).not.toHaveBeenCalled();
    expect(ports.applyImageRegion).not.toHaveBeenCalled();
    expect(session.wholeDrawableRewrite).toBeFalsy();
    expect(session.outputPixels.some((value, index) => index % 4 === 3 && value > 0)).toBe(false);
  });

  it('still paints the scoped rect once the stroke has coverage', () => {
    const { session, ports, target, readRegion } = harness('everything');

    applyCloneFrame(ports, session, target);

    expect(ports.applyImageRegion).toHaveBeenCalledTimes(1);
    expect(readRegion).toHaveBeenCalledTimes(1);
    expect(ports.applyImage).not.toHaveBeenCalled();
    expect(session.outputPixels.some((value, index) => index % 4 === 3 && value > 0)).toBe(true);
    expect(session.hasVisiblePaint).toBe(true);
  });

  it('marks both CPU Clone uploads as sRGB bytes so the shader decodes them like GPU Clone', () => {
    const { session, ports, target } = harness('everything');

    applyCloneFrame(ports, session, target);
    expect(ports.applyImageRegion).toHaveBeenCalledWith(target, 'backup', expect.anything(), expect.any(Uint8Array), 1, false, 'srgb');

    session.wholeDrawableRewrite = true;
    session.needsCumulativeFlush = true;
    applyCloneFrame(ports, session, target);
    expect(ports.applyImage).toHaveBeenCalledWith(target, expect.any(Uint8Array), 1, false, 'srgb');
  });

  it('flushes only strokePendingDirtyRect per move and stays byte-identical on overlapping dabs', () => {
    const original = makePatternPixels(WIDTH, HEIGHT);
    const fullMask = new Float32Array(WIDTH * HEIGHT).fill(1);
    const selection = createSelectionFromNormalizedMask(WIDTH, HEIGHT, fullMask, 0, { x: 0, y: 0, w: WIDTH, h: HEIGHT });

    for (const sampleMerged of [false, true]) {
      const backend = createCloneBackend(original);
      openClonePhoto(backend, {
        selection,
        sourcePoint: { x: 80, y: 70 },
        sampleMerged,
        brushOpacity: 70,
        brushSize: 48,
      });

      const { result, unmount } = renderHook(() => useCloneHarness(backend.compositor));
      let capturedStroke: BrushStroke | null = null;
      let capturedOffset: { x: number; y: number } | null = null;
      let capturedGeometry: CloneSession['layerGeometry'] | null = null;

      act(() => result.current.api.onPointerDown(pointer('pointerdown', 140, 120)));
      capturedStroke = result.current.cloneRef.current?.stroke ?? null;
      capturedOffset = result.current.cloneRef.current?.sampleOffset ?? null;
      capturedGeometry = result.current.cloneRef.current?.layerGeometry ?? null;

      // Move diagonally with overlapping dabs, then loop slightly back over earlier dabs.
      for (let step = 1; step <= 20; step += 1) {
        const x = 140 + step * 18;
        const y = 120 + step * 10;
        act(() => result.current.api.onPointerMove(pointer('pointermove', x, y)));
      }
      // Overlap back across the previous dabs to verify accumulation against pristine backupId.
      act(() => result.current.api.onPointerMove(pointer('pointermove', 470, 305)));
      act(() => result.current.api.onPointerMove(pointer('pointermove', 440, 290)));
      act(() => result.current.api.endPointer(pointer('pointerup', 440, 290)));
      unmount();

      expect(capturedStroke).not.toBeNull();
      const dirty = strokeDirtyRect(capturedStroke!)!;
      expect(backend.uploads.length).toBeGreaterThan(10);
      // Every single upload stays bounded by one move's pending rect, never growing to the cumulative stroke rect.
      const largestUpload = Math.max(...backend.uploads.map((r) => r.w * r.h));
      expect(largestUpload).toBeLessThan((dirty.w * dirty.h) / 3);

      // Byte-identical comparison against a single whole-stroke clonePixelsFromStroke composite over original.
      const wholePaint = clonePixelsFromStroke(
        capturedStroke!,
        { width: WIDTH, height: HEIGHT, data: original },
        capturedOffset!,
        sampleMerged ? 'document' : 'layer',
        capturedGeometry,
      );
      const expected = original.slice();
      compositeRegionOverBackup(expected, original, WIDTH, { x: 0, y: 0, w: WIDTH, h: HEIGHT }, wholePaint, 0.7);
      const actual = backend.drawables.get(LAYER_ID)!;
      expect(Buffer.from(actual).equals(Buffer.from(expected))).toBe(true);
      expect(useEditorStore.getState().history.undoStack.at(-1)?.label).toBe('Clone stroke');
    }
  });

  it('a perspective (quad) layer keeps its corners in the Clone session, so Sample Merged and the selection clip map through them', () => {
    const original = makePatternPixels(WIDTH, HEIGHT);
    const selection = createSelectionFromNormalizedMask(WIDTH, HEIGHT, new Float32Array(WIDTH * HEIGHT).fill(1), 0, { x: 0, y: 0, w: WIDTH, h: HEIGHT });
    const quad = { corners: [{ x: 40, y: 20 }, { x: 600, y: 0 }, { x: 640, y: 470 }, { x: 0, y: 480 }] as const };
    const backend = createCloneBackend(original);
    openClonePhoto(backend, { selection, sourcePoint: { x: 60, y: 60 }, sampleMerged: true, quad });
    const { result, unmount } = renderHook(() => useCloneHarness(backend.compositor));
    act(() => result.current.api.onPointerDown(pointer('pointerdown', 200, 200)));
    const session = result.current.cloneRef.current;
    expect(session?.layerGeometry.quad).toEqual(quad);
    expect(session?.stroke.quad).toEqual(quad);
    act(() => result.current.api.endPointer(pointer('pointerup', 200, 200)));
    unmount();
  });

  it('throttles CPU clone moves via schedulePaintFrameFlush, flushes synchronously on finish, and ignores stale callbacks', () => {
    const original = makePatternPixels(WIDTH, HEIGHT);
    const selection = createSelectionFromNormalizedMask(WIDTH, HEIGHT, new Float32Array(WIDTH * HEIGHT).fill(1), 0, { x: 0, y: 0, w: WIDTH, h: HEIGHT });
    const backend = createCloneBackend(original);
    openClonePhoto(backend, { selection, sourcePoint: { x: 60, y: 60 }, brushOpacity: 80, brushSize: 40 });

    let queued = null as (() => void) | null;
    const uploadsPerDisplayFrame: number[] = [];

    const { result, unmount } = renderHook(() => useCloneHarness(backend.compositor, (flush) => { queued = flush; }));
    let capturedStroke: BrushStroke | null = null;
    let capturedOffset: { x: number; y: number } | null = null;
    let capturedGeometry: CloneSession['layerGeometry'] | null = null;

    act(() => result.current.api.onPointerDown(pointer('pointerdown', 120, 120)));
    // First press uploads synchronously right away.
    expect(backend.uploads.length).toBe(1);
    capturedStroke = result.current.cloneRef.current?.stroke ?? null;
    capturedOffset = result.current.cloneRef.current?.sampleOffset ?? null;
    capturedGeometry = result.current.cloneRef.current?.layerGeometry ?? null;

    const totalMoves = 12;
    for (let step = 1; step <= totalMoves; step += 1) {
      act(() => result.current.api.onPointerMove(pointer('pointermove', 120 + step * 25, 120 + step * 12)));
      // Coalesce 3 moves per display frame; leave the last batch queued until pointer-up.
      if (step % 3 !== 0 || step === totalMoves) continue;
      const before = backend.uploads.length;
      const flush = queued;
      queued = null;
      act(() => flush?.());
      uploadsPerDisplayFrame.push(backend.uploads.length - before);
    }

    // 3 moves coalesced into 1 upload per display frame; trailing moves are still queued before release.
    expect(uploadsPerDisplayFrame).toEqual([1, 1, 1]);
    expect(queued).not.toBeNull();
    const uploadsBeforeRelease = backend.uploads.length;

    // Release must flush the queued trailing moves synchronously BEFORE disposing sourceSnapshot.
    const staleCallback = queued!;
    act(() => result.current.api.endPointer(pointer('pointerup', 120 + totalMoves * 25, 120 + totalMoves * 12)));
    expect(backend.uploads.length).toBe(uploadsBeforeRelease + 1);
    expect(backend.disposedSnapshots.length).toBe(1);

    // Firing the stale RAF callback after release must be a safe no-op (no throw on disposed snapshot).
    expect(() => act(() => staleCallback())).not.toThrow();
    expect(backend.uploads.length).toBe(uploadsBeforeRelease + 1);

    unmount();

    const wholePaint = clonePixelsFromStroke(
      capturedStroke!,
      { width: WIDTH, height: HEIGHT, data: original },
      capturedOffset!,
      'layer',
      capturedGeometry,
    );
    const expected = original.slice();
    compositeRegionOverBackup(expected, original, WIDTH, { x: 0, y: 0, w: WIDTH, h: HEIGHT }, wholePaint, 0.8);
    expect(Buffer.from(backend.drawables.get(LAYER_ID)!).equals(Buffer.from(expected))).toBe(true);
    expect(useEditorStore.getState().history.undoStack.at(-1)?.label).toBe('Clone stroke');
  });

  it('keeps sticky hasVisiblePaint so an empty trailing move off-source does not discard an earlier stroke', () => {
    const original = makePatternPixels(WIDTH, HEIGHT);
    const selection = createSelectionFromNormalizedMask(WIDTH, HEIGHT, new Float32Array(WIDTH * HEIGHT).fill(1), 0, { x: 0, y: 0, w: WIDTH, h: HEIGHT });
    const backend = createCloneBackend(original);
    // Source at (560, 420), press at (200, 200) -> offset = (+360, +220).
    // Moving to (500, 400) maps source to (860, 620), completely off the 640x480 photograph!
    openClonePhoto(backend, { selection, sourcePoint: { x: 560, y: 420 }, brushOpacity: 100, brushSize: 32 });

    const { result, unmount } = renderHook(() => useCloneHarness(backend.compositor));
    act(() => result.current.api.onPointerDown(pointer('pointerdown', 200, 200)));
    expect(result.current.cloneRef.current?.hasVisiblePaint).toBe(true);

    // Move out past where the offset (+360, +220) still hits the 640x480 source,
    // then make a trailing move whose entire pending segment maps off-canvas ->
    // last frame's outputPixels is all zeros, yet sticky hasVisiblePaint stays true!
    act(() => result.current.api.onPointerMove(pointer('pointermove', 450, 380)));
    act(() => result.current.api.onPointerMove(pointer('pointermove', 500, 400)));
    const lastOutputHasAlpha = result.current.cloneRef.current?.outputPixels.some((v, i) => i % 4 === 3 && v > 0);
    expect(lastOutputHasAlpha).toBe(false);
    expect(result.current.cloneRef.current?.hasVisiblePaint).toBe(true);

    act(() => result.current.api.endPointer(pointer('pointerup', 500, 400)));
    unmount();

    // Must still commit to History because the earlier dab painted visible pixels.
    expect(useEditorStore.getState().history.undoStack.at(-1)?.label).toBe('Clone stroke');
  });

  it('discards the stroke when every dab is clipped by selection and never paints visible alpha', () => {
    const original = makePatternPixels(WIDTH, HEIGHT);
    const selection = createEmptySelection(WIDTH, HEIGHT);
    const backend = createCloneBackend(original);
    openClonePhoto(backend, { selection, sourcePoint: { x: 100, y: 100 }, brushOpacity: 100, brushSize: 32 });

    const { result, unmount } = renderHook(() => useCloneHarness(backend.compositor));
    act(() => result.current.api.onPointerDown(pointer('pointerdown', 200, 200)));
    act(() => result.current.api.onPointerMove(pointer('pointermove', 260, 220)));
    act(() => result.current.api.endPointer(pointer('pointerup', 260, 220)));
    unmount();

    expect(backend.uploads).toHaveLength(0);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('falls back to cumulative whole-drawable repaint when applyImageRegion refuses mid-gesture', () => {
    const original = makePatternPixels(WIDTH, HEIGHT);
    const selection = createSelectionFromNormalizedMask(WIDTH, HEIGHT, new Float32Array(WIDTH * HEIGHT).fill(1), 0, { x: 0, y: 0, w: WIDTH, h: HEIGHT });
    // First upload succeeds on scoped path; second upload refuses -> must fall back cleanly.
    const backend = createCloneBackend(original, { refuseAfterUploads: 1 });
    openClonePhoto(backend, { selection, sourcePoint: { x: 60, y: 60 }, brushOpacity: 75, brushSize: 40 });

    const { result, unmount } = renderHook(() => useCloneHarness(backend.compositor));
    act(() => result.current.api.onPointerDown(pointer('pointerdown', 120, 120)));
    const capturedStroke = result.current.cloneRef.current!.stroke;
    const capturedOffset = result.current.cloneRef.current!.sampleOffset;
    const capturedGeometry = result.current.cloneRef.current!.layerGeometry;

    act(() => result.current.api.onPointerMove(pointer('pointermove', 220, 180)));
    act(() => result.current.api.onPointerMove(pointer('pointermove', 310, 230)));
    expect(result.current.cloneRef.current?.wholeDrawableRewrite).toBe(true);
    act(() => result.current.api.endPointer(pointer('pointerup', 310, 230)));
    unmount();

    expect(backend.uploads).toHaveLength(1);
    expect(backend.bridge.applyImage).toHaveBeenCalled();

    const wholePaint = clonePixelsFromStroke(
      capturedStroke,
      { width: WIDTH, height: HEIGHT, data: original },
      capturedOffset,
      'layer',
      capturedGeometry,
    );
    const expected = original.slice();
    compositeRegionOverBackup(expected, original, WIDTH, { x: 0, y: 0, w: WIDTH, h: HEIGHT }, wholePaint, 0.75);
    expect(Buffer.from(backend.drawables.get(LAYER_ID)!).equals(Buffer.from(expected))).toBe(true);
  });

  it('repaints the cumulative strokeDirtyRect once if GPU clone retires or opacity changes mid-gesture', () => {
    const { session, ports, target } = harness('everything');
    const firstDirty = strokeDirtyRect(session.stroke)!;

    // First flush consumes pendingBounds.
    applyCloneFrame(ports, session, target);
    expect(ports.applyImageRegion).toHaveBeenCalledTimes(1);

    // Mid-gesture opacity change with no new dab still forces a cumulative flush at the new opacity.
    const halfOpacityPorts = { ...ports, toolOptions: { ...ports.toolOptions, brushOpacity: 50 } };
    applyCloneFrame(halfOpacityPorts, session, target);
    expect(ports.applyImageRegion).toHaveBeenCalledTimes(2);
    expect((ports.applyImageRegion as ReturnType<typeof vi.fn>).mock.calls[1]![2]).toEqual(firstDirty);
    expect((ports.applyImageRegion as ReturnType<typeof vi.fn>).mock.calls[1]![4]).toBe(0.5);

    // Simulated GPU retirement mid-gesture (needsCumulativeFlush = true) also flushes cumulative rect.
    session.needsCumulativeFlush = true;
    applyCloneFrame(halfOpacityPorts, session, target);
    expect(ports.applyImageRegion).toHaveBeenCalledTimes(3);
    expect((ports.applyImageRegion as ReturnType<typeof vi.fn>).mock.calls[2]![2]).toEqual(firstDirty);
    expect(session.needsCumulativeFlush).toBe(false);
  });

  it('keeps Clone Stamp on the GPU when a selection is active on a translation-only layer and forwards strokeSelectionClip', () => {
    const original = makePatternPixels(WIDTH, HEIGHT);
    const mask = new Float32Array(WIDTH * HEIGHT);
    for (let y = 100; y < 260; y += 1) {
      for (let x = 120; x < 300; x += 1) {
        mask[y * WIDTH + x] = 1;
      }
    }
    const selection = createSelectionFromNormalizedMask(WIDTH, HEIGHT, mask, 0, { x: 120, y: 100, w: 180, h: 160 });
    const backend = createCloneBackend(original);
    const applyGpuCloneDabs = vi.fn<NonNullable<LayerResourceBridge['applyGpuCloneDabs']>>(() => true);
    backend.bridge.applyGpuCloneDabs = applyGpuCloneDabs;
    openClonePhoto(backend, { selection, sourcePoint: { x: 60, y: 60 }, brushOpacity: 100, brushSize: 32 });

    const { result, unmount } = renderHook(() => useCloneHarness(backend.compositor));
    act(() => result.current.api.onPointerDown(pointer('pointerdown', 180, 160)));
    expect(result.current.cloneRef.current?.gpuClone).not.toBeNull();
    act(() => result.current.api.onPointerMove(pointer('pointermove', 220, 180)));
    act(() => result.current.api.endPointer(pointer('pointerup', 220, 180)));
    unmount();

    expect(applyGpuCloneDabs).toHaveBeenCalled();
    // 13th argument (index 12) is selectionClip matching the active selection with zero shift.
    expect(applyGpuCloneDabs.mock.calls[0]![12]).toEqual({ selection, shiftX: 0, shiftY: 0 });
    // Stayed on the GPU: zero CPU source tile readbacks or CPU region uploads.
    expect(backend.sourceReads).toHaveLength(0);
    expect(backend.uploads).toHaveLength(0);
    // Exactly one History command for the GPU selection-clipped stroke.
    expect(useEditorStore.getState().history.undoStack.map((entry) => entry.label)).toEqual(['Clone stroke']);
  });

  it('falls back cleanly to CPU when a rotated layer has an active selection without writing outside the selection', () => {
    const original = makePatternPixels(WIDTH, HEIGHT);
    const mask = new Float32Array(WIDTH * HEIGHT);
    for (let y = 140; y < 220; y += 1) {
      for (let x = 180; x < 260; x += 1) {
        mask[y * WIDTH + x] = 1;
      }
    }
    const selection = createSelectionFromNormalizedMask(WIDTH, HEIGHT, mask, 0, { x: 180, y: 140, w: 80, h: 80 });
    const backend = createCloneBackend(original);
    const applyGpuCloneDabs = vi.fn<NonNullable<LayerResourceBridge['applyGpuCloneDabs']>>(() => true);
    backend.bridge.applyGpuCloneDabs = applyGpuCloneDabs;
    openClonePhoto(backend, {
      selection,
      sourcePoint: { x: 200, y: 200 },
      brushOpacity: 100,
      brushSize: 48,
      rotation: 0.25,
    });

    const { result, unmount } = renderHook(() => useCloneHarness(backend.compositor));
    act(() => result.current.api.onPointerDown(pointer('pointerdown', 220, 180)));
    expect(result.current.cloneRef.current?.gpuClone).toBeNull();
    act(() => result.current.api.onPointerMove(pointer('pointermove', 250, 180)));
    act(() => result.current.api.endPointer(pointer('pointerup', 250, 180)));
    unmount();

    expect(applyGpuCloneDabs).not.toHaveBeenCalled();
    expect(backend.uploads.length).toBeGreaterThan(0);
    // Pixels well outside the rotated selection footprint must remain untouched.
    const actual = backend.drawables.get(LAYER_ID)!;
    for (let y = 0; y < 80; y += 1) {
      for (let x = 0; x < 80; x += 1) {
        const i = (y * WIDTH + x) * 4;
        expect(actual[i]).toBe(original[i]);
        expect(actual[i + 1]).toBe(original[i + 1]);
        expect(actual[i + 2]).toBe(original[i + 2]);
        expect(actual[i + 3]).toBe(original[i + 3]);
      }
    }
  });
});
