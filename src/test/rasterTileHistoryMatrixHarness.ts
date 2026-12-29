import { createElement, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';

import type { Compositor, ReadbackPixels } from '@/engine/Compositor';
import type { CaptureRawTextureTilesOptions, RawTextureTileSnapshot } from '@/engine/gl/rawTextureTileSnapshot';
import { documentToSourcePoint, sourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { fillSmooth } from '@/lib/fill/smoothFill';
import { createBlankDocument } from '@/model/Document';
import { activeLayerOf, createId, createRasterLayer, layerSourceSize, type Layer } from '@/model/Layer';
import { rasterizeRectangle } from '@/model/Selection';
import { flushPendingRasterCommit, useEditorStore, type LayerResourceBridge } from '@/state/editorStore';

type EditorState = ReturnType<typeof useEditorStore.getState>;
import { removeRedEyeRegion } from '@/tools/paint/redEye';
import { selectByColor } from '@/tools/select/fuzzy';
import { loadWandSelectionMath } from '@/tools/select/wandSelectionMathLoader';
import { useCanvasInteraction, useCanvasInteractionState } from '@/ui/canvas/hooks/useCanvasInteraction';
import { loadCanvasEditing } from '@/ui/canvas/lazyCanvasEditing';
import { commitBoundedRegionPixelOpTransaction } from '@/ui/canvas/pixelOps/boundedRegionPixelOpTransaction';
import { coverageFromSelection, selectionValue } from '@/ui/canvas/pixelOps/coverage';
import { applySelectionFill, prepareSelectionFill } from '@/ui/canvas/pixelOps/selectionFill';
import {
  coverageBytesDirtyRect,
  createCompatibleRegionTileDiffCommandParts,
  fullLayerHistoryBytes,
  planRegionTileHistory,
  regionTileRects,
  type RegionTileDiff,
} from '@/ui/canvas/pixelOps/regionTileHistory';

export const RASTER_MATRIX_TOOLS = [
  'brush',
  'pencil',
  'eraser',
  'clone',
  'heal',
  'smudge',
  'dodge-burn',
  'sponge',
  'blur-sharpen',
  'bucket-fill',
  'gradient',
  'color-erase',
  'red-eye',
  'filter-on-selection',
] as const;

export const NATIVE_RASTER_MATRIX_TOOLS = [
  ...RASTER_MATRIX_TOOLS,
  'clone-merged',
] as const;

export const MASK_MATRIX_TOOLS = [
  'brush',
  'brush-soft',
  'pencil',
  'eraser',
  'bucket-fill',
  'gradient',
] as const;

export type MatrixToolId = (typeof NATIVE_RASTER_MATRIX_TOOLS)[number];
export type MaskMatrixToolId = (typeof MASK_MATRIX_TOOLS)[number];

export interface MatrixPairFailure<Tool extends string = MatrixToolId> {
  readonly pair: `${Tool} → ${Tool}`;
  readonly stage: string;
  readonly detail: string;
}

export interface MatrixBackend {
  readonly width: number;
  readonly height: number;
  readonly compositor: Compositor;
  readonly bridge: LayerResourceBridge;
  resetLayerPixels(layerId: string, pixels: Uint8Array): void;
  captureRawWords(layerId: string, rect?: { x: number; y: number; width: number; height: number }): ArrayBufferView;
  captureRawMaskWords?(layerId: string, rect?: { x: number; y: number; width: number; height: number }): ArrayBufferView;
  dispose(): void;
}

export function createCompositorMatrixBackend(compositor: Compositor, width: number, height: number): MatrixBackend {
  const bridge: LayerResourceBridge = {
    createLayer: (l, fill) => compositor.createLayerTexture(l, fill),
    duplicateLayer: (s, l) => compositor.duplicateLayerTexture(s, l),
    disposeLayer: (id) => compositor.disposeLayerResource(id),
    disposeBackup: (id) => compositor.disposeBackupResource(id),
    captureDrawableTiles: (layerId: string, kind: 'layer' | 'mask', sourceId: string, rects: readonly { x: number; y: number; width: number; height: number }[], opts?: CaptureRawTextureTilesOptions): RawTextureTileSnapshot[] =>
      compositor.captureDrawableTiles(layerId, kind, sourceId, rects, opts),
    captureDrawableTilePair: (layerId: string, kind: 'layer' | 'mask', beforeId: string, afterId: string, rects: readonly { x: number; y: number; width: number; height: number }[], opts?: CaptureRawTextureTilesOptions) =>
      compositor.captureDrawableTilePair(layerId, kind, beforeId, afterId, rects, opts),
    beginCaptureDrawableTilePairAsync: (layerId, kind, beforeId, afterId, rects, opts) =>
      compositor.beginCaptureDrawableTilePairAsync(layerId, kind, beforeId, afterId, rects, opts),
    restoreDrawableTiles: (layerId, kind, tiles) => compositor.restoreDrawableTiles(layerId, kind, tiles),
    restoreDrawableTilesChecked: (layerId, kind, desired, expected) =>
      compositor.restoreDrawableTilesChecked(layerId, kind, desired, expected),
    flipLayer: (id, h, v, within) => compositor.flipLayerResources(id, h, v, within),
    rotateLayer: (id, cw) => compositor.rotateLayerResources(id, cw),
    clearLayer: (id) => compositor.clearLayer(id, [0, 0, 0, 0]),
    createMask: (l, fill) => compositor.createMask(l, fill),
    deleteMask: (id) => compositor.deleteMaskResource(id),
    copyLayer: (s, t) => compositor.copyLayerTexture(s, t),
    stageLayerBackup: (s, t) => compositor.stageLayerBackup(s, t),
    // The same demand-paged backup and GPU stroke ports CanvasView publishes, so the
    // matrix proves Undo exactness on the paths a real stroke takes.
    beginLazyLayerBackup: (s, t) => compositor.beginLazyLayerBackup(s, t),
    stageCloneMergedSource: (doc) => compositor.stageCloneMergedSource(doc),
    applyGpuBrushDabs: (id, kind, bId, key, w, h, rect, dabs, restyle, color, op, erase, blend, eff) =>
      compositor.applyGpuBrushDabsToDrawable(id, kind, bId, key, w, h, rect, dabs, restyle, color, op, erase, blend, eff),
    applyGpuCloneDabs: (id, bId, key, w, h, rect, dabs, restyle, op, merged, offset, geometry, selectionClip) =>
      compositor.applyGpuCloneDabsToDrawable(id, bId, key, w, h, rect, dabs, restyle, op, merged, offset, geometry, selectionClip),
    restoreLayer: (s, t) => compositor.restoreLayerTexture(s, t),
    copyLayerChecked: (s, t) => compositor.copyLayerTexture(s, t),
    restoreLayerChecked: (s, t) => compositor.restoreLayerTexture(s, t),
    replaceLayer: (s, t, mask) => compositor.replaceLayerTexture(s, t, mask),
    copyMask: (id, t) => compositor.copyMaskTexture(id, t),
    restoreMask: (s, id) => compositor.restoreMaskTexture(s, id),
    replaceMask: (s, id) => compositor.replaceMaskTexture(s, id),
    uploadMask: (id, w, h, d) => compositor.resources.uploadMaskData(id, w, h, d),
    readMaskPixels: (l) => compositor.readMaskPixelsSrgb(l),
    readLayerPixels: (l) => compositor.readLayerPixelsSrgb(l),
    applyMask: (id) => compositor.applyMaskToLayer(id),
    applyCoverage: (id, kind, w, h, cov, color, op, erase, blend, eff) =>
      compositor.applyCoverageToDrawable(id, kind, w, h, cov, color, op, erase, blend, eff),
    applyCoverageRegion: (id, kind, bId, w, h, rect, cov, color, op, erase, blend, eff) =>
      compositor.applyCoverageRegionToDrawable(id, kind, bId, w, h, rect, cov, color, op, erase, blend, eff),
    applyImage: (id, kind, w, h, px, op, rep) => compositor.applyImageToDrawable(id, kind, w, h, px, op, rep),
    applyImageRegion: (id, kind, sId, w, h, rect, px, op, rep) =>
      compositor.applyImageRegionToDrawable(id, kind, sId, w, h, rect, px, op, rep),
    applyDisplacementWarp: (id, bId, gw, gh, disp) => compositor.applyDisplacementWarp(id, bId, gw, gh, disp),
    resampleDrawable: (id, kind, sr, nw, nh) => compositor.resampleDrawableToLayer(id, kind, sr, nw, nh),
    invalidateEffectCache: (id) => compositor.invalidateEffectCache(id),
    invalidateEffectCaches: (ids) => compositor.invalidateEffectCaches(ids),
    captureHistogram: (l) => compositor.captureLayerHistogram(l),
    captureCompositeSample: () => null,
    getPerfStats: () => compositor.getPerfStats(),
    runBenchmark: () => null,
  };

  return {
    width,
    height,
    compositor,
    bridge,
    resetLayerPixels: (layerId, pixels) => compositor.uploadPixelsToLayer(layerId, width, height, pixels),
    captureRawWords: (layerId, rect = { x: 0, y: 0, width, height }) =>
      compositor.captureDrawableTiles(layerId, 'layer', layerId, [rect], { preferHalfFloat: true })[0]!.data.slice(),
    captureRawMaskWords: (layerId, rect = { x: 0, y: 0, width, height }) =>
      compositor.captureDrawableTiles(layerId, 'mask', layerId, [rect])[0]!.data.slice(),
    dispose: () => compositor.dispose(),
  };
}

export function buildMatrixFixturePixels(width: number, height: number): Uint8Array {
  const basePixels = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 4;
      if (y < 40) {
        // Zero-alpha band carrying non-zero straight-alpha RGB so any whole-drawable srcOver leak surfaces.
        basePixels[idx] = (x * 7 + y * 13 + 31) & 255;
        basePixels[idx + 1] = (x * 11 + 50) & 255;
        basePixels[idx + 2] = (y * 17 + 90) & 255;
        basePixels[idx + 3] = 0;
      } else if (y < 70 && x > 400) {
        // Fractional-alpha band outside the stroke arena so un-premultiply rounding outside rects surfaces.
        basePixels[idx] = (x * 5 + 30) & 255;
        basePixels[idx + 1] = (y * 9 + 40) & 255;
        basePixels[idx + 2] = ((x + y) * 3) & 255;
        basePixels[idx + 3] = 137;
      } else if (x >= 520 && x < 740 && y >= 120 && y < 340) {
        // Transparent window over the lower backdrop layer so Sample Merged Clone must composite across layers.
        basePixels[idx] = 0;
        basePixels[idx + 1] = 0;
        basePixels[idx + 2] = 0;
        basePixels[idx + 3] = 0;
      } else if (x >= 216 && x < 312 && y >= 216 && y < 312) {
        // Overlap arena straddling the (256, 256) four-tile intersection: textured red-dominant warm colours.
        const wave = (x * 19 + y * 23) % 44;
        basePixels[idx] = 190 + wave;
        basePixels[idx + 1] = 55 + ((x * 7 + y * 3) % 45);
        basePixels[idx + 2] = 45 + ((x * 5 + y * 11) % 45);
        basePixels[idx + 3] = 255;
      } else {
        basePixels[idx] = 40 + ((x * 13 + y * 7) % 180);
        basePixels[idx + 1] = 50 + ((x * 5 + y * 17) % 170);
        basePixels[idx + 2] = 60 + ((x * 11 + y * 3) % 160);
        basePixels[idx + 3] = 255;
      }
    }
  }
  return basePixels;
}

