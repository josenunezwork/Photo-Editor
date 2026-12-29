// @vitest-environment jsdom

import { act, cleanup, render, renderHook } from '@testing-library/react';
import { useRef, type PointerEvent } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type { Compositor, LayerResourceResidencyWitnessV1, ReadbackPixels } from '@/engine/Compositor';
import type { RawTextureTileSnapshot } from '@/engine/gl/rawTextureTileSnapshot';
import { brushKeyAdjustment, brushKeyPatch } from '@/lib/shell/keymap';
import { createBlankDocument, createDocument } from '@/model/Document';
import {
  activeLayerOf,
  createAdjustmentLayer,
  createGroupLayer,
  createRasterLayer,
  type Layer,
} from '@/model/Layer';
import { createSelectionFromMask, rasterizeRectangle, selectionValueAt } from '@/model/Selection';
import type { ToolId } from '@/model/toolRegistry';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { type LayerResourceBridge, registerPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { useHistoryBrushStore } from '@/state/historyBrushStore';
import { loadWandSelectionMath } from '@/tools/select/wandSelectionMathLoader';
import type { WandSelectWorkerHost, WandSelectWorkerOutcome } from '@/tools/select/wandSelectWorkerHost';
import { paintStrokeCopy } from '@/ui/layout/paintStrokeCopy';
import { emptyLayerCopy } from './emptyLayerStroke';
import { toolPressBlock } from './toolPressBlock';
import {
  useCanvasInteraction,
  useCanvasInteractionState,
  type CanvasInteractionPorts,
} from './useCanvasInteraction';
import { useStraightPaintGesture, type StraightPaintGesturePort } from './useStraightPaintGesture';

beforeAll(async () => {
  await loadWandSelectionMath();
});

function createElementTarget(width = 64, height = 64): HTMLDivElement {
  const target = globalThis.document.createElement('div');
  target.tabIndex = -1;
  target.getBoundingClientRect = () => new DOMRect(0, 0, width, height);
  target.getClientRects = () => [new DOMRect(0, 0, width, height)] as unknown as DOMRectList;
  target.setPointerCapture = vi.fn();
  target.releasePointerCapture = vi.fn();
  target.hasPointerCapture = vi.fn(() => true);
  globalThis.document.body.appendChild(target);
  return target;
}

function pointerEvent(
  type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
  x: number,
  y: number,
  options: {
    target?: HTMLElement;
    pointerId?: number;
    pointerType?: 'mouse' | 'pen' | 'touch';
    shiftKey?: boolean;
    altKey?: boolean;
    ctrlKey?: boolean;
    /** In-between points the browser folded into this event. */
    coalesced?: readonly (readonly [number, number])[];
    button?: number;
  } = {},
): PointerEvent<HTMLElement> {
  const target = options.target ?? createElementTarget();
  return {
    type,
    button: options.button ?? 0,
    buttons: type === 'pointerup' || type === 'pointercancel' ? 0 : 1,
    clientX: x,
    clientY: y,
    currentTarget: target,
    target,
    pointerId: options.pointerId ?? 1,
    pointerType: options.pointerType ?? 'mouse',
    pressure: 1,
    isPrimary: true,
    shiftKey: options.shiftKey ?? false,
    altKey: options.altKey ?? false,
    ctrlKey: options.ctrlKey ?? false,
    metaKey: false,
    preventDefault: vi.fn(),
    ...(options.coalesced ? { getCoalescedEvents: () => options.coalesced!.map(([clientX, clientY]) => ({ clientX, clientY, pressure: 1 })) } : {}),
  } as unknown as PointerEvent<HTMLElement>;
}

/**
 * In-memory RGBA8/mask backing store implementing the LayerResourceBridge and
 * Compositor readback seams so tests assert real pixel & History outcomes
 * without mocking the interaction logic under test.
 */
function createMemoryPaintEnvironment(width: number, height: number) {
  const layers = new Map<string, Uint8Array>();
  const masks = new Map<string, Uint8Array>();
  const backups = new Map<string, { kind: 'layer' | 'mask'; data: Uint8Array }>();
  const disposedBackups = new Set<string>();
  const liveSnapshots: Array<{ disposed: boolean }> = [];
  let gpuGen = 1;

  const ensureLayer = (id: string): Uint8Array => {
    let buf = layers.get(id);
    if (!buf) {
      buf = new Uint8Array(width * height * 4);
      layers.set(id, buf);
    }
    return buf;
  };

  const ensureMask = (id: string): Uint8Array => {
    let buf = masks.get(id);
    if (!buf) {
      buf = new Uint8Array(width * height * 4).fill(255);
      masks.set(id, buf);
    }
    return buf;
  };

  const compositeColor = (
    dst: Uint8Array,
    backup: Uint8Array,
    rect: { x: number; y: number; w: number; h: number },
    coverageAt: (col: number, row: number) => number,
    color: readonly [number, number, number, number],
    opacity: number,
    erase: boolean,
    kind: 'layer' | 'mask',
    preserveAlpha = false,
  ) => {
    const cr = Math.round(Math.min(1, Math.max(0, color[0])) * 255);
    const cg = Math.round(Math.min(1, Math.max(0, color[1])) * 255);
    const cb = Math.round(Math.min(1, Math.max(0, color[2])) * 255);
    for (let row = 0; row < rect.h; row += 1) {
      for (let col = 0; col < rect.w; col += 1) {
        const cov = Math.min(1, Math.max(0, coverageAt(col, row) * opacity));
        if (cov <= 0) continue;
        const idx = ((rect.y + row) * width + (rect.x + col)) * 4;
        if (preserveAlpha && (backup[idx + 3] ?? 0) === 0) continue;
        if (kind === 'mask') {
          const base = backup[idx] ?? 255;
          const next = Math.round(base + (cr - base) * cov);
          dst[idx] = next;
          dst[idx + 1] = next;
          dst[idx + 2] = next;
          dst[idx + 3] = 255;
        } else if (erase) {
          dst[idx] = backup[idx]!;
          dst[idx + 1] = backup[idx + 1]!;
          dst[idx + 2] = backup[idx + 2]!;
          dst[idx + 3] = Math.round((backup[idx + 3] ?? 0) * (1 - cov));
        } else {
          const da = (backup[idx + 3] ?? 0) / 255;
          const outA = cov + da * (1 - cov);
          if (outA <= 1e-6) {
            dst[idx] = 0;
            dst[idx + 1] = 0;
            dst[idx + 2] = 0;
            dst[idx + 3] = 0;
          } else {
            dst[idx] = Math.round((cr * cov + (backup[idx] ?? 0) * da * (1 - cov)) / outA);
            dst[idx + 1] = Math.round((cg * cov + (backup[idx + 1] ?? 0) * da * (1 - cov)) / outA);
            dst[idx + 2] = Math.round((cb * cov + (backup[idx + 2] ?? 0) * da * (1 - cov)) / outA);
            dst[idx + 3] = Math.round(outA * 255);
          }
        }
      }
    }
  };

  const captureTilesFromBuffer = (
    buf: Uint8Array,
    kind: 'layer' | 'mask',
    rects: readonly { x: number; y: number; width: number; height: number }[],
  ): RawTextureTileSnapshot[] =>
    rects.map((rect) => {
      const data = new Uint8Array(rect.width * rect.height * 4);
      for (let row = 0; row < rect.height; row += 1) {
        const srcOff = ((rect.y + row) * width + rect.x) * 4;
        data.set(buf.subarray(srcOff, srcOff + rect.width * 4), row * rect.width * 4);
      }
      return {
        version: 1 as const,
        role: kind === 'mask' ? 'resource-mask' as const : 'resource-color' as const,
        storage: 'rgba8' as const,
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        glY: height - (rect.y + rect.height),
        data,
      };
    });

  const bridge: LayerResourceBridge = {
    createLayer: vi.fn(),
    duplicateLayer: vi.fn(),
    disposeLayer: vi.fn(),
    disposeBackup: vi.fn((backupId: string) => {
      disposedBackups.add(backupId);
      backups.delete(backupId);
    }),
    flipLayer: vi.fn(),
    rotateLayer: vi.fn(),
    clearLayer: vi.fn(),
    createMask: vi.fn((layer: Layer, fill: number) => {
      const value = Math.round(Math.min(1, Math.max(0, fill)) * 255);
      const buf = ensureMask(layer.id);
      for (let i = 0; i < buf.length; i += 4) {
        buf[i] = value;
        buf[i + 1] = value;
        buf[i + 2] = value;
        buf[i + 3] = 255;
      }
    }),
    deleteMask: vi.fn(),
    copyLayer: vi.fn((layerId: string, backupId: string) => {
      backups.set(backupId, { kind: 'layer', data: ensureLayer(layerId).slice() });
    }),
    restoreLayer: vi.fn((backupId: string, layerId: string) => {
      const snap = backups.get(backupId);
      if (snap) {
        ensureLayer(layerId).set(snap.data);
        gpuGen += 1;
      }
    }),
    replaceLayer: vi.fn(),
    copyMask: vi.fn((layerId: string, backupId: string) => {
      backups.set(backupId, { kind: 'mask', data: ensureMask(layerId).slice() });
    }),
    restoreMask: vi.fn((backupId: string, layerId: string) => {
      const snap = backups.get(backupId);
      if (snap) {
        ensureMask(layerId).set(snap.data);
        gpuGen += 1;
      }
    }),
    replaceMask: vi.fn(),
    uploadMask: vi.fn(),
    applyMask: vi.fn(),
    applyCoverage: vi.fn((layerId, kind, _w, _h, coverage, color, opacity, erase, _blendMode, effect) => {
      const dst = kind === 'mask' ? ensureMask(layerId) : ensureLayer(layerId);
      const before = dst.slice();
      compositeColor(
        dst,
        before,
        { x: 0, y: 0, w: width, h: height },
        (col, row) => (coverage[(row * width + col) * 4] ?? 0) / 255,
        color,
        opacity,
        erase,
        kind,
        Boolean(effect),
      );
      gpuGen += 1;
    }),
    applyCoverageRegion: vi.fn((layerId, kind, backupId, _w, _h, rect, coverage, color, opacity, erase, _blendMode, effect) => {
      const dst = kind === 'mask' ? ensureMask(layerId) : ensureLayer(layerId);
      const backup = backups.get(backupId)?.data ?? dst.slice();
      compositeColor(
        dst,
        backup,
        rect,
        (col, row) => (coverage[(row * rect.w + col) * 4] ?? 0) / 255,
        color,
        opacity,
        erase,
        kind,
        Boolean(effect),
      );
      gpuGen += 1;
    }),
    applySelectionCoverage: vi.fn((layerId, kind, backupId, _w, _h, rect, coverageBytes, color, erase, opacity = 1) => {
      const dst = kind === 'mask' ? ensureMask(layerId) : ensureLayer(layerId);
      const backup = backups.get(backupId)?.data ?? dst.slice();
      compositeColor(
        dst,
        backup,
        rect,
        (col, row) => (coverageBytes ? (coverageBytes[row * rect.w + col] ?? 0) / 255 : 1),
        color,
        opacity,
        erase,
        kind,
      );
      gpuGen += 1;
      return true;
    }),
    applyImage: vi.fn((layerId, kind, _w, _h, pixels, opacity, replace = false) => {
      const dst = kind === 'mask' ? ensureMask(layerId) : ensureLayer(layerId);
      if (replace) {
        dst.set(pixels);
      } else {
        const before = dst.slice();
        for (let i = 0; i < width * height; i += 1) {
          const off = i * 4;
          const srcA = ((pixels[off + 3] ?? 0) / 255) * opacity;
          if (srcA <= 0) continue;
          if (kind === 'mask') {
            const luma = 0.2126 * pixels[off]! + 0.7152 * pixels[off + 1]! + 0.0722 * pixels[off + 2]!;
            const next = Math.round((before[off] ?? 255) + (luma - (before[off] ?? 255)) * srcA);
            dst[off] = next;
            dst[off + 1] = next;
            dst[off + 2] = next;
            dst[off + 3] = 255;
          } else {
            const da = (before[off + 3] ?? 0) / 255;
            const outA = srcA + da * (1 - srcA);
            dst[off] = outA > 1e-6 ? Math.round((pixels[off]! * srcA + before[off]! * da * (1 - srcA)) / outA) : 0;
            dst[off + 1] = outA > 1e-6 ? Math.round((pixels[off + 1]! * srcA + before[off + 1]! * da * (1 - srcA)) / outA) : 0;
            dst[off + 2] = outA > 1e-6 ? Math.round((pixels[off + 2]! * srcA + before[off + 2]! * da * (1 - srcA)) / outA) : 0;
            dst[off + 3] = Math.round(outA * 255);
          }
        }
      }
      gpuGen += 1;
    }),
    applyImageRegion: vi.fn((layerId, kind, sourceId, _w, _h, rect, pixels, opacity, replace = false) => {
      const dst = kind === 'mask' ? ensureMask(layerId) : ensureLayer(layerId);
      const source = sourceId === layerId ? dst.slice() : (backups.get(sourceId)?.data ?? dst.slice());
      for (let row = 0; row < rect.h; row += 1) {
        for (let col = 0; col < rect.w; col += 1) {
          const si = (row * rect.w + col) * 4;
          const di = ((rect.y + row) * width + (rect.x + col)) * 4;
          if (replace) {
            dst[di] = pixels[si]!;
            dst[di + 1] = pixels[si + 1]!;
            dst[di + 2] = pixels[si + 2]!;
            dst[di + 3] = pixels[si + 3]!;
          } else {
            const srcA = ((pixels[si + 3] ?? 0) / 255) * opacity;
            if (srcA <= 0) {
              dst[di] = source[di]!;
              dst[di + 1] = source[di + 1]!;
              dst[di + 2] = source[di + 2]!;
              dst[di + 3] = source[di + 3]!;
            } else {
              const da = (source[di + 3] ?? 0) / 255;
              const outA = srcA + da * (1 - srcA);
              dst[di] = outA > 1e-6 ? Math.round((pixels[si]! * srcA + source[di]! * da * (1 - srcA)) / outA) : 0;
              dst[di + 1] = outA > 1e-6 ? Math.round((pixels[si + 1]! * srcA + source[di + 1]! * da * (1 - srcA)) / outA) : 0;
              dst[di + 2] = outA > 1e-6 ? Math.round((pixels[si + 2]! * srcA + source[di + 2]! * da * (1 - srcA)) / outA) : 0;
              dst[di + 3] = Math.round(outA * 255);
            }
          }
        }
      }
      gpuGen += 1;
      return true;
    }),
    captureDrawableTiles: vi.fn((layerId, kind, sourceId, rects) => {
      const buf = sourceId === layerId
        ? (kind === 'mask' ? ensureMask(layerId) : ensureLayer(layerId))
        : backups.get(sourceId)?.data;
      if (!buf) return [];
      return captureTilesFromBuffer(buf, kind, rects);
    }),
    restoreDrawableTilesChecked: vi.fn((layerId, kind, desired) => {
      const dst = kind === 'mask' ? ensureMask(layerId) : ensureLayer(layerId);
      for (const tile of desired) {
        const bytes = tile.data as Uint8Array;
        for (let row = 0; row < tile.height; row += 1) {
          const dstOff = ((tile.y + row) * width + tile.x) * 4;
          dst.set(bytes.subarray(row * tile.width * 4, (row + 1) * tile.width * 4), dstOff);
        }
      }
      gpuGen += 1;
    }),
    applyDisplacementWarp: vi.fn(),
    resampleDrawable: vi.fn(),
    invalidateEffectCache: vi.fn(),
    invalidateEffectCaches: vi.fn(),
    readLayerPixelBounds: vi.fn((layer: Layer) => {
      if (layer.type !== 'raster') return null;
      const data = ensureLayer(layer.id);
      let minX = width, minY = height, maxX = -1, maxY = -1;
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          if ((data[(y * width + x) * 4 + 3] ?? 0) > 0) {
            if (x < minX) minX = x;
            if (y < minY) minY = y;
            if (x > maxX) maxX = x;
            if (y > maxY) maxY = y;
          }
        }
      }
      return maxX >= minX ? { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 } : null;
    }),
    captureHistogram: vi.fn(() => null),
    captureCompositeSample: vi.fn(() => null),
    getPerfStats: vi.fn(() => null),
    runBenchmark: vi.fn(() => null),
  };

  const readLayerPixelsSrgb = vi.fn((layer: Layer): ReadbackPixels | null => {
    if (layer.type !== 'raster') return null;
    return { width, height, data: ensureLayer(layer.id).slice() };
  });
  const readMaskPixelsSrgb = vi.fn((layer: Layer): ReadbackPixels | null => {
    if (!layer.hasMask) return null;
    return { width, height, data: ensureMask(layer.id).slice() };
  });
  const readLayerRegionPixelsSrgb = vi.fn((layer: Layer, rect: { x: number; y: number; w: number; h: number }): ReadbackPixels | null => {
    if (layer.type !== 'raster') return null;
    const src = ensureLayer(layer.id);
    const out = new Uint8Array(rect.w * rect.h * 4);
    for (let row = 0; row < rect.h; row += 1) {
      const off = ((rect.y + row) * width + rect.x) * 4;
      out.set(src.subarray(off, off + rect.w * 4), row * rect.w * 4);
    }
    return { width: rect.w, height: rect.h, data: out };
  });
  const readCompositePixelsSrgb = vi.fn((_doc: unknown): ReadbackPixels => {
    const active = activeLayerOf(useEditorStore.getState().document);
    return { width, height, data: (active ? ensureLayer(active.id) : new Uint8Array(width * height * 4)).slice() };
  });
  const readCompositeRegionPixelsSrgb = vi.fn((_doc: unknown, rect: { x: number; y: number; w: number; h: number }): ReadbackPixels => {
    const active = activeLayerOf(useEditorStore.getState().document);
    const src = active ? ensureLayer(active.id) : new Uint8Array(width * height * 4);
    const out = new Uint8Array(rect.w * rect.h * 4);
    for (let row = 0; row < rect.h; row += 1) {
      const off = ((rect.y + row) * width + rect.x) * 4;
      out.set(src.subarray(off, off + rect.w * 4), row * rect.w * 4);
    }
    return { width: rect.w, height: rect.h, data: out };
  });

  const compositor = {
    readLayerPixelsSrgb,
    readMaskPixelsSrgb,
    readLayerRegionPixelsSrgb,
    readCompositePixelsSrgb,
    readCompositeRegionPixelsSrgb,
    readLayerPixelsSrgbAsync: vi.fn(async (layer: Layer) => readLayerPixelsSrgb(layer)),
    readCompositePixelsSrgbAsync: vi.fn(async (doc: unknown) => readCompositePixelsSrgb(doc)),
    captureLayerResourceWitness: vi.fn(() => ({ gen: gpuGen }) as unknown as LayerResourceResidencyWitnessV1),
    layerResourceWitnessMatches: vi.fn((witness: LayerResourceResidencyWitnessV1) =>
      (witness as unknown as { gen: number }).gen === gpuGen),
    captureCompositeReadbackWitness: vi.fn(() => ({ gen: gpuGen }) as never),
    compositeReadbackWitnessMatches: vi.fn((witness: { gen: number }) => witness.gen === gpuGen),
    adoptCachedCompositeRevision: vi.fn(),
    createRasterStrokeSource: vi.fn((_doc: unknown, layer: Layer, _merged: boolean, backupId: string) => {
      const record = { disposed: false };
      liveSnapshots.push(record);
      return {
        width,
        height,
        readRegion: (rect: { x: number; y: number; w: number; h: number }): ReadbackPixels => {
          const src = backups.get(backupId)?.data ?? ensureLayer(layer.id);
          const out = new Uint8Array(rect.w * rect.h * 4);
          for (let row = 0; row < rect.h; row += 1) {
            const off = ((rect.y + row) * width + rect.x) * 4;
            out.set(src.subarray(off, off + rect.w * 4), row * rect.w * 4);
          }
          return { width: rect.w, height: rect.h, data: out };
        },
        dispose: () => { record.disposed = true; },
      };
    }),
    isContextLost: () => false,
  } as unknown as Compositor;

  return {
    bridge,
    compositor,
    layers,
    masks,
    backups,
    disposedBackups,
    liveSnapshots,
    ensureLayer,
    ensureMask,
    readLayerPixelsSrgb,
    readMaskPixelsSrgb,
    pixelOf: (kind: 'layer' | 'mask', layerId: string, x: number, y: number) => {
      const buf = kind === 'mask' ? ensureMask(layerId) : ensureLayer(layerId);
      const off = (y * width + x) * 4;
      return [buf[off]!, buf[off + 1]!, buf[off + 2]!, buf[off + 3]!] as const;
    },
    fillLayer: (layerId: string, rgba: readonly [number, number, number, number]) => {
      const buf = ensureLayer(layerId);
      for (let i = 0; i < width * height; i += 1) {
        const off = i * 4;
        buf[off] = rgba[0];
        buf[off + 1] = rgba[1];
        buf[off + 2] = rgba[2];
        buf[off + 3] = rgba[3];
      }
    },
    fillMaskRect: (layerId: string, rect: { x: number; y: number; w: number; h: number }, gray: number) => {
      const buf = ensureMask(layerId);
      for (let y = rect.y; y < rect.y + rect.h; y += 1) {
        for (let x = rect.x; x < rect.x + rect.w; x += 1) {
          const off = (y * width + x) * 4;
          buf[off] = gray;
          buf[off + 1] = gray;
          buf[off + 2] = gray;
          buf[off + 3] = 255;
        }
      }
    },
  };
}

