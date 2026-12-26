import { admitDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import { drawnOnPhoto, planNewShapeLayer, vectorPathMapped } from '@/lib/vector/shapeSourcePlan';
import { renderVectorToPixels } from '@/lib/vector/vector';
import { replaceLayers, type Document } from '@/model/Document';
import { createGroupLayer, createId, createRasterLayer, layerSourceSize, type Layer } from '@/model/Layer';
import type { Point } from '@/model/types';
import { validateVectorContent, type VectorContent, type VectorShape } from '@/model/VectorContent';
import { layerName } from '@/state/editorStateHelpers';
import {
  flushPendingRasterCommit,
  useEditorStore,
  type LayerResourceBridge,
} from '@/state/editorStore';
import { insertionIndexAboveActive, parentForNewLayer } from '@/state/layerStateHelpers';

import { ColoringPageCancelledError, type ColoringPageResult } from './coloringPageTypes';

export interface ColoringPageGroupPlan {
  readonly group: Layer;
  /** Child vector layers ordered bottom-to-top (`Paper`, optional `Finished colors`, `Inner lines`/`Field lines`, `Outlines`/`Numbers`). */
  readonly vectorLayers: readonly Layer[];
  readonly after: Document;
  readonly historyLabel: string;
}

/** Above this total pixel count across committed layers, Redo hydrates layers asynchronously to avoid frame stalls. */
const ASYNC_REDO_PIXEL_THRESHOLD = 4_500_000;

function round2(v: number): number {
  return Math.round(v * 100) / 100 || 0;
}

/** Scales vector paths and stroke widths from working space (`0..srcW, 0..srcH`) to document space (`0..docW, 0..docH`). */
export function scaleVectorContentToDocument(
  content: VectorContent,
  srcW: number,
  srcH: number,
  docW: number,
  docH: number,
): VectorContent {
  const sx = docW / Math.max(1, srcW);
  const sy = docH / Math.max(1, srcH);
  const strokeScale = (sx + sy) * 0.5;
  const mapPoint = ({ x, y }: Point): Point => ({ x: round2(x * sx), y: round2(y * sy) });

  const shapes: VectorShape[] = content.shapes.map((shape) => ({
    ...shape,
    id: createId('shape'),
    path: vectorPathMapped(shape.path, mapPoint),
    stroke: shape.stroke.enabled
      ? { ...shape.stroke, width: Math.max(0.75, round2(shape.stroke.width * strokeScale)) }
      : shape.stroke,
  }));

  return { shapes };
}

function createWhitePaperContent(docW: number, docH: number): VectorContent {
  return {
    shapes: [{
      id: createId('paper'),
      path: {
        subpaths: [{
          closed: true,
          anchors: [
            { x: 0, y: 0 },
            { x: docW, y: 0 },
            { x: docW, y: docH },
            { x: 0, y: docH },
          ],
        }],
      },
      fill: { color: '#ffffff', alpha: 1, enabled: true },
      stroke: { color: '#000000', alpha: 0, width: 0, enabled: false },
    }],
  };
}

/**
 * Estimates the real JS-heap memory retained by the History command for these vector layers.
 * Because `undo` disposes GPU textures and `redo` re-rasterizes from `layer.vector`, History holds
 * ZERO pixel buffers — only the lightweight vector geometry. Billing `w * h * 4` here would
 * double-bill ~330 MB on a 24 MP photo and falsely lock out the user's very next edit.
 */
export function estimateVectorLayersHistoryBytes(layers: readonly Layer[]): number {
  let bytes = 4096;
  for (const layer of layers) {
    bytes += 512;
    const vector = layer.vector;
    if (!vector) continue;
    for (const shape of vector.shapes) {
      bytes += 256;
      for (const sub of shape.path.subpaths) {
        bytes += 64 + sub.anchors.length * 128;
      }
    }
  }
  return bytes;
}

/**
 * Builds the editable vector layer group for a Coloring Page or Paint by Numbers result.
 * Every contour and field number is emitted as its own `VectorShape` so individual lines and numbers
 * can be moved or deleted with Direct Select. The source photo stays intact underneath; one Undo
 * removes the whole group cleanly.
 */
export function buildColoringPageGroupPlan(input: Readonly<{
  document: Document;
  result: ColoringPageResult;
  maxTextureSize: number;
  /** Whether to include the optional hidden `Finished colors` vector layer in Paint by Numbers. */
  includeFinishedColors?: boolean;
}>): ColoringPageGroupPlan | null {
  const { document, result, maxTextureSize } = input;
  const docSize = { width: document.width, height: document.height };
  const parentId = parentForNewLayer(document);
  const baseTitle = result.kind === 'paint-by-numbers' ? 'Paint by Numbers' : 'Coloring Page';
  const group = createGroupLayer({
    name: layerName(document, baseTitle),
    width: document.width,
    height: document.height,
    parentId,
  });

  const vectorLayers: Layer[] = [];
  const pushVectorLayer = (name: string, content: VectorContent, visible = true) => {
    const validated = validateVectorContent(content);
    if (!validated || validated.shapes.length === 0) return;
    const raw = createRasterLayer({ ...docSize, name, parentId: group.id, visible });
    const planned = planNewShapeLayer(raw, validated, maxTextureSize);
    vectorLayers.push(planned);
  };

  // 1. White paper backdrop (can be hidden for transparent line art export).
  pushVectorLayer('Paper', createWhitePaperContent(document.width, document.height), true);

  if (result.kind === 'paint-by-numbers') {
    // 2. Optional hidden finished color fills layer (toggle visibility in Layers to preview the painted result).
    if (input.includeFinishedColors !== false && result.colorFills.shapes.length > 0) {
      pushVectorLayer(
        'Finished colors',
        scaleVectorContentToDocument(result.colorFills, result.width, result.height, document.width, document.height),
        false,
      );
    }

    // 3. Crisp closed field lines (each contour is its own VectorShape for individual editing).
    const scaledInner = scaleVectorContentToDocument(result.innerLines, result.width, result.height, document.width, document.height);
    const scaledOuter = scaleVectorContentToDocument(result.outerLines, result.width, result.height, document.width, document.height);
    const mergedLines: VectorContent = { shapes: [...scaledInner.shapes, ...scaledOuter.shapes] };
    pushVectorLayer('Field lines', mergedLines, true);

    // 4. Vector numbers layer (each number is its own VectorShape so it can be moved or deleted individually).
    if (result.numberLines.shapes.length > 0) {
      pushVectorLayer(
        'Numbers',
        scaleVectorContentToDocument(result.numberLines, result.width, result.height, document.width, document.height),
        true,
      );
    }
  } else {
    // Coloring Page: thinner interior lines layer below strong outer outlines layer.
    if (result.innerLines.shapes.length > 0) {
      pushVectorLayer(
        'Inner lines',
        scaleVectorContentToDocument(result.innerLines, result.width, result.height, document.width, document.height),
        true,
      );
    }
    if (result.outerLines.shapes.length > 0) {
      pushVectorLayer(
        'Outlines',
        scaleVectorContentToDocument(result.outerLines, result.width, result.height, document.width, document.height),
        true,
      );
    }
  }

  if (vectorLayers.length <= 1) return null;

  const insertAt = insertionIndexAboveActive(document, parentId);
  const nextLayers = [
    ...document.layers.slice(0, insertAt),
    group,
    ...vectorLayers,
    ...document.layers.slice(insertAt),
  ];
  const after = replaceLayers(document, nextLayers, group.id);

  return {
    group,
    vectorLayers,
    after,
    historyLabel: baseTitle,
  };
}

function nextFrame(): Promise<void> {
  return new Promise<void>((resolve) => {
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => resolve());
    } else {
      setTimeout(resolve, 0);
    }
  });
}