function makePointerEvent(
  stageEl: HTMLElement,
  type: 'pointerdown' | 'pointermove' | 'pointerup',
  x: number,
  y: number,
  pointerId: number,
): ReactPointerEvent<HTMLElement> {
  return {
    type,
    button: 0,
    buttons: type === 'pointerup' ? 0 : 1,
    clientX: x,
    clientY: y,
    currentTarget: stageEl,
    target: stageEl,
    pointerId,
    pointerType: 'mouse',
    pressure: 0.5,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    preventDefault: () => undefined,
    stopPropagation: () => undefined,
  } as unknown as ReactPointerEvent<HTMLElement>;
}

function rawWordsEqual(a: ArrayBufferView, b: ArrayBufferView): boolean {
  if (a.byteLength !== b.byteLength) return false;
  const u32a = new Uint32Array(a.buffer, a.byteOffset, a.byteLength >>> 2);
  const u32b = new Uint32Array(b.buffer, b.byteOffset, b.byteLength >>> 2);
  for (let i = 0; i < u32a.length; i += 1) {
    if (u32a[i] !== u32b[i]) return false;
  }
  const rem = a.byteLength & 3;
  if (rem > 0) {
    const u8a = new Uint8Array(a.buffer, a.byteOffset + (u32a.length << 2), rem);
    const u8b = new Uint8Array(b.buffer, b.byteOffset + (u32b.length << 2), rem);
    for (let i = 0; i < rem; i += 1) {
      if (u8a[i] !== u8b[i]) return false;
    }
  }
  return true;
}

function describeFirstDiff(expected: ArrayBufferView, actual: ArrayBufferView, width: number, height: number): string {
  const bytesPerPixel = expected.byteLength / (width * height);
  if (bytesPerPixel === 4) {
    const u8e = new Uint8Array(expected.buffer, expected.byteOffset, expected.byteLength);
    const u8a = new Uint8Array(actual.buffer, actual.byteOffset, actual.byteLength);
    let count = 0;
    let sample = '';
    for (let px = 0; px < width * height; px += 1) {
      const base = px * 4;
      if (
        u8e[base] !== u8a[base]
        || u8e[base + 1] !== u8a[base + 1]
        || u8e[base + 2] !== u8a[base + 2]
        || u8e[base + 3] !== u8a[base + 3]
      ) {
        if (count === 0) {
          const x = px % width;
          const glRow = Math.floor(px / width);
          const y = height - 1 - glRow;
          sample = `first at (${x},${y}): actual [${u8a[base]},${u8a[base + 1]},${u8a[base + 2]},${u8a[base + 3]}] != expected [${u8e[base]},${u8e[base + 1]},${u8e[base + 2]},${u8e[base + 3]}]`;
        }
        count += 1;
      }
    }
    return `${count} pixels differ (${sample})`;
  }
  if (bytesPerPixel === 8) {
    const u16e = new Uint16Array(expected.buffer, expected.byteOffset, expected.byteLength >>> 1);
    const u16a = new Uint16Array(actual.buffer, actual.byteOffset, actual.byteLength >>> 1);
    let count = 0;
    let sample = '';
    for (let px = 0; px < width * height; px += 1) {
      const base = px * 4;
      if (
        u16e[base] !== u16a[base]
        || u16e[base + 1] !== u16a[base + 1]
        || u16e[base + 2] !== u16a[base + 2]
        || u16e[base + 3] !== u16a[base + 3]
      ) {
        if (count === 0) {
          const x = px % width;
          const glRow = Math.floor(px / width);
          const y = height - 1 - glRow;
          sample = `first at (${x},${y}): actual [${u16a[base]},${u16a[base + 1]},${u16a[base + 2]},${u16a[base + 3]}] != expected [${u16e[base]},${u16e[base + 1]},${u16e[base + 2]},${u16e[base + 3]}]`;
        }
        count += 1;
      }
    }
    return `${count} pixels differ (${sample})`;
  }
  const f32e = new Float32Array(expected.buffer, expected.byteOffset, expected.byteLength >>> 2);
  const f32a = new Float32Array(actual.buffer, actual.byteOffset, actual.byteLength >>> 2);
  const u32e = new Uint32Array(expected.buffer, expected.byteOffset, expected.byteLength >>> 2);
  const u32a = new Uint32Array(actual.buffer, actual.byteOffset, actual.byteLength >>> 2);
  let count = 0;
  let sample = '';
  for (let px = 0; px < width * height; px += 1) {
    const base = px * 4;
    if (
      u32e[base] !== u32a[base]
      || u32e[base + 1] !== u32a[base + 1]
      || u32e[base + 2] !== u32a[base + 2]
      || u32e[base + 3] !== u32a[base + 3]
    ) {
      if (count === 0) {
        const x = px % width;
        const y = Math.floor(px / width);
        sample = `first at (${x},${y}): actual [${f32a[base]},${f32a[base + 1]},${f32a[base + 2]},${f32a[base + 3]}] != expected [${f32e[base]},${f32e[base + 1]},${f32e[base + 2]},${f32e[base + 3]}]`;
      }
      count += 1;
    }
  }
  return `${count} pixels differ (${sample})`;
}

const resolveActiveRasterLayer = (doc: import('@/model/Document').Document | null) => {
  const l = activeLayerOf(doc);
  return l?.type === 'raster' && !l.locked ? l : null;
};