interface HarnessOptions {
  compositor: Compositor | null;
  containerEl?: HTMLElement;
  showToast?: ReturnType<typeof vi.fn>;
  straight?: StraightPaintGesturePort;
  /** Use the real Shift-click gesture instead of a port. */
  realStraight?: boolean;
  resolveWandWorkerHost?: () => Promise<WandSelectWorkerHost | null>;
}

function usePaintHarness(options: HarnessOptions) {
  const state = useCanvasInteractionState();
  const editor = useEditorStore();
  const containerRef = useRef<HTMLElement | null>(options.containerEl ?? createElementTarget());
  const compositorRef = useRef<Compositor | null>(options.compositor);
  compositorRef.current = options.compositor;
  const realStraight = useStraightPaintGesture({
    enabled: options.realStraight === true, containerRef, spacePressedRef: state.spacePressedRef, tabOperationBusyRef: useRef(false),
  });
  const ports: CanvasInteractionPorts = {
    state,
    containerRef,
    compositorRef,
    dirtyRef: useRef(false),
    tabOperationBusyRef: useRef(false),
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
    showToast: (options.showToast ?? vi.fn()) as CanvasInteractionPorts['showToast'],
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
    straightPaintGesture: options.realStraight ? realStraight.gesture : options.straight,
    resolveWandWorkerHost: options.resolveWandWorkerHost,
  };
  return { interaction: useCanvasInteraction(ports), state, containerRef };
}

function defaultStraightPort(): StraightPaintGesturePort {
  return {
    prepare: vi.fn(() => null),
    move: vi.fn(),
    publishing: vi.fn(),
    settle: vi.fn(),
    retire: vi.fn(() => false),
    leave: vi.fn(),
    shift: vi.fn(),
  };
}

function resetStore(doc: ReturnType<typeof createDocument> | null, tool: ToolId = 'brush') {
  useEditorStore.getState().setDocument(null);
  if (doc) {
    useEditorStore.getState().setDocument(doc);
  }
  useEditorStore.setState({
    viewport: { zoom: 1, panX: 0, panY: 0 },
    activeTool: tool,
    activeEditTarget: null,
    quickMaskActive: false,
    cloneSource: null,
    foregroundColor: '#ff0000',
    backgroundColor: '#0000ff',
    hubOpen: false,
    toolOptions: {
      ...useEditorStore.getState().toolOptions,
      brushSize: 8,
      brushHardness: 100,
      brushOpacity: 100,
      brushFlow: 100,
      brushSpacing: 25,
      brushSmoothing: 0,
      brushTipId: null,
      eraserTipId: null,
      symmetryMode: 'off',
      fillOpacity: 100,
      bucketThreshold: 10,
      bucketContiguous: true,
      bucketSampleMerged: false,
      bucketAntialias: false,
      cloneAligned: false,
      cloneSampleMerged: false,
      cloneSourceArmed: false,
      healAutomatic: true,
      healHardness: 80,
      gradientShape: 'linear',
      gradientColorMode: 'fg-bg',
      gradientBlendSpace: 'linear',
      gradientReverse: false,
      gradientDither: false,
    },
  });
}

afterEach(() => {
  cleanup();
  useEditorStore.getState().setResourceBridge(null);
  useEditorStore.getState().setDocument(null);
  useEditorStore.setState({ quickMaskActive: false, activeEditTarget: null, cloneSource: null });
  globalThis.document.body.innerHTML = '';
});

describe('paint tools on masks, locked/hidden layers, selections, edges, and Undo per stroke', () => {
  it('paints and erases on a layer mask with exact Undo and Redo per stroke', () => {
    const env = createMemoryPaintEnvironment(64, 64);
    const layer = createRasterLayer({ id: 'photo', name: 'Photo', width: 64, height: 64, hasMask: true });
    const doc = createDocument({ name: 'Mask doc', width: 64, height: 64, layers: [layer], activeLayerId: layer.id });
    resetStore(doc, 'brush');
    useEditorStore.setState({
      resourceBridge: env.bridge,
      activeEditTarget: { layerId: layer.id, kind: 'mask' },
      foregroundColor: '#000000',
    });
    env.fillMaskRect(layer.id, { x: 0, y: 0, w: 64, h: 64 }, 255);

    const targetEl = createElementTarget();
    const { result, unmount } = renderHook(() => usePaintHarness({ compositor: env.compositor, containerEl: targetEl }));

    // Stroke 1: black brush on white mask
    act(() => {
      result.current.interaction.onPointerDown(pointerEvent('pointerdown', 16, 16, { target: targetEl, pointerId: 1 }));
      result.current.interaction.endPointer(pointerEvent('pointerup', 16, 16, { target: targetEl, pointerId: 1 }));
    });
    expect(env.pixelOf('mask', layer.id, 16, 16)[0]).toBe(0);
    expect(env.pixelOf('mask', layer.id, 48, 48)[0]).toBe(255);
    expect(useEditorStore.getState().history.undoStack.map((c) => c.label)).toEqual(['Brush stroke on mask']);

    // Stroke 2: eraser on mask paints 0 even when foreground is white
    act(() => {
      useEditorStore.setState({ activeTool: 'eraser', foregroundColor: '#ffffff' });
    });
    act(() => {
      result.current.interaction.onPointerDown(pointerEvent('pointerdown', 48, 48, { target: targetEl, pointerId: 2 }));
      result.current.interaction.endPointer(pointerEvent('pointerup', 48, 48, { target: targetEl, pointerId: 2 }));
    });
    expect(env.pixelOf('mask', layer.id, 48, 48)[0]).toBe(0);
    expect(useEditorStore.getState().history.undoStack.map((c) => c.label)).toEqual(['Brush stroke on mask', 'Erase stroke on mask']);

    // Undo step 2 restores (48, 48) only; Undo step 1 restores (16, 16); Redo walks back forward
    act(() => useEditorStore.getState().undo());
    expect(env.pixelOf('mask', layer.id, 48, 48)[0]).toBe(255);
    expect(env.pixelOf('mask', layer.id, 16, 16)[0]).toBe(0);

    act(() => useEditorStore.getState().undo());
    expect(env.pixelOf('mask', layer.id, 16, 16)[0]).toBe(255);

    act(() => useEditorStore.getState().redo());
    expect(env.pixelOf('mask', layer.id, 16, 16)[0]).toBe(0);
    expect(env.pixelOf('mask', layer.id, 48, 48)[0]).toBe(255);

    unmount();
  });

  it('refuses brush, pencil, eraser, clone, heal, bucket and gradient on locked and hidden layers (including hidden ancestor groups)', () => {
    const tools: readonly ToolId[] = ['brush', 'pencil', 'eraser', 'clone', 'heal', 'bucket', 'gradient'];

    for (const scenario of ['locked', 'hidden', 'hidden-group'] as const) {
      const env = createMemoryPaintEnvironment(64, 64);
      const group = createGroupLayer({
        id: 'grp',
        name: 'Group',
        width: 64,
        height: 64,
        visible: scenario !== 'hidden-group',
      });
      const layer = createRasterLayer({
        id: 'photo',
        name: 'Photo',
        width: 64,
        height: 64,
        locked: scenario === 'locked',
        visible: scenario !== 'hidden',
        parentId: scenario === 'hidden-group' ? group.id : null,
      });
      env.fillLayer(layer.id, [100, 110, 120, 255]);
      const before = env.ensureLayer(layer.id).slice();
      const doc = createDocument({
        name: `Doc-${scenario}`,
        width: 64,
        height: 64,
        layers: scenario === 'hidden-group' ? [group, layer] : [layer],
        activeLayerId: layer.id,
      });
      resetStore(doc, 'brush');
      useEditorStore.setState({
        resourceBridge: env.bridge,
        cloneSource: { documentId: doc.id, point: { x: 10, y: 10 } },
      });

      const targetEl = createElementTarget();
      const { result, unmount } = renderHook(() => usePaintHarness({ compositor: env.compositor, containerEl: targetEl }));

      for (const tool of tools) {
        act(() => useEditorStore.setState({ activeTool: tool }));
        act(() => {
          result.current.interaction.onPointerDown(pointerEvent('pointerdown', 24, 24, { target: targetEl, pointerId: 1 }));
          result.current.interaction.onPointerMove(pointerEvent('pointermove', 44, 24, { target: targetEl, pointerId: 1 }));
          result.current.interaction.endPointer(pointerEvent('pointerup', 44, 24, { target: targetEl, pointerId: 1 }));
        });
        expect(env.ensureLayer(layer.id), `${scenario}/${tool}`).toEqual(before);
        expect(useEditorStore.getState().history.undoStack, `${scenario}/${tool}`).toHaveLength(0);
      }

      unmount();
    }
  });

  it('clips brush, bucket and gradient to an active selection and pushes one Undo step per edit', () => {
    const env = createMemoryPaintEnvironment(64, 64);
    const layer = createRasterLayer({ id: 'photo', name: 'Photo', width: 64, height: 64 });
    env.fillLayer(layer.id, [20, 40, 60, 255]);
    const selection = rasterizeRectangle({ x: 8, y: 8, w: 16, h: 16 }, { width: 64, height: 64, antialias: false });
    const doc = {
      ...createDocument({ name: 'Selection doc', width: 64, height: 64, layers: [layer], activeLayerId: layer.id }),
      selection,
    };
    resetStore(doc, 'brush');
    useEditorStore.setState({ resourceBridge: env.bridge, foregroundColor: '#ff0000' });

    const targetEl = createElementTarget();
    const { result, unmount } = renderHook(() => usePaintHarness({ compositor: env.compositor, containerEl: targetEl }));

    // 1) Brush stroke completely outside selection -> no pixels changed, no History entry
    act(() => {
      result.current.interaction.onPointerDown(pointerEvent('pointerdown', 50, 50, { target: targetEl, pointerId: 1 }));
      result.current.interaction.endPointer(pointerEvent('pointerup', 50, 50, { target: targetEl, pointerId: 1 }));
    });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

    // 2) Brush stroke straddling selection boundary (x=22..30) -> only x<24 changes
    act(() => {
      result.current.interaction.onPointerDown(pointerEvent('pointerdown', 22, 16, { target: targetEl, pointerId: 2 }));
      result.current.interaction.onPointerMove(pointerEvent('pointermove', 30, 16, { target: targetEl, pointerId: 2 }));
      result.current.interaction.endPointer(pointerEvent('pointerup', 30, 16, { target: targetEl, pointerId: 2 }));
    });
    expect(env.pixelOf('layer', layer.id, 22, 16)[0]).toBe(255);
    expect(env.pixelOf('layer', layer.id, 28, 16)).toEqual([20, 40, 60, 255]);
    expect(useEditorStore.getState().history.undoStack.map((c) => c.label)).toEqual(['Brush stroke']);

    // 3) Bucket fill inside selection -> leaves outside selection untouched
    act(() => useEditorStore.setState({ activeTool: 'bucket', foregroundColor: '#00ff00' }));
    act(() => {
      result.current.interaction.onPointerDown(pointerEvent('pointerdown', 12, 12, { target: targetEl, pointerId: 3 }));
    });
    expect(env.pixelOf('layer', layer.id, 12, 12)[1]).toBe(255);
    expect(env.pixelOf('layer', layer.id, 4, 4)).toEqual([20, 40, 60, 255]);
    expect(useEditorStore.getState().history.undoStack.map((c) => c.label)).toEqual(['Brush stroke', 'Bucket fill']);

    // 4) Gradient dragged across document edge -> clipped to selection, 1 History step
    act(() => useEditorStore.setState({ activeTool: 'gradient', foregroundColor: '#ffffff', backgroundColor: '#000000' }));
    act(() => {
      result.current.interaction.onPointerDown(pointerEvent('pointerdown', 0, 16, { target: targetEl, pointerId: 4 }));
    });
    act(() => {
      result.current.interaction.onPointerMove(pointerEvent('pointermove', 80, 16, { target: targetEl, pointerId: 4 }));
    });
    act(() => {
      result.current.interaction.endPointer(pointerEvent('pointerup', 80, 16, { target: targetEl, pointerId: 4 }));
    });
    expect(env.pixelOf('layer', layer.id, 4, 4)).toEqual([20, 40, 60, 255]);
    expect(useEditorStore.getState().history.undoStack.map((c) => c.label)).toEqual([
      'Brush stroke',
      'Bucket fill',
      'Linear gradient',
    ]);

    // Undo all 3 one by one back to original pixels
    act(() => useEditorStore.getState().undo());
    act(() => useEditorStore.getState().undo());
    act(() => useEditorStore.getState().undo());
    expect(env.pixelOf('layer', layer.id, 22, 16)).toEqual([20, 40, 60, 255]);
    expect(env.pixelOf('layer', layer.id, 12, 12)).toEqual([20, 40, 60, 255]);

    unmount();
  });

  it('keeps Clone Stamp aligned offsets across strokes, supports Undo per stroke, and rolls back on pointercancel', () => {
    const env = createMemoryPaintEnvironment(64, 64);
    const layer = createRasterLayer({ id: 'photo', name: 'Photo', width: 64, height: 64 });
    env.fillLayer(layer.id, [10, 10, 10, 255]);
    // Paint two distinct colour patches at (10, 10) and (20, 10)
    for (let y = 6; y < 14; y += 1) {
      for (let x = 6; x < 14; x += 1) {
        const off = (y * 64 + x) * 4;
        env.ensureLayer(layer.id).set([250, 0, 0, 255], off);
      }
      for (let x = 16; x < 24; x += 1) {
        const off = (y * 64 + x) * 4;
        env.ensureLayer(layer.id).set([0, 250, 0, 255], off);
      }
    }
    const doc = createDocument({ name: 'Clone doc', width: 64, height: 64, layers: [layer], activeLayerId: layer.id });
    resetStore(doc, 'clone');
    useEditorStore.setState({
      resourceBridge: env.bridge,
      toolOptions: { ...useEditorStore.getState().toolOptions, brushSize: 4, cloneAligned: true },
    });

    const targetEl = createElementTarget();
    const { result, unmount } = renderHook(() => usePaintHarness({ compositor: env.compositor, containerEl: targetEl }));

    // Alt-click sets source at (10, 10) (red patch)
    act(() => {
      result.current.interaction.onPointerDown(pointerEvent('pointerdown', 10, 10, { target: targetEl, altKey: true, pointerId: 1 }));
    });

    // Stroke 1 at (30, 30) copies red patch and captures aligned offset (-20, -20)
    act(() => {
      result.current.interaction.onPointerDown(pointerEvent('pointerdown', 30, 30, { target: targetEl, pointerId: 2 }));
      result.current.interaction.endPointer(pointerEvent('pointerup', 30, 30, { target: targetEl, pointerId: 2 }));
    });
    expect(env.pixelOf('layer', layer.id, 30, 30)[0]).toBe(250);

    // Stroke 2 at (40, 30) with aligned=true keeps offset (-20, -20), sampling (20, 10) (green patch)
    act(() => {
      result.current.interaction.onPointerDown(pointerEvent('pointerdown', 40, 30, { target: targetEl, pointerId: 3 }));
      result.current.interaction.endPointer(pointerEvent('pointerup', 40, 30, { target: targetEl, pointerId: 3 }));
    });
    expect(env.pixelOf('layer', layer.id, 40, 30)[1]).toBe(250);
    expect(useEditorStore.getState().history.undoStack.map((c) => c.label)).toEqual(['Clone stroke', 'Clone stroke']);

    // Stroke 3 cancelled mid-drag rolls back pixels and disposes backup/snapshot
    act(() => {
      result.current.interaction.onPointerDown(pointerEvent('pointerdown', 50, 50, { target: targetEl, pointerId: 4 }));
      result.current.interaction.endPointer(pointerEvent('pointercancel', 50, 50, { target: targetEl, pointerId: 4 }));
    });
    expect(env.pixelOf('layer', layer.id, 50, 50)).toEqual([10, 10, 10, 255]);
    expect(env.liveSnapshots.every((snap) => snap.disposed)).toBe(true);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(2);

    // Undo removes stroke 2 only, leaving stroke 1
    act(() => useEditorStore.getState().undo());
    expect(env.pixelOf('layer', layer.id, 40, 30)).toEqual([10, 10, 10, 255]);
    expect(env.pixelOf('layer', layer.id, 30, 30)[0]).toBe(250);

    unmount();
  });

  it('heals at the document edge and inside it, one History step a stroke, and Undo restores every pixel', () => {
    const env = createMemoryPaintEnvironment(96, 96);
    const layer = createRasterLayer({ id: 'photo', name: 'Photo', width: 96, height: 96 });
    env.fillLayer(layer.id, [140, 140, 140, 255]);
    // One blemish cut by the corner, one at (48, 48)
    for (let y = 0; y <= 2; y += 1) for (let x = 0; x <= 2; x += 1) env.ensureLayer(layer.id).set([20, 20, 20, 255], (y * 96 + x) * 4);
    for (let y = 46; y <= 50; y += 1) {
      for (let x = 46; x <= 50; x += 1) {
        env.ensureLayer(layer.id).set([20, 20, 20, 255], (y * 96 + x) * 4);
      }
    }
    const doc = createDocument({ name: 'Heal doc', width: 96, height: 96, layers: [layer], activeLayerId: layer.id });
    resetStore(doc, 'heal');
    useEditorStore.setState({
      resourceBridge: env.bridge,
      toolOptions: { ...useEditorStore.getState().toolOptions, brushSize: 12, healAutomatic: true },
    });

    const targetEl = createElementTarget(96, 96);
    const showToast = vi.fn();
    const { result, unmount } = renderHook(() => usePaintHarness({ compositor: env.compositor, containerEl: targetEl, showToast }));

    const beforeEdge = env.ensureLayer(layer.id).slice();
    act(() => {
      result.current.interaction.onPointerDown(pointerEvent('pointerdown', 1, 1, { target: targetEl, pointerId: 1 }));
      result.current.interaction.endPointer(pointerEvent('pointerup', 1, 1, { target: targetEl, pointerId: 1 }));
    });
    expect(env.pixelOf('layer', layer.id, 0, 0)[0]).toBeGreaterThan(100);
    expect(showToast).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history.undoStack.map((c) => c.label)).toEqual(['Healing brush']);
    act(() => useEditorStore.getState().undo());
    expect(env.ensureLayer(layer.id)).toEqual(beforeEdge);

    // Valid heal at the blemish (48, 48): repairs blemish and Undo restores exact pre-heal pixels
    act(() => {
      result.current.interaction.onPointerDown(pointerEvent('pointerdown', 48, 48, { target: targetEl, pointerId: 2 }));
      result.current.interaction.endPointer(pointerEvent('pointerup', 48, 48, { target: targetEl, pointerId: 2 }));
    });
    expect(env.pixelOf('layer', layer.id, 48, 48)[0]).toBeGreaterThan(100);
    expect(useEditorStore.getState().history.undoStack.map((c) => c.label)).toEqual(['Healing brush']);

    act(() => useEditorStore.getState().undo());
    expect(env.pixelOf('layer', layer.id, 48, 48)).toEqual([20, 20, 20, 255]);

    unmount();
  });

  it('paints a Gradient live, puts the photo back on Escape, and keeps the line after the release', () => {
    const env = createMemoryPaintEnvironment(64, 64);
    const layer = createRasterLayer({ id: 'photo', name: 'Photo', width: 64, height: 64 });
    env.fillLayer(layer.id, [20, 40, 60, 255]);
    // Stands in for the shader: the ramp's own math is covered elsewhere.
    const bridge = {
      ...env.bridge,
      applyGradient: vi.fn((layerId: string) => { env.fillLayer(layerId, [200, 0, 0, 255]); return true; }),
    };
    const doc = createDocument({ name: 'Live gradient', width: 64, height: 64, layers: [layer], activeLayerId: layer.id });
    resetStore(doc, 'gradient');
    useEditorStore.setState({ resourceBridge: bridge });
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((run) => frames.push(run));
    const frame = () => act(() => { for (const run of frames.splice(0)) run(0); });
    const targetEl = createElementTarget();
    const { result, unmount } = renderHook(() => usePaintHarness({ compositor: env.compositor, containerEl: targetEl }));
    const { history } = useEditorStore.getState();
    const drag = (pointerId: number) => {
      act(() => { result.current.interaction.onPointerDown(pointerEvent('pointerdown', 8, 28, { target: targetEl, pointerId })); });
      act(() => { result.current.interaction.onPointerMove(pointerEvent('pointermove', 50, 28, { target: targetEl, pointerId })); });
      frame();
    };

    drag(1);
    expect(env.pixelOf('layer', layer.id, 30, 30)).toEqual([200, 0, 0, 255]);
    expect(result.current.interaction.gradientLine).toBeNull();
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(env.pixelOf('layer', layer.id, 30, 30)).toEqual([20, 40, 60, 255]);
    expect(useEditorStore.getState().history).toBe(history);

    drag(2);
    act(() => { result.current.interaction.endPointer(pointerEvent('pointerup', 50, 28, { target: targetEl, pointerId: 2 })); });
    expect(result.current.interaction.gradientLine).toEqual({ start: { x: 8, y: 28 }, end: { x: 50, y: 28 } });
    const committed = useEditorStore.getState().history;
    expect(committed.undoStack.map((command) => command.label)).toEqual(['Linear gradient']);

    // Escape now only puts the handles away.
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(result.current.interaction.gradientLine).toBeNull();
    expect(useEditorStore.getState().history).toBe(committed);
    act(() => useEditorStore.getState().undo());
    expect(env.pixelOf('layer', layer.id, 30, 30)).toEqual([20, 40, 60, 255]);
    unmount();
  });

  it('snaps a Shift-dragged Gradient to the horizontal, in the live line and the committed fill', () => {
    const env = createMemoryPaintEnvironment(64, 64);
    const layer = createRasterLayer({ id: 'photo', name: 'Photo', width: 64, height: 64 });
    env.fillLayer(layer.id, [20, 40, 60, 255]);
    const doc = createDocument({ name: 'Gradient snap', width: 64, height: 64, layers: [layer], activeLayerId: layer.id });
    resetStore(doc, 'gradient');
    useEditorStore.setState({ resourceBridge: env.bridge, foregroundColor: '#ffffff', backgroundColor: '#000000' });
    const targetEl = createElementTarget();
    const { result, unmount } = renderHook(() => usePaintHarness({ compositor: env.compositor, containerEl: targetEl }));

    // Nearly horizontal: 8 px of drift over 48 px.
    act(() => {
      result.current.interaction.onPointerDown(pointerEvent('pointerdown', 8, 28, { target: targetEl, pointerId: 5, shiftKey: true }));
    });
    act(() => {
      result.current.interaction.onPointerMove(pointerEvent('pointermove', 56, 36, { target: targetEl, pointerId: 5, shiftKey: true }));
    });
    const live = result.current.state.interactionRef.current;
    expect(live?.type === 'gradient' ? live.current.y : null).toBe(28);
    act(() => {
      result.current.interaction.endPointer(pointerEvent('pointerup', 56, 36, { target: targetEl, pointerId: 5, shiftKey: true }));
    });
    expect(useEditorStore.getState().history.undoStack.map((c) => c.label)).toEqual(['Linear gradient']);
    // A horizontal ramp is the same down every column.
    for (const x of [4, 20, 32, 44, 60]) {
      expect(env.pixelOf('layer', layer.id, x, 2), String(x)).toEqual(env.pixelOf('layer', layer.id, x, 61));
    }
    expect(env.pixelOf('layer', layer.id, 4, 30)).not.toEqual(env.pixelOf('layer', layer.id, 60, 30));
    unmount();
  });
});