function isSolidWhitePaperLayer(layer: Layer, w: number, h: number): boolean {
  const shapes = layer.vector?.shapes;
  if (!shapes || shapes.length !== 1) return false;
  const shape = shapes[0]!;
  if (!shape.fill.enabled || shape.fill.color !== '#ffffff' || shape.fill.alpha < 1 || shape.stroke.enabled) {
    return false;
  }
  const sub = shape.path.subpaths[0];
  if (!sub || !sub.closed || sub.anchors.length !== 4) return false;
  const [a0, a1, a2, a3] = sub.anchors;
  return a0!.x === 0 && a0!.y === 0
    && Math.abs(a1!.x - w) <= 1 && a1!.y === 0
    && Math.abs(a2!.x - w) <= 1 && Math.abs(a2!.y - h) <= 1
    && a3!.x === 0 && Math.abs(a3!.y - h) <= 1;
}

function rasterizeVectorLayer(layer: Layer): { readonly w: number; readonly h: number; readonly pixels: Uint8Array } | null {
  if (!layer.vector) return null;
  const { w, h } = layerSourceSize(layer);
  if (isSolidWhitePaperLayer(layer, w, h)) {
    const pixels = new Uint8Array(w * h * 4);
    pixels.fill(255);
    return { w, h, pixels };
  }
  const rendered = drawnOnPhoto(renderVectorToPixels, layer)(layer.vector, w, h);
  return {
    w,
    h,
    pixels: new Uint8Array(rendered.buffer, rendered.byteOffset, rendered.byteLength),
  };
}