export function runSmudgePencilLargePhotoSequence(backend: MatrixBackend) {
  const { width, height, compositor, bridge } = backend;
  const host = globalThis.document.createElement('div');
  globalThis.document.body.appendChild(host);
  const stageEl = globalThis.document.createElement('div');
  stageEl.getBoundingClientRect = () => new DOMRect(0, 0, width, height);
  stageEl.setPointerCapture = () => undefined;
  stageEl.releasePointerCapture = () => undefined;
  stageEl.hasPointerCapture = () => true;

  const layer = createRasterLayer({ id: 'photo-large', name: 'Photo', width, height });
  const pixels = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * width * 4;
    const gy = (y * 5) & 255;
    for (let x = 0; x < width; x += 1) {
      const idx = rowOffset + x * 4;
      pixels[idx] = (x * 3 + gy) & 255;
      pixels[idx + 1] = ((x >> 2) + y * 7) & 255;
      pixels[idx + 2] = (180 - ((x + y) & 127)) & 255;
      pixels[idx + 3] = 255;
    }
  }
  backend.resetLayerPixels(layer.id, pixels);

  const baseDoc = {
    ...createBlankDocument(width, height, 'Photo Large'),
    layers: [layer],
    activeLayerId: layer.id,
  };
  const toasts: string[] = [];
  useEditorStore.getState().setDocument(baseDoc);
  useEditorStore.setState({
    resourceBridge: bridge,
    activeTool: 'smudge',
    activeEditTarget: { layerId: layer.id, kind: 'layer' },
    viewport: { zoom: 1, panX: 0, panY: 0 },
    foregroundColor: '#10e060',
    backgroundColor: '#2030f0',
    toolOptions: {
      ...useEditorStore.getState().toolOptions,
      brushSize: 48,
      brushHardness: 80,
      brushOpacity: 100,
      brushFlow: 50,
      brushSpacing: 15,
      brushSmoothing: 0,
      smudgeRate: 65,
    },
  });

  let latestApi: ReturnType<typeof useCanvasInteraction> | null = null;
  function Harness() {
    const state = useCanvasInteractionState();
    const editor = useEditorStore();
    const containerRef = useRef<HTMLElement | null>(stageEl);
    const compositorRef = useRef(compositor);
    const dirtyRef = useRef(false);
    const tabBusyRef = useRef(false);
    latestApi = useCanvasInteraction({
      state,
      containerRef,
      compositorRef,
      dirtyRef,
      tabOperationBusyRef: tabBusyRef,
      document: editor.document,
      viewport: editor.viewport,
      activeTool: editor.activeTool,
      activeEditTarget: editor.activeEditTarget,
      toolOptions: editor.toolOptions,
      foregroundColor: editor.foregroundColor,
      backgroundColor: editor.backgroundColor,
      showRulers: false,
      showGuides: false,
      snapToGuides: false,
      openImageInDocumentTab: async () => undefined,
      showToast: (msg) => { toasts.push(msg); },
      setCursor: () => undefined,
      beginInlineTextEdit: () => false,
      commitInlineTextEdit: () => ({ kind: 'settled', status: 'inactive' }),
      inlineTextEdit: null,
      showZoomReadout: () => undefined,
      setViewport: editor.setViewport,
      zoomAtPoint: editor.zoomAtPoint,
      addGuide: editor.addGuide,
      moveGuide: editor.moveGuide,
      deleteGuide: editor.deleteGuide,
      applySelection: editor.applySelection,
      previewDocument: editor.previewDocument,
      commitDocumentChange: editor.commitDocumentChange,
      executeManualDocumentGeometry: () => undefined,
      commitCompletedResourceCommand: editor.commitCompletedResourceCommand,
      setForegroundColor: editor.setForegroundColor,
      setBackgroundColor: editor.setBackgroundColor,
      recordPickedColor: editor.recordPickedColor,
      activeRasterLayer: resolveActiveRasterLayer,
    });
    return null;
  }

  const root = createRoot(host);
  flushSync(() => { root.render(createElement(Harness)); });

  const probeRect = { x: 2048, y: 1536, width: 512, height: 512 };
  const snap = () => backend.captureRawWords(layer.id, probeRect);

  try {
    const s0 = snap();

    flushSync(() => { latestApi!.onPointerDown(makePointerEvent(stageEl, 'pointerdown', 2180, 1650, 1)); });
    for (let step = 1; step <= 8; step += 1) {
      const t = step / 8;
      flushSync(() => { latestApi!.onPointerMove(makePointerEvent(stageEl, 'pointermove', 2180 + 180 * t, 1650 + 160 * t, 1)); });
    }
    flushSync(() => { latestApi!.endPointer(makePointerEvent(stageEl, 'pointerup', 2360, 1810, 1)); });
    const s1 = snap();

    flushSync(() => { useEditorStore.setState({ activeTool: 'pencil' }); });
    flushSync(() => { latestApi!.onPointerDown(makePointerEvent(stageEl, 'pointerdown', 2210, 1620, 2)); });
    for (let step = 1; step <= 8; step += 1) {
      const t = step / 8;
      flushSync(() => { latestApi!.onPointerMove(makePointerEvent(stageEl, 'pointermove', 2210 + 180 * t, 1620 + 220 * t, 2)); });
    }
    flushSync(() => { latestApi!.endPointer(makePointerEvent(stageEl, 'pointerup', 2390, 1840, 2)); });
    const s2 = snap();

    let undoError: string | null = null;
    let undoCountAfterUndo2 = -1;
    let redoCountAfterUndo2 = -1;
    let sUndo1: ArrayBufferView | null = null;
    let sUndo2: ArrayBufferView | null = null;
    let sRedo1: ArrayBufferView | null = null;
    let sRedo2: ArrayBufferView | null = null;
    try {
      useEditorStore.getState().undo();
      sUndo1 = snap();
      useEditorStore.getState().undo();
      sUndo2 = snap();
      const afterUndos = useEditorStore.getState().history;
      undoCountAfterUndo2 = afterUndos.undoStack.length;
      redoCountAfterUndo2 = afterUndos.redoStack.length;
      useEditorStore.getState().redo();
      sRedo1 = snap();
      useEditorStore.getState().redo();
      sRedo2 = snap();
    } catch (err) {
      undoError = err instanceof Error ? err.message : String(err);
      const onErr = useEditorStore.getState().history;
      undoCountAfterUndo2 = onErr.undoStack.length;
      redoCountAfterUndo2 = onErr.redoStack.length;
    }

    const h = useEditorStore.getState().history;
    return {
      undoError,
      undoCountAfterUndo2,
      redoCountAfterUndo2,
      undoCount: h.undoStack.length,
      redoCount: h.redoStack.length,
      toasts,
      smudgeChanged: !rawWordsEqual(s0, s1),
      pencilChanged: !rawWordsEqual(s1, s2),
      undo1Exact: sUndo1 !== null && rawWordsEqual(s1, sUndo1),
      undo1Detail: sUndo1 && !rawWordsEqual(s1, sUndo1) ? describeFirstDiff(s1, sUndo1, 512, 512) : null,
      undo2Exact: sUndo2 !== null && rawWordsEqual(s0, sUndo2),
      undo2Detail: sUndo2 && !rawWordsEqual(s0, sUndo2) ? describeFirstDiff(s0, sUndo2, 512, 512) : null,
      redo1Exact: sRedo1 !== null && rawWordsEqual(s1, sRedo1),
      redo2Exact: sRedo2 !== null && rawWordsEqual(s2, sRedo2),
    };
  } finally {
    root.unmount();
    useEditorStore.getState().setResourceBridge(null);
    host.remove();
  }
}

/**
 * Two Liquify Push strokes through the real canvas interaction and WebGL2 warp.
 *
 * Layer textures are stored bottom-up while the displacement grid is built
 * top-down, so a warp that reads the grid without converting warps the band
 * mirrored about the horizontal centre line instead of the band under the
 * brush, with the vertical push reversed. Each stroke must land under the
 * brush (already mid-drag), move content the way the cursor moved, retain only
 * the tiles it touched, and Undo/Redo bit-exactly.
 */
