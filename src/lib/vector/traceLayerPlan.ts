import {
  admitDocumentByteGrowth,
  admitPredictedDocumentByteGrowth,
  type AdmissionHistoryStacks,
} from '@/lib/document/documentByteAdmission';
import { estimateDocumentRetainedBytes } from '@/lib/document/documentTabs';
import { colorName } from '@/lib/shell/colorName';
import { countNoun } from '@/lib/shell/copyFormat';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import { drawnOnPhoto, planNewShapeLayer, vectorPathMapped } from '@/lib/vector/shapeSourcePlan';
import { renderVectorToPixels } from '@/lib/vector/vector';
import { getLayerAndDescendantIds, replaceLayers, type Document } from '@/model/Document';
import {
  activeLayerOf,
  createGroupLayer,
  createId,
  createRasterLayer,
  isDefaultBlendIf,
  layerSourceSize,
  type Layer,
} from '@/model/Layer';
import type { Point } from '@/model/types';
import { validateVectorContent, type VectorContent } from '@/model/VectorContent';
import { layerName } from '@/state/editorStateHelpers';
import {
  flushPendingRasterCommit,
  useEditorStore,
  type LayerResourceBridge,
} from '@/state/editorStore';
import {
  expandAncestorGroups,
  insertionIndexAboveActive,
  parentForNewLayer,
} from '@/state/layerStateHelpers';

import { TraceCancelledError, type TraceResult } from './traceTypes';
import { createVectorRasterWorker, type TraceWorkerSession } from './traceWorkerClient';

export interface TracePlacementRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface TraceSourcePlan {
  /** True when the active layer's own pixels can be sampled directly without merging other layers. */
  readonly sampleActiveLayerOnly: boolean;
  /** Destination rectangle in document coordinates where traced vectors land. */
  readonly placement: TracePlacementRect;
  /** Unlocked source layers to hide non-destructively when committing. */
  readonly hideSourceLayerIds: readonly string[];
  /** True when tracing the merged composite so the new Shapes group goes at the top of the root stack. */
  readonly insertAtRootTop: boolean;
}

export interface TracedGroupPlan {
  readonly group: Layer;
  /** Child vector layers ordered bottom-to-top (largest area at index 0). */
  readonly shapeLayers: readonly Layer[];
  readonly after: Document;
  readonly historyLabel: string;
  /** True when separate per-color layers exceeded the memory ceiling and were packed into one multi-shape layer. */
  readonly combinedForMemory: boolean;
}

/** Threshold above which off-main-thread worker rasterization beats main-thread Canvas2D setup overhead. */
const WORKER_RASTERIZE_MIN_PIXELS = 65_536;
/** Threshold above which Redo hydrates GPU textures asynchronously so large prints never stall a frame. */
const ASYNC_REDO_MIN_PIXELS = 2_000_000;

function hasClippedDependents(layers: readonly Layer[], target: Layer): boolean {
  const siblings = layers.filter((layer) => layer.parentId === target.parentId);
  const idx = siblings.findIndex((layer) => layer.id === target.id);
  return idx >= 0 && siblings[idx + 1]?.clipToBelow === true;
}

function hasLockedDescendant(document: Document, rootId: string): boolean {
  const ids = getLayerAndDescendantIds(document, rootId);
  for (const layer of document.layers) {
    if (ids.has(layer.id) && layer.locked) return true;
  }
  return false;
}

function hasPlainAncestors(layers: readonly Layer[], target: Layer): boolean {
  let parentId = target.parentId;
  while (parentId) {
    const parent = layers.find((layer) => layer.id === parentId);
    if (!parent) break;
    if (
      !parent.visible
      || parent.hasMask
      || parent.opacity !== 1
      || (parent.blendMode !== 'pass-through' && parent.blendMode !== 'normal')
      || parent.effects.some((effect) => effect.enabled)
      || parent.styles.some((style) => style.enabled)
    ) {
      return false;
    }
    parentId = parent.parentId;
  }
  return true;
}

/**
 * Decides whether Turn into Shapes should sample only the active raster layer or the full merged
 * document composite, and which unlocked source layers should be hidden non-destructively on commit.
 */