describe('real defects exposed by behaviour tests', () => {
  // DEFECT 1a: src/ui/canvas/hooks/useCanvasInteraction.ts:3075-3078 (`finishPaint`).
  // When the active layer is locked (or active layer / edit target switches) while a
  // Brush/Pencil/Eraser stroke is still in progress, releasing the pointer hits the early
  // return without restoring the backup, disposing the backup, or clearing `strokeRef.current`.
  // The partial stroke stays written on the layer with no Undo entry, the GPU backup leaks,
  // and `strokeRef.current !== null` permanently blocks every subsequent mouse Brush stroke
  // (at line 6644) even after unlocking the layer.
  it('rolls back, disposes backup, and unblocks future strokes when a layer is locked mid-Brush-stroke', () => {
    const env = createMemoryPaintEnvironment(64, 64);
    const layer = createRasterLayer({ id: 'photo', name: 'Photo', width: 64, height: 64 });
    env.fillLayer(layer.id, [0, 0, 0, 0]);
    const doc = createDocument({ name: 'Mid-lock brush', width: 64, height: 64, layers: [layer], activeLayerId: layer.id });
    resetStore(doc, 'brush');
    useEditorStore.setState({ resourceBridge: env.bridge, foregroundColor: '#ff0000' });

    const targetEl = createElementTarget();
    const straight = defaultStraightPort();
    const { result, unmount } = renderHook(() => usePaintHarness({ compositor: env.compositor, containerEl: targetEl, straight }));

    // Start painting: writes red pixels to the layer and allocates a backup.
    act(() => {
      result.current.interaction.onPointerDown(pointerEvent('pointerdown', 20, 20, { target: targetEl, pointerId: 1 }));
    });
    expect(env.pixelOf('layer', layer.id, 20, 20)[0]).toBe(255);
    expect(env.backups.size).toBe(1);

    // Lock the layer while the pointer is still down, then release the pointer.
    act(() => useEditorStore.getState().setLayerLocked(layer.id, true));
    act(() => {
      result.current.interaction.endPointer(pointerEvent('pointerup', 20, 20, { target: targetEl, pointerId: 1 }));
    });

    // Expected: partial un-undoable stroke is rolled back, backup disposed, and strokeRef cleared.
    expect(env.pixelOf('layer', layer.id, 20, 20)).toEqual([0, 0, 0, 0]);
    expect(env.backups.size).toBe(0);
    expect(result.current.state.strokeRef.current).toBeNull();

    // Expected: unlocking the layer allows painting again immediately.
    act(() => useEditorStore.getState().setLayerLocked(layer.id, false));
    act(() => {
      result.current.interaction.onPointerDown(pointerEvent('pointerdown', 40, 40, { target: targetEl, pointerId: 2 }));
      result.current.interaction.endPointer(pointerEvent('pointerup', 40, 40, { target: targetEl, pointerId: 2 }));
    });
    expect(env.pixelOf('layer', layer.id, 40, 40)[0]).toBe(255);
    expect(useEditorStore.getState().history.undoStack.map((c) => c.label)).toEqual(['Lock layer', 'Unlock layer', 'Brush stroke']);

    unmount();
  });

  // DEFECT 1b: src/ui/canvas/hooks/useCanvasInteraction.ts:1322-1326 (`createLayerSessionMachine.finish`).
  // Same lifecycle leak for Clone Stamp: locking the layer (or switching to its mask) while a
  // Clone stroke is down leaves `cloneRef.current` non-null forever, leaves cloned pixels
  // stranded on the layer with no History entry, leaks backup and sourceSnapshot, and causes
  // `onPointerDown` (line 6421) to block future strokes from any other pointerId.
  it('rolls back, disposes backup/snapshot, and clears cloneRef when a layer is locked mid-Clone-stroke', () => {
    const env = createMemoryPaintEnvironment(64, 64);
    const layer = createRasterLayer({ id: 'photo', name: 'Photo', width: 64, height: 64 });
    env.fillLayer(layer.id, [0, 0, 0, 255]);
    for (let y = 6; y < 14; y += 1) {
      for (let x = 6; x < 14; x += 1) {
        env.ensureLayer(layer.id).set([255, 0, 0, 255], (y * 64 + x) * 4);
      }
    }
    const doc = createDocument({ name: 'Mid-lock clone', width: 64, height: 64, layers: [layer], activeLayerId: layer.id });
    resetStore(doc, 'clone');
    useEditorStore.setState({
      resourceBridge: env.bridge,
      cloneSource: { documentId: doc.id, point: { x: 10, y: 10 } },
    });

    const targetEl = createElementTarget();
    const { result, unmount } = renderHook(() => usePaintHarness({ compositor: env.compositor, containerEl: targetEl }));

    act(() => {
      result.current.interaction.onPointerDown(pointerEvent('pointerdown', 36, 36, { target: targetEl, pointerId: 10 }));
    });
    expect(env.pixelOf('layer', layer.id, 36, 36)[0]).toBe(255);

    act(() => useEditorStore.getState().setLayerLocked(layer.id, true));
    act(() => {
      result.current.interaction.endPointer(pointerEvent('pointerup', 36, 36, { target: targetEl, pointerId: 10 }));
    });

    expect(env.pixelOf('layer', layer.id, 36, 36)).toEqual([0, 0, 0, 255]);
    expect(env.backups.size).toBe(0);
    expect(env.liveSnapshots.every((snap) => snap.disposed)).toBe(true);
    expect(result.current.state.cloneRef.current).toBeNull();

    unmount();
  });

  // DEFECT 3a: src/ui/canvas/hooks/useCanvasInteraction.ts:4148-4154 & 4168-4176 (`startBucketFill`).
  // When targeting a raster layer's mask (`activeEditTarget.kind === 'mask'`,
  // `bucketSampleMerged: false`), `startBucketFill` calls `sourceCache.readLayerSync`
  // (reading the layer's RGB photo pixels) instead of `compositor.readMaskPixelsSrgb`.
  // Clicking inside a black square on a white mask over a uniform photo therefore floods the
  // ENTIRE mask instead of staying inside the black square.
  it('floods a raster layer mask using the mask pixels instead of the underlying layer RGB pixels', () => {
    const env = createMemoryPaintEnvironment(64, 64);
    const layer = createRasterLayer({ id: 'photo', name: 'Photo', width: 64, height: 64, hasMask: true });
    // Layer RGB is completely uniform solid blue; mask is white with a 20x20 black hole at (10..30, 10..30).
    env.fillLayer(layer.id, [0, 0, 255, 255]);
    env.fillMaskRect(layer.id, { x: 0, y: 0, w: 64, h: 64 }, 255);
    env.fillMaskRect(layer.id, { x: 10, y: 10, w: 20, h: 20 }, 0);

    const doc = createDocument({ name: 'Mask bucket', width: 64, height: 64, layers: [layer], activeLayerId: layer.id });
    resetStore(doc, 'bucket');
    useEditorStore.setState({
      resourceBridge: env.bridge,
      activeEditTarget: { layerId: layer.id, kind: 'mask' },
      foregroundColor: '#808080',
    });

    const targetEl = createElementTarget();
    const { result, unmount } = renderHook(() => usePaintHarness({ compositor: env.compositor, containerEl: targetEl }));

    // Click inside the black 20x20 mask hole at (20, 20) with mid-gray foreground.
    act(() => {
      result.current.interaction.onPointerDown(pointerEvent('pointerdown', 20, 20, { target: targetEl, pointerId: 1 }));
    });

    // Expected: only the black hole becomes mid-gray (~128); the surrounding white mask at (50, 50) stays 255.
    expect(env.pixelOf('mask', layer.id, 20, 20)[0]).toBeGreaterThan(100);
    expect(env.pixelOf('mask', layer.id, 20, 20)[0]).toBeLessThan(150);
    expect(env.pixelOf('mask', layer.id, 50, 50)[0]).toBe(255);

    unmount();
  });

  // DEFECT 3b: src/ui/canvas/hooks/useCanvasInteraction.ts:4150 + src/tools/select/selectionSourceCache.ts:141.
  // When targeting an adjustment layer's mask (`layer.type === 'adjustment'`, `hasMask: true`),
  // `useDrawableTarget` and `toolPressBlock` both admit Bucket Fill, yet `startBucketFill`
  // calls `sourceCache.readLayerSync` which immediately returns `null` for `layer.type !== 'raster'`.
  // Result: Bucket Fill on an adjustment or group layer's mask silently does nothing.
  it('fills an adjustment layer mask with Bucket Fill instead of silently dropping the click', () => {
    const env = createMemoryPaintEnvironment(64, 64);
    const adj: Layer = {
      ...createAdjustmentLayer({ id: 'adj-1', name: 'Curves', width: 64, height: 64, effects: [] }),
      hasMask: true,
    };
    env.fillMaskRect(adj.id, { x: 0, y: 0, w: 64, h: 64 }, 255);
    const doc = createDocument({ name: 'Adj mask bucket', width: 64, height: 64, layers: [adj], activeLayerId: adj.id });
    resetStore(doc, 'bucket');
    useEditorStore.setState({
      resourceBridge: env.bridge,
      activeEditTarget: { layerId: adj.id, kind: 'mask' },
      foregroundColor: '#000000',
    });

    const targetEl = createElementTarget();
    const { result, unmount } = renderHook(() => usePaintHarness({ compositor: env.compositor, containerEl: targetEl }));

    act(() => {
      result.current.interaction.onPointerDown(pointerEvent('pointerdown', 20, 20, { target: targetEl, pointerId: 1 }));
    });

    expect(env.pixelOf('mask', adj.id, 20, 20)[0]).toBe(0);
    expect(useEditorStore.getState().history.undoStack.map((c) => c.label)).toEqual(['Bucket fill on mask']);

    unmount();
  });

  it('reads mask pixels asynchronously for >1 MP Bucket Fill on a mask instead of reading layer RGB', async () => {
    const width = 1004;
    const height = 1000;
    const layer = createRasterLayer({ id: 'large-mask', name: 'Large', width, height, hasMask: true });
    const doc = createDocument({ name: 'Large mask bucket', width, height, layers: [layer], activeLayerId: layer.id });
    resetStore(doc, 'bucket');

    const maskPixels = { width, height, data: new Uint8Array(width * height * 4).fill(255) };
    const readLayerPixelsSrgb = vi.fn(() => ({ width, height, data: new Uint8Array(width * height * 4) }));
    const readLayerPixelsSrgbAsync = vi.fn(async () => ({ width, height, data: new Uint8Array(width * height * 4) }));
    const readMaskPixelsSrgb = vi.fn(() => maskPixels);
    const readMaskPixelsSrgbAsync = vi.fn(async () => maskPixels);
    const witness = { gen: 1 } as unknown as LayerResourceResidencyWitnessV1;
    const compositor = {
      readLayerPixelsSrgb,
      readLayerPixelsSrgbAsync,
      readMaskPixelsSrgb,
      readMaskPixelsSrgbAsync,
      readCompositePixelsSrgb: vi.fn(() => ({ width, height, data: new Uint8Array(width * height * 4) })),
      captureLayerResourceWitness: vi.fn(() => witness),
      layerResourceWitnessMatches: vi.fn((candidate: LayerResourceResidencyWitnessV1) => candidate === witness),
    } as unknown as Compositor;

    const tinyRegion = rasterizeRectangle({ x: 8, y: 8, w: 8, h: 8 }, { width, height, antialias: false });
    const workerRun = vi.fn(async (): Promise<WandSelectWorkerOutcome> => ({
      kind: 'ok',
      selection: tinyRegion,
      timings: { fillMs: 0, transformMs: 0, featherMs: 0, summaryMs: 0, totalMs: 0 },
      uploadedSourceBytes: 0,
    }));
    const workerHost = {
      nextIdentity: () => ({ requestId: 1, generation: 0, documentId: doc.id, revision: doc.revision }),
      run: workerRun,
    } as unknown as WandSelectWorkerHost;

    const applyCoverage = vi.fn();
    const applySelectionCoverage = vi.fn((..._args: unknown[]) => true);
    const bridge: LayerResourceBridge = {
      createLayer: vi.fn(), duplicateLayer: vi.fn(), disposeLayer: vi.fn(), disposeBackup: vi.fn(),
      flipLayer: vi.fn(), rotateLayer: vi.fn(), clearLayer: vi.fn(), createMask: vi.fn(), deleteMask: vi.fn(),
      copyLayer: vi.fn(), restoreLayer: vi.fn(), replaceLayer: vi.fn(), copyMask: vi.fn(), restoreMask: vi.fn(),
      replaceMask: vi.fn(), uploadMask: vi.fn(), applyMask: vi.fn(),
      applyCoverage, applyCoverageRegion: vi.fn(), applySelectionCoverage,
      applyImage: vi.fn(), applyDisplacementWarp: vi.fn(), resampleDrawable: vi.fn(),
      invalidateEffectCache: vi.fn(), invalidateEffectCaches: vi.fn(), captureHistogram: vi.fn(() => null),
      captureCompositeSample: vi.fn(() => null), getPerfStats: vi.fn(() => null), runBenchmark: vi.fn(() => null),
    };

    useEditorStore.setState({
      resourceBridge: bridge,
      activeEditTarget: { layerId: layer.id, kind: 'mask' },
      foregroundColor: '#000000',
    });
    const targetEl = createElementTarget(width, height);
    const { result, unmount } = renderHook(() => usePaintHarness({
      compositor,
      containerEl: targetEl,
      resolveWandWorkerHost: async () => workerHost,
    }));

    await act(async () => {
      result.current.interaction.onPointerDown(pointerEvent('pointerdown', 10, 10, { target: targetEl, pointerId: 1 }));
      for (let i = 0; i < 8; i += 1) await Promise.resolve();
    });

    expect(readMaskPixelsSrgbAsync).toHaveBeenCalledTimes(1);
    expect(readLayerPixelsSrgb).not.toHaveBeenCalled();
    expect(readLayerPixelsSrgbAsync).not.toHaveBeenCalled();
    expect(workerRun).toHaveBeenCalledTimes(1);
    // Only the filled square goes to the mask, never a whole-mask upload.
    expect(applySelectionCoverage).toHaveBeenCalledTimes(1);
    expect(applySelectionCoverage.mock.calls[0]!.slice(0, 2)).toEqual(['large-mask', 'mask']);
    expect(applySelectionCoverage.mock.calls[0]![5]).toEqual({ x: 8, y: 8, w: 8, h: 8 });
    expect(applyCoverage).not.toHaveBeenCalled();

    unmount();
  });

  // DEFECT 4: src/model/toolRegistry.ts:70,218 & src/ui/canvas/hooks/toolPressBlock.ts:52,86 vs
  // src/ui/canvas/hooks/useCanvasInteraction.ts:1569 (`cloneSessionMachine.prepareBegin`).
  // `toolRegistry` omits `layer-pixels-only` from `clone`, so `toolPressBlock` reports `null`
  // (allowed, no refusal cursor/hint) on a layer mask, yet `cloneSessionMachine` hard-refuses
  // `target.kind !== 'layer'` and silently drops every Clone stroke on a mask.
  it('agrees between toolPressBlock and canvas press when Clone Stamp is used on a layer mask', () => {
    const env = createMemoryPaintEnvironment(64, 64);
    const layer = createRasterLayer({ id: 'photo', name: 'Photo', width: 64, height: 64, hasMask: true });
    env.fillMaskRect(layer.id, { x: 0, y: 0, w: 64, h: 64 }, 255);
    env.fillMaskRect(layer.id, { x: 4, y: 4, w: 12, h: 12 }, 0);
    const doc = createDocument({ name: 'Clone mask', width: 64, height: 64, layers: [layer], activeLayerId: layer.id });
    const maskTarget = { layerId: layer.id, kind: 'mask' as const };
    resetStore(doc, 'clone');
    useEditorStore.setState({
      resourceBridge: env.bridge,
      activeEditTarget: maskTarget,
      cloneSource: { documentId: doc.id, point: { x: 10, y: 10 } },
    });

    const block = toolPressBlock({
      activeTool: 'clone',
      document: doc,
      activeEditTarget: maskTarget,
      quickMaskActive: false,
      settingSource: false,
      cloneSourceSet: true,
    });

    const targetEl = createElementTarget();
    const showToast = vi.fn();
    const { result, unmount } = renderHook(() => usePaintHarness({ compositor: env.compositor, containerEl: targetEl, showToast }));

    act(() => {
      result.current.interaction.onPointerDown(pointerEvent('pointerdown', 40, 40, { target: targetEl, pointerId: 1 }));
      result.current.interaction.endPointer(pointerEvent('pointerup', 40, 40, { target: targetEl, pointerId: 1 }));
    });

    // Either toolPressBlock refuses Clone on masks (matching clonePaintLayerIsEligible &
    // cloneSessionMachine), OR the press actually clones onto the mask. Doing neither is a silent lie.
    const paintedMask = env.pixelOf('mask', layer.id, 40, 40)[0] !== 255;
    expect(block?.kind === 'mask' || paintedMask).toBe(true);

    unmount();
  });

  // DEFECT 5: src/ui/canvas/hooks/useStraightPaintGesture.ts:80 (`ownerMatches`).
  // `ownerMatches` requires `layer.type === 'raster'` unconditionally even when `kind === 'mask'`,
  // so Shift-click straight-line Brush/Pencil/Eraser painting fails on Adjustment and Group masks
  // even though ordinary strokes on those masks work.
  it('connects Shift-click straight-line brush strokes on an adjustment layer mask', () => {
    const env = createMemoryPaintEnvironment(64, 64);
    const adj: Layer = {
      ...createAdjustmentLayer({ id: 'adj-1', name: 'Exposure', width: 64, height: 64, effects: [] }),
      hasMask: true,
    };
    env.fillMaskRect(adj.id, { x: 0, y: 0, w: 64, h: 64 }, 255);
    const doc = createDocument({ name: 'Straight adj mask', width: 64, height: 64, layers: [adj], activeLayerId: adj.id });
    resetStore(doc, 'brush');
    useDocumentTabsStore.setState({
      activeTabId: null,
      busy: false,
      transitioning: false,
      automationLease: false,
      automationIsolation: false,
    });
    useEditorStore.setState({
      resourceBridge: env.bridge,
      activeEditTarget: { layerId: adj.id, kind: 'mask' },
      foregroundColor: '#000000',
      canvasSize: { width: 64, height: 64, dpr: 1 },
    });
    const hasFocusSpy = vi.spyOn(globalThis.document, 'hasFocus').mockReturnValue(true);

    let interactionRef = null as ReturnType<typeof useCanvasInteraction> | null;
    function Probe() {
      const containerRef = useRef<HTMLDivElement | null>(null);
      const state = useCanvasInteractionState();
      const editor = useEditorStore();
      const straight = useStraightPaintGesture({
        enabled: true,
        containerRef,
        spacePressedRef: state.spacePressedRef,
        tabOperationBusyRef: useRef(false),
      });
      interactionRef = useCanvasInteraction({
        state,
        containerRef,
        compositorRef: useRef(env.compositor),
        dirtyRef: useRef(false),
        tabOperationBusyRef: useRef(false),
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
        straightPaintGesture: straight.gesture,
      });
      return <div data-testid="canvas" ref={containerRef} tabIndex={-1} />;
    }

    try {
      const { getByTestId } = render(<Probe />);
      const canvasEl = getByTestId('canvas');
      canvasEl.getBoundingClientRect = () => new DOMRect(0, 0, 64, 64);
      canvasEl.getClientRects = () => [new DOMRect(0, 0, 64, 64)] as unknown as DOMRectList;
      canvasEl.setPointerCapture = vi.fn();
      canvasEl.releasePointerCapture = vi.fn();
      canvasEl.hasPointerCapture = vi.fn(() => true);

      // Click 1 at (10, 32) establishes anchor; Shift-click at (50, 32) should paint the line through (30, 32).
      act(() => {
        interactionRef!.onPointerDown(pointerEvent('pointerdown', 10, 32, { target: canvasEl, pointerId: 1 }));
        interactionRef!.endPointer(pointerEvent('pointerup', 10, 32, { target: canvasEl, pointerId: 1 }));
      });
      expect(env.pixelOf('mask', adj.id, 10, 32)[0]).toBe(0);

      act(() => {
        interactionRef!.onPointerDown(pointerEvent('pointerdown', 50, 32, { target: canvasEl, pointerId: 2, shiftKey: true }));
        interactionRef!.endPointer(pointerEvent('pointerup', 50, 32, { target: canvasEl, pointerId: 2, shiftKey: true }));
      });

      // Midpoint (30, 32) must be painted black by the straight line segment.
      expect(env.pixelOf('mask', adj.id, 30, 32)[0]).toBe(0);
    } finally {
      hasFocusSpy.mockRestore();
    }
  });

  // DEFECT 6a: src/ui/canvas/hooks/useCanvasInteraction.ts:4165-4196 (`startBucketFill` async path).
  // Toggling Quick Mask while an async (>1 MP) Bucket Fill worker request is in flight does not
  // replace `document`, so `isStale()` stays false and `commitBucketFill` writes pixels onto the
  // layer while Quick Mask is active.
  it('drops an in-flight async Bucket Fill when Quick Mask is entered before the worker resolves', async () => {
    const width = 1004;
    const height = 1000;
    const layer = createRasterLayer({ id: 'large', name: 'Large', width, height });
    const doc = createDocument({ name: 'Large bucket qm', width, height, layers: [layer], activeLayerId: layer.id });
    resetStore(doc, 'bucket');

    let resolveWorker = null as ((outcome: WandSelectWorkerOutcome) => void) | null;
    const workerHost = {
      nextIdentity: () => ({ requestId: 1, generation: 0, documentId: doc.id, revision: doc.revision }),
      run: vi.fn(() => new Promise<WandSelectWorkerOutcome>((resolve) => { resolveWorker = resolve; })),
    } as unknown as WandSelectWorkerHost;

    const applySelectionCoverage = vi.fn(() => true);
    const bridge: LayerResourceBridge = {
      createLayer: vi.fn(), duplicateLayer: vi.fn(), disposeLayer: vi.fn(), disposeBackup: vi.fn(),
      flipLayer: vi.fn(), rotateLayer: vi.fn(), clearLayer: vi.fn(), createMask: vi.fn(), deleteMask: vi.fn(),
      copyLayer: vi.fn(), restoreLayer: vi.fn(), replaceLayer: vi.fn(), copyMask: vi.fn(), restoreMask: vi.fn(),
      replaceMask: vi.fn(), uploadMask: vi.fn(), applyMask: vi.fn(),
      applyCoverage: vi.fn(), applyCoverageRegion: vi.fn(), applySelectionCoverage,
      applyImage: vi.fn(), applyDisplacementWarp: vi.fn(), resampleDrawable: vi.fn(),
      invalidateEffectCache: vi.fn(), invalidateEffectCaches: vi.fn(), captureHistogram: vi.fn(() => null),
      captureCompositeSample: vi.fn(() => null), getPerfStats: vi.fn(() => null), runBenchmark: vi.fn(() => null),
    };
    const witness = { gen: 1 } as unknown as LayerResourceResidencyWitnessV1;
    const compositor = {
      readLayerPixelsSrgb: vi.fn(() => ({ width, height, data: new Uint8Array(width * height * 4) })),
      readLayerPixelsSrgbAsync: vi.fn(async () => ({ width, height, data: new Uint8Array(width * height * 4) })),
      readCompositePixelsSrgb: vi.fn(() => ({ width, height, data: new Uint8Array(width * height * 4) })),
      captureLayerResourceWitness: vi.fn(() => witness),
      layerResourceWitnessMatches: vi.fn((candidate: LayerResourceResidencyWitnessV1) => candidate === witness),
    } as unknown as Compositor;

    useEditorStore.setState({ resourceBridge: bridge });
    const targetEl = createElementTarget(width, height);
    const { result, unmount } = renderHook(() => usePaintHarness({
      compositor,
      containerEl: targetEl,
      resolveWandWorkerHost: async () => workerHost,
    }));

    act(() => {
      result.current.interaction.onPointerDown(pointerEvent('pointerdown', 10, 10, { target: targetEl, pointerId: 1 }));
    });
    await vi.waitFor(() => expect(resolveWorker).not.toBeNull());

    // Enter Quick Mask while Bucket Fill is still waiting on the worker.
    act(() => useEditorStore.setState({ quickMaskActive: true }));

    const tinyRegion = rasterizeRectangle({ x: 8, y: 8, w: 8, h: 8 }, { width, height, antialias: false });
    await act(async () => {
      resolveWorker!({
        kind: 'ok',
        selection: tinyRegion,
        timings: { fillMs: 0, transformMs: 0, featherMs: 0, summaryMs: 0, totalMs: 0 },
        uploadedSourceBytes: 0,
      });
      for (let i = 0; i < 8; i += 1) await Promise.resolve();
    });

    // Expected: no layer mutation while Quick Mask is active.
    expect(applySelectionCoverage).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

    unmount();
  });

  // DEFECT 6b: src/ui/canvas/hooks/useCanvasInteraction.ts:4115-4215 (`startBucketFill` + `bucketFillQueueRef`).
  // When a second Bucket Fill click queues behind an in-flight async click (>1 MP) and the active
  // layer is hidden before click 1 finishes, click 1 drops as stale, then the queued click 2 runs
  // `startBucketFill` directly — bypassing `onPointerDown`'s hidden-layer refusal — and mutates
  // the hidden layer!
  it('refuses a queued second Bucket Fill click if the active layer is hidden before it starts', async () => {
    const width = 1004;
    const height = 1000;
    const layer = createRasterLayer({ id: 'large', name: 'Large', width, height });
    const doc = createDocument({ name: 'Large queued bucket', width, height, layers: [layer], activeLayerId: layer.id });
    resetStore(doc, 'bucket');

    const pendingResolvers: Array<(outcome: WandSelectWorkerOutcome) => void> = [];
    const workerHost = {
      nextIdentity: () => ({ requestId: pendingResolvers.length + 1, generation: 0, documentId: doc.id, revision: 1 }),
      run: vi.fn(() => new Promise<WandSelectWorkerOutcome>((resolve) => { pendingResolvers.push(resolve); })),
    } as unknown as WandSelectWorkerHost;

    const applySelectionCoverage = vi.fn(() => true);
    const bridge: LayerResourceBridge = {
      createLayer: vi.fn(), duplicateLayer: vi.fn(), disposeLayer: vi.fn(), disposeBackup: vi.fn(),
      flipLayer: vi.fn(), rotateLayer: vi.fn(), clearLayer: vi.fn(), createMask: vi.fn(), deleteMask: vi.fn(),
      copyLayer: vi.fn(), restoreLayer: vi.fn(), replaceLayer: vi.fn(), copyMask: vi.fn(), restoreMask: vi.fn(),
      replaceMask: vi.fn(), uploadMask: vi.fn(), applyMask: vi.fn(),
      applyCoverage: vi.fn(), applyCoverageRegion: vi.fn(), applySelectionCoverage,
      applyImage: vi.fn(), applyDisplacementWarp: vi.fn(), resampleDrawable: vi.fn(),
      invalidateEffectCache: vi.fn(), invalidateEffectCaches: vi.fn(), captureHistogram: vi.fn(() => null),
      captureCompositeSample: vi.fn(() => null), getPerfStats: vi.fn(() => null), runBenchmark: vi.fn(() => null),
    };
    const witness = { gen: 1 } as unknown as LayerResourceResidencyWitnessV1;
    const compositor = {
      readLayerPixelsSrgb: vi.fn(() => ({ width, height, data: new Uint8Array(width * height * 4) })),
      readLayerPixelsSrgbAsync: vi.fn(async () => ({ width, height, data: new Uint8Array(width * height * 4) })),
      readCompositePixelsSrgb: vi.fn(() => ({ width, height, data: new Uint8Array(width * height * 4) })),
      captureLayerResourceWitness: vi.fn(() => witness),
      layerResourceWitnessMatches: vi.fn((candidate: LayerResourceResidencyWitnessV1) => candidate === witness),
    } as unknown as Compositor;

    useEditorStore.setState({ resourceBridge: bridge });
    const targetEl = createElementTarget(width, height);
    const { result, unmount } = renderHook(() => usePaintHarness({
      compositor,
      containerEl: targetEl,
      resolveWandWorkerHost: async () => workerHost,
    }));

    // Click 1 starts async; Click 2 queues behind Click 1.
    act(() => {
      result.current.interaction.onPointerDown(pointerEvent('pointerdown', 10, 10, { target: targetEl, pointerId: 1 }));
      result.current.interaction.onPointerDown(pointerEvent('pointerdown', 20, 20, { target: targetEl, pointerId: 2 }));
    });
    await vi.waitFor(() => expect(pendingResolvers).toHaveLength(1));

    // Hide the layer before Click 1 resolves.
    act(() => useEditorStore.getState().setLayerVisibility(layer.id, false));

    const tinyRegion = rasterizeRectangle({ x: 16, y: 16, w: 8, h: 8 }, { width, height, antialias: false });
    await act(async () => {
      pendingResolvers[0]!({
        kind: 'ok',
        selection: tinyRegion,
        timings: { fillMs: 0, transformMs: 0, featherMs: 0, summaryMs: 0, totalMs: 0 },
        uploadedSourceBytes: 0,
      });
      for (let i = 0; i < 8; i += 1) await Promise.resolve();
    });

    if (pendingResolvers[1]) {
      await act(async () => {
        pendingResolvers[1]!({
          kind: 'ok',
          selection: tinyRegion,
          timings: { fillMs: 0, transformMs: 0, featherMs: 0, summaryMs: 0, totalMs: 0 },
          uploadedSourceBytes: 0,
        });
        for (let i = 0; i < 8; i += 1) await Promise.resolve();
      });
    }

    // Expected: neither Click 1 nor queued Click 2 mutates the now-hidden layer.
    expect(applySelectionCoverage).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history.undoStack.some((c) => c.label === 'Bucket fill')).toBe(false);

    unmount();
  });

  // DEFECT 8: src/ui/canvas/hooks/useCanvasInteraction.ts:3480-3491 (`finishQuickMaskPaint`).
  // Erasing (or painting black) in Quick Mask completely outside the active selection leaves
  // every pixel of the selection mask byte-identical, yet `finishQuickMaskPaint` hands a newly
  // allocated identical Selection to `setSelectionDirect` and pushes a spurious
  // `'Quick mask paint'` History entry.
  it('does not push a spurious Quick mask paint History entry when erasing outside the active selection changes nothing', () => {
    const env = createMemoryPaintEnvironment(64, 64);
    const mask = new Float32Array(64 * 64);
    for (let y = 0; y < 12; y += 1) {
      for (let x = 0; x < 12; x += 1) {
        mask[y * 64 + x] = 1;
      }
    }
    const selection = createSelectionFromMask(64, 64, mask);
    const doc = {
      ...createBlankDocument(64, 64, 'Quick mask noop'),
      selection,
    };
    resetStore(doc, 'eraser');
    useEditorStore.setState({ resourceBridge: env.bridge, quickMaskActive: true });

    const targetEl = createElementTarget();
    const { result, unmount } = renderHook(() => usePaintHarness({ compositor: env.compositor, containerEl: targetEl }));

    // Erase at (48, 48), far away from the [0..12, 0..12] selection.
    act(() => {
      result.current.interaction.onPointerDown(pointerEvent('pointerdown', 48, 48, { target: targetEl, pointerId: 1 }));
      result.current.interaction.endPointer(pointerEvent('pointerup', 48, 48, { target: targetEl, pointerId: 1 }));
    });

    // Selection bytes did not change, so no History entry should be pushed.
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

    unmount();
  });
});