export function runLiquifyStrokeSequence(backend: MatrixBackend) {
  const { width, height, compositor, bridge } = backend;
  const host = globalThis.document.createElement('div');
  globalThis.document.body.appendChild(host);
  const stageEl = globalThis.document.createElement('div');
  stageEl.getBoundingClientRect = () => new DOMRect(0, 0, width, height);
  stageEl.setPointerCapture = () => undefined;
  stageEl.releasePointerCapture = () => undefined;
  stageEl.hasPointerCapture = () => true;

  // R ramps with x across the first stroke, G ramps with y across the second,
  // and B is textured everywhere so a warp of any band changes its raw words.
  const layer = createRasterLayer({ id: 'liquify-layer', name: 'Photo', width, height });
  const pixels = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 4;
      pixels[idx] = Math.min(255, Math.max(0, x - 256));
      pixels[idx + 1] = Math.min(255, y);
      pixels[idx + 2] = 30 + ((x * 7 + y * 13) % 200);
      pixels[idx + 3] = 255;
    }
  }
  backend.resetLayerPixels(layer.id, pixels);

  const toasts: string[] = [];
  useEditorStore.getState().setDocument({
    ...createBlankDocument(width, height, 'Liquify'),
    layers: [layer],
    activeLayerId: layer.id,
  });
  useEditorStore.setState({
    resourceBridge: bridge,
    activeTool: 'liquify',
    activeEditTarget: { layerId: layer.id, kind: 'layer' },
    viewport: { zoom: 1, panX: 0, panY: 0 },
    toolOptions: {
      ...useEditorStore.getState().toolOptions,
      liquifyMode: 'push',
      liquifySize: 120,
      liquifyStrength: 100,
    },
  });

  let latestApi: ReturnType<typeof useCanvasInteraction> | null = null;
  function Harness() {
    const state = useCanvasInteractionState();
    const editor = useEditorStore();
    const containerRef = useRef<HTMLElement | null>(stageEl);
    const compositorRef = useRef(compositor);
    const dirtyRef = useRef(false);
    const tabBusyRef = useRef(false);
    latestApi = useCanvasInteraction({
      state,
      containerRef,
      compositorRef,
      dirtyRef,
      tabOperationBusyRef: tabBusyRef,
      document: editor.document,
      viewport: editor.viewport,
      activeTool: editor.activeTool,
      activeEditTarget: editor.activeEditTarget,
      toolOptions: editor.toolOptions,
      foregroundColor: editor.foregroundColor,
      backgroundColor: editor.backgroundColor,
      showRulers: false,
      showGuides: false,
      snapToGuides: false,
      openImageInDocumentTab: async () => undefined,
      showToast: (msg) => { toasts.push(msg); },
      setCursor: () => undefined,
      beginInlineTextEdit: () => false,
      commitInlineTextEdit: () => ({ kind: 'settled', status: 'inactive' }),
      inlineTextEdit: null,
      showZoomReadout: () => undefined,
      setViewport: editor.setViewport,
      zoomAtPoint: editor.zoomAtPoint,
      addGuide: editor.addGuide,
      moveGuide: editor.moveGuide,
      deleteGuide: editor.deleteGuide,
      applySelection: editor.applySelection,
      previewDocument: editor.previewDocument,
      commitDocumentChange: editor.commitDocumentChange,
      executeManualDocumentGeometry: () => undefined,
      commitCompletedResourceCommand: editor.commitCompletedResourceCommand,
      setForegroundColor: editor.setForegroundColor,
      setBackgroundColor: editor.setBackgroundColor,
      recordPickedColor: editor.recordPickedColor,
      activeRasterLayer: resolveActiveRasterLayer,
    });
    return null;
  }

  const root = createRoot(host);
  flushSync(() => { root.render(createElement(Harness)); });

  // Both strokes stay inside rows 40..240 (brush radius 60); the mirror band is
  // the same rows reflected about the horizontal centre line.
  const underBand = { x: 0, y: 30, width, height: 230 };
  const mirrorBand = { x: 0, y: height - 260, width, height: 230 };
  const snap = () => backend.captureRawWords(layer.id);
  const band = (rect: typeof underBand) => backend.captureRawWords(layer.id, rect);
  const pixel = (x: number, y: number) => {
    const readback = compositor.readLayerPixelsSrgb(layer)!;
    const idx = (y * readback.width + x) * 4;
    return [readback.data[idx]!, readback.data[idx + 1]!, readback.data[idx + 2]!];
  };
  const drag = (from: { x: number; y: number }, to: { x: number; y: number }, pointerId: number, midway?: () => void) => {
    flushSync(() => { latestApi!.onPointerDown(makePointerEvent(stageEl, 'pointerdown', from.x, from.y, pointerId)); });
    const steps = 8;
    for (let step = 1; step <= steps; step += 1) {
      const t = step / steps;
      flushSync(() => {
        latestApi!.onPointerMove(makePointerEvent(stageEl, 'pointermove', from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t, pointerId));
      });
      if (step === steps / 2) midway?.();
    }
    flushSync(() => { latestApi!.endPointer(makePointerEvent(stageEl, 'pointerup', to.x, to.y, pointerId)); });
  };

  try {
    const s0 = snap();
    const under0 = band(underBand);
    const mirror0 = band(mirrorBand);
    const horizontalProbe0 = pixel(470, 120);
    const verticalProbe0 = pixel(800, 160);

    let midDragUnderChanged = false;
    let midDragMirrorChanged = true;
    drag({ x: 380, y: 120 }, { x: 500, y: 120 }, 1, () => {
      midDragUnderChanged = !rawWordsEqual(under0, band(underBand));
      midDragMirrorChanged = !rawWordsEqual(mirror0, band(mirrorBand));
    });
    const s1 = snap();
    const horizontalProbe1 = pixel(470, 120);

    drag({ x: 800, y: 100 }, { x: 800, y: 180 }, 2);
    const s2 = snap();
    const verticalProbe2 = pixel(800, 160);

    const history = useEditorStore.getState().history;
    const strokes = history.undoStack.map((command) => ({ label: command.label, memoryBytes: command.memoryBytes ?? null }));

    let undoError: string | null = null;
    let sUndo1: ArrayBufferView | null = null;
    let sUndo2: ArrayBufferView | null = null;
    let sRedo1: ArrayBufferView | null = null;
    let sRedo2: ArrayBufferView | null = null;
    try {
      useEditorStore.getState().undo();
      sUndo1 = snap();
      useEditorStore.getState().undo();
      sUndo2 = snap();
      useEditorStore.getState().redo();
      sRedo1 = snap();
      useEditorStore.getState().redo();
      sRedo2 = snap();
    } catch (err) {
      undoError = err instanceof Error ? err.message : String(err);
    }

    return {
      toasts,
      strokes,
      fullLayerBytes: fullLayerHistoryBytes(width, height),
      midDragUnderChanged,
      midDragMirrorChanged,
      underChanged: !rawWordsEqual(under0, band(underBand)),
      mirrorChanged: !rawWordsEqual(mirror0, band(mirrorBand)),
      firstStrokeChanged: !rawWordsEqual(s0, s1),
      secondStrokeChanged: !rawWordsEqual(s1, s2),
      horizontalProbe: { before: horizontalProbe0, after: horizontalProbe1 },
      verticalProbe: { before: verticalProbe0, after: verticalProbe2 },
      undoError,
      undo1Exact: sUndo1 !== null && rawWordsEqual(s1, sUndo1),
      undo2Exact: sUndo2 !== null && rawWordsEqual(s0, sUndo2),
      undo2Detail: sUndo2 && !rawWordsEqual(s0, sUndo2) ? describeFirstDiff(s0, sUndo2, width, height) : null,
      redo1Exact: sRedo1 !== null && rawWordsEqual(s1, sRedo1),
      redo2Exact: sRedo2 !== null && rawWordsEqual(s2, sRedo2),
    };
  } finally {
    root.unmount();
    useEditorStore.getState().setResourceBridge(null);
    host.remove();
  }
}

/**
 * The tools' code arrives with the renderer, and Bucket Fill defers its click until its
 * selection maths has loaded; the matrix drives every gesture synchronously, so both
 * have to be resident before the first pair runs.
 */
export async function prepareRasterMatrix(): Promise<void> {
  await Promise.all([loadCanvasEditing(), loadWandSelectionMath()]);
}