export function planTraceSource(document: Document, forceComposite = false): TraceSourcePlan {
  const active = activeLayerOf(document);
  const sampleActiveLayerOnly = !forceComposite && Boolean(
    active
    && active.type === 'raster'
    && active.visible
    && !active.vector
    && !active.text
    && !active.hasMask
    && active.rotation === 0
    && !active.quad
    && active.opacity === 1
    && active.blendMode === 'normal'
    && isDefaultBlendIf(active.blendIf)
    && !active.clipToBelow
    && !hasClippedDependents(document.layers, active)
    && hasPlainAncestors(document.layers, active)
    && active.effects.every((effect) => !effect.enabled)
    && active.styles.every((style) => !style.enabled),
  );

  if (sampleActiveLayerOnly && active) {
    return {
      sampleActiveLayerOnly: true,
      placement: { x: active.offset.x, y: active.offset.y, w: active.size.w, h: active.size.h },
      // Never hide a locked layer silently.
      hideSourceLayerIds: active.locked ? [] : [active.id],
      insertAtRootTop: false,
    };
  }

  // Composite trace: every visible unlocked root layer contributed to the traced image, so hide
  // those unlocked roots and place the new Shapes group cleanly at the top of the root stack.
  const hideSourceLayerIds: string[] = [];
  for (const layer of document.layers) {
    if (layer.parentId !== null || !layer.visible || layer.locked) continue;
    if (layer.type === 'group' && hasLockedDescendant(document, layer.id)) continue;
    hideSourceLayerIds.push(layer.id);
  }

  return {
    sampleActiveLayerOnly: false,
    placement: { x: 0, y: 0, w: document.width, h: document.height },
    hideSourceLayerIds,
    insertAtRootTop: true,
  };
}

function mapContentToRect(
  content: VectorContent,
  srcW: number,
  srcH: number,
  rect: TracePlacementRect,
): VectorContent {
  const sx = rect.w / Math.max(1, srcW);
  const sy = rect.h / Math.max(1, srcH);
  const tidy = (v: number) => Math.round(v * 100) / 100 || 0;
  const mapPoint = ({ x, y }: Point): Point => ({
    x: tidy(rect.x + x * sx),
    y: tidy(rect.y + y * sy),
  });
  return {
    shapes: content.shapes.map((shape) => ({
      ...shape,
      id: createId('shape'),
      path: vectorPathMapped(shape.path, mapPoint),
    })),
  };
}

function assembleAfterDocument(
  document: Document,
  group: Layer,
  shapeLayers: readonly Layer[],
  parentId: string | null,
  insertAtRootTop: boolean,
  hideIds: ReadonlySet<string>,
): Document {
  const hiddenApplied = hideIds.size > 0
    ? document.layers.map((layer) => (hideIds.has(layer.id) && !layer.locked ? { ...layer, visible: false } : layer))
    : document.layers;
  const baseLayers = expandAncestorGroups(hiddenApplied, parentId);
  const insertAt = insertAtRootTop ? baseLayers.length : insertionIndexAboveActive(document, parentId);
  const nextLayers = [
    ...baseLayers.slice(0, insertAt),
    group,
    ...shapeLayers,
    ...baseLayers.slice(insertAt),
  ];
  return replaceLayers(document, nextLayers, group.id);
}

/**
 * Fast, allocation-free check for whether separate per-color layers would exceed the session
 * memory ceiling (matching `planNewShapeLayer`'s 128-px tile box and `estimateDocumentRetainedBytes`
 * 8 B/px float16 billing without cloning or validating thousands of Bezier anchors during preview).
 */
