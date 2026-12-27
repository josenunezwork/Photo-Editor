/** Puts quieted things on the photo, for the window of Quiet a Thing and for the command that brings its values along. */
import type { DetectedFaceCandidate } from '@/lib/pixelOps/hidePrivate/findPrivateFaces';
import { colorName } from '@/lib/shell/colorName';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import { transientLayerIdIsUncommitted } from '@/lib/shell/transientResourcePlane';
import type { Document } from '@/model/Document';
import { createId, findLayerById } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';

import { QUIET_THING_COPY as COPY } from './quietThingCopy';
import type { QuietFaceBox, QuietMaskWorkerRequest, QuietMaskWorkerResponse } from './quietThingMask.worker';
import {
  admitQuietThingKeep, buildQuietThingPlan, createQuietLayerId, expandColorRimMask, isPointOnFace,
  type QuietPhotoSample, type QuietThingAnalysis, type QuietThingMaskPayload,
} from './quietThingMath';

function toTopDownFloat(alpha8: Uint8Array): Float32Array {
  const out = new Float32Array(alpha8.length);
  for (let i = 0; i < alpha8.length; i += 1) out[i] = alpha8[i]! / 255;
  return out;
}

export function toBottomUpFloat(alpha8: Uint8Array, width: number, height: number): Float32Array {
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const src = (height - 1 - y) * width;
    const dst = y * width;
    for (let x = 0; x < width; x += 1) out[dst + x] = alpha8[src + x]! / 255;
  }
  return out;
}

export function sampleResize(sample: QuietPhotoSample, longest: number): { width: number; height: number; data: Uint8Array } {
  const { width, height, data } = sample;
  const maxSide = Math.max(width, height);
  if (longest >= maxSide) return { width, height, data: Uint8Array.from(data) };
  const scale = longest / maxSide;
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    const sy = Math.min(height - 1, Math.floor(((y + 0.5) * height) / h));
    for (let x = 0; x < w; x += 1) {
      const sx = Math.min(width - 1, Math.floor(((x + 0.5) * width) / w));
      const si = (sy * width + sx) * 4;
      const di = (y * w + x) * 4;
      out[di] = data[si]!;
      out[di + 1] = data[si + 1]!;
      out[di + 2] = data[si + 2]!;
      out[di + 3] = data[si + 3]!;
    }
  }
  return { width: w, height: h, data: out };
}

/** The faces in a picture `scaleX`, `scaleY` times the photo's size. */
export function packFaces(faces: readonly DetectedFaceCandidate[], scaleX = 1, scaleY = 1): readonly QuietFaceBox[] {
  return faces.map(({ mask, rect }) => ({
    x: rect.x * scaleX, y: rect.y * scaleY, w: rect.w * scaleX, h: rect.h * scaleY, maskW: mask.width, maskH: mask.height, maskAlpha: mask.alpha,
  }));
}

export const bytesOf = ({ data }: QuietPhotoSample): Uint8Array => new Uint8Array(data.buffer, data.byteOffset, data.byteLength);

function runMaskWorker(request: Omit<QuietMaskWorkerRequest, 'seed'> & { readonly seeds: readonly Uint8Array[] }, signal: AbortSignal): Promise<readonly Uint8Array[]> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const worker = new Worker(new URL('./quietThingMask.worker.ts', import.meta.url), { type: 'module' });
    const stop = () => { worker.terminate(); reject(new DOMException('Cancelled', 'AbortError')); };
    signal.addEventListener('abort', stop, { once: true });
    const done = () => { signal.removeEventListener('abort', stop); worker.terminate(); };
    worker.onmessage = ({ data }: MessageEvent<QuietMaskWorkerResponse>) => {
      done();
      if (data.ok) resolve(data.masks);
      else reject(new Error(data.error));
    };
    worker.onerror = () => { done(); reject(new Error('quiet-mask-worker-failed')); };
    worker.postMessage(request, request.rgba ? [request.rgba.buffer] : []);
  });
}

function disposeLayers(bridge: LayerResourceBridge, layerIds: readonly string[]): void {
  if (useEditorStore.getState().resourceBridge !== bridge) return;
  for (let i = layerIds.length - 1; i >= 0; i -= 1) {
    try { bridge.disposeLayer(layerIds[i]!); } catch { /* Best-effort GPU cleanup. */ }
  }
}