export function executeOrderedToolPairMatrix(
  backend: MatrixBackend,
  toolIds: readonly MatrixToolId[] = RASTER_MATRIX_TOOLS,
  /** Applied over every stroke gesture's own options, e.g. a large soft tip. */
  strokeOverrides: Partial<EditorState['toolOptions']> = {},
): { total: number; passed: number; failures: MatrixPairFailure[] } {
  const { width, height, compositor, bridge } = backend;
  const host = globalThis.document.createElement('div');
  globalThis.document.body.appendChild(host);
  const stageEl = globalThis.document.createElement('div');
  stageEl.getBoundingClientRect = () => new DOMRect(0, 0, width, height);
  stageEl.setPointerCapture = () => undefined;
  stageEl.releasePointerCapture = () => undefined;
  stageEl.hasPointerCapture = () => true;

  const layer: Layer = createRasterLayer({ id: 'matrix-layer', name: 'Matrix Layer', width, height });
  const basePixels = buildMatrixFixturePixels(width, height);
  const hasMergedClone = toolIds.includes('clone-merged');
  const backdropLayer: Layer | null = hasMergedClone
    ? createRasterLayer({ id: 'matrix-backdrop', name: 'Matrix Backdrop', width, height })
    : null;
  if (backdropLayer) {
    const backdropPixels = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const idx = (y * width + x) * 4;
        backdropPixels[idx] = 30 + ((x * 9 + y * 13) % 190);
        backdropPixels[idx + 1] = 180 + ((x * 3 + y * 7) % 70);
        backdropPixels[idx + 2] = 200 + ((x * 5 + y * 11) % 55);
        backdropPixels[idx + 3] = 255;
      }
    }
    backend.resetLayerPixels(backdropLayer.id, backdropPixels);
  }

  let latestApi: ReturnType<typeof useCanvasInteraction> | null = null;
  let latestState: ReturnType<typeof useCanvasInteractionState> | null = null;

  function Harness() {
    const state = useCanvasInteractionState();
    latestState = state;
    const editor = useEditorStore();
    const containerRef = useRef<HTMLElement | null>(stageEl);
    const compositorRef = useRef(compositor);
    const dirtyRef = useRef(false);
    const tabBusyRef = useRef(false);
    latestApi = useCanvasInteraction({
      state,
      containerRef,
      compositorRef,
      dirtyRef,
      tabOperationBusyRef: tabBusyRef,
      document: editor.document,
      viewport: editor.viewport,
      activeTool: editor.activeTool,
      activeEditTarget: editor.activeEditTarget,
      toolOptions: editor.toolOptions,
      foregroundColor: editor.foregroundColor,
      backgroundColor: editor.backgroundColor,
      showRulers: false,
      showGuides: false,
      snapToGuides: false,
      openImageInDocumentTab: async () => undefined,
      showToast: () => undefined,
      setCursor: () => undefined,
      beginInlineTextEdit: () => false,
      commitInlineTextEdit: () => ({ kind: 'settled', status: 'inactive' }),
      inlineTextEdit: null,
      showZoomReadout: () => undefined,
      setViewport: editor.setViewport,
      zoomAtPoint: editor.zoomAtPoint,
      addGuide: editor.addGuide,
      moveGuide: editor.moveGuide,
      deleteGuide: editor.deleteGuide,
      applySelection: editor.applySelection,
      previewDocument: editor.previewDocument,
      commitDocumentChange: editor.commitDocumentChange,
      executeManualDocumentGeometry: () => undefined,
      commitCompletedResourceCommand: editor.commitCompletedResourceCommand,
      setForegroundColor: editor.setForegroundColor,
      setBackgroundColor: editor.setBackgroundColor,
      recordPickedColor: editor.recordPickedColor,
      activeRasterLayer: resolveActiveRasterLayer,
    });
    return null;
  }

  const planLayerTileHistory = (layerId: string, backupId: string, rect: { x: number; y: number; w: number; h: number } | null) =>
    planRegionTileHistory(
      {
        captureTiles: (sourceId, rects) => bridge.captureDrawableTiles!(layerId, 'layer', sourceId, rects, { preferHalfFloat: true }),
        captureTilePair: bridge.captureDrawableTilePair
          ? (bId, aId, rects) => bridge.captureDrawableTilePair!(layerId, 'layer', bId, aId, rects, { preferHalfFloat: true })
          : undefined,
      },
      backupId,
      layerId,
      rect,
      width,
      height,
    );

  const commitLayerTileCommand = (label: string, layerId: string, diff: RegionTileDiff) => {
    const parts = createCompatibleRegionTileDiffCommandParts(
      { layerId, kind: 'layer' },
      diff,
      () => useEditorStore.getState().resourceBridge,
    );
    return useEditorStore.getState().commitCompletedResourceCommand(
      label,
      parts.redo,
      parts.undo,
      undefined,
      parts.memoryBytes,
      {
        consumesFreshCanvas: true,
        disposeRetainedSnapshots: parts.dispose,
        spillController: parts.spill,
      },
    );
  };

  const selectionTools = new Set<MatrixToolId>(['red-eye', 'filter-on-selection']);

  const runStrokeGesture = (
    activeTool: EditorState['activeTool'],
    from: { x: number; y: number },
    to: { x: number; y: number },
    pointerId: number,
    extraOptions?: Partial<EditorState['toolOptions']>,
    fg = '#22aaee',
  ) => {
    flushSync(() => {
      useEditorStore.setState({
        activeTool,
        foregroundColor: fg,
        backgroundColor: '#ffaa11',
        toolOptions: {
          ...useEditorStore.getState().toolOptions,
          brushSize: 22,
          brushHardness: activeTool === 'pencil' ? 100 : 75,
          brushOpacity: activeTool === 'eraser' ? 85 : 90,
          brushFlow: 65,
          brushSpacing: 15,
          brushSmoothing: 0,
          paintBlendMode: 'normal',
          symmetryMode: 'off',
          cloneAligned: true,
          cloneSampleMerged: false,
          healAutomatic: false,
          dodgeBurnMode: 'dodge',
          dodgeBurnRange: 'midtones',
          dodgeBurnExposure: 70,
          spongeMode: 'desaturate',
          spongeRate: 80,
          blurSharpenMode: 'blur',
          blurSharpenRate: 80,
          smudgeRate: 70,
          fillOpacity: 85,
          bucketThreshold: 55,
          bucketContiguous: true,
          bucketSampleMerged: false,
          ...extraOptions,
          ...strokeOverrides,
        },
      });
    });
    if (activeTool === 'clone' || activeTool === 'heal') {
      const point = extraOptions?.cloneSampleMerged
        ? { x: 600, y: 200 }
        : { x: 96, y: 96 };
      const { document, setCloneSource } = useEditorStore.getState();
      if (!document) throw new Error('No raster document for source sampling');
      flushSync(() => setCloneSource({ documentId: document.id, point }));
      latestState!.cloneAlignedOffsetRef.current = null;
    }
    flushSync(() => { latestApi!.onPointerDown(makePointerEvent(stageEl, 'pointerdown', from.x, from.y, pointerId)); });
    const steps = 6;
    for (let i = 1; i <= steps; i += 1) {
      const t = i / steps;
      flushSync(() => {
        latestApi!.onPointerMove(
          makePointerEvent(stageEl, 'pointermove', from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t, pointerId),
        );
      });
    }
    flushSync(() => { latestApi!.endPointer(makePointerEvent(stageEl, 'pointerup', to.x, to.y, pointerId)); });
  };

  const invokeTool = (tool: MatrixToolId, slot: 'A' | 'B') => {
    const from = slot === 'A' ? { x: 234, y: 268 } : { x: 248, y: 244 };
    const to = slot === 'A' ? { x: 270, y: 236 } : { x: 288, y: 286 };
    const pointerId = slot === 'A' ? 11 : 22;

    switch (tool) {
      case 'brush':
        runStrokeGesture('brush', from, to, pointerId, { brushOpacity: 85, brushFlow: 60 }, slot === 'A' ? '#18b8e8' : '#e85818');
        return;
      case 'pencil':
        runStrokeGesture('pencil', from, to, pointerId, { brushOpacity: 100, brushFlow: 100, brushSize: 18 }, slot === 'A' ? '#20e050' : '#f0d010');
        return;
      case 'eraser':
        runStrokeGesture(
          'eraser',
          slot === 'A' ? { x: 236, y: 236 } : { x: 248, y: 248 },
          slot === 'A' ? { x: 264, y: 262 } : { x: 278, y: 276 },
          pointerId,
          { brushOpacity: 100, brushFlow: 100, brushSize: 16 },
        );
        return;
      case 'clone':
        runStrokeGesture('clone', from, to, pointerId, { brushOpacity: 85, brushSize: 20 });
        return;
      case 'clone-merged':
        runStrokeGesture('clone', from, to, pointerId, { brushOpacity: 85, brushSize: 20, cloneSampleMerged: true });
        return;
      case 'heal':
        runStrokeGesture('heal', from, to, pointerId, { brushOpacity: 90, brushSize: 18, healAutomatic: false });
        flushSync(flushPendingRasterCommit);
        return;
      case 'smudge':
        runStrokeGesture('smudge', from, to, pointerId, { smudgeRate: 70, brushSize: 24 });
        return;
      case 'dodge-burn':
        runStrokeGesture('dodgeBurn', from, to, pointerId, {
          dodgeBurnMode: slot === 'A' ? 'dodge' : 'burn',
          dodgeBurnExposure: 75,
          brushSize: 22,
        });
        return;
      case 'sponge':
        runStrokeGesture('sponge', from, to, pointerId, {
          spongeMode: slot === 'A' ? 'desaturate' : 'saturate',
          spongeRate: 85,
          brushSize: 22,
        });
        return;
      case 'blur-sharpen':
        // Diagonal across (256, 256) with brushSize 10 so dirtyRect covers 4 tiles while at least one corner tile has zero coverage.
        runStrokeGesture(
          'blurSharpen',
          slot === 'A' ? { x: 244, y: 268 } : { x: 246, y: 280 },
          slot === 'A' ? { x: 272, y: 242 } : { x: 284, y: 244 },
          pointerId,
          {
            blurSharpenMode: slot === 'A' ? 'blur' : 'sharpen',
            blurSharpenRate: 85,
            brushSize: 10,
          },
        );
        return;
      case 'bucket-fill': {
        const clickPt = slot === 'A' ? { x: 250, y: 250 } : { x: 282, y: 282 };
        flushSync(() => {
          useEditorStore.setState({
            activeTool: 'bucket',
            foregroundColor: slot === 'A' ? '#b832e0' : '#32d8a0',
            toolOptions: {
              ...useEditorStore.getState().toolOptions,
              bucketContiguous: true,
              bucketThreshold: 65,
              bucketAntialias: true,
              bucketSampleMerged: false,
              fillOpacity: 80,
            },
          });
        });
        flushSync(() => { latestApi!.onPointerDown(makePointerEvent(stageEl, 'pointerdown', clickPt.x, clickPt.y, pointerId)); });
        flushSync(() => { latestApi!.endPointer(makePointerEvent(stageEl, 'pointerup', clickPt.x, clickPt.y, pointerId)); });
        return;
      }
      case 'gradient':
        runStrokeGesture('gradient', from, to, pointerId, { fillOpacity: 75 }, slot === 'A' ? '#1088ff' : '#ff4488');
        return;
      case 'color-erase': {
        const currentDoc = useEditorStore.getState().document!;
        const liveLayer = activeLayerOf(currentDoc)!;
        const sourceSize = layerSourceSize(liveLayer);
        const readback = compositor.readLayerPixelsSrgb(liveLayer)!;
        const sampleX = slot === 'A' ? 250 : 284;
        const sampleY = slot === 'A' ? 250 : 284;
        const colorMatch = selectByColor(readback, sampleY * sourceSize.w + sampleX, {
          threshold: 50,
          criterion: 'composite',
          antialias: true,
        });
        const arenaRect = slot === 'A' ? { x: 232, y: 232, w: 44, h: 44 } : { x: 246, y: 246, w: 48, h: 48 };
        const arenaMask = rasterizeRectangle(arenaRect, { width: currentDoc.width, height: currentDoc.height, antialias: false });
        const target = { layer: liveLayer, kind: 'layer' as const, width: sourceSize.w, height: sourceSize.h, offset: liveLayer.offset };
        const eraseCoverage = currentDoc.selection
          ? coverageFromSelection(target, colorMatch, arenaMask, false)
          : coverageFromSelection(target, arenaMask, null, true);
        const backupId = createId('cut-backup');
        bridge.copyLayer(liveLayer.id, backupId);
        bridge.applyCoverage(liveLayer.id, 'layer', sourceSize.w, sourceSize.h, eraseCoverage, [0, 0, 0, 0], 1, true);
        const erasedRect = coverageBytesDirtyRect(eraseCoverage, sourceSize.w, sourceSize.h);
        const plan = planLayerTileHistory(liveLayer.id, backupId, erasedRect);
        if (plan.status === 'tiles') {
          commitLayerTileCommand('Cut pixels', liveLayer.id, plan.diff);
          bridge.disposeBackup(backupId);
        } else {
          const finalId = createId('cut-final');
          bridge.copyLayer(liveLayer.id, finalId);
          useEditorStore.getState().commitCompletedResourceCommand(
            'Cut pixels',
            () => useEditorStore.getState().resourceBridge?.restoreLayer(finalId, liveLayer.id),
            () => useEditorStore.getState().resourceBridge?.restoreLayer(backupId, liveLayer.id),
            [finalId, backupId],
            fullLayerHistoryBytes(sourceSize.w, sourceSize.h),
          );
        }
        return;
      }
      case 'red-eye': {
        const currentDoc = useEditorStore.getState().document!;
        const liveLayer = activeLayerOf(currentDoc)!;
        const selRect = slot === 'A' ? { x: 228, y: 228, w: 44, h: 44 } : { x: 244, y: 244, w: 52, h: 52 };
        const sel = rasterizeRectangle(selRect, { width: currentDoc.width, height: currentDoc.height, antialias: false });
        const sourceSize = layerSourceSize(liveLayer);
        const start = documentToSourcePoint(liveLayer, { x: sel.bounds!.x, y: sel.bounds!.y });
        const end = documentToSourcePoint(liveLayer, { x: sel.bounds!.x + sel.bounds!.w, y: sel.bounds!.y + sel.bounds!.h });
        const rect = {
          x: Math.max(0, Math.floor(Math.min(start.x, end.x))),
          y: Math.max(0, Math.floor(Math.min(start.y, end.y))),
          w: Math.min(sourceSize.w, Math.ceil(Math.max(start.x, end.x))) - Math.max(0, Math.floor(Math.min(start.x, end.x))),
          h: Math.min(sourceSize.h, Math.ceil(Math.max(start.y, end.y))) - Math.max(0, Math.floor(Math.min(start.y, end.y))),
        };
        const coverage = new Float32Array(rect.w * rect.h);
        for (let y = 0; y < rect.h; y += 1) {
          for (let x = 0; x < rect.w; x += 1) {
            const pt = sourceToDocumentPoint(liveLayer, { x: rect.x + x + 0.5, y: rect.y + y + 0.5 });
            coverage[y * rect.w + x] = Math.min(1, Math.max(0, selectionValue(sel, pt.x, pt.y)));
          }
        }
        const original: ReadbackPixels = compositor.readLayerRegionPixelsSrgb(liveLayer, rect)!;
        const expected: ReadbackPixels = { ...original, data: removeRedEyeRegion(original, coverage) };
        commitBoundedRegionPixelOpTransaction({
          expectedDocumentId: currentDoc.id,
          expectedRevision: currentDoc.revision + 1,
          original,
          expected,
          rects: regionTileRects(rect, sourceSize.w, sourceSize.h),
          captureTiles: (rects) => bridge.captureDrawableTiles!(liveLayer.id, 'layer', liveLayer.id, rects, { preferHalfFloat: true }),
          uploadReplaceRegion: () => bridge.applyImageRegion!(liveLayer.id, 'layer', liveLayer.id, sourceSize.w, sourceSize.h, rect, expected.data, 1, true),
          readbackRegion: () => compositor.readLayerRegionPixelsSrgb(liveLayer, rect),
          restoreTilesChecked: (desired, current) => bridge.restoreDrawableTilesChecked!(liveLayer.id, 'layer', desired, current),
          commit: (diff) => {
            commitLayerTileCommand('Red-eye removal', liveLayer.id, diff);
            const committed = useEditorStore.getState().document;
            return committed ? { documentId: committed.id, revision: committed.revision } : null;
          },
        });
        return;
      }
      case 'filter-on-selection': {
        const currentDoc = useEditorStore.getState().document!;
        const liveLayer = activeLayerOf(currentDoc)!;
        const selRect = slot === 'A' ? { x: 228, y: 228, w: 44, h: 44 } : { x: 244, y: 244, w: 52, h: 52 };
        const sel = rasterizeRectangle(selRect, { width: currentDoc.width, height: currentDoc.height, antialias: false });
        const sourcePixels = compositor.readLayerPixelsSrgb(liveLayer)!;
        const prepared = prepareSelectionFill(liveLayer, sourcePixels, sel, 'smooth');
        if ('skip' in prepared) throw new Error(`Selection fill skipped: ${prepared.skip.message}`);
        const filled = fillSmooth({ width: prepared.region.w, height: prepared.region.h, data: prepared.pixels }, prepared.state, { seed: 1 });
        if (!filled) throw new Error('Selection fill found no known pixel beside the hole');
        const result = applySelectionFill(prepared, filled);
        const backupId = createId('fill-backup');
        bridge.copyLayer(liveLayer.id, backupId);
        const regionUploaded = bridge.applyImageRegion?.(
          liveLayer.id,
          'layer',
          backupId,
          sourcePixels.width,
          sourcePixels.height,
          result.rect,
          result.output,
          1,
          true,
        ) === true;
        if (!regionUploaded) throw new Error('Selection fill region was not uploaded');
        const plan = planLayerTileHistory(liveLayer.id, backupId, result.rect);
        if (plan.status === 'tiles') {
          commitLayerTileCommand('Smooth fill', liveLayer.id, plan.diff);
          bridge.disposeBackup(backupId);
        } else {
          const finalId = createId('fill-final');
          bridge.copyLayer(liveLayer.id, finalId);
          useEditorStore.getState().commitCompletedResourceCommand(
            'Smooth fill',
            () => useEditorStore.getState().resourceBridge?.restoreLayer(finalId, liveLayer.id),
            () => useEditorStore.getState().resourceBridge?.restoreLayer(backupId, liveLayer.id),
            [finalId, backupId],
            fullLayerHistoryBytes(sourcePixels.width, sourcePixels.height),
          );
        }
        return;
      }
    }
  };

  const root = createRoot(host);
  flushSync(() => { root.render(createElement(Harness)); });

  const failures: MatrixPairFailure[] = [];
  let passed = 0;

  try {
    for (const toolA of toolIds) {
      for (const toolB of toolIds) {
        const pairLabel = `${toolA} → ${toolB}` as const;
        backend.resetLayerPixels(layer.id, basePixels);
        const needsSelection = selectionTools.has(toolA) || selectionTools.has(toolB);
        const selection = needsSelection
          ? rasterizeRectangle({ x: 220, y: 220, w: 92, h: 92 }, { width, height, antialias: false })
          : null;
        const pairDoc = {
          ...createBlankDocument(width, height, pairLabel),
          layers: backdropLayer ? [backdropLayer, layer] : [layer],
          activeLayerId: layer.id,
          selection,
        };
        flushSync(() => {
          useEditorStore.getState().setDocument(pairDoc);
          useEditorStore.setState({
            resourceBridge: bridge,
            activeEditTarget: { layerId: layer.id, kind: 'layer' },
            viewport: { zoom: 1, panX: 0, panY: 0 },
          });
        });

        try {
          const s0 = backend.captureRawWords(layer.id);
          const undo0 = useEditorStore.getState().history.undoStack.length;

          invokeTool(toolA, 'A');
          const undo1 = useEditorStore.getState().history.undoStack.length;
          if (undo1 !== undo0 + 1) {
            failures.push({ pair: pairLabel, stage: 'apply-A-history', detail: `expected undo depth ${undo0 + 1}, got ${undo1}` });
            continue;
          }
          const s1 = backend.captureRawWords(layer.id);
          if (rawWordsEqual(s0, s1)) {
            failures.push({ pair: pairLabel, stage: 'apply-A-pixels', detail: 'tool A produced no pixel change' });
            continue;
          }

          invokeTool(toolB, 'B');
          const undo2 = useEditorStore.getState().history.undoStack.length;
          if (undo2 !== undo0 + 2) {
            failures.push({ pair: pairLabel, stage: 'apply-B-history', detail: `expected undo depth ${undo0 + 2}, got ${undo2}` });
            continue;
          }
          const s2 = backend.captureRawWords(layer.id);
          if (rawWordsEqual(s1, s2)) {
            failures.push({ pair: pairLabel, stage: 'apply-B-pixels', detail: 'tool B produced no pixel change' });
            continue;
          }

          useEditorStore.getState().undo();
          const afterUndoB = backend.captureRawWords(layer.id);
          if (!rawWordsEqual(s1, afterUndoB)) {
            failures.push({ pair: pairLabel, stage: 'undo-B-pixels', detail: describeFirstDiff(s1, afterUndoB, width, height) });
            continue;
          }

          useEditorStore.getState().undo();
          const afterUndoA = backend.captureRawWords(layer.id);
          if (!rawWordsEqual(s0, afterUndoA)) {
            failures.push({ pair: pairLabel, stage: 'undo-A-pixels', detail: describeFirstDiff(s0, afterUndoA, width, height) });
            continue;
          }

          useEditorStore.getState().redo();
          const afterRedoA = backend.captureRawWords(layer.id);
          if (!rawWordsEqual(s1, afterRedoA)) {
            failures.push({ pair: pairLabel, stage: 'redo-A-pixels', detail: describeFirstDiff(s1, afterRedoA, width, height) });
            continue;
          }

          useEditorStore.getState().redo();
          const afterRedoB = backend.captureRawWords(layer.id);
          if (!rawWordsEqual(s2, afterRedoB)) {
            failures.push({ pair: pairLabel, stage: 'redo-B-pixels', detail: describeFirstDiff(s2, afterRedoB, width, height) });
            continue;
          }

          passed += 1;
        } catch (error) {
          failures.push({
            pair: pairLabel,
            stage: 'thrown',
            detail: error instanceof Error ? error.message : String(error),
          });
        }
      }
    }
    return { total: toolIds.length * toolIds.length, passed, failures };
  } finally {
    root.unmount();
    useEditorStore.getState().setResourceBridge(null);
    host.remove();
  }
}