export function willCombineTracedLayersForMemory(input: Readonly<{
  document: Document;
  result: TraceResult;
  placement?: TracePlacementRect;
  maxTextureSize: number;
  historyBytes?: number;
  history?: AdmissionHistoryStacks;
}>): boolean {
  const { document, result, maxTextureSize } = input;
  if (result.layers.length <= 1) return false;

  const placement: TracePlacementRect = input.placement ?? {
    x: 0,
    y: 0,
    w: document.width,
    h: document.height,
  };
  const sx = placement.w / Math.max(1, result.width);
  const sy = placement.h / Math.max(1, result.height);
  const docPixels = document.width * document.height;
  const STEP = 128;
  const ROOM = 3;

  let addedBytes = 0;
  for (const traced of result.layers) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const shape of traced.content.shapes) {
      for (const subpath of shape.path.subpaths) {
        for (const a of subpath.anchors) {
          const ax = placement.x + a.x * sx;
          const ay = placement.y + a.y * sy;
          if (ax < minX) minX = ax;
          if (ax > maxX) maxX = ax;
          if (ay < minY) minY = ay;
          if (ay > maxY) maxY = ay;
          if (a.hIn) {
            const hx = placement.x + a.hIn.x * sx;
            const hy = placement.y + a.hIn.y * sy;
            if (hx < minX) minX = hx;
            if (hx > maxX) maxX = hx;
            if (hy < minY) minY = hy;
            if (hy > maxY) maxY = hy;
          }
          if (a.hOut) {
            const hx = placement.x + a.hOut.x * sx;
            const hy = placement.y + a.hOut.y * sy;
            if (hx < minX) minX = hx;
            if (hx > maxX) maxX = hx;
            if (hy < minY) minY = hy;
            if (hy > maxY) maxY = hy;
          }
        }
      }
    }
    let layerPixels = docPixels;
    if (minX <= maxX) {
      const px = minX - ROOM;
      const py = minY - ROOM;
      const pw = maxX + ROOM - px;
      const ph = maxY + ROOM - py;
      const x = Math.floor(px / STEP) * STEP || 0;
      const y = Math.floor(py / STEP) * STEP || 0;
      const w = Math.ceil((px + pw - x) / STEP) * STEP;
      const h = Math.ceil((py + ph - y) / STEP) * STEP;
      if (w * h < docPixels && w <= maxTextureSize && h <= maxTextureSize) {
        layerPixels = w * h;
      }
    }
    addedBytes += layerPixels * 8;
  }

  const beforeRetained = estimateDocumentRetainedBytes(document);
  const verdict = admitPredictedDocumentByteGrowth({
    beforeDocument: document,
    predictedAfterRetainedBytes: beforeRetained + addedBytes,
    historyBytes: input.historyBytes ?? 0,
    additionalCommandHistoryBytes: 0,
    history: input.history,
    afterKeepsLiveSelection: true,
  });
  return !verdict.admitted;
}

/**
 * Builds the new group of vector layers (one per color, biggest at the bottom) placed right above
 * the active layer (or at root top for composite traces). When separate full-frame layers would
 * exceed the session memory ceiling (e.g. a 24 MP Photo as a print on Web's 1 GiB limit), packs
 * all colors into a single multi-shape vector layer in exact paint order so it stays razor-sharp
 * and still exports cleanly as separate SVG paths.
 */