describe('Liquify: selection, Alt, dirty forwarding and scaled radius', () => {
  type WarpCall = [string, string, number, number, Float32Array, unknown];
  const warpCalls = (env: ReturnType<typeof createMemoryPaintEnvironment>) =>
    (env.bridge.applyDisplacementWarp as ReturnType<typeof vi.fn>).mock.calls as unknown as WarpCall[];
  const cellAt = (field: Float32Array, gridWidth: number, gx: number, gy: number) =>
    [field[(gy * gridWidth + gx) * 2]!, field[(gy * gridWidth + gx) * 2 + 1]!] as const;

  function setupLiquify(options: { selection?: ReturnType<typeof rasterizeRectangle>; layer?: Layer; liquify?: Record<string, unknown> } = {}) {
    const env = createMemoryPaintEnvironment(64, 64);
    const layer = options.layer ?? createRasterLayer({ id: 'photo', name: 'Photo', width: 64, height: 64 });
    env.fillLayer(layer.id, [90, 100, 110, 255]);
    const doc = {
      ...createDocument({ name: 'Liquify doc', width: 64, height: 64, layers: [layer], activeLayerId: layer.id }),
      selection: options.selection ?? null,
    };
    resetStore(doc, 'liquify');
    useEditorStore.setState({
      resourceBridge: env.bridge,
      toolOptions: { ...useEditorStore.getState().toolOptions, liquifyMode: 'grow', liquifySize: 20, liquifyStrength: 100, ...options.liquify },
    });
    const targetEl = createElementTarget();
    const hook = renderHook(() => usePaintHarness({ compositor: env.compositor, containerEl: targetEl }));
    return { env, targetEl, hook };
  }

  it('Liquify moves only selected cells and leaves the unselected side at zero', () => {
    const selection = rasterizeRectangle({ x: 0, y: 0, w: 32, h: 64 }, { width: 64, height: 64, antialias: false });
    const { env, targetEl, hook } = setupLiquify({ selection });
    act(() => {
      hook.result.current.interaction.onPointerDown(pointerEvent('pointerdown', 32, 32, { target: targetEl, pointerId: 7 }));
      hook.result.current.interaction.onPointerMove(pointerEvent('pointermove', 33, 32, { target: targetEl, pointerId: 7 }));
    });
    const calls = warpCalls(env);
    expect(calls.length).toBeGreaterThan(0);
    const field = calls[calls.length - 1]![4];
    let movedInside = 0;
    for (let gy = 0; gy < 64; gy += 1) {
      for (let gx = 0; gx < 64; gx += 1) {
        const [dx, dy] = cellAt(field, 64, gx, gy);
        if (gx >= 32) expect([gx, gy, dx, dy]).toEqual([gx, gy, 0, 0]);
        else if (dx !== 0 || dy !== 0) movedInside += 1;
      }
    }
    expect(movedInside).toBeGreaterThan(0);
    act(() => hook.result.current.interaction.endPointer(pointerEvent('pointerup', 33, 32, { target: targetEl, pointerId: 7 })));
    hook.unmount();
  });

  it('Liquify keeps unselected pixels still on a layer wider than its displacement grid', () => {
    // 1100 px wide: the grid is 512 cells, so one cell spans ~2.15 pixels and its
    // offset reaches pixels up to one cell away through the warp's bilinear read.
    const env = createMemoryPaintEnvironment(1100, 40);
    const layer = createRasterLayer({ id: 'wide', name: 'Wide', width: 1100, height: 40 });
    const selection = rasterizeRectangle({ x: 0, y: 0, w: 550, h: 40 }, { width: 1100, height: 40, antialias: false });
    const doc = { ...createDocument({ name: 'Wide doc', width: 1100, height: 40, layers: [layer], activeLayerId: layer.id }), selection };
    resetStore(doc, 'liquify');
    useEditorStore.setState({
      resourceBridge: env.bridge,
      toolOptions: { ...useEditorStore.getState().toolOptions, liquifyMode: 'grow', liquifySize: 40, liquifyStrength: 100 },
    });
    const targetEl = createElementTarget(1100, 40);
    const hook = renderHook(() => usePaintHarness({ compositor: env.compositor, containerEl: targetEl }));
    act(() => {
      hook.result.current.interaction.onPointerDown(pointerEvent('pointerdown', 550, 20, { target: targetEl, pointerId: 15 }));
    });
    const [, , gridWidth, gridHeight, field] = warpCalls(env)[0]!;
    expect(gridWidth).toBe(512);
    const cellWidth = 1100 / gridWidth;
    let moved = 0;
    for (let gy = 0; gy < gridHeight; gy += 1) {
      for (let gx = 0; gx < gridWidth; gx += 1) {
        const [dx, dy] = cellAt(field, gridWidth, gx, gy);
        if (dx === 0 && dy === 0) continue;
        moved += 1;
        // Cell gx reaches pixel 550 (centre 550.5) when (gx + 1.5) * cellWidth > 550.5.
        expect((gx + 1.5) * cellWidth, `cell ${gx},${gy}`).toBeLessThanOrEqual(550.5);
      }
    }
    expect(moved).toBeGreaterThan(0);
    act(() => hook.result.current.interaction.endPointer(pointerEvent('pointerup', 550, 20, { target: targetEl, pointerId: 15 })));
    hook.unmount();
  });

  it('Liquify forwards each move\'s dirty region to the warp and skips a move that changed nothing', () => {
    const { env, targetEl, hook } = setupLiquify({ liquify: { liquifyMode: 'push' } });
    act(() => {
      hook.result.current.interaction.onPointerDown(pointerEvent('pointerdown', 20, 20, { target: targetEl, pointerId: 8 }));
    });
    // A push press with no drag changes no cell: the warp gets `null` (no-op), never `undefined` (full re-scan).
    expect(warpCalls(env).map((call) => call.length === 6 ? call[5] : 'missing')).toEqual([null]);
    act(() => {
      hook.result.current.interaction.onPointerMove(pointerEvent('pointermove', 26, 20, { target: targetEl, pointerId: 8 }));
    });
    const afterMove = warpCalls(env);
    expect(afterMove).toHaveLength(2);
    const dirty = afterMove[1]![5] as { gridRect: { x: number; w: number }; pixelRect: unknown } | null;
    expect(dirty?.gridRect.w).toBeGreaterThan(0);
    expect(dirty?.gridRect.w).toBeLessThan(64);
    act(() => {
      hook.result.current.interaction.onPointerMove(pointerEvent('pointermove', 26, 20, { target: targetEl, pointerId: 8 }));
    });
    expect(warpCalls(env)).toHaveLength(2);
    act(() => hook.result.current.interaction.endPointer(pointerEvent('pointerup', 26, 20, { target: targetEl, pointerId: 8 })));
    hook.unmount();
  });

  it('Liquify warps the brush ring\'s area on a layer shown at half size', () => {
    // 64x64 source pixels shown at 32x32 document pixels: a 20 px ring covers 20 source px of radius.
    const layer = { ...createRasterLayer({ id: 'photo', name: 'Photo', width: 64, height: 64 }), size: { w: 32, h: 32 }, sourceSize: { w: 64, h: 64 } };
    const { env, targetEl, hook } = setupLiquify({ layer });
    act(() => {
      hook.result.current.interaction.onPointerDown(pointerEvent('pointerdown', 16, 16, { target: targetEl, pointerId: 9 }));
    });
    const field = warpCalls(env)[0]![4];
    // Source centre (32, 32); a cell 15 source px out is inside the 20 px radius but outside the old 10 px one.
    expect(cellAt(field, 64, 47, 32)[0]).not.toBe(0);
    expect(cellAt(field, 64, 53, 32)[0]).toBe(0);
    act(() => hook.result.current.interaction.endPointer(pointerEvent('pointerup', 16, 16, { target: targetEl, pointerId: 9 })));
    hook.unmount();
  });

  it('Alt-dragging Liquify Grow shrinks for that stroke only', () => {
    const { env, targetEl, hook } = setupLiquify();
    act(() => {
      hook.result.current.interaction.onPointerDown(pointerEvent('pointerdown', 32, 32, { target: targetEl, pointerId: 10, altKey: true }));
    });
    const field = warpCalls(env)[0]![4];
    // Grow writes an offset toward the centre (negative dx right of it); the flipped stroke writes it outward.
    expect(cellAt(field, 64, 36, 32)[0]).toBeGreaterThan(0);
    act(() => hook.result.current.interaction.endPointer(pointerEvent('pointerup', 32, 32, { target: targetEl, pointerId: 10, altKey: true })));
    expect(useEditorStore.getState().toolOptions.liquifyMode).toBe('grow');
    hook.unmount();
  });
});

