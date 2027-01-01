import { vi } from 'vitest';
import type { Compositor } from '@/engine/Compositor';
import { splitOpVersionedParams } from '@/engine/ops/registry';
import {
  materializeDocumentGeometryPlan,
  planDocumentGeometry,
  type DocumentGeometryOperation,
} from '@/lib/document/documentGeometry';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import type { DisplayedTransientFrameV1 } from '@/ui/canvas/agent/agentDisplayedTransientFrameInspection';
import { cutAreaMaskOnFrameV1 } from '@/ui/canvas/agent/creativePartnerGeometryAndDenoise';
import {
  createCreativePartnerCanvasSessionV1,
  type CreativePartnerCanvasDependenciesV1,
  type CreativePartnerCanvasSessionWithProgressiveV1,
} from './creativePartnerCanvasHost';

export const sessions: CreativePartnerCanvasSessionWithProgressiveV1[] = [];

function flipTopLeftToGlLowerLeft(rgba: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(rgba.length);
  const stride = width * 4;
  for (let y = 0; y < height; y++) {
    out.set(rgba.subarray((height - 1 - y) * stride, (height - y) * stride), y * stride);
  }
  return out;
}

function downsampleRgba8(src: Uint8Array, srcW: number, srcH: number, maxEdge: number): { width: number; height: number; data: Uint8Array } {
  const scale = Math.min(1, maxEdge / Math.max(srcW, srcH));
  const width = Math.max(1, Math.round(srcW * scale));
  const height = Math.max(1, Math.round(srcH * scale));
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const sy = Math.min(srcH - 1, Math.floor((y * srcH) / height));
    for (let x = 0; x < width; x++) {
      const sx = Math.min(srcW - 1, Math.floor((x * srcW) / width));
      const si = (sy * srcW + sx) * 4;
      const di = (y * width + x) * 4;
      data[di] = src[si]!;
      data[di + 1] = src[si + 1]!;
      data[di + 2] = src[si + 2]!;
      data[di + 3] = src[si + 3]!;
    }
  }
  return { width, height, data };
}

export function cropTopLeftRgba8(src: Uint8Array, srcW: number, srcH: number, x: number, y: number, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h * 4);
  for (let row = 0; row < h; row++) {
    const sy = Math.max(0, Math.min(srcH - 1, y + row));
    for (let col = 0; col < w; col++) {
      const sx = Math.max(0, Math.min(srcW - 1, x + col));
      const si = (sy * srcW + sx) * 4;
      const di = (row * w + col) * 4;
      out[di] = src[si]!;
      out[di + 1] = src[si + 1]!;
      out[di + 2] = src[si + 2]!;
      out[di + 3] = src[si + 3]!;
    }
  }
  return out;
}