export function buildTracedGroupPlan(input: Readonly<{
  document: Document;
  result: TraceResult;
  placement?: TracePlacementRect;
  hideSourceLayerIds?: readonly string[];
  hideSourceLayerId?: string | null;
  insertAtRootTop?: boolean;
  maxTextureSize: number;
  historyBytes?: number;
  history?: AdmissionHistoryStacks;
}>): TracedGroupPlan | null {
  const { document, result, maxTextureSize } = input;
  if (result.layers.length === 0) return null;

  const placement: TracePlacementRect = input.placement ?? {
    x: 0,
    y: 0,
    w: document.width,
    h: document.height,
  };
  const insertAtRootTop = input.insertAtRootTop === true;
  const parentId = insertAtRootTop ? null : parentForNewLayer(document);
  const groupName = layerName(document, 'Shapes');
  const group = createGroupLayer({
    name: groupName,
    width: document.width,
    height: document.height,
    parentId,
  });

  const hideIds = new Set<string>();
  if (input.hideSourceLayerId) hideIds.add(input.hideSourceLayerId);
  if (input.hideSourceLayerIds) {
    for (const id of input.hideSourceLayerIds) hideIds.add(id);
  }

  const usedNames = new Map<string, number>();
  const shapeLayers: Layer[] = [];
  const mappedContents: VectorContent[] = [];
  const docSize = { width: document.width, height: document.height };

  for (const traced of result.layers) {
    const mapped = validateVectorContent(
      mapContentToRect(traced.content, result.width, result.height, placement),
    );
    if (!mapped || mapped.shapes.length === 0) continue;
    mappedContents.push(mapped);

    const baseName = colorName(traced.color) || traced.color.toUpperCase();
    const seen = usedNames.get(baseName) ?? 0;
    usedNames.set(baseName, seen + 1);
    const childName = seen === 0 ? baseName : `${baseName} ${(seen + 1).toString()}`;

    const rawLayer = createRasterLayer({
      ...docSize,
      name: childName,
      parentId: group.id,
    });
    shapeLayers.push(planNewShapeLayer(rawLayer, mapped, maxTextureSize));
  }

  if (shapeLayers.length === 0) return null;

  const separateAfter = assembleAfterDocument(document, group, shapeLayers, parentId, insertAtRootTop, hideIds);

  // Check whether separate per-color layers fit the active host's memory admission ceiling.
  if (shapeLayers.length > 1) {
    const verdict = admitDocumentByteGrowth({
      beforeDocument: document,
      afterDocument: separateAfter,
      historyBytes: input.historyBytes ?? 0,
      history: input.history,
    });
    if (!verdict.admitted) {
      const combinedContent = validateVectorContent({
        shapes: mappedContents.flatMap((content) => content.shapes),
      });
      if (combinedContent && combinedContent.shapes.length > 0) {
        const combinedRaw = createRasterLayer({
          ...docSize,
          name: countNoun(shapeLayers.length, 'color'),
          parentId: group.id,
        });
        const combinedLayer = planNewShapeLayer(combinedRaw, combinedContent, maxTextureSize);
        const combinedAfter = assembleAfterDocument(
          document,
          group,
          [combinedLayer],
          parentId,
          insertAtRootTop,
          hideIds,
        );
        return {
          group,
          shapeLayers: [combinedLayer],
          after: combinedAfter,
          historyLabel: 'Turn into shapes',
          combinedForMemory: true,
        };
      }
    }
  }

  return {
    group,
    shapeLayers,
    after: separateAfter,
    historyLabel: 'Turn into shapes',
    combinedForMemory: false,
  };
}