describe('retouch effect brushes: Alt flips the mode for one stroke', () => {
  function setupEffectTool(tool: ToolId, options: Record<string, unknown>) {
    const env = createMemoryPaintEnvironment(64, 64);
    const layer = createRasterLayer({ id: 'photo', name: 'Photo', width: 64, height: 64 });
    env.fillLayer(layer.id, [90, 100, 110, 255]);
    const doc = createDocument({ name: 'Effect doc', width: 64, height: 64, layers: [layer], activeLayerId: layer.id });
    resetStore(doc, tool);
    useEditorStore.setState({ resourceBridge: env.bridge, toolOptions: { ...useEditorStore.getState().toolOptions, ...options } });
    const targetEl = createElementTarget();
    const hook = renderHook(() => usePaintHarness({ compositor: env.compositor, containerEl: targetEl }));
    const stroke = (pointerId: number, altKey: boolean, y = 20) => act(() => {
      hook.result.current.interaction.onPointerDown(pointerEvent('pointerdown', 20, y, { target: targetEl, pointerId, altKey }));
      hook.result.current.interaction.onPointerMove(pointerEvent('pointermove', 30, y, { target: targetEl, pointerId, altKey }));
      hook.result.current.interaction.endPointer(pointerEvent('pointerup', 30, y, { target: targetEl, pointerId, altKey }));
    });
    const effects = () => [
      ...(env.bridge.applyCoverage as ReturnType<typeof vi.fn>).mock.calls.map((call) => call[9]),
      ...(env.bridge.applyCoverageRegion as ReturnType<typeof vi.fn>).mock.calls.map((call) => call[11]),
    ] as Array<{ type: string; exposure?: number; mode?: string } | undefined>;
    return { env, hook, stroke, effects };
  }

  it('Alt-dragging Dodge burns for that stroke and leaves the saved mode on Dodge', () => {
    const { hook, stroke, effects } = setupEffectTool('dodgeBurn', { dodgeBurnMode: 'dodge', dodgeBurnExposure: 50 });
    stroke(11, true);
    expect(effects().length).toBeGreaterThan(0);
    expect(effects().every((effect) => effect?.type === 'dodge-burn' && effect.exposure === -0.5)).toBe(true);
    expect(useEditorStore.getState().history.undoStack.map((c) => c.label)).toEqual(['Burn stroke']);
    expect(useEditorStore.getState().toolOptions.dodgeBurnMode).toBe('dodge');
    stroke(12, false, 44);
    expect(useEditorStore.getState().history.undoStack.map((c) => c.label)).toEqual(['Burn stroke', 'Dodge stroke']);
    hook.unmount();
  });

  it('Alt-dragging Sponge desaturates for that stroke and leaves the saved mode on Saturate', () => {
    const { hook, stroke, effects } = setupEffectTool('sponge', { spongeMode: 'saturate', spongeRate: 50 });
    stroke(13, true);
    expect(effects().length).toBeGreaterThan(0);
    expect(effects().every((effect) => effect?.type === 'sponge' && effect.mode === 'desaturate')).toBe(true);
    expect(useEditorStore.getState().toolOptions.spongeMode).toBe('saturate');
    hook.unmount();
  });

  it('Alt-dragging Blur sharpens for that stroke and leaves the saved mode on Blur', () => {
    const { env, hook, stroke } = setupEffectTool('blurSharpen', { blurSharpenMode: 'blur', blurSharpenRate: 50 });
    // Stripes, so a blur or sharpen stroke changes pixels and commits.
    const pixels = env.ensureLayer('photo');
    for (let i = 0; i < 64 * 64; i += 1) pixels.fill(i % 2 ? 220 : 30, i * 4, i * 4 + 3);
    stroke(14, true);
    expect(useEditorStore.getState().history.undoStack.map((c) => c.label)).toEqual(['Sharpen stroke']);
    expect(useEditorStore.getState().toolOptions.blurSharpenMode).toBe('blur');
    hook.unmount();
  });
});