async function installFullMasksAsync(
  bridge: LayerResourceBridge,
  document: Document,
  masks: readonly QuietThingMaskPayload[],
  signal: AbortSignal,
): Promise<string[] | null> {
  const installed: string[] = [];
  try {
    for (const item of masks) {
      if (signal.aborted || useEditorStore.getState().resourceBridge !== bridge) {
        disposeLayers(bridge, installed);
        return null;
      }
      const layer = findLayerById(document.layers, item.layerId);
      if (!layer) continue;
      if (typeof bridge.installLayerMaskCheckedAsync === 'function') {
        const ok = await bridge.installLayerMaskCheckedAsync(layer, item.width, item.height, item.alpha8, { signal });
        if (!ok || signal.aborted || useEditorStore.getState().resourceBridge !== bridge) {
          if (ok) installed.push(layer.id);
          disposeLayers(bridge, installed);
          return null;
        }
        installed.push(layer.id);
      } else {
        bridge.createMask(layer, 1);
        installed.push(layer.id);
        if (bridge.uploadMaskTopDown) bridge.uploadMaskTopDown(layer.id, item.width, item.height, toTopDownFloat(item.alpha8));
        else bridge.uploadMask(layer.id, item.width, item.height, toBottomUpFloat(item.alpha8, item.width, item.height));
      }
    }
    return installed;
  } catch {
    disposeLayers(bridge, installed);
    return null;
  }
}

/**
 * GPU-backed Undo/Redo for committed masks: Undo snapshots the resident GPU mask into a backup texture (<1 ms) so
 * Redo restores directly on the GPU with zero 96 MB Float32Array allocation, falling back to CPU upload only if the
 * WebGL context changed.
 */
function buildMaskUndoRedo(
  document: Document,
  masks: readonly QuietThingMaskPayload[],
): { readonly redo: () => void; readonly undo: () => void; readonly backupIds: string[] } {
  const backupIds = masks.map((m) => createId(`quiet-bak-${m.layerId}`));
  const backedUpBridge = new Map<string, LayerResourceBridge>();

  const redo = () => {
    const bridge = useEditorStore.getState().resourceBridge;
    if (!bridge) throw new Error('The canvas backing store is unavailable for masks.');
    const installed: string[] = [];
    try {
      for (let i = 0; i < masks.length; i += 1) {
        const item = masks[i]!;
        const backupId = backupIds[i]!;
        const layer = findLayerById(document.layers, item.layerId);
        if (!layer) continue;
        if (backedUpBridge.get(item.layerId) === bridge) {
          bridge.restoreMask(backupId, item.layerId);
          installed.push(layer.id);
          backedUpBridge.delete(item.layerId);
          try { bridge.disposeBackup(backupId); } catch { /* Best-effort cleanup. */ }
        } else {
          bridge.createMask(layer, 1);
          installed.push(layer.id);
          if (bridge.uploadMaskTopDown) bridge.uploadMaskTopDown(layer.id, item.width, item.height, toTopDownFloat(item.alpha8));
          else bridge.uploadMask(layer.id, item.width, item.height, toBottomUpFloat(item.alpha8, item.width, item.height));
        }
      }
      if (useEditorStore.getState().resourceBridge !== bridge) {
        throw new Error('The canvas backing store changed while restoring masks.');
      }
    } catch (error) {
      for (const id of installed.reverse()) {
        try { bridge.disposeLayer(id); } catch { /* Preserve original error. */ }
      }
      throw error;
    }
  };

  const undo = () => {
    const bridge = useEditorStore.getState().resourceBridge;
    if (!bridge) throw new Error('The canvas backing store is unavailable for mask undo.');
    for (let i = masks.length - 1; i >= 0; i -= 1) {
      const item = masks[i]!;
      const backupId = backupIds[i]!;
      try {
        bridge.copyMask(item.layerId, backupId);
        backedUpBridge.set(item.layerId, bridge);
      } catch {
        backedUpBridge.delete(item.layerId);
      }
      bridge.disposeLayer(item.layerId);
    }
  };

  return { redo, undo, backupIds };
}

export function nameForThing(hex: string, existing: readonly { readonly name: string }[]): string {
  const color = colorName(hex)?.replace(/\b[a-z]/gu, (letter) => letter.toUpperCase());
  const base = color ? `Quiet ${color} Thing` : 'Quiet Thing';
  if (!existing.some((item) => item.name === base)) return base;
  for (let n = 2; n < 100; n += 1) {
    const candidate = `${base} ${n}`;
    if (!existing.some((item) => item.name === candidate)) return candidate;
  }
  return base;
}