function installVectorLayerSync(bridge: LayerResourceBridge, layer: Layer): void {
  const raster = rasterizeVectorLayer(layer);
  if (!raster) return;
  if (bridge.replaceLayerPixelsChecked?.(layer, raster.w, raster.h, raster.pixels) === true) return;
  if (bridge.installLayerPixelsChecked?.(layer, raster.w, raster.h, raster.pixels) === true) return;
  throw new Error('Could not draw the vector layer on the graphics card.');
}

async function installVectorLayerAsync(
  bridge: LayerResourceBridge,
  layer: Layer,
  signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted) throw new ColoringPageCancelledError();
  const raster = rasterizeVectorLayer(layer);
  if (!raster) return;
  if (signal?.aborted) throw new ColoringPageCancelledError();

  if (bridge.installLayerPixelsCheckedAsync) {
    const ok = await bridge.installLayerPixelsCheckedAsync(layer, raster.w, raster.h, raster.pixels, {
      ...(signal ? { signal } : {}),
      stripRows: 256,
    });
    if (signal?.aborted) throw new ColoringPageCancelledError();
    if (ok) return;
  }
  if (bridge.replaceLayerPixelsChecked?.(layer, raster.w, raster.h, raster.pixels) === true) return;
  if (bridge.installLayerPixelsChecked?.(layer, raster.w, raster.h, raster.pixels) === true) return;
  throw new Error('Could not draw the vector layer on the graphics card.');
}

function disposeLayers(bridge: LayerResourceBridge, layers: readonly Layer[]): void {
  if (useEditorStore.getState().resourceBridge !== bridge) return;
  for (let i = layers.length - 1; i >= 0; i -= 1) {
    try { bridge.disposeLayer(layers[i]!.id); } catch { /* Best-effort GPU cleanup. */ }
  }
}

export type CommitColoringPageOutcome =
  | { readonly ok: true; readonly groupId: string; readonly layerCount: number }
  | { readonly ok: false; readonly reason: string };

/**
 * Installs all vector layers onto the GPU using non-blocking strip uploads (yielding between layers so
 * 24 MP photos never freeze) and commits the group in ONE atomic Undo step.
 */