describe('edits that arrive while a drag is in flight, and edits stacked on one layer', () => {
  const undoLabels = () => useEditorStore.getState().history.undoStack.map((c) => c.label);
  const PAINTED = [255, 0, 0, 255] as const;

  function paintSetup(tool: ToolId, fill: readonly [number, number, number, number], layer = createRasterLayer({ id: 'photo', name: 'Photo', width: 64, height: 64 })) {
    const env = createMemoryPaintEnvironment(64, 64);
    env.fillLayer(layer.id, fill);
    const doc = createDocument({ name: 'Edge doc', width: 64, height: 64, layers: [layer], activeLayerId: layer.id });
    resetStore(doc, tool);
    useEditorStore.setState({ resourceBridge: env.bridge });
    const targetEl = createElementTarget();
    const hook = renderHook(() => usePaintHarness({ compositor: env.compositor, containerEl: targetEl }));
    const send = (type: Parameters<typeof pointerEvent>[0], x: number, y: number, pointerId: number) => act(() => {
      const event = pointerEvent(type, x, y, { target: targetEl, pointerId });
      if (type === 'pointerdown') hook.result.current.interaction.onPointerDown(event);
      else if (type === 'pointermove') hook.result.current.interaction.onPointerMove(event);
      else hook.result.current.interaction.endPointer(event);
    });
    return { env, layer, hook, send };
  }

  /** `]` or `[` as the keymap applies it: the same patch the global handler writes. */
  function pressBracket(code: 'BracketLeft' | 'BracketRight', times: number) {
    for (let press = 0; press < times; press += 1) {
      const store = useEditorStore.getState();
      const adjustment = brushKeyAdjustment({ code, key: code === 'BracketRight' ? ']' : '[', shiftKey: false });
      const patch = adjustment ? brushKeyPatch(store.activeTool, store.toolOptions, adjustment) : null;
      expect(patch).not.toBeNull();
      act(() => store.updateToolOptions(patch!));
    }
  }

  it('] and [ in the middle of a brush drag resize the dabs that follow, in one History step that Undo removes exactly', () => {
    const { env, layer, hook, send } = paintSetup('brush', [0, 0, 0, 0]);
    const original = env.ensureLayer(layer.id).slice();

    send('pointerdown', 10, 32, 1);
    send('pointermove', 20, 32, 1);
    pressBracket('BracketRight', 7);
    expect(useEditorStore.getState().toolOptions.brushSize).toBe(20);
    send('pointermove', 40, 32, 1);
    pressBracket('BracketLeft', 11);
    expect(useEditorStore.getState().toolOptions.brushSize).toBe(4);
    send('pointermove', 58, 32, 1);
    send('pointerup', 58, 32, 1);

    // 8 px wide where it began, 20 px wide after `]`, 4 px wide after `[`.
    expect(env.pixelOf('layer', layer.id, 12, 35)).toEqual(PAINTED);
    expect(env.pixelOf('layer', layer.id, 12, 39)).toEqual([0, 0, 0, 0]);
    expect(env.pixelOf('layer', layer.id, 36, 40)).toEqual(PAINTED);
    expect(env.pixelOf('layer', layer.id, 36, 24)).toEqual(PAINTED);
    expect(env.pixelOf('layer', layer.id, 57, 32)).toEqual(PAINTED);
    expect(env.pixelOf('layer', layer.id, 57, 36)).toEqual([0, 0, 0, 0]);
    expect(undoLabels()).toEqual(['Brush stroke']);
    expect(env.backups.size).toBe(0);

    // The step owns every pixel the wide dabs touched, not only the first size's band.
    const painted = env.ensureLayer(layer.id).slice();
    act(() => useEditorStore.getState().undo());
    expect(env.ensureLayer(layer.id)).toEqual(original);
    act(() => useEditorStore.getState().redo());
    expect(env.ensureLayer(layer.id)).toEqual(painted);
    hook.unmount();
  });

  it('Alt+] is not a brush key: the layer it selects mid-drag ends the stroke with no pixels and no History, and painting works again', () => {
    const upper = createRasterLayer({ id: 'upper', name: 'Upper', width: 64, height: 64 });
    const { env, layer, hook, send } = paintSetup('brush', [0, 0, 0, 0]);
    act(() => {
      const current = useEditorStore.getState().document!;
      useEditorStore.setState({ document: { ...current, layers: [...current.layers, upper] } });
    });
    const original = env.ensureLayer(layer.id).slice();
    const upperOriginal = env.ensureLayer(upper.id).slice();

    send('pointerdown', 10, 32, 1);
    send('pointermove', 20, 32, 1);
    // The keymap's Alt+] / Alt+[ branch selects the neighbouring layer; it never reaches the size path.
    act(() => useEditorStore.getState().setActiveLayer(upper.id));
    send('pointermove', 40, 32, 1);
    send('pointerup', 40, 32, 1);

    expect(env.ensureLayer(layer.id)).toEqual(original);
    expect(env.ensureLayer(upper.id)).toEqual(upperOriginal);
    expect(undoLabels()).toEqual([]);
    expect(env.backups.size).toBe(0);
    expect(hook.result.current.state.strokeRef.current).toBeNull();

    send('pointerdown', 30, 30, 2);
    send('pointerup', 30, 30, 2);
    expect(env.pixelOf('layer', upper.id, 30, 30)).toEqual(PAINTED);
    expect(undoLabels()).toEqual(['Brush stroke']);
    hook.unmount();
  });

  it('locking the layer in the middle of a Clone Stamp drag takes the whole stroke back at once, and later moves paint nothing', () => {
    const { env, layer, hook, send } = paintSetup('clone', [0, 0, 0, 255]);
    for (let y = 4; y < 16; y += 1) {
      for (let x = 4; x < 28; x += 1) env.ensureLayer(layer.id).set([255, 0, 0, 255], (y * 64 + x) * 4);
    }
    const original = env.ensureLayer(layer.id).slice();
    act(() => useEditorStore.setState({ cloneSource: { documentId: useEditorStore.getState().document!.id, point: { x: 8, y: 10 } } }));

    send('pointerdown', 30, 40, 5);
    send('pointermove', 38, 40, 5);
    send('pointermove', 46, 40, 5);
    expect(env.pixelOf('layer', layer.id, 38, 40)).toEqual(PAINTED);

    // Lock is a History command: it must not capture a layer holding half a stroke.
    act(() => useEditorStore.getState().setLayerLocked(layer.id, true));
    expect(env.ensureLayer(layer.id)).toEqual(original);
    expect(undoLabels()).toEqual(['Lock layer']);

    send('pointermove', 54, 40, 5);
    expect(env.ensureLayer(layer.id)).toEqual(original);
    send('pointerup', 54, 40, 5);
    expect(env.ensureLayer(layer.id)).toEqual(original);
    expect(undoLabels()).toEqual(['Lock layer']);
    expect(env.backups.size).toBe(0);
    expect(env.liveSnapshots.every((snap) => snap.disposed)).toBe(true);
    expect(hook.result.current.state.cloneRef.current).toBeNull();

    // Undo of the lock restores an unlocked, untouched layer that takes a full stroke again.
    act(() => useEditorStore.getState().undo());
    expect(activeLayerOf(useEditorStore.getState().document)?.locked).toBe(false);
    send('pointerdown', 30, 40, 6);
    send('pointermove', 38, 40, 6);
    send('pointerup', 38, 40, 6);
    expect(env.pixelOf('layer', layer.id, 38, 40)).toEqual(PAINTED);
    expect(undoLabels()).toEqual(['Clone stroke']);
    act(() => useEditorStore.getState().undo());
    expect(env.ensureLayer(layer.id)).toEqual(original);
    hook.unmount();
  });

  it('Bucket Fill on a layer mask fills only the selected part of the mask in one History step, and Undo puts the mask back exactly', () => {
    const masked = createRasterLayer({ id: 'photo', name: 'Photo', width: 64, height: 64, hasMask: true });
    const { env, layer, hook, send } = paintSetup('bucket', [20, 40, 60, 255], masked);
    env.fillMaskRect(layer.id, { x: 0, y: 0, w: 64, h: 64 }, 255);
    // A grey band crosses the selection: a contiguous fill from white must stop at it.
    env.fillMaskRect(layer.id, { x: 0, y: 20, w: 64, h: 4 }, 128);
    const maskBefore = env.ensureMask(layer.id).slice();
    const pixelsBefore = env.ensureLayer(layer.id).slice();
    act(() => {
      const current = useEditorStore.getState().document!;
      useEditorStore.setState({
        document: { ...current, selection: rasterizeRectangle({ x: 8, y: 8, w: 24, h: 24 }, { width: 64, height: 64, antialias: false }) },
        activeEditTarget: { layerId: layer.id, kind: 'mask' },
        foregroundColor: '#000000',
      });
    });

    send('pointerdown', 12, 12, 1);

    expect(env.pixelOf('mask', layer.id, 12, 12)[0]).toBe(0);
    expect(env.pixelOf('mask', layer.id, 31, 19)[0]).toBe(0);
    expect(env.pixelOf('mask', layer.id, 12, 21)[0]).toBe(128);
    expect(env.pixelOf('mask', layer.id, 12, 28)[0]).toBe(255);
    expect(env.pixelOf('mask', layer.id, 7, 12)[0]).toBe(255);
    expect(env.pixelOf('mask', layer.id, 32, 12)[0]).toBe(255);
    expect(env.pixelOf('mask', layer.id, 12, 7)[0]).toBe(255);
    expect(env.ensureLayer(layer.id)).toEqual(pixelsBefore);
    expect(undoLabels()).toEqual(['Bucket fill on mask']);
    expect(useEditorStore.getState().activeEditTarget).toEqual({ layerId: layer.id, kind: 'mask' });

    const maskFilled = env.ensureMask(layer.id).slice();
    act(() => useEditorStore.getState().undo());
    expect(env.ensureMask(layer.id)).toEqual(maskBefore);
    expect(env.ensureLayer(layer.id)).toEqual(pixelsBefore);
    expect(undoLabels()).toEqual([]);
    act(() => useEditorStore.getState().redo());
    expect(env.ensureMask(layer.id)).toEqual(maskFilled);
    hook.unmount();
  });

  it.each(['horizontal', 'vertical'] as const)('Flip %s straight after a Liquify drag mirrors the warped pixels, and Undo steps back through both exactly', (axis) => {
    const { env, layer, hook, send } = paintSetup('liquify', [0, 0, 0, 255]);
    act(() => useEditorStore.setState({
      toolOptions: { ...useEditorStore.getState().toolOptions, liquifyMode: 'push', liquifySize: 24, liquifyStrength: 100 },
    }));
    // Every pixel is distinct, so a mirrored or shifted pixel cannot pass for its neighbour.
    const pixels = env.ensureLayer(layer.id);
    for (let y = 0; y < 64; y += 1) for (let x = 0; x < 64; x += 1) pixels.set([x * 4, y * 4, (x * 7 + y * 13) % 256, 255], (y * 64 + x) * 4);
    const original = pixels.slice();

    // The memory bridge warps as the GPU pass does: each texel reads the backup at its cell's offset.
    (env.bridge.applyDisplacementWarp as ReturnType<typeof vi.fn>).mockImplementation(
      (layerId: string, backupId: string, gridWidth: number, gridHeight: number, field: Float32Array) => {
        const source = env.backups.get(backupId)!.data;
        const target = env.ensureLayer(layerId);
        for (let y = 0; y < 64; y += 1) {
          for (let x = 0; x < 64; x += 1) {
            const cell = (Math.min(gridHeight - 1, Math.floor(y * gridHeight / 64)) * gridWidth + Math.min(gridWidth - 1, Math.floor(x * gridWidth / 64))) * 2;
            const sx = Math.min(63, Math.max(0, Math.round(x - (field[cell] ?? 0))));
            const sy = Math.min(63, Math.max(0, Math.round(y - (field[cell + 1] ?? 0))));
            target.set(source.subarray((sy * 64 + sx) * 4, (sy * 64 + sx) * 4 + 4), (y * 64 + x) * 4);
          }
        }
      },
    );
    const mirror = (source: Uint8Array, horizontal: boolean, vertical: boolean) => {
      const out = new Uint8Array(source.length);
      for (let y = 0; y < 64; y += 1) {
        for (let x = 0; x < 64; x += 1) {
          const from = ((vertical ? 63 - y : y) * 64 + (horizontal ? 63 - x : x)) * 4;
          out.set(source.subarray(from, from + 4), (y * 64 + x) * 4);
        }
      }
      return out;
    };
    (env.bridge.flipLayer as ReturnType<typeof vi.fn>).mockImplementation((layerId: string, horizontal: boolean, vertical: boolean) => {
      env.ensureLayer(layerId).set(mirror(env.ensureLayer(layerId), horizontal, vertical));
    });

    send('pointerdown', 20, 24, 9);
    send('pointermove', 30, 26, 9);
    send('pointermove', 40, 30, 9);
    send('pointerup', 40, 30, 9);
    const warped = env.ensureLayer(layer.id).slice();
    expect(warped).not.toEqual(original);

    // No frame passes between the release and the flip: the warp must own its History step first.
    act(() => useEditorStore.getState().flipLayer(layer.id, axis));
    const flipped = mirror(warped, axis === 'horizontal', axis === 'vertical');
    expect(env.ensureLayer(layer.id)).toEqual(flipped);
    expect(undoLabels()).toEqual(['Liquify', axis === 'horizontal' ? 'Flip layer horizontal' : 'Flip layer vertical']);
    const geometry = activeLayerOf(useEditorStore.getState().document)!;
    expect([geometry.offset, geometry.size, geometry.sourceSize, geometry.rotation]).toEqual([layer.offset, layer.size, layer.sourceSize, layer.rotation]);

    act(() => useEditorStore.getState().undo());
    expect(env.ensureLayer(layer.id)).toEqual(warped);
    act(() => useEditorStore.getState().undo());
    expect(env.ensureLayer(layer.id)).toEqual(original);
    expect(undoLabels()).toEqual([]);
    act(() => useEditorStore.getState().redo());
    expect(env.ensureLayer(layer.id)).toEqual(warped);
    act(() => useEditorStore.getState().redo());
    expect(env.ensureLayer(layer.id)).toEqual(flipped);
    hook.unmount();
  });
});