function yieldMainThread(): Promise<void> {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

function rasterizeVectorSync(layer: Layer): Uint8Array {
  const { w, h } = layerSourceSize(layer);
  const rendered = drawnOnPhoto(renderVectorToPixels, layer)(layer.vector!, w, h);
  return new Uint8Array(rendered.buffer, rendered.byteOffset, rendered.byteLength);
}

async function rasterizeVectorAsync(
  layer: Layer,
  workerRasterize?: TraceWorkerSession['rasterize'],
  signal?: AbortSignal,
): Promise<Uint8Array> {
  const { w, h } = layerSourceSize(layer);
  if (workerRasterize && layer.vector && w * h >= WORKER_RASTERIZE_MIN_PIXELS) {
    const originX = Math.round(layer.offset.x) || 0;
    const originY = Math.round(layer.offset.y) || 0;
    const offscreen = await workerRasterize(layer.vector, w, h, originX, originY, signal);
    if (offscreen) return offscreen;
  }
  if (signal?.aborted) throw new TraceCancelledError();
  return rasterizeVectorSync(layer);
}

function installPixelsSync(bridge: LayerResourceBridge, layer: Layer, pixels: Uint8Array): void {
  const { w, h } = layerSourceSize(layer);
  if (bridge.replaceLayerPixelsChecked?.(layer, w, h, pixels) === true) return;
  if (bridge.installLayerPixelsChecked?.(layer, w, h, pixels) === true) return;
  throw new Error('Could not install vector layer pixels on the graphics card.');
}

async function uploadLayerPixelsAsync(
  bridge: LayerResourceBridge,
  layer: Layer,
  pixels: Uint8Array,
  signal?: AbortSignal,
): Promise<void> {
  const { w, h } = layerSourceSize(layer);
  if (signal?.aborted) throw new TraceCancelledError();
  if (bridge.installLayerPixelsCheckedAsync) {
    const ok = await bridge.installLayerPixelsCheckedAsync(layer, w, h, pixels, {
      signal,
      stripRows: 1024,
    });
    if (signal?.aborted) throw new TraceCancelledError();
    if (ok) return;
  }
  installPixelsSync(bridge, layer, pixels);
}

function disposeLayers(bridge: LayerResourceBridge, layers: readonly Layer[]): void {
  if (useEditorStore.getState().resourceBridge !== bridge) return;
  for (let i = layers.length - 1; i >= 0; i -= 1) {
    try { bridge.disposeLayer(layers[i]!.id); } catch { /* Best-effort GPU cleanup. */ }
  }
}

async function hydrateRedoLayersAsync(
  bridge: LayerResourceBridge,
  docId: string,
  layers: readonly Layer[],
  signal: AbortSignal,
): Promise<void> {
  const worker = createVectorRasterWorker();
  const installed: Layer[] = [];
  const currentLayerIds = (): ReadonlySet<string> | null => {
    if (signal.aborted) return null;
    const state = useEditorStore.getState();
    if (state.resourceBridge !== bridge || !state.document || state.document.id !== docId) return null;
    return new Set(state.document.layers.map((layer) => layer.id));
  };

  try {
    let pendingPixels: Promise<Uint8Array> | null = layers[0]?.vector
      ? rasterizeVectorAsync(layers[0]!, worker.rasterize, signal)
      : null;

    for (let i = 0; i < layers.length; i += 1) {
      const ids = currentLayerIds();
      if (!ids) {
        pendingPixels?.catch(() => undefined);
        disposeLayers(bridge, installed);
        return;
      }
      const layer = layers[i]!;
      const pixels = pendingPixels ? await pendingPixels : null;
      const nextLayer = layers[i + 1];
      pendingPixels = nextLayer?.vector
        ? rasterizeVectorAsync(nextLayer, worker.rasterize, signal)
        : null;
      const idsAfter = currentLayerIds();
      if (!idsAfter) {
        pendingPixels?.catch(() => undefined);
        disposeLayers(bridge, installed);
        return;
      }
      if (pixels && idsAfter.has(layer.id)) {
        await uploadLayerPixelsAsync(bridge, layer, pixels, signal);
        installed.push(layer);
        shopReadyPort()?.markDirty();
      }
      if (i + 1 < layers.length) await yieldMainThread();
    }
  } catch {
    const ids = currentLayerIds();
    const toDispose = ids ? installed.filter((layer) => !ids.has(layer.id)) : installed;
    disposeLayers(bridge, toDispose);
  } finally {
    worker.dispose();
  }
}

export type CommitTracedGroupOutcome =
  | { readonly ok: true; readonly groupId: string; readonly layerCount: number }
  | { readonly ok: false; readonly reason: string };

/**
 * Rasterizes all traced vector layers off the main thread, uploads them in yielding GPU slices,
 * and commits the entire group in ONE atomic Undo step with zero phantom history bytes.
 */
export async function commitTracedGroup(
  before: Document,
  plan: TracedGroupPlan,
  signal?: AbortSignal,
  options?: Readonly<{
    readonly rasterize?: TraceWorkerSession['rasterize'];
    readonly onProgress?: (fraction: number) => void;
  }>,
): Promise<CommitTracedGroupOutcome> {
  flushPendingRasterCommit();
  const store = useEditorStore.getState();
  if (store.document !== before) {
    return { ok: false, reason: 'The picture changed while shapes were being made.' };
  }

  const admission = admitDocumentByteGrowth({
    beforeDocument: before,
    afterDocument: plan.after,
    historyBytes: store.history.estimatedMemoryBytes,
    history: store.history,
  });
  if (!admission.admitted) {
    return { ok: false, reason: admission.refusal.message };
  }

  const bridge = store.resourceBridge;
  const installed: Layer[] = [];
  let totalPixels = 0;
  for (const layer of plan.shapeLayers) {
    const { w, h } = layerSourceSize(layer);
    totalPixels += w * h;
  }

  if (bridge) {
    let pendingPixels: Promise<Uint8Array> | null = plan.shapeLayers[0]?.vector
      ? rasterizeVectorAsync(plan.shapeLayers[0]!, options?.rasterize, signal)
      : null;
    try {
      for (let i = 0; i < plan.shapeLayers.length; i += 1) {
        if (signal?.aborted) {
          pendingPixels?.catch(() => undefined);
          disposeLayers(bridge, installed);
          throw new TraceCancelledError();
        }
        const layer = plan.shapeLayers[i]!;
        const pixels = pendingPixels ? await pendingPixels : null;
        // Overlap next layer's worker rasterization with this layer's GPU upload.
        const nextLayer = plan.shapeLayers[i + 1];
        pendingPixels = nextLayer?.vector
          ? rasterizeVectorAsync(nextLayer, options?.rasterize, signal)
          : null;
        if (pixels) {
          await uploadLayerPixelsAsync(bridge, layer, pixels, signal);
          installed.push(layer);
        }
        options?.onProgress?.((i + 1) / Math.max(1, plan.shapeLayers.length));
        if (i + 1 < plan.shapeLayers.length && (plan.shapeLayers.length > 4 || totalPixels > 1_000_000)) {
          await yieldMainThread();
        }
      }
    } catch (error) {
      pendingPixels?.catch(() => undefined);
      disposeLayers(bridge, installed);
      if (error instanceof TraceCancelledError) throw error;
      return {
        ok: false,
        reason: error instanceof Error ? error.message : 'Not enough graphics memory for the shapes.',
      };
    }
  }

  if (signal?.aborted) {
    if (bridge) disposeLayers(bridge, installed);
    throw new TraceCancelledError();
  }

  if (useEditorStore.getState().document !== before || useEditorStore.getState().resourceBridge !== bridge) {
    if (bridge) disposeLayers(bridge, installed);
    return { ok: false, reason: 'The picture changed while shapes were being made.' };
  }

  let activeRedoAbort: AbortController | null = null;

  const redo = () => {
    activeRedoAbort?.abort();
    activeRedoAbort = null;
    const activeBridge = useEditorStore.getState().resourceBridge;
    if (!activeBridge) return;

    if (totalPixels > ASYNC_REDO_MIN_PIXELS && activeBridge.installLayerPixelsCheckedAsync) {
      const abort = new AbortController();
      activeRedoAbort = abort;
      // Start hydration right after `setDocumentFromCommand` publishes `plan.after` synchronously.
      queueMicrotask(() => {
        void hydrateRedoLayersAsync(activeBridge, plan.after.id, plan.shapeLayers, abort.signal).finally(() => {
          if (activeRedoAbort === abort) activeRedoAbort = null;
        });
      });
      return;
    }

    const reInstalled: Layer[] = [];
    try {
      for (const layer of plan.shapeLayers) {
        if (!layer.vector) continue;
        installPixelsSync(activeBridge, layer, rasterizeVectorSync(layer));
        reInstalled.push(layer);
      }
    } catch (error) {
      disposeLayers(activeBridge, reInstalled);
      throw error;
    }
  };

  const undo = () => {
    activeRedoAbort?.abort();
    activeRedoAbort = null;
    const activeBridge = useEditorStore.getState().resourceBridge;
    if (!activeBridge) return;
    disposeLayers(activeBridge, plan.shapeLayers);
  };

  try {
    // Pass 0 for `memoryBytes`: `redo`/`undo` retain zero pixel buffers (re-rasterizing from vector
    // shapes on Redo), and `estimateDocumentRetainedBytes` already bills every live vector texture.
    const witness = useEditorStore.getState().commitCompletedDocumentResourceCommand(
      plan.historyLabel,
      before,
      plan.after,
      redo,
      undo,
      [],
      0,
    );
    if (!witness) {
      if (bridge) disposeLayers(bridge, installed);
      return { ok: false, reason: 'The picture changed before the shapes could be added.' };
    }
    return { ok: true, groupId: plan.group.id, layerCount: plan.shapeLayers.length };
  } catch (error) {
    if (bridge) disposeLayers(bridge, installed);
    return {
      ok: false,
      reason: error instanceof Error ? error.message : 'Could not add the traced shapes.',
    };
  }
}