export function executeOrderedMaskToolPairMatrix(
  backend: MatrixBackend,
  toolIds: readonly MaskMatrixToolId[] = MASK_MATRIX_TOOLS,
): { total: number; passed: number; failures: MatrixPairFailure<MaskMatrixToolId>[] } {
  const { width, height, compositor, bridge } = backend;
  if (!backend.captureRawMaskWords) {
    throw new Error('Mask matrix requires native mask tile capture on the MatrixBackend.');
  }
  const captureMaskWords = (layerId: string) => backend.captureRawMaskWords!(layerId);
  const host = globalThis.document.createElement('div');
  globalThis.document.body.appendChild(host);
  const stageEl = globalThis.document.createElement('div');
  stageEl.getBoundingClientRect = () => new DOMRect(0, 0, width, height);
  stageEl.setPointerCapture = () => undefined;
  stageEl.releasePointerCapture = () => undefined;
  stageEl.hasPointerCapture = () => true;

  const layer: Layer = {
    ...createRasterLayer({ id: 'matrix-masked-layer', name: 'Masked Layer', width, height }),
    hasMask: true,
    maskEnabled: true,
  };
  const basePixels = buildMatrixFixturePixels(width, height);
  backend.resetLayerPixels(layer.id, basePixels);
  bridge.createMask(layer, 1);

  const baseMaskCoverage = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      baseMaskCoverage[y * width + x] = 0.25 + (((x * 7 + y * 11) % 60) / 100);
    }
  }
  const resetMask = () => {
    bridge.uploadMask(layer.id, width, height, baseMaskCoverage);
  };

  let latestApi: ReturnType<typeof useCanvasInteraction> | null = null;
  function Harness() {
    const state = useCanvasInteractionState();
    const editor = useEditorStore();
    const containerRef = useRef<HTMLElement | null>(stageEl);
    const compositorRef = useRef(compositor);
    const dirtyRef = useRef(false);
    const tabBusyRef = useRef(false);
    latestApi = useCanvasInteraction({
      state,
      containerRef,
      compositorRef,
      dirtyRef,
      tabOperationBusyRef: tabBusyRef,
      document: editor.document,
      viewport: editor.viewport,
      activeTool: editor.activeTool,
      activeEditTarget: editor.activeEditTarget,
      toolOptions: editor.toolOptions,
      foregroundColor: editor.foregroundColor,
      backgroundColor: editor.backgroundColor,
      showRulers: false,
      showGuides: false,
      snapToGuides: false,
      openImageInDocumentTab: async () => undefined,
      showToast: () => undefined,
      setCursor: () => undefined,
      beginInlineTextEdit: () => false,
      commitInlineTextEdit: () => ({ kind: 'settled', status: 'inactive' }),
      inlineTextEdit: null,
      showZoomReadout: () => undefined,
      setViewport: editor.setViewport,
      zoomAtPoint: editor.zoomAtPoint,
      addGuide: editor.addGuide,
      moveGuide: editor.moveGuide,
      deleteGuide: editor.deleteGuide,
      applySelection: editor.applySelection,
      previewDocument: editor.previewDocument,
      commitDocumentChange: editor.commitDocumentChange,
      executeManualDocumentGeometry: () => undefined,
      commitCompletedResourceCommand: editor.commitCompletedResourceCommand,
      setForegroundColor: editor.setForegroundColor,
      setBackgroundColor: editor.setBackgroundColor,
      recordPickedColor: editor.recordPickedColor,
      activeRasterLayer: resolveActiveRasterLayer,
    });
    return null;
  }

  const runMaskGesture = (
    activeTool: EditorState['activeTool'],
    from: { x: number; y: number },
    to: { x: number; y: number },
    pointerId: number,
    extraOptions: Partial<EditorState['toolOptions']>,
    fg: string,
  ) => {
    flushSync(() => {
      useEditorStore.setState({
        activeTool,
        foregroundColor: fg,
        backgroundColor: '#101010',
        toolOptions: {
          ...useEditorStore.getState().toolOptions,
          brushSize: 24,
          brushHardness: activeTool === 'pencil' ? 100 : 65,
          brushOpacity: 90,
          brushFlow: 75,
          brushSpacing: 15,
          brushSmoothing: 0,
          paintBlendMode: 'normal',
          symmetryMode: 'off',
          fillOpacity: 85,
          bucketThreshold: 55,
          bucketContiguous: true,
          bucketSampleMerged: false,
          ...extraOptions,
        },
      });
    });
    flushSync(() => { latestApi!.onPointerDown(makePointerEvent(stageEl, 'pointerdown', from.x, from.y, pointerId)); });
    if (activeTool !== 'bucket') {
      const steps = 6;
      for (let i = 1; i <= steps; i += 1) {
        const t = i / steps;
        flushSync(() => {
          latestApi!.onPointerMove(
            makePointerEvent(stageEl, 'pointermove', from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t, pointerId),
          );
        });
      }
    }
    flushSync(() => { latestApi!.endPointer(makePointerEvent(stageEl, 'pointerup', to.x, to.y, pointerId)); });
  };

  const invokeMaskTool = (tool: MaskMatrixToolId, slot: 'A' | 'B') => {
    const from = slot === 'A' ? { x: 234, y: 268 } : { x: 248, y: 244 };
    const to = slot === 'A' ? { x: 270, y: 236 } : { x: 288, y: 286 };
    const pointerId = slot === 'A' ? 31 : 42;
    switch (tool) {
      case 'brush':
        runMaskGesture('brush', from, to, pointerId, { brushSize: 26, brushHardness: 70 }, slot === 'A' ? '#f4f4f4' : '#121212');
        return;
      case 'brush-soft':
        runMaskGesture('brush', from, to, pointerId, { brushSize: 220, brushHardness: 0, brushOpacity: 80 }, slot === 'A' ? '#ffffff' : '#080808');
        return;
      case 'pencil':
        runMaskGesture('pencil', from, to, pointerId, { brushSize: 18, brushOpacity: 100, brushFlow: 100 }, slot === 'A' ? '#e8e8e8' : '#181818');
        return;
      case 'eraser':
        // Foreground is deliberately bright white so Eraser must ignore foreground luma and erase toward 0.
        runMaskGesture('eraser', from, to, pointerId, { brushSize: 22, brushOpacity: 95, brushFlow: 90 }, '#ffffff');
        return;
      case 'bucket-fill': {
        const pt = slot === 'A' ? { x: 250, y: 250 } : { x: 282, y: 282 };
        runMaskGesture('bucket', pt, pt, pointerId, { bucketThreshold: 60, fillOpacity: 80 }, slot === 'A' ? '#fafafa' : '#050505');
        return;
      }
      case 'gradient':
        runMaskGesture('gradient', from, to, pointerId, { fillOpacity: 75 }, slot === 'A' ? '#ffffff' : '#000000');
        return;
    }
  };

  const root = createRoot(host);
  flushSync(() => { root.render(createElement(Harness)); });

  const failures: MatrixPairFailure<MaskMatrixToolId>[] = [];
  let passed = 0;
  const untouchedLayerWords = backend.captureRawWords(layer.id);

  try {
    for (const toolA of toolIds) {
      for (const toolB of toolIds) {
        const pairLabel = `${toolA} → ${toolB}` as const;
        resetMask();
        const pairDoc = {
          ...createBlankDocument(width, height, `mask:${pairLabel}`),
          layers: [layer],
          activeLayerId: layer.id,
        };
        flushSync(() => {
          useEditorStore.getState().setDocument(pairDoc);
          useEditorStore.setState({
            resourceBridge: bridge,
            activeEditTarget: { layerId: layer.id, kind: 'mask' },
            viewport: { zoom: 1, panX: 0, panY: 0 },
          });
        });

        try {
          const m0 = captureMaskWords(layer.id);
          const undo0 = useEditorStore.getState().history.undoStack.length;

          invokeMaskTool(toolA, 'A');
          const undo1 = useEditorStore.getState().history.undoStack.length;
          if (undo1 !== undo0 + 1) {
            failures.push({ pair: pairLabel, stage: 'apply-A-history', detail: `expected undo depth ${undo0 + 1}, got ${undo1}` });
            continue;
          }
          const m1 = captureMaskWords(layer.id);
          if (rawWordsEqual(m0, m1)) {
            failures.push({ pair: pairLabel, stage: 'apply-A-mask', detail: 'mask tool A produced no mask change' });
            continue;
          }

          invokeMaskTool(toolB, 'B');
          const undo2 = useEditorStore.getState().history.undoStack.length;
          if (undo2 !== undo0 + 2) {
            failures.push({ pair: pairLabel, stage: 'apply-B-history', detail: `expected undo depth ${undo0 + 2}, got ${undo2}` });
            continue;
          }
          const m2 = captureMaskWords(layer.id);
          if (rawWordsEqual(m1, m2)) {
            failures.push({ pair: pairLabel, stage: 'apply-B-mask', detail: 'mask tool B produced no mask change' });
            continue;
          }

          const layerAfterStrokes = backend.captureRawWords(layer.id);
          if (!rawWordsEqual(untouchedLayerWords, layerAfterStrokes)) {
            failures.push({ pair: pairLabel, stage: 'layer-untouched', detail: describeFirstDiff(untouchedLayerWords, layerAfterStrokes, width, height) });
            continue;
          }

          useEditorStore.getState().undo();
          const afterUndoB = captureMaskWords(layer.id);
          if (!rawWordsEqual(m1, afterUndoB)) {
            failures.push({ pair: pairLabel, stage: 'undo-B-mask', detail: describeFirstDiff(m1, afterUndoB, width, height) });
            continue;
          }

          useEditorStore.getState().undo();
          const afterUndoA = captureMaskWords(layer.id);
          if (!rawWordsEqual(m0, afterUndoA)) {
            failures.push({ pair: pairLabel, stage: 'undo-A-mask', detail: describeFirstDiff(m0, afterUndoA, width, height) });
            continue;
          }

          useEditorStore.getState().redo();
          const afterRedoA = captureMaskWords(layer.id);
          if (!rawWordsEqual(m1, afterRedoA)) {
            failures.push({ pair: pairLabel, stage: 'redo-A-mask', detail: describeFirstDiff(m1, afterRedoA, width, height) });
            continue;
          }

          useEditorStore.getState().redo();
          const afterRedoB = captureMaskWords(layer.id);
          if (!rawWordsEqual(m2, afterRedoB)) {
            failures.push({ pair: pairLabel, stage: 'redo-B-mask', detail: describeFirstDiff(m2, afterRedoB, width, height) });
            continue;
          }

          passed += 1;
        } catch (error) {
          failures.push({
            pair: pairLabel,
            stage: 'thrown',
            detail: error instanceof Error ? error.message : String(error),
          });
        }
      }
    }
    return { total: toolIds.length * toolIds.length, passed, failures };
  } finally {
    root.unmount();
    useEditorStore.getState().setResourceBridge(null);
    host.remove();
  }
}