describe('how a stroke feels under the hand', () => {
  const SIZE = 200;
  const GRAY = [180, 160, 140, 255] as const;

  function setup(tool: ToolId, options: Partial<ReturnType<typeof useEditorStore.getState>['toolOptions']> = {}) {
    const env = createMemoryPaintEnvironment(SIZE, SIZE);
    const layer = createRasterLayer({ id: 'photo', name: 'Photo', width: SIZE, height: SIZE });
    const doc = createDocument({ name: 'Feel', width: SIZE, height: SIZE, layers: [layer], activeLayerId: layer.id });
    env.fillLayer(layer.id, GRAY);
    resetStore(doc, tool);
    useDocumentTabsStore.setState({ activeTabId: null, busy: false, transitioning: false, automationLease: false, automationIsolation: false });
    useEditorStore.setState({
      resourceBridge: env.bridge,
      canvasSize: { width: SIZE, height: SIZE, dpr: 1 },
      toolOptions: {
        ...useEditorStore.getState().toolOptions,
        brushSize: 16, brushHardness: 80, brushOpacity: 100, brushFlow: 100, brushSpacing: 10, brushSmoothing: 0,
        healAutomatic: true, healHardness: 80, cloneSampleMerged: false, cloneAligned: false, symmetryMode: 'off', ...options,
      },
    });
    vi.spyOn(globalThis.document, 'hasFocus').mockReturnValue(true);
    const target = createElementTarget(SIZE, SIZE);
    const showToast = vi.fn();
    const hook = renderHook(() => usePaintHarness({ compositor: env.compositor, containerEl: target, realStraight: true, showToast }));
    const at = (type: Parameters<typeof pointerEvent>[0], x: number, y: number, extra: Parameters<typeof pointerEvent>[3] = {}) =>
      pointerEvent(type, x, y, { target, ...extra });
    const click = (x: number, y: number, extra: Parameters<typeof pointerEvent>[3] = {}) => act(() => {
      hook.result.current.interaction.onPointerDown(at('pointerdown', x, y, extra));
      hook.result.current.interaction.endPointer(at('pointerup', x, y, extra));
    });
    return { env, layer, hook, at, click, showToast };
  }
  const labels = () => useEditorStore.getState().history.undoStack.map((command) => command.label);
  /** A dark speck the size of a dust mark. */
  const speck = (env: ReturnType<typeof createMemoryPaintEnvironment>, x: number, y: number) => {
    const pixels = env.ensureLayer('photo');
    for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
      pixels.set([20, 20, 20, 255], ((y + dy) * SIZE + x + dx) * 4);
    }
  };

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    useEditorStore.getState().setResourceBridge(null);
    useEditorStore.getState().setDocument(null);
  });

  it.each([['dodgeBurn', 'Dodge stroke'], ['sponge', 'Sponge stroke'], ['clone', 'Clone stroke'], ['heal', 'Healing brush'],
    ['blurSharpen', 'Blur stroke'], ['smudge', 'Smudge stroke']] as const)(
    'Shift-click with %s connects from the last stroke, as one Undo step', async (tool, label) => {
      const { env, hook, click, at } = setup(tool);
      if (tool === 'clone') {
        const pixels = env.ensureLayer('photo');
        for (let y = 0; y < 60; y += 1) for (let x = 0; x < SIZE; x += 1) pixels.set([10, 200, 10, 255], (y * SIZE + x) * 4);
        useEditorStore.getState().setCloneSource({ documentId: useEditorStore.getState().document!.id, point: { x: 40, y: 30 } });
        hook.rerender();
      }
      // On even color these change nothing, so give the first stroke something to work on.
      if (tool === 'heal' || tool === 'blurSharpen' || tool === 'smudge') speck(env, 50, 120);
      speck(env, 100, 120);
      // The speck's edge: blurring its even middle would change nothing.
      const before = env.pixelOf('layer', 'photo', 101, 120);
      // A Smudge click only picks color up; the drag is what smears it.
      if (tool === 'smudge') {
        act(() => {
          hook.result.current.interaction.onPointerDown(at('pointerdown', 46, 120));
          hook.result.current.interaction.onPointerMove(at('pointermove', 50, 120));
          hook.result.current.interaction.endPointer(at('pointerup', 50, 120));
        });
      } else click(50, 120);
      await vi.waitFor(() => expect(labels()).toEqual([label]));
      expect(env.pixelOf('layer', 'photo', 101, 120)).toEqual(before);

      act(() => {
        hook.result.current.interaction.onPointerDown(at('pointerdown', 150, 120, { shiftKey: true }));
        // The line has both its ends: a twitch before the release adds nothing.
        hook.result.current.interaction.onPointerMove(at('pointermove', 150, 170, { shiftKey: true }));
        hook.result.current.interaction.endPointer(at('pointerup', 150, 170, { shiftKey: true }));
      });
      await vi.waitFor(() => expect(labels()).toEqual([label, label]));
      if (tool !== 'sponge') expect(env.pixelOf('layer', 'photo', 101, 120)).not.toEqual(before);
      if (tool === 'clone') expect(env.pixelOf('layer', 'photo', 101, 120).slice(0, 3)).toEqual([10, 200, 10]);
      expect(env.pixelOf('layer', 'photo', 150, 165)).toEqual(GRAY);

      act(() => useEditorStore.getState().undo());
      expect(labels()).toEqual([label]);
      expect(env.pixelOf('layer', 'photo', 101, 120)).toEqual(before);
      hook.unmount();
    });

  it('offers All layers once when This layer has nothing to copy, and Clone works after taking it', () => {
    const { env, hook, click, showToast } = setup('clone');
    act(() => useEditorStore.getState().addLayer({ name: 'Retouch' }));
    const top = useEditorStore.getState().document!.activeLayerId!;
    env.fillLayer(top, [0, 0, 0, 0]);
    act(() => useEditorStore.getState().setCloneSource({ documentId: useEditorStore.getState().document!.id, point: { x: 40, y: 30 } }));
    click(100, 120);
    click(110, 120);
    const offers = showToast.mock.calls.filter(([message]) => message === paintStrokeCopy.sourceEmpty);
    expect(offers).toHaveLength(1);
    act(() => { (offers[0]![2] as { run: () => void }).run(); });
    expect(useEditorStore.getState().toolOptions.cloneSampleMerged).toBe(true);
    expect(env.pixelOf('layer', 'photo', 100, 120)).toEqual(GRAY);
    hook.unmount();
  });

  it('Spot Healing on an empty layer offers All layers beside its own refusal', async () => {
    const { env, hook, click, showToast } = setup('heal');
    act(() => useEditorStore.getState().addLayer({ name: 'Retouch' }));
    env.fillLayer(useEditorStore.getState().document!.activeLayerId!, [0, 0, 0, 0]);
    click(100, 120);
    await vi.waitFor(() => expect(showToast).toHaveBeenCalled());
    const [message, , action] = showToast.mock.calls.at(-1)!;
    expect(message).toBe(paintStrokeCopy.healBoundedSourceRefusal);
    expect((action as { label: string }).label).toBe(paintStrokeCopy.sampleAllLayers);
    act(() => { (action as { run: () => void }).run(); });
    expect(useEditorStore.getState().toolOptions.cloneSampleMerged).toBe(true);
    hook.unmount();
  });

  const selectBox = () => act(() => useEditorStore.getState().applySelection(
    rasterizeRectangle({ x: 10, y: 10, w: 40, h: 40 }, { width: 200, height: 200, antialias: false }), 'replace', 'Marquee select'));

  it.each(['brush', 'pencil', 'eraser', 'dodgeBurn', 'sponge', 'blurSharpen', 'smudge', 'clone', 'heal', 'liquify', 'bucket'] as const)(
    'says once that the selection is why %s changed nothing outside it, and offers Deselect', async (tool) => {
      const { env, hook, click, showToast } = setup(tool, { liquifySize: 16 });
      if (tool === 'bucket') {
        // A band below the box, so a fill from outside cannot flow into it.
        const pixels = env.ensureLayer('photo');
        for (let y = 60; y < 64; y += 1) for (let x = 0; x < SIZE; x += 1) pixels.set([0, 0, 0, 255], (y * SIZE + x) * 4);
      }
      if (tool === 'clone') act(() => useEditorStore.getState().setCloneSource({ documentId: useEditorStore.getState().document!.id, point: { x: 100, y: 90 } }));
      selectBox();
      const { history } = useEditorStore.getState();
      const told = () => showToast.mock.calls.filter(([message]) => message === paintStrokeCopy.selectionLimitsPainting);
      click(120, 120);
      click(140, 120);
      await vi.waitFor(() => expect(told()).toHaveLength(1));
      expect(useEditorStore.getState().history).toBe(history);

      const { label, run } = told()[0]![2] as { label: string; run: () => void };
      expect(label).toBe('Deselect');
      act(run);
      expect(useEditorStore.getState().document!.selection).toBeNull();
      hook.unmount();
    });

  it('stays quiet about the selection when the stroke, a mirrored copy or a Shift-click line reaches it', () => {
    const { hook, click, at, showToast } = setup('brush');
    const told = () => showToast.mock.calls.filter(([message]) => message === paintStrokeCopy.selectionLimitsPainting).length;
    const drag = (points: readonly (readonly [number, number])[]) => act(() => {
      hook.result.current.interaction.onPointerDown(at('pointerdown', ...points[0]!));
      points.slice(1).forEach((point) => hook.result.current.interaction.onPointerMove(at('pointermove', ...point)));
      hook.result.current.interaction.endPointer(at('pointerup', ...points.at(-1)!));
    });
    selectBox();
    // Right across the box between two reported points, and back out.
    drag([[30, 120], [30, 0], [120, 0]]);
    expect(told()).toBe(0);
    act(() => useEditorStore.getState().updateToolOptions({ symmetryMode: 'vertical' }));
    click(170, 30);
    expect(told()).toBe(0);
    act(() => useEditorStore.getState().updateToolOptions({ symmetryMode: 'off' }));
    click(120, 30);
    expect(told()).toBe(1);
    // Paint landing in the box starts a new series.
    click(30, 30);
    click(120, 30);
    expect(told()).toBe(2);
    hook.unmount();
  });

  it.each([
    ['brush', { brushOpacity: 0 }, 1], ['eraser', { brushOpacity: 0 }, 1], ['clone', { brushOpacity: 0 }, 1], ['bucket', { fillOpacity: 0 }, 1],
    ['dodgeBurn', { dodgeBurnExposure: 0 }, 0], ['sponge', { spongeRate: 0 }, 0],
    ['blurSharpen', { blurSharpenRate: 0 }, 0], ['smudge', { smudgeRate: 0 }, 0], ['liquify', { liquifyStrength: 0 }, 0],
  ] as const)('does not blame the selection when %s is at 0%%', async (tool, options, own) => {
    const usual = useEditorStore.getState().toolOptions;
    const { hook, click, showToast } = setup(tool, { liquifySize: 16, ...options });
    if (tool === 'clone') act(() => useEditorStore.getState().setCloneSource({ documentId: useEditorStore.getState().document!.id, point: { x: 100, y: 90 } }));
    selectBox();
    click(120, 120);
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 60); }); });
    const said = showToast.mock.calls.map(([message]) => message);
    hook.unmount();
    act(() => useEditorStore.setState({ toolOptions: usual }));
    expect(said).not.toContain(paintStrokeCopy.selectionLimitsPainting);
    expect(said.filter((message) => message === paintStrokeCopy.zeroOpacityNoPaint)).toHaveLength(own);
  });

  it('waits for a large photo\'s stroke to land before it says anything, and follows the painted line, not the pointer', async () => {
    const { hook, at, showToast } = setup('brush');
    const told = () => showToast.mock.calls.filter(([message]) => message === paintStrokeCopy.selectionLimitsPainting).length;
    const stroke = (points: readonly (readonly [number, number])[], shiftKey = false) => {
      hook.result.current.interaction.onPointerDown(at('pointerdown', ...points[0]!));
      points.slice(1).forEach((point) => hook.result.current.interaction.onPointerMove(at('pointermove', ...point, { shiftKey })));
      hook.result.current.interaction.endPointer(at('pointerup', ...points.at(-1)!, { shiftKey }));
    };
    const settled = () => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 90); }); });
    selectBox();
    // Shift holds the line at y 30, through the box, while the pointer drifts far below it.
    act(() => stroke([[100, 30], [90, 31], [70, 120], [5, 150]], true));
    expect(useEditorStore.getState().history.undoStack.at(-1)?.label).toBe('Brush stroke');
    await settled();
    expect(told()).toBe(0);
    // The pointer crosses the box, but the line Shift holds passes under it: nothing is painted.
    const { history } = useEditorStore.getState();
    act(() => stroke([[100, 120], [90, 121], [30, 30], [5, 120]], true));
    await settled();
    expect([useEditorStore.getState().history, told()]).toEqual([history, 1]);

    // A stroke whose History step comes later, as on a large photo: the pixels are still being read at the release.
    const land = { step: () => {} };
    act(() => useEditorStore.getState().selectNone());
    selectBox();
    act(() => {
      hook.result.current.interaction.onPointerDown(at('pointerdown', 120, 120));
      const done = registerPendingRasterCommit(() => {});
      land.step = () => { done(); useEditorStore.getState().addGuide('vertical', 20); };
      hook.result.current.interaction.endPointer(at('pointerup', 120, 120));
    });
    await settled();
    expect(told()).toBe(1);
    act(() => land.step());
    await settled();
    expect(told()).toBe(1);
    hook.unmount();
  });

  it.each(['smudge', 'eraser', 'dodgeBurn', 'sponge', 'blurSharpen', 'historyBrush', 'liquify'] as const)(
    'says once per layer why %s changed nothing on an empty layer, offers the photo below, and stays quiet beside a cut-out piece',
    async (tool) => {
      const { env, hook, at, showToast } = setup(tool, { liquifySize: 16 });
      const settled = () => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 90); }); });
      act(() => useEditorStore.getState().addLayer({ name: 'Empty' }));
      const emptyId = useEditorStore.getState().document!.activeLayerId!;
      env.fillLayer(emptyId, [0, 0, 0, 0]);
      if (tool === 'historyBrush') {
        act(() => useHistoryBrushStore.setState({ refusal: null, pixels: { layerId: emptyId, document: null, seeThrough: true } }));
      }
      hook.rerender();

      const drag = (x1: number, y1: number, x2: number, y2: number) => act(() => {
        hook.result.current.interaction.onPointerDown(at('pointerdown', x1, y1));
        hook.result.current.interaction.onPointerMove(at('pointermove', x2, y2));
        hook.result.current.interaction.endPointer(at('pointerup', x2, y2));
      });
      const expectedMessage = emptyLayerCopy.emptyLayer('Empty');
      const told = () => showToast.mock.calls.filter(([message]) => message === expectedMessage);

      // First drag on the empty layer changes no pixel and notifies once.
      const beforeHistory = useEditorStore.getState().history;
      drag(60, 60, 100, 80);
      await vi.waitFor(() => expect(told()).toHaveLength(1));
      expect(useEditorStore.getState().history).toBe(beforeHistory);

      // A second drag on the same empty layer stays quiet.
      drag(70, 70, 110, 90);
      await settled();
      expect(told()).toHaveLength(1);

      // Clicking the offered action selects the photo layer below.
      const action = told()[0]![2] as { label: string; run: () => void };
      expect(action.label).toBe('Select “Photo”');
      act(action.run);
      expect(useEditorStore.getState().document!.activeLayerId).toBe('photo');

      // A stroke starting beside a cut-out piece (a layer with pixels elsewhere) stays quiet.
      act(() => useEditorStore.getState().addLayer({ name: 'Cutout' }));
      const cutoutId = useEditorStore.getState().document!.activeLayerId!;
      const cutout = env.ensureLayer(cutoutId);
      cutout.fill(0);
      for (let y = 140; y < 170; y += 1) for (let x = 140; x < 170; x += 1) {
        cutout.set([200, 120, 80, 255], (y * SIZE + x) * 4);
      }
      if (tool === 'historyBrush') {
        act(() => useHistoryBrushStore.setState({ refusal: null, pixels: { layerId: cutoutId, document: null, seeThrough: true } }));
      }
      hook.rerender();
      drag(20, 20, 50, 30);
      await settled();
      expect(showToast.mock.calls.some(([message]) => message === emptyLayerCopy.emptyLayer('Cutout'))).toBe(false);

      if (tool === 'historyBrush') act(() => useHistoryBrushStore.setState({ refusal: null, pixels: null }));
      hook.unmount();
    },
  );

  it('heals along every point the browser reported, not just the last one of each frame', async () => {
    const { env, hook, at } = setup('heal');
    speck(env, 100, 60);
    act(() => {
      hook.result.current.interaction.onPointerDown(at('pointerdown', 60, 100));
      hook.result.current.interaction.onPointerMove(at('pointermove', 140, 100, { coalesced: [[80, 80], [100, 60], [120, 80], [140, 100]] }));
      hook.result.current.interaction.endPointer(at('pointerup', 140, 100));
    });
    await vi.waitFor(() => expect(labels()).toEqual(['Healing brush']));
    expect(env.pixelOf('layer', 'photo', 100, 60)[0]).toBeGreaterThan(170);
    hook.unmount();
  });

  it('brings a smoothed stroke up to a pointer held still, and shows the leash only while it lags', () => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
    const { env, hook, at } = setup('brush', { brushSmoothing: 90 });
    act(() => {
      hook.result.current.interaction.onPointerDown(at('pointerdown', 40, 100));
      hook.result.current.interaction.onPointerMove(at('pointermove', 140, 100));
    });
    expect(env.pixelOf('layer', 'photo', 138, 100)).toEqual(GRAY);
    act(() => { vi.advanceTimersByTime(17 * 2); });
    const lagging = hook.result.current.state.brushRingStateRef.current?.trail;
    expect(lagging!.x).toBeGreaterThan(40);
    expect(lagging!.x).toBeLessThan(120);
    act(() => { vi.advanceTimersByTime(17 * 80); });
    expect(env.pixelOf('layer', 'photo', 138, 100).slice(0, 3)).toEqual([255, 0, 0]);
    expect(labels()).toEqual([]);
    act(() => {
      hook.result.current.interaction.endPointer(at('pointerup', 140, 100));
      vi.advanceTimersByTime(17 * 2);
    });
    expect(labels()).toEqual(['Brush stroke']);
    expect(hook.result.current.state.brushRingStateRef.current).toBeNull();
    hook.unmount();
  });

  it('keeps a Shift-drag on its axis while the smoothed paint catches up', () => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
    const { env, hook, at } = setup('brush', { brushSmoothing: 90 });
    act(() => {
      hook.result.current.interaction.onPointerDown(at('pointerdown', 40, 100, { shiftKey: true }));
      hook.result.current.interaction.onPointerMove(at('pointermove', 90, 104, { shiftKey: true }));
      hook.result.current.interaction.onPointerMove(at('pointermove', 140, 140, { shiftKey: true }));
      vi.advanceTimersByTime(17 * 80);
    });
    expect(env.pixelOf('layer', 'photo', 138, 100).slice(0, 3)).toEqual([255, 0, 0]);
    expect(env.pixelOf('layer', 'photo', 138, 136)).toEqual(GRAY);
    act(() => hook.result.current.interaction.endPointer(at('pointerup', 140, 140, { shiftKey: true })));
    hook.unmount();
  });

  it('keeps a Shift-locked stroke on its axis while Smoothing catches up', () => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
    const { env, hook, at } = setup('brush', { brushSmoothing: 90 });
    act(() => {
      hook.result.current.interaction.onPointerDown(at('pointerdown', 40, 100));
      hook.result.current.interaction.onPointerMove(at('pointermove', 140, 130, { shiftKey: true }));
    });
    act(() => { vi.advanceTimersByTime(17 * 80); });
    expect(env.pixelOf('layer', 'photo', 138, 100).slice(0, 3)).toEqual([255, 0, 0]);
    expect(env.pixelOf('layer', 'photo', 138, 128)).toEqual(GRAY);
    act(() => { hook.result.current.interaction.endPointer(at('pointerup', 140, 130, { shiftKey: true })); });
    hook.unmount();
  });

  it('runs nothing extra with Smoothing off', () => {
    const { hook, at } = setup('brush');
    const frames = vi.spyOn(window, 'requestAnimationFrame');
    act(() => {
      hook.result.current.interaction.onPointerDown(at('pointerdown', 40, 100));
      hook.result.current.interaction.onPointerMove(at('pointermove', 140, 100));
    });
    expect(frames).not.toHaveBeenCalled();
    act(() => hook.result.current.interaction.endPointer(at('pointerup', 140, 100)));
    hook.unmount();
  });

  it('resizes with Ctrl+Alt+drag, keeps the ring where the press was, paints nothing, and Esc puts the brush back', () => {
    const { env, hook, at } = setup('brush');
    const size = () => useEditorStore.getState().toolOptions.brushSize;
    const keys = { ctrlKey: true, altKey: true } as const;
    act(() => {
      hook.result.current.interaction.onPointerDown(at('pointerdown', 100, 100, keys));
      hook.result.current.interaction.onPointerMove(at('pointermove', 110, 101, keys));
    });
    expect(size()).toBe(36);
    expect(hook.result.current.state.brushCursorRef.current).toEqual({ x: 100, y: 100 });
    expect(hook.result.current.state.brushRingStateRef.current?.adjusting?.label).toBe('36 px');
    const menu = { clientX: 100, clientY: 100, preventDefault: vi.fn() };
    act(() => hook.result.current.interaction.onCanvasContextMenu(menu as never));
    expect(menu.preventDefault).toHaveBeenCalled();
    expect(hook.result.current.state.layerPicker).toBeNull();

    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })); });
    expect(size()).toBe(16);
    act(() => hook.result.current.interaction.endPointer(at('pointerup', 110, 101, keys)));
    expect(size()).toBe(16);

    act(() => {
      hook.result.current.interaction.onPointerDown(at('pointerdown', 100, 100, keys));
      hook.result.current.interaction.onPointerMove(at('pointermove', 102, 120, keys));
      hook.result.current.interaction.endPointer(at('pointerup', 102, 120, keys));
    });
    expect(useEditorStore.getState().toolOptions.brushHardness).toBe(70);
    expect(size()).toBe(16);
    expect(hook.result.current.state.brushRingStateRef.current).toBeNull();
    expect(hook.result.current.state.brushCursorRef.current).toEqual({ x: 102, y: 120 });
    expect(labels()).toEqual([]);
    expect(env.pixelOf('layer', 'photo', 100, 100)).toEqual(GRAY);
    hook.unmount();
  });

  it('leaves a Mac Ctrl-click to the menu instead of painting under it', () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    const { env, hook, click } = setup('brush');
    click(100, 100, { ctrlKey: true });
    expect(env.pixelOf('layer', 'photo', 100, 100)).toEqual(GRAY);
    expect(labels()).toEqual([]);
    hook.unmount();
  });
});

describe('strokes that start off the photo or off the layer', () => {
  function setup(tool: ToolId, options: { layer?: Partial<Layer>; toolOptions?: Record<string, unknown> } = {}) {
    const env = createMemoryPaintEnvironment(64, 64);
    const layer = { ...createRasterLayer({ id: 'photo', name: 'Photo', width: 64, height: 64 }), ...options.layer } as Layer;
    env.fillLayer(layer.id, [20, 40, 60, 255]);
    const doc = createDocument({ name: 'Off-photo strokes', width: 64, height: 64, layers: [layer], activeLayerId: layer.id });
    resetStore(doc, tool);
    useEditorStore.setState({
      resourceBridge: env.bridge,
      toolOptions: { ...useEditorStore.getState().toolOptions, ...options.toolOptions },
    });
    const target = createElementTarget();
    const { result, unmount } = renderHook(() => usePaintHarness({ compositor: env.compositor, containerEl: target }));
    const drag = (points: readonly (readonly [number, number])[], keys: { shiftKey?: boolean; altKey?: boolean } = {}) => {
      const [first, ...rest] = points;
      const last = points[points.length - 1]!;
      act(() => { result.current.interaction.onPointerDown(pointerEvent('pointerdown', first![0], first![1], { target, ...keys })); });
      for (const [x, y] of rest) {
        act(() => { result.current.interaction.onPointerMove(pointerEvent('pointermove', x, y, { target, ...keys })); });
      }
      act(() => { result.current.interaction.endPointer(pointerEvent('pointerup', last[0], last[1], { target, ...keys })); });
    };
    const labels = () => useEditorStore.getState().history.undoStack.map((command) => command.label);
    return { env, layer, drag, labels, unmount };
  }

  it.each([
    ['brush', 'Brush stroke'],
    ['pencil', 'Pencil stroke'],
    ['eraser', 'Erase stroke'],
  ] as const)('%s pressed beside the photo paints from where it enters, in one Undo step', (tool, label) => {
    const { env, layer, drag, labels, unmount } = setup(tool);
    drag([[-8, 16], [20, 16]]);
    expect(env.pixelOf('layer', layer.id, 0, 16)).not.toEqual([20, 40, 60, 255]);
    expect(env.pixelOf('layer', layer.id, 18, 16)).not.toEqual([20, 40, 60, 255]);
    expect(env.pixelOf('layer', layer.id, 40, 16)).toEqual([20, 40, 60, 255]);
    expect(labels()).toEqual([label]);
    act(() => useEditorStore.getState().undo());
    expect(env.pixelOf('layer', layer.id, 0, 16)).toEqual([20, 40, 60, 255]);
    unmount();
  });

  it('a stroke that never reaches the photo changes nothing, uploads nothing and frees its backup', () => {
    const { env, layer, drag, labels, unmount } = setup('brush');
    const before = env.ensureLayer(layer.id).slice();
    drag([[-40, -40], [-34, -40], [-30, -40]]);
    expect(env.bridge.copyLayer).toHaveBeenCalledTimes(1);
    expect(env.ensureLayer(layer.id)).toEqual(before);
    expect(labels()).toEqual([]);
    expect(env.backups.size).toBe(0);
    // No whole-photo restore or upload on each move while the stroke is still outside.
    expect(env.bridge.applyCoverage).not.toHaveBeenCalled();
    expect(env.bridge.restoreLayer).not.toHaveBeenCalled();
    unmount();
  });

  it('a stroke started beside a moved layer paints that layer from its edge', () => {
    const { env, layer, drag, labels, unmount } = setup('brush', { layer: { offset: { x: 20, y: 0 } } });
    drag([[5, 10], [30, 10]]);
    expect(env.pixelOf('layer', layer.id, 0, 10)).toEqual([255, 0, 0, 255]);
    expect(env.pixelOf('layer', layer.id, 8, 10)).toEqual([255, 0, 0, 255]);
    expect(labels()).toEqual(['Brush stroke']);
    unmount();
  });

  it.each([
    ['blurSharpen', 'Blur stroke'],
    ['smudge', 'Smudge stroke'],
  ] as const)('%s pressed beside the photo works from where it enters', (tool, label) => {
    const { env, layer, drag, labels, unmount } = setup(tool, { toolOptions: { blurSharpenMode: 'blur' } });
    const pixels = env.ensureLayer(layer.id);
    for (let i = 0; i < 64 * 64; i += 1) if (i % 64 >= 10) pixels.set([220, 200, 30, 255], i * 4);
    const before = pixels.slice();
    drag([[-8, 16], [4, 16], [20, 16]]);
    expect(env.ensureLayer(layer.id)).not.toEqual(before);
    expect(labels()).toEqual([label]);
    unmount();
  });

  it('a Gradient dragged in from above the photo fills the layer', () => {
    const { env, layer, drag, labels, unmount } = setup('gradient');
    drag([[32, -10], [32, 40]]);
    expect(labels()).toEqual(['Linear gradient']);
    expect(env.pixelOf('layer', layer.id, 32, 2)).not.toEqual(env.pixelOf('layer', layer.id, 32, 38));
    unmount();
  });

  it('Alt pressed beside the photo starts nothing', () => {
    const { env, drag, labels, unmount } = setup('brush');
    drag([[-8, 16], [20, 16]], { altKey: true });
    expect(env.bridge.copyLayer).not.toHaveBeenCalled();
    expect(labels()).toEqual([]);
    unmount();
  });

  it('Clone Stamp pressed beside the photo copies from where it enters, and Option pressed there keeps the source', () => {
    const { env, layer, drag, labels, unmount } = setup('clone');
    // Red above, the photo's own colour below: row 48 is copied from row 8.
    env.ensureLayer(layer.id).set(Array.from({ length: 64 * 32 }, () => [200, 0, 0, 255]).flat());
    act(() => useEditorStore.getState().setCloneSource({ documentId: useEditorStore.getState().document!.id, point: { x: 16, y: 8 } }));
    drag([[-8, 40], [20, 40]], { altKey: true });
    expect(useEditorStore.getState().cloneSource?.point).toEqual({ x: 16, y: 8 });
    drag([[-8, 48], [20, 48]]);
    expect(env.pixelOf('layer', layer.id, 0, 48)).toEqual([200, 0, 0, 255]);
    expect(env.pixelOf('layer', layer.id, 40, 48)).toEqual([20, 40, 60, 255]);
    expect(labels()).toEqual(['Clone stroke']);
    act(() => useEditorStore.getState().undo());
    expect(env.pixelOf('layer', layer.id, 0, 48)).toEqual([20, 40, 60, 255]);
    unmount();
  });

  it('Bucket Fill still ignores a press beside the photo', () => {
    const { env, drag, labels, unmount } = setup('bucket');
    drag([[-8, 16], [20, 16]]);
    expect(env.bridge.copyLayer).not.toHaveBeenCalled();
    expect(labels()).toEqual([]);
    unmount();
  });

  it('Quick Mask paints from where the stroke enters the photo', () => {
    const { drag, labels, unmount } = setup('brush');
    act(() => useEditorStore.setState({ quickMaskActive: true, foregroundColor: '#ffffff' }));
    drag([[-8, 16], [20, 16]]);
    expect(labels()).toEqual(['Quick mask paint']);
    unmount();
  });
});