export async function commitColoringPageGroup(
  before: Document,
  result: ColoringPageResult,
  maxTextureSize: number,
  signal?: AbortSignal,
): Promise<CommitColoringPageOutcome> {
  flushPendingRasterCommit();
  const store = useEditorStore.getState();
  if (store.document !== before) {
    return { ok: false, reason: 'The photo changed while the coloring page was being made.' };
  }

  let plan = buildColoringPageGroupPlan({
    document: before,
    result,
    maxTextureSize,
    includeFinishedColors: true,
  });
  if (!plan) {
    return { ok: false, reason: 'There were no outlines to keep for this photo.' };
  }

  let admission = admitDocumentByteGrowth({
    beforeDocument: before,
    afterDocument: plan.after,
    historyBytes: store.history.estimatedMemoryBytes,
    history: store.history,
  });
  if (!admission.admitted && result.kind === 'paint-by-numbers') {
    const compactPlan = buildColoringPageGroupPlan({
      document: before,
      result,
      maxTextureSize,
      includeFinishedColors: false,
    });
    if (compactPlan) {
      const compactAdmission = admitDocumentByteGrowth({
        beforeDocument: before,
        afterDocument: compactPlan.after,
        historyBytes: store.history.estimatedMemoryBytes,
        history: store.history,
      });
      if (compactAdmission.admitted) {
        plan = compactPlan;
        admission = compactAdmission;
      }
    }
  }
  if (!admission.admitted) {
    return { ok: false, reason: admission.refusal.message };
  }

  const bridge = store.resourceBridge;
  const installed: Layer[] = [];

  if (bridge) {
    try {
      for (let i = 0; i < plan.vectorLayers.length; i += 1) {
        if (signal?.aborted) {
          disposeLayers(bridge, installed);
          throw new ColoringPageCancelledError();
        }
        const layer = plan.vectorLayers[i]!;
        await installVectorLayerAsync(bridge, layer, signal);
        installed.push(layer);
        if (i + 1 < plan.vectorLayers.length) {
          await nextFrame();
        }
      }
    } catch (error) {
      disposeLayers(bridge, installed);
      if (error instanceof ColoringPageCancelledError) throw error;
      return {
        ok: false,
        reason: error instanceof Error ? error.message : 'Not enough graphics memory for the coloring page.',
      };
    }
  }

  if (signal?.aborted) {
    if (bridge) disposeLayers(bridge, installed);
    throw new ColoringPageCancelledError();
  }

  if (useEditorStore.getState().document !== before || useEditorStore.getState().resourceBridge !== bridge) {
    if (bridge) disposeLayers(bridge, installed);
    return { ok: false, reason: 'The photo changed before the coloring page could be kept.' };
  }

  const committedLayers = plan.vectorLayers;
  const historyBytes = estimateVectorLayersHistoryBytes(committedLayers);
  const totalPixels = committedLayers.reduce((sum, l) => {
    const { w, h } = layerSourceSize(l);
    return sum + w * h;
  }, 0);

  let redoAbort: AbortController | null = null;

  const redo = () => {
    redoAbort?.abort();
    redoAbort = null;
    const activeBridge = useEditorStore.getState().resourceBridge;
    if (!activeBridge) return;

    // On large (e.g. 24 MP) documents, hydrate layers asynchronously across frames with non-blocking
    // strip uploads so Redo never stalls the window for >100 ms; Undo cancels any pending frame cleanly.
    if (totalPixels > ASYNC_REDO_PIXEL_THRESHOLD && activeBridge.installLayerPixelsCheckedAsync) {
      const controller = new AbortController();
      redoAbort = controller;
      void (async () => {
        const reInstalled: Layer[] = [];
        try {
          for (let i = 0; i < committedLayers.length; i += 1) {
            if (controller.signal.aborted || useEditorStore.getState().resourceBridge !== activeBridge) {
              disposeLayers(activeBridge, reInstalled);
              return;
            }
            const layer = committedLayers[i]!;
            await installVectorLayerAsync(activeBridge, layer, controller.signal);
            reInstalled.push(layer);
            shopReadyPort()?.markDirty();
            if (i + 1 < committedLayers.length) {
              await nextFrame();
            }
          }
        } catch {
          disposeLayers(activeBridge, reInstalled);
        } finally {
          if (redoAbort === controller) redoAbort = null;
        }
      })();
      return;
    }

    const reInstalled: Layer[] = [];
    try {
      for (const layer of committedLayers) {
        installVectorLayerSync(activeBridge, layer);
        reInstalled.push(layer);
      }
    } catch (error) {
      disposeLayers(activeBridge, reInstalled);
      throw error;
    }
  };

  const undo = () => {
    redoAbort?.abort();
    redoAbort = null;
    const activeBridge = useEditorStore.getState().resourceBridge;
    if (!activeBridge) return;
    disposeLayers(activeBridge, committedLayers);
  };

  try {
    const witness = useEditorStore.getState().commitCompletedDocumentResourceCommand(
      plan.historyLabel,
      before,
      plan.after,
      redo,
      undo,
      [],
      historyBytes,
    );
    if (!witness) {
      if (bridge) disposeLayers(bridge, installed);
      return { ok: false, reason: 'The photo changed before the coloring page could be kept.' };
    }
    return { ok: true, groupId: plan.group.id, layerCount: committedLayers.length };
  } catch (error) {
    if (bridge) disposeLayers(bridge, installed);
    return {
      ok: false,
      reason: error instanceof Error ? error.message : 'Could not keep the coloring page.',
    };
  }
}