export function createRealSessionHarness(options: {
  width: number;
  height: number;
  pixels?: Uint8Array;
  maxTextureSize?: number;
}) {
  const { width, height } = options;
  const initialPixels = new Uint8Array(width * height * 4);
  if (options.pixels) {
    initialPixels.set(options.pixels);
  } else {
    for (let i = 0; i < initialPixels.length; i += 4) {
      initialPixels[i] = 120;
      initialPixels[i + 1] = 130;
      initialPixels[i + 2] = 140;
      initialPixels[i + 3] = 255;
    }
  }

  const layerStore = new Map<string, { width: number; height: number; data: Uint8Array }>();
  const maskStore = new Map<string, { width: number; height: number; data: Float32Array; storageMutationGeneration: number }>();
  let previewMasks: readonly string[] = [];
  layerStore.set('base', { width, height, data: initialPixels });

  const initialDoc = createDocument({
    id: 'photo-doc',
    name: 'Photo',
    width,
    height,
    layers: [createRasterLayer({ id: 'base', name: 'Background', width, height })],
    activeLayerId: 'base',
  });
  useEditorStore.getState().setDocument(initialDoc);

  let lease = '';
  let serial = 0;
  let live: DisplayedTransientFrameV1 | null = null;
  let shownPreviewDocument: Document | null = null;
  const captures = new Set<object>();
  /** `onKeepRead` runs once, when Keep next reads the photo. `redraws`: how many of the next photo reads a redraw ends. `intact`: the stored pixels are still the ones first read. `readable`: no other edit holds the photo. */
  const reading = { redraws: 0, opened: 0, intact: true, readable: true, environmentReads: 0, onRedraw: () => {}, onKeepRead: null as (() => void) | null };
  const keepReads = () => { const changed = reading.onKeepRead; reading.onKeepRead = null; changed?.(); };

  const currentBase = () => layerStore.get('base')!;
  /**
   * The whole photo as the canvas shows it, bottom layer first: photo layers where they lie, then each effect through
   * its mask. A fill draws its color or clears what is under it; any other effect
   * makes the photo lighter or darker (or warmer or cooler) by the sum of its settings, inside the selection unless it
   * is marked to ignore it.
   */
  const composite = (doc: Document): { width: number; height: number; data: Uint8Array } => {
    const { width, height } = doc, data = new Uint8Array(width * height * 4);
    // Kept per effect: worked out again for every pixel it was a third of this file's time.
    const shifts = new Map<AdjustmentNode, readonly number[]>();
    const shift = (effect: AdjustmentNode) => {
      const { settings } = splitOpVersionedParams(effect.type, effect.params);
      const by = Math.round(12 * Math.max(-1, Math.min(1, Object.values(settings).reduce<number>((sum, value) => sum + (typeof value === 'number' ? value : 0), 0))));
      const made = effect.type === 'color-temperature' ? [by, 0, -by] : [by, by, by];
      shifts.set(effect, made);
      return made;
    };
    const recolor = (rgba: Uint8Array, at: number, effect: AdjustmentNode, share: number) => {
      const by = shifts.get(effect) ?? shift(effect);
      for (let channel = 0; channel < 3; channel++) rgba[at + channel] = Math.max(0, Math.min(255, Math.round(rgba[at + channel]! + by[channel]! * share)));
    };
    for (const layer of doc.layers) {
      if (!layer.visible) continue;
      const mask = layer.hasMask && layer.maskEnabled ? maskStore.get(layer.id) : undefined;
      const covered = (x: number, y: number) => mask
        ? mask.data[(mask.height - 1 - Math.floor((y + 0.5) * mask.height / height)) * mask.width + Math.floor((x + 0.5) * mask.width / width)]! : 1;
      const effects = layer.effects.filter(effect => effect.enabled);
      const raster = layer.type === 'raster' ? layerStore.get(layer.id) : undefined;
      if (layer.type === 'raster' && !raster) throw new Error(`The canvas has no pixels for the layer "${layer.name}".`);
      const pixel = new Uint8Array(4), clip = layer.adjustmentSelection === 'ignore' ? null : doc.selection;
      const within = (effect: AdjustmentNode, x: number, y: number) => clip && effect.selection !== 'ignore' ? clip.data[y * width + x]! : 1;
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const at = (y * width + x) * 4, share = covered(x, y) * layer.opacity;
        if (raster) {
          const sx = Math.floor((x + 0.5 - layer.offset.x) * raster.width / layer.size.w), sy = Math.floor((y + 0.5 - layer.offset.y) * raster.height / layer.size.h);
          if (sx < 0 || sy < 0 || sx >= raster.width || sy >= raster.height) continue;
          for (let channel = 0; channel < 4; channel++) pixel[channel] = raster.data[(sy * raster.width + sx) * 4 + channel]!;
          for (const effect of effects) recolor(pixel, 0, effect, within(effect, x, y));
          const top = pixel[3]! / 255 * share, under = data[at + 3]! / 255 * (1 - top), alpha = top + under;
          for (let channel = 0; channel < 3; channel++) data[at + channel] = alpha === 0 ? 0 : Math.round((pixel[channel]! * top + data[at + channel]! * under) / alpha);
          data[at + 3] = Math.round(alpha * 255);
        } else for (const effect of effects) {
          if (effect.type !== 'color-fill') recolor(data, at, effect, share * within(effect, x, y));
          else if (effect.params.transparent === true) data[at + 3] = Math.round(data[at + 3]! * (1 - share));
          else {
            const color = Number.parseInt(String(effect.params.color).slice(1), 16), fill = share * Number(effect.params.opacity);
            for (let channel = 0; channel < 3; channel++) data[at + channel] = Math.round(data[at + channel]! * (1 - fill) + (color >> 16 - 8 * channel & 255) * fill);
            data[at + 3] = Math.round(data[at + 3]! + (255 - data[at + 3]!) * fill);
          }
        }
      }
    }
    return { width, height, data };
  };
  const uploadPixels = (id: string, w: number, h: number, data: Uint8Array) => {
    layerStore.set(id, { width: w, height: h, data: new Uint8Array(data) });
  };

  const renderer = {
    caps: { maxTextureSize: options.maxTextureSize ?? 16_384 },
    resources: { getMask: (id: string) => maskStore.get(id) ?? null, isLayerResourcePaged: () => false },
    deepColorReadbackSupported: () => false,
    captureLayerResourceWitness: () => ({}),
    prepareAgentDocumentGeometryResources: async () => {},
    captureAgentDocumentGeometryResources: (plan: readonly { layerId: string; source: boolean; mask: boolean; width: number; height: number }[]) => {
      const snapshot = (role: 'resource-color' | 'resource-mask', w: number, h: number, data: Uint8Array) =>
        ({ version: 1, role, width: w, height: h, origin: 'webgl-lower-left', storage: 'rgba8', data });
      const entries = plan.map(entry => {
        const mask = maskStore.get(entry.layerId);
        return { layerId: entry.layerId,
          source: entry.source ? snapshot('resource-color', entry.width, entry.height, new Uint8Array(entry.width * entry.height * 4)) : null,
          mask: entry.mask && mask ? snapshot('resource-mask', mask.width, mask.height,
            Uint8Array.from({ length: mask.width * mask.height * 4 }, (_, i) => Math.round(255 * mask.data[i >> 2]!))) : null };
      });
      return { entries, byteLength: entries.reduce((sum, entry) => sum + (entry.source?.data.length ?? 0) + (entry.mask?.data.length ?? 0), 0) };
    },
    layerResourceWitnessMatches: () => reading.intact,
    captureLayerHistoryResourceProof: (id: string) => {
      const entry = maskStore.get(id) ?? layerStore.get(id);
      return entry && (() => (maskStore.get(id) ?? layerStore.get(id)) === entry);
    },
    layerResourceAbsent: (id: string) => !layerStore.has(id) && !maskStore.has(id),
    isContextLost: () => false,
    invalidate: vi.fn(),
    captureCompositeSample: (doc: Document, maxEdge: number) => {
      const shown = composite(doc);
      return downsampleRgba8(shown.data, shown.width, shown.height, maxEdge);
    },
    captureCompositeSampleAsync: async (doc: Document, maxEdge: number) => {
      const shown = composite(doc);
      return downsampleRgba8(shown.data, shown.width, shown.height, maxEdge);
    },
    readCompositePixelsSrgb: composite,
    readLayerPixelsSrgb: (layer: { id: string }) => {
      const entry = layerStore.get(layer.id);
      if (!entry) return null;
      keepReads();
      return { width: entry.width, height: entry.height, data: new Uint8Array(entry.data) };
    },
    readLayerPixelsSrgbAsync: async (layer: Layer) => renderer.readLayerPixelsSrgb(layer),
    uploadAndVerifyPixelsToLayerChecked: (id: string, w: number, h: number, data: Uint8Array) => { renderer.uploadPixelsToLayer(id, w, h, data); return true; },
    prepareWholeLayerPixelsAsync: async (_backupId: string, finalId: string, w: number, h: number, data: Uint8Array) => { renderer.uploadPixelsToLayer(finalId, w, h, data); return true; },
    installPreparedWholeLayerPixelsChecked: (id: string, finalId: string, w: number, h: number) => { renderer.uploadPixelsToLayer(id, w, h, layerStore.get(finalId)!.data); return true; },
    verifyLayerMatchesBackupBitExact: (id: string, backupId: string) => {
      const [now, backup] = [layerStore.get(id), layerStore.get(backupId)];
      return !!now && !!backup && now.data.every((value, i) => value === backup.data[i]);
    },
    uploadPixelsToLayer: vi.fn(uploadPixels),
    installLayerPixelsChecked: vi.fn((layer: { id: string }, w: number, h: number, data: Uint8Array) => {
      if (data.length !== w * h * 4) return false;
      uploadPixels(layer.id, w, h, data);
      return true;
    }),
    installLayerPixelsCheckedAsync: async (...args: Parameters<Compositor['installLayerPixelsChecked']>) => renderer.installLayerPixelsChecked(...args),
    disposeLayerResource: vi.fn((layerId: string) => {
      layerStore.delete(layerId);
      maskStore.delete(layerId);
    }),
    openCreativeNativeCapture: async (doc: Document) => {
      reading.opened++; keepReads();
      const raster = composite(doc);
      const glBytes = flipTopLeftToGlLowerLeft(raster.data, raster.width, raster.height);
      const ticket = {
        token: Object.freeze({}),
        width: raster.width,
        height: raster.height,
        storage: 'rgba8' as const,
        retainedBytes: glBytes.byteLength,
        glBytes,
      };
      captures.add(ticket);
      return ticket;
    },
    readCreativeNativeCaptureTileInto: async (
      rawTicket: unknown,
      req: { tile: { x: number; glY: number; width: number; height: number }; target: Uint8Array | Float32Array },
    ) => {
      const ticket = rawTicket as { width: number; glBytes: Uint8Array };
      if (reading.redraws > 0) { reading.redraws--; captures.delete(ticket); reading.onRedraw(); }
      if (!captures.has(ticket) || !(req.target instanceof Uint8Array)) return false;
      for (let row = 0; row < req.tile.height; row++) {
        const from = ((req.tile.glY + row) * ticket.width + req.tile.x) * 4;
        req.target.set(ticket.glBytes.subarray(from, from + req.tile.width * 4), row * req.tile.width * 4);
      }
      return req.tile.width * req.tile.height;
    },
    async readCreativeNativeCaptureTilesInto(
      rawTicket: unknown,
      req: { reads: readonly { tile: { x: number; glY: number; width: number; height: number }; target: Uint8Array | Float32Array }[] },
    ) {
      const counts: number[] = [];
      for (const read of req.reads) {
        const n = await (renderer as unknown as {
          readCreativeNativeCaptureTileInto: (t: unknown, r: unknown) => Promise<number | false>;
        }).readCreativeNativeCaptureTileInto(rawTicket, read);
        if (n === false) return false;
        counts.push(n);
      }
      return counts;
    },
    creativeNativeCaptureIsCurrent: (ticket: object) => captures.has(ticket),
    releaseCreativeNativeCapture: (ticket: object) => {
      captures.delete(ticket);
    },
  } as unknown as Compositor;

  const bridge = {
    copyLayerChecked: vi.fn((sourceId: string, targetId: string) => {
      const src = layerStore.get(sourceId);
      if (!src) return false;
      layerStore.set(targetId, { width: src.width, height: src.height, data: new Uint8Array(src.data) });
      return true;
    }),
    restoreLayerChecked: vi.fn((sourceId: string, targetId: string) => {
      const src = layerStore.get(sourceId);
      if (!src) return false;
      layerStore.set(targetId, { width: src.width, height: src.height, data: new Uint8Array(src.data) });
      return true;
    }),
    restoreLayer: vi.fn((sourceId: string, targetId: string) => {
      const src = layerStore.get(sourceId);
      if (src) layerStore.set(targetId, { width: src.width, height: src.height, data: new Uint8Array(src.data) });
    }),
    disposeBackup: vi.fn((id: string) => {
      layerStore.delete(id);
    }),
    disposeLayer: vi.fn((id: string) => {
      layerStore.delete(id);
      maskStore.delete(id);
    }),
    createMask: () => {},
    uploadMask: (id: string, w: number, h: number, data: Float32Array) => {
      maskStore.set(id, { width: w, height: h, data: data.slice(), storageMutationGeneration: 1 });
    },
    readMaskPixels: vi.fn(({ id }: { id: string }) => {
      const mask = maskStore.get(id);
      if (!mask) return null;
      const { width: w, height: h, data } = mask;
      const rgba = new Uint8Array(w * h * 4);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rgba[(y * w + x) * 4] = Math.round(255 * data[(h - 1 - y) * w + x]!);
      return { width: w, height: h, data: rgba };
    }),
    invalidateEffectCache: () => {},
  } as unknown as LayerResourceBridge;

  useEditorStore.getState().setResourceBridge(bridge);

  const commitDocumentGeometry = vi.fn(async (operation: DocumentGeometryOperation, afterTransform?: (after: Document) => Document, _fitViewport?: boolean, historyLabel?: string) => {
    const state = useEditorStore.getState();
    const before = state.document;
    if (!before || operation.kind !== 'crop') return;
    keepReads(); await Promise.resolve();
    if (useEditorStore.getState().document !== before) return;
    const plan = planDocumentGeometry(before, operation);
    if (plan.kind !== 'planned') return;
    const rawAfter = materializeDocumentGeometryPlan(plan, before);
    if (!rawAfter) return;
    const after = afterTransform ? afterTransform(rawAfter) : rawAfter;
    // A plain crop moves the photo layer and leaves its pixels alone. Only a turn writes new ones.
    const prevSnapshot = currentBase();
    const nextSnapshot = operation.angle ? { width: after.width, height: after.height,
      data: cropTopLeftRgba8(prevSnapshot.data, prevSnapshot.width, prevSnapshot.height, operation.x, operation.y, after.width, after.height) } : prevSnapshot;
    layerStore.set('base', nextSnapshot);
    // As on the graphics card, a crop puts every mask in a new texture.
    const masksBefore = before.layers.filter(layer => layer.hasMask).map(layer => [layer.id, maskStore.get(layer.id)!] as const);
    const uncropMasks = () => { for (const [id, mask] of masksBefore) maskStore.set(id, { ...mask }); };
    const cropMasks = () => { for (const [id, mask] of masksBefore) {
      const size = rawAfter.layers.find(layer => layer.id === id)!.sourceSize;
      if (operation.angle) {
        // A turn cuts each mask as the editor's Keep does.
        const alpha8 = Uint8Array.from({ length: mask.width * mask.height }, (_, i) => Math.round(255 * mask.data[(mask.height - 1 - Math.floor(i / mask.width)) * mask.width + i % mask.width]!));
        const cut = cutAreaMaskOnFrameV1(alpha8, mask.width, mask.height, operation, size.w, size.h)!;
        maskStore.set(id, { width: size.w, height: size.h, storageMutationGeneration: 1,
          data: Float32Array.from({ length: size.w * size.h }, (_, i) => cut[(size.h - 1 - Math.floor(i / size.w)) * size.w + i % size.w]! / 255) });
        continue;
      }
      const bottom = mask.height - operation.y - size.h;
      maskStore.set(id, { width: size.w, height: size.h, storageMutationGeneration: 1, data: Float32Array.from({ length: size.w * size.h },
        (_, i) => mask.data[(bottom + Math.floor(i / size.w)) * mask.width + operation.x + i % size.w]!) });
    } };
    cropMasks();
    const witness = state.commitCompletedDocumentResourceCommand(
      historyLabel ?? (operation.angle ? 'Straighten' : 'Crop Image'),
      before,
      after,
      () => { layerStore.set('base', nextSnapshot); cropMasks(); },
      () => { layerStore.set('base', prevSnapshot); uncropMasks(); },
    );
    return witness ?? undefined;
  });

  const denoiseCalls: Array<{ width: number; height: number; strength: number }> = [];
  const runDenoiseKernel = vi.fn(async (rgba: Uint8Array, w: number, h: number, strength: number) => {
    denoiseCalls.push({ width: w, height: h, strength });
    const smoothed = new Uint8Array(rgba.length);
    const blend = Math.min(1, strength / 64);
    for (let i = 0; i < rgba.length; i += 4) {
      // Deterministic smoothing towards 128 proportional to NLM filter parameter h.
      smoothed[i] = Math.round(rgba[i]! * (1 - blend) + 128 * blend);
      smoothed[i + 1] = Math.round(rgba[i + 1]! * (1 - blend) + 128 * blend);
      smoothed[i + 2] = Math.round(rgba[i + 2]! * (1 - blend) + 128 * blend);
      smoothed[i + 3] = rgba[i + 3]!;
    }
    return smoothed;
  });

  let onClear: (() => void) | undefined;
  const deps: CreativePartnerCanvasDependenciesV1 = {
    deferPreparation: true,
    readEnvironment: () => {
      reading.environmentReads++;
      if (!reading.readable) return null;
      const s = useEditorStore.getState();
      return s.document
        ? { document: s.document, history: s.history, renderer, bridge, documentEpoch: 1, contextGeneration: 1 }
        : null;
    },
    previewTransientDocument: vi.fn(req => {
      if (req.kind === 'show') {
        lease = `lease-${++serial}`;
        shownPreviewDocument = req.previewDocument;
        onClear = () => req.onCleared?.('owner-cleared');
        const currentDoc = useEditorStore.getState().document!;
        live = {
          lease: {},
          ownerToken: req.ownerToken,
          leaseToken: lease,
          frameSequence: serial,
          documentId: currentDoc.id,
          sourceRevision: currentDoc.revision,
          transientRenderRevision: -serial - 1,
        };
        return { code: 'shown' as const, leaseToken: lease };
      }
      if (req.leaseToken !== lease) return { code: 'stale' as const };
      live = null;
      shownPreviewDocument = null;
      for (const id of previewMasks) maskStore.delete(id);
      previewMasks = [];
      const cb = onClear;
      onClear = undefined;
      cb?.();
      return { code: 'cleared' as const };
    }),
    previewTransientResources: (request) => {
      if (!('resources' in request)) {
        for (const id of previewMasks) maskStore.delete(id);
        previewMasks = [];
        return { code: 'released' as const };
      }
      const { resources } = request;
      for (const item of resources) {
        if (item.kind === 'mask') bridge.uploadMask(item.layerId, item.width, item.height, item.data);
      }
      previewMasks = resources.map(item => item.layerId);
      return { code: 'installed' as const, installedLayerIds: previewMasks };
    },
    awaitDisplayedTransientFrame: async (_owner, token) => (live?.leaseToken === token ? live : null),
    commitDocumentGeometry,
    runDenoiseKernel,
    liveFrame: () => live,
    markDirty: vi.fn(),
    requestRegion: vi.fn(async () => null),
    previewRegion: vi.fn(),
    subscribeRuntimeInvalidation: () => () => undefined,
  };

  const session = createCreativePartnerCanvasSessionV1(deps);
  sessions.push(session);

  return {
    session,
    reading,
    layerStore,
    composite,
    maskStore,
    readMaskPixels: vi.mocked(bridge.readMaskPixels!),
    commitDocumentGeometry,
    runDenoiseKernel,
    denoiseCalls,
    shownPreview: () => shownPreviewDocument,
  };
}

export function productPhoto(width = 100, height = 80) {
  const pixels = new Uint8Array(width * height * 4), alpha = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const inside = x >= 10 && x < 46 && y >= 15 && y < 60;
    pixels.set(inside ? [60, 65, 75, 255] : [255, 255, 255, 255], (y * width + x) * 4);
    if (inside) alpha[y * width + x] = 255;
  }
  return { width, height, pixels, alpha };
}

export function createTiltedHorizonPixels(width: number, height: number, tiltDegrees: number): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  const slope = Math.tan((tiltDegrees * Math.PI) / 180);
  const cx = width / 2;
  const cy = height / 2;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const horizonY = cy + (x - cx) * slope;
      const sky = y < horizonY;
      const i = (y * width + x) * 4;
      data[i] = sky ? 215 : 42;
      data[i + 1] = sky ? 225 : 48;
      data[i + 2] = sky ? 240 : 52;
      data[i + 3] = 255;
    }
  }
  return data;
}