describe('Shift with Brush: joined lines and the straight-axis lock', () => {
  function setup(toolOptions: Record<string, unknown> = {}) {
    const env = createMemoryPaintEnvironment(64, 64);
    const layer = createRasterLayer({ id: 'photo', name: 'Photo', width: 64, height: 64 });
    const doc = createDocument({ name: 'Shift strokes', width: 64, height: 64, layers: [layer], activeLayerId: layer.id });
    resetStore(doc, 'brush');
    useDocumentTabsStore.setState({ activeTabId: null, busy: false, transitioning: false });
    useEditorStore.setState({
      resourceBridge: env.bridge,
      canvasSize: { width: 64, height: 64, dpr: 1 },
      toolOptions: { ...useEditorStore.getState().toolOptions, ...toolOptions },
    });
    const target = createElementTarget();
    const focus = vi.spyOn(globalThis.document, 'hasFocus').mockReturnValue(true);
    const { result, unmount } = renderHook(() => {
      const straight = useStraightPaintGesture({
        enabled: true,
        containerRef: useRef(target),
        spacePressedRef: useRef(false),
        tabOperationBusyRef: useRef(false),
      });
      return { ...usePaintHarness({ compositor: env.compositor, containerEl: target, straight: straight.gesture }), preview: straight.preview };
    });
    const down = (x: number, y: number, shiftKey = false) => act(() => {
      result.current.interaction.onPointerDown(pointerEvent('pointerdown', x, y, { target, shiftKey }));
    });
    const move = (x: number, y: number, shiftKey = false) => act(() => {
      result.current.interaction.onPointerMove(pointerEvent('pointermove', x, y, { target, shiftKey }));
    });
    const up = (x: number, y: number, shiftKey = false) => act(() => {
      result.current.interaction.endPointer(pointerEvent('pointerup', x, y, { target, shiftKey }));
    });
    return {
      result, down, move, up,
      alpha: (x: number, y: number) => env.pixelOf('layer', layer.id, x, y)[3],
      steps: () => useEditorStore.getState().history.undoStack.length,
      done: () => { focus.mockRestore(); unmount(); },
    };
  }

  it('a joined line does not stamp its first point twice, and reaches the clicked point at wide spacing', () => {
    // 8 px dabs one every 12 px: 10 (already there), 22, 34, then the clicked end at 41.
    const canvas = setup({ brushOpacity: 50, brushSpacing: 150 });
    canvas.down(10, 20); canvas.up(10, 20);
    const once = canvas.alpha(10, 20);
    expect(once).toBeGreaterThan(120);
    expect(once).toBeLessThan(135);
    canvas.down(41, 20, true); canvas.up(41, 20, true);
    expect(canvas.steps()).toBe(2);
    expect(canvas.alpha(10, 20)).toBe(once);
    expect(canvas.alpha(22, 20)).toBe(once);
    expect(canvas.alpha(41, 20)).toBeGreaterThan(120);
    canvas.done();
  });

  it('a joined line keeps the spacing of the stroke before it', () => {
    // The first stroke stamps at 4 and 16 and ends at 26, so the next dab is due at 28.
    const canvas = setup({ brushSpacing: 150 });
    canvas.down(4, 20); canvas.move(26, 20); canvas.up(26, 20);
    canvas.down(60, 20, true); canvas.up(60, 20, true);
    expect([4, 16, 28, 40, 52].map((x) => canvas.alpha(x, 20))).toEqual([255, 255, 255, 255, 255]);
    expect(canvas.alpha(22, 20)).toBe(0);
    canvas.done();
  });

  it('a Shift-click on the last point itself changes nothing', () => {
    const canvas = setup({ brushOpacity: 50 });
    canvas.down(10, 20); canvas.up(10, 20);
    const once = canvas.alpha(10, 20);
    canvas.down(10, 20, true); canvas.up(10, 20, true);
    expect(canvas.alpha(10, 20)).toBe(once);
    expect(canvas.steps()).toBe(1);
    canvas.done();
  });

  it('a stroke released beside the photo still offers its end to the next Shift-click', () => {
    const canvas = setup();
    canvas.down(20, 10); canvas.move(70, 10); canvas.up(70, 10);
    expect(canvas.result.current.preview.anchor).toEqual({ x: 70, y: 10 });
    canvas.down(40, 40, true); canvas.up(40, 40, true);
    // Halfway along the joining line.
    expect(canvas.alpha(55, 25)).toBe(255);
    canvas.done();
  });

  it.each([
    ['horizontal', [50, 28], [48, 20], [48, 27]],
    ['vertical', [18, 60], [10, 58], [17, 58]],
  ] as const)('a Shift-drag stays %s', (_axis, end, on, off) => {
    const canvas = setup();
    canvas.down(10, 20, true);
    // Under 3 px of travel no axis is chosen and nothing wanders.
    canvas.move(11, 21, true);
    canvas.move((10 + end[0]) / 2, (20 + end[1]) / 2, true);
    canvas.move(end[0], end[1], true);
    canvas.up(end[0], end[1], true);
    expect(canvas.alpha(on[0], on[1])).toBe(255);
    expect(canvas.alpha(off[0], off[1])).toBe(0);
    canvas.done();
  });

  it('Shift pressed during a drag locks from there, and letting go frees the stroke', () => {
    const canvas = setup();
    canvas.down(6, 10);
    canvas.move(20, 20);
    canvas.move(40, 28, true);
    expect(canvas.alpha(38, 20)).toBe(255);
    expect(canvas.alpha(38, 27)).toBe(0);
    canvas.move(50, 50);
    canvas.up(50, 50);
    expect(canvas.alpha(50, 50)).toBe(255);
    canvas.done();
  });
});

describe('Bucket Fill on a layer mask', () => {
  it('sends only the filled part, as grey, and Undo puts the mask back', () => {
    const env = createMemoryPaintEnvironment(64, 64);
    const layer = createRasterLayer({ id: 'photo', name: 'Photo', width: 64, height: 64, hasMask: true });
    env.fillMaskRect(layer.id, { x: 0, y: 0, w: 64, h: 64 }, 255);
    env.fillMaskRect(layer.id, { x: 20, y: 24, w: 6, h: 5 }, 0);
    const doc = createDocument({ name: 'Mask fill', width: 64, height: 64, layers: [layer], activeLayerId: layer.id });
    resetStore(doc, 'bucket');
    useEditorStore.setState({ resourceBridge: env.bridge, activeEditTarget: { layerId: layer.id, kind: 'mask' }, foregroundColor: '#808080' });
    const target = createElementTarget();
    const { result, unmount } = renderHook(() => usePaintHarness({ compositor: env.compositor, containerEl: target }));
    act(() => { result.current.interaction.onPointerDown(pointerEvent('pointerdown', 22, 26, { target })); });

    expect(env.pixelOf('mask', layer.id, 22, 26)[0]).toBe(128);
    expect(env.pixelOf('mask', layer.id, 10, 10)[0]).toBe(255);
    expect(env.bridge.applyCoverage).not.toHaveBeenCalled();
    const call = vi.mocked(env.bridge.applySelectionCoverage!).mock.calls[0]!;
    expect(call[1]).toBe('mask');
    expect(call[5]).toEqual({ x: 20, y: 24, w: 6, h: 5 });
    expect(call[6]).toBeNull();
    act(() => useEditorStore.getState().undo());
    expect(env.pixelOf('mask', layer.id, 22, 26)[0]).toBe(0);
    unmount();
  });
});

describe('Shift on every stroke tool, and see-through joints', () => {
  const PHOTO = 'photo';
  function setup(tool: ToolId, toolOptions: Record<string, unknown> = {}, prepare?: (env: ReturnType<typeof createMemoryPaintEnvironment>) => void) {
    const env = createMemoryPaintEnvironment(96, 96);
    const layer = createRasterLayer({ id: PHOTO, name: 'Photo', width: 96, height: 96 });
    prepare?.(env);
    const doc = createDocument({ name: 'Shift tools', width: 96, height: 96, layers: [layer], activeLayerId: layer.id });
    resetStore(doc, tool);
    useDocumentTabsStore.setState({ activeTabId: null, busy: false, transitioning: false });
    useEditorStore.setState({
      resourceBridge: env.bridge,
      canvasSize: { width: 96, height: 96, dpr: 1 },
      cloneSource: { documentId: doc.id, point: { x: 10, y: 70 } },
      toolOptions: { ...useEditorStore.getState().toolOptions, ...toolOptions },
    });
    const target = createElementTarget(96, 96);
    const focus = vi.spyOn(globalThis.document, 'hasFocus').mockReturnValue(true);
    const { result, unmount } = renderHook(() => {
      const straight = useStraightPaintGesture({
        enabled: true, containerRef: useRef(target), spacePressedRef: useRef(false), tabOperationBusyRef: useRef(false),
      });
      return usePaintHarness({ compositor: env.compositor, containerEl: target, straight: straight.gesture });
    });
    const send = (type: 'pointerdown' | 'pointermove' | 'pointerup', x: number, y: number, shiftKey: boolean) => act(() => {
      const event = pointerEvent(type, x, y, { target, shiftKey });
      if (type === 'pointerdown') result.current.interaction.onPointerDown(event);
      else if (type === 'pointermove') result.current.interaction.onPointerMove(event);
      else result.current.interaction.endPointer(event);
    });
    return {
      drag: (points: readonly (readonly [number, number])[], shift = false) => {
        points.forEach(([x, y], index) => send(index === 0 ? 'pointerdown' : 'pointermove', x, y, shift));
        send('pointerup', ...points[points.length - 1]!, shift);
      },
      send,
      coverageCalls: () => vi.mocked(env.bridge.applyCoverageRegion).mock.calls,
      pixels: () => env.ensureLayer(PHOTO).slice(),
      done: () => { focus.mockRestore(); unmount(); },
    };
  }
  /** Noise, so every retouching tool changes whatever it touches. */
  const noisy = (env: ReturnType<typeof createMemoryPaintEnvironment>) => {
    const pixels = env.ensureLayer(PHOTO);
    for (let i = 0; i < pixels.length; i += 1) pixels[i] = i % 4 === 3 ? 255 : (i * 7919 + (i >> 3) * 104729) % 256;
  };
  const changedRows = (before: Uint8Array, after: Uint8Array) => {
    const rows = new Set<number>();
    for (let i = 0; i < before.length; i += 1) if (before[i] !== after[i]) rows.add(Math.floor(i / 4 / 96));
    return [...rows].sort((a, b) => a - b);
  };
  const path = [[30, 30], [45, 33], [60, 40], [75, 48]] as const;

  it.each(['brush', 'pencil', 'eraser', 'dodgeBurn', 'sponge', 'blurSharpen', 'smudge', 'clone', 'heal'] as const)('keeps a Shift-drag level with %s', async (tool) => {
    // Healing applies its dabs one task at a time after the release.
    const settled = async () => { await act(async () => { await new Promise((resolve) => { setTimeout(resolve, tool === 'heal' ? 200 : 0); }); }); };
    const free = setup(tool, { brushSize: 8 }, noisy);
    let before = free.pixels();
    free.drag(path);
    await settled();
    expect(Math.max(...changedRows(before, free.pixels()))).toBeGreaterThan(44);
    free.done();

    const held = setup(tool, { brushSize: 8 }, noisy);
    before = held.pixels();
    held.drag(path, true);
    await settled();
    const rows = changedRows(before, held.pixels());
    expect(rows.length).toBeGreaterThan(4);
    expect(rows[0]).toBeGreaterThanOrEqual(24);
    expect(rows[rows.length - 1]).toBeLessThanOrEqual(36);
    held.done();
  });

  it('keeps a Shift-drag upright in Quick Mask, from where Shift went down, and frees it on release', () => {
    const canvas = setup('brush');
    act(() => useEditorStore.setState({ quickMaskActive: true, foregroundColor: '#ffffff' }));
    canvas.send('pointerdown', 20, 10, false);
    canvas.send('pointermove', 20, 20, false);
    canvas.send('pointermove', 30, 50, true);
    canvas.send('pointermove', 60, 80, false);
    canvas.send('pointerup', 60, 80, false);
    const selection = useEditorStore.getState().document!.selection!;
    const at = (x: number, y: number) => selectionValueAt(selection, x + 0.5, y + 0.5);
    expect(at(20, 45)).toBeGreaterThan(0.9);
    expect(at(29, 45)).toBe(0);
    expect(at(59, 79)).toBeGreaterThan(0.9);
    canvas.done();
  });

  it.each(['blurSharpen', 'smudge', 'clone', 'heal'] as const)('still draws a sloping Shift-click line with %s', async (tool) => {
    const canvas = setup(tool, { brushSize: 8 }, noisy);
    const settled = async () => { await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 200); }); }); };
    // A Smudge press alone moves no paint, so the first stroke travels a little.
    canvas.drag([[24, 30], [30, 30]]);
    await settled();
    const before = canvas.pixels();
    canvas.drag([[75, 48]], true);
    await settled();
    expect(Math.max(...changedRows(before, canvas.pixels()))).toBeGreaterThan(44);
    canvas.done();
  });

  const maxDifference = (a: Uint8Array, b: Uint8Array) => a.reduce((most, value, index) => Math.max(most, Math.abs(value - b[index]!)), 0);
  const corners = [[20, 20], [70, 24], [64, 70], [24, 40]] as const;
  it.each([
    ['half opacity', 'brush', { brushOpacity: 50, brushHardness: 60 }],
    ['half flow', 'brush', { brushFlow: 40, brushHardness: 60 }],
    ['half both', 'brush', { brushOpacity: 60, brushFlow: 50, brushHardness: 100 }],
    ['mirrored', 'brush', { brushOpacity: 50, brushHardness: 60, symmetryMode: 'horizontal' }],
    ['pencil', 'pencil', { brushOpacity: 50, brushHardness: 100 }],
    ['eraser', 'eraser', { brushOpacity: 50, brushHardness: 60 }],
  ] as const)('joins Shift-click lines like one stroke: %s', (_label, tool, options) => {
    const grey = (env: ReturnType<typeof createMemoryPaintEnvironment>) => env.fillLayer(PHOTO, [200, 210, 220, 255]);
    const whole = { ...setup(tool, { brushSize: 14, brushSpacing: 2, ...options }, grey), start: new Uint8Array() };
    whole.start = whole.pixels();
    whole.drag(corners);
    const expected = whole.pixels();
    whole.done();

    const joined = setup(tool, { brushSize: 14, brushSpacing: 2, ...options }, grey);
    joined.drag([corners[0]]);
    for (const corner of corners.slice(1)) joined.drag([corner], true);
    const actual = joined.pixels();
    // A Shift-click always puts a dab on the clicked point, which a drag only does when the spacing
    // lands there, so a hard rim can differ by a pixel; inside it nothing may be painted twice.
    const base = whole.start;
    const strength = (pixels: Uint8Array) => maxDifference(pixels, base);
    expect(strength(actual)).toBeLessThanOrEqual(strength(expected) + 3);
    if (tool !== 'pencil' && options.brushHardness !== 100) expect(maxDifference(actual, expected)).toBeLessThanOrEqual(10);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(4);
    act(() => useEditorStore.getState().undo());
    act(() => useEditorStore.getState().redo());
    expect(joined.pixels()).toEqual(actual);
    joined.done();
  });

  it('does not dodge the end of the last stroke again under a Shift-click line', () => {
    const canvas = setup('dodgeBurn', { brushSize: 14 }, noisy);
    canvas.drag([[20, 20], [40, 20]]);
    canvas.drag([[70, 20]], true);
    const [, , , , , rect, coverage] = canvas.coverageCalls().at(-1)!;
    const at = (x: number, y: number) => coverage[((y - rect.y) * rect.w + x - rect.x) * 4];
    expect(at(41, 20)).toBe(0);
    expect(at(60, 20)).toBe(255);
    canvas.done();
  });

  it('paints a Shift-click line in full after the colour changes', () => {
    const canvas = setup('brush', { brushOpacity: 50 }, (env) => env.fillLayer(PHOTO, [0, 0, 0, 255]));
    canvas.drag([[20, 20]]);
    act(() => useEditorStore.setState({ foregroundColor: '#00ff00' }));
    canvas.drag([[60, 20]], true);
    expect(canvas.pixels()[(20 * 96 + 21) * 4 + 1]).toBeGreaterThan(120);
    canvas.done();
  });
});