/** The faces in the photo, in its own pixels, from a small copy of it. */
export async function facesIn(sample: QuietPhotoSample, { height, width }: Document, signal: AbortSignal): Promise<readonly DetectedFaceCandidate[]> {
  const frame = sampleResize(sample, 440);
  try {
    const { runFindPrivateFacesWorker } = await import('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient');
    return await runFindPrivateFacesWorker({ width: frame.width, height: frame.height, rgba: frame.data }, width, height, signal);
  } catch { return []; }
}

/** Marks the faces in `mask`, so that they are neither changed nor taken for the surroundings. */
export function excludeFaces(mask: Uint8Array, sample: QuietPhotoSample, source: Document, faces: readonly DetectedFaceCandidate[]): void {
  if (faces.length === 0) return;
  for (let y = 0; y < sample.height; y += 1) {
    const dy = ((y + 0.5) * source.height) / sample.height;
    const row = y * sample.width;
    for (let x = 0; x < sample.width; x += 1) {
      if (isPointOnFace({ x: ((x + 0.5) * source.width) / sample.width, y: dy }, faces)) mask[row + x] = 1;
    }
  }
}

/** The outline of a thing with the rim its color leaves around it. `instead` says where another value stands. */
export function seedOfThing(sample: QuietPhotoSample, thing: Float32Array, analysis: QuietThingAnalysis, excludeMask: Uint8Array, instead: (at: number) => number | null = () => null): Uint8Array {
  return Uint8Array.from(expandColorRimMask(sample, thing, analysis, excludeMask), (v, i) => instead(i) ?? Math.round(Math.max(0, Math.min(1, v)) * 255));
}

export interface QuietThingsToKeep {
  readonly source: Document;
  /** The photo without its selection. */
  readonly bare: Document;
  readonly sample: QuietPhotoSample;
  readonly faces: readonly DetectedFaceCandidate[];
  readonly things: readonly { readonly name: string; readonly analysis: QuietThingAnalysis; readonly quietness: number; readonly seedAlpha8: Uint8Array }[];
}

/** One step of History. `letGo` drops the preview once there is room for the masks. Returns why the photo stays as it was. */
export async function keepQuietThings({ source, bare, sample, faces, things }: QuietThingsToKeep, signal: AbortSignal, letGo?: () => void): Promise<string | null> {
  const port = shopReadyPort();
  const full = await port?.renderer()?.readCompositeRegionPixelsSrgbAsync(bare, { x: 0, y: 0, w: source.width, h: source.height }, signal);
  port?.markDirty();
  if (signal.aborted) return COPY.changed;
  const masks = await runMaskWorker({
    width: source.width, height: source.height, rgba: full ? bytesOf(full) : null,
    seeds: things.map((thing) => thing.seedAlpha8), seedRgba: bytesOf(sample), seedWidth: sample.width, seedHeight: sample.height,
    faces: packFaces(faces),
  }, signal);
  const store = useEditorStore.getState();
  if (signal.aborted || store.document !== source) return COPY.changed;

  const plan = buildQuietThingPlan(source, things.map(({ analysis, name, quietness }, i) => ({ layerId: createQuietLayerId('quiet'), name, analysis, quietness, alpha8: masks[i]! })));
  if (plan.masks.length === 0 || plan.masks.some(({ layerId }) => !transientLayerIdIsUncommitted(source, layerId))) return COPY.unavailable;
  const admission = admitQuietThingKeep({ beforeDocument: source, plan, historyBytes: store.history.estimatedMemoryBytes, history: store.history });
  if (!admission.admitted) return admission.refusal.message;

  letGo?.();
  const { resourceBridge: bridge } = useEditorStore.getState();
  const installedIds = bridge && await installFullMasksAsync(bridge, plan.after, plan.masks, signal);
  if (!bridge || !installedIds) return COPY.unavailable;
  if (signal.aborted || useEditorStore.getState().document !== source || useEditorStore.getState().resourceBridge !== bridge) {
    disposeLayers(bridge, installedIds);
    return COPY.changed;
  }
  const { redo, undo, backupIds } = buildMaskUndoRedo(plan.after, plan.masks);
  const memoryBytes = plan.masks.reduce((sum, mask) => sum + mask.alpha8.byteLength, 0);
  const witness = useEditorStore.getState().commitCompletedDocumentResourceCommand(COPY.title, source, plan.after, redo, undo, backupIds, memoryBytes,
    plan.lastLayerId ? { selectedLayerIdsAfter: [plan.lastLayerId] } : undefined);
  if (!witness) {
    disposeLayers(bridge, installedIds);
    return COPY.changed;
  }
  port?.markDirty();
  return null;
}
