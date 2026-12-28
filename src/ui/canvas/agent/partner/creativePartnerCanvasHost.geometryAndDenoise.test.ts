import { graphBeforeKeptLooksV1 } from '@/ui/canvas/agent/partner/creativePartnerKeptLooks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Compositor } from '@/engine/Compositor';
import { splitOpVersionedParams } from '@/engine/ops/registry';
import { plainBackgroundCutout } from '@/lib/marketplace/plainBackgroundCutout';
import {
  materializeDocumentGeometryPlan,
  planDocumentGeometry,
  type DocumentGeometryOperation,
} from '@/lib/document/documentGeometry';
import { creativeAssignmentDraftCropFrameV1 } from '@/lib/automation/agent/creativePartner/geometryAndNoise';
import { CREATIVE_ASSIGNMENT_REPLY_COPY_V1, nameCreativeAssignmentKeepV1 } from '@/lib/automation/agent/creativePartner/replyLine';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { cloneLayerForest } from '@/state/layerStateHelpers';
import { documentAdjustmentAreaRecords } from '@/model/adjustmentAreaRecords';
import { createDocument, remapImportedDocumentIds, type Document } from '@/model/Document';
import { createAdjustmentLayer, createLayerStyle, createRasterLayer, type Layer } from '@/model/Layer';
import { createGimpshopArchive, parseGimpshopProject } from '@/lib/project/gimpshop';
import { createSelectionFromMask } from '@/model/Selection';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import type { DisplayedTransientFrameV1 } from '@/ui/canvas/agent/agentDisplayedTransientFrameInspection';
import { markAskPhotoKeepTakenOff, recordAskPhotoKeep } from '@/lib/library/askPhotoEditMemory';
import { askEarlierKeepUndoTarget, askPhotoKeepMemory, replayAskPhotoRequests } from '@/ui/automation/agentRun/creative/partner/host/askDocumentConversations';
import { resetAskAreaState, setAskMarkedArea } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';
import { askOperationChangesNothing } from '@/ui/automation/agentRun/creative/partner/useAskKeep';
import { peekAskVagueReadings } from '@/ui/automation/agentRun/creative/partner/askNextWordsChoiceReadings';
import { askPreviousDraftLine } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { buildGeometryKeepOperationV1, cutAreaMaskOnFrameV1 } from '@/ui/canvas/agent/creativePartnerGeometryAndDenoise';
import { proposeSureAutoLevel } from '@/tools/surePerspective';
import { straightenTenths } from '@/tools/sureStraighten';
import { PRODUCT_DRAFT_COPY } from './creativePartnerSubjectBackgroundCopy';
import { recordedFromHistoryV1 } from '@/lib/automation/recorded/recordedFromHistory';
import { observeRecordedTransitionV1, recordedContextsOfV1, startRecordedContextCaptureV1 } from '@/ui/panels/recorded-lazy/recordedContextCapture';
import { passTime, skippableClock } from '@/test/skippableClock';
import { waitForStateUnderLoad as waitForState } from '@/test/waitForUnderLoad';
import {
  createCreativePartnerCanvasSessionV1,
  type CreativePartnerCanvasDependenciesV1,
  type CreativePartnerCanvasSessionWithProgressiveV1,
} from './creativePartnerCanvasHost';

const subjectCutout = vi.hoisted(() => ({ compute: vi.fn() }));
vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({ computeSubjectCutout: subjectCutout.compute }));

const maskDigest = vi.hoisted(() => ({ failing: false }));
vi.mock(import('@/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan'), async original => {
  const real = await original();
  return { ...real, reviewedSelectionAlpha8DigestAsyncV1: async (...args) => maskDigest.failing ? null : real.reviewedSelectionAlpha8DigestAsyncV1(...args) };
});

const sessions: CreativePartnerCanvasSessionWithProgressiveV1[] = [];

afterEach(() => {
  for (const session of sessions.splice(0)) session.dispose();
  resetAskAreaState();
  useEditorStore.getState().setDocument(null);
  vi.clearAllMocks();
});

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

function cropTopLeftRgba8(src: Uint8Array, srcW: number, srcH: number, x: number, y: number, w: number, h: number): Uint8Array {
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

function createRealSessionHarness(options: {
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

function productPhoto(width = 100, height = 80) {
  const pixels = new Uint8Array(width * height * 4), alpha = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const inside = x >= 10 && x < 46 && y >= 15 && y < 60;
    pixels.set(inside ? [60, 65, 75, 255] : [255, 255, 255, 255], (y * width + x) * 4);
    if (inside) alpha[y * width + x] = 255;
  }
  return { width, height, pixels, alpha };
}

function createTiltedHorizonPixels(width: number, height: number, tiltDegrees: number): Uint8Array {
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

it.each(['make this area much brighter', 'make it brighter'])('keeps "%s" as a feathered adjustment and undoes it in one step', async text => {
  const width = 17, height = 11;
  const h = createRealSessionHarness({ width, height });
  const mask = new Float32Array(width * height);
  for (let x = 3; x <= 8; x++) mask[4 * width + x] = x === 3 ? 0.25 : x === 8 ? 0.5 : 1;
  const state = useEditorStore.getState();
  const document = { ...state.document!, selection: createSelectionFromMask(width, height, mask, 2) };
  useEditorStore.setState({ document });
  const pixels = h.layerStore.get('base')!.data.slice();
  expect(await h.session.admitSource(document)).toEqual({ code: 'admitted' });
  expect(h.session.client.dispatch({ type: 'submit', text, context: h.session.client.getView().inputContext }).code).toBe('accepted');
  await waitForState(() => expect(h.session.client.getView().publicationReview).not.toBeNull());

  const expected = Float32Array.from(mask, (_, index) => {
    const topDown = (height - 1 - Math.floor(index / width)) * width + index % width;
    return Math.round(mask[topDown]! * 255) / 255;
  });
  const preview = h.shownPreview()!;
  const previewLayer = preview.layers.find(layer => layer.type === 'adjustment');
  expect(previewLayer).toMatchObject({ hasMask: true, effects: [{ type: 'exposure' }] });
  expect(h.maskStore.get(previewLayer!.id)?.data).toEqual(expected);
  expect(useEditorStore.getState().document).toBe(document);
  expect(useEditorStore.getState().history).toBe(state.history);

  expect(await h.session.keep(h.session.client.getView().publicationReview!)).toMatchObject({ code: 'committed' });
  const kept = useEditorStore.getState();
  const keptLayer = kept.document?.layers.find(layer => layer.type === 'adjustment');
  expect(keptLayer).toMatchObject({ hasMask: true, effects: [{ type: 'exposure' }] });
  expect(h.maskStore.get(keptLayer!.id)).toMatchObject({ width, height, data: expected });
  expect(kept.document?.selection).toBe(document.selection);
  expect(kept.history.undoStack).toHaveLength(state.history.undoStack.length + 1);
  expect(h.layerStore.get('base')?.data).toEqual(pixels);

  kept.undo();
  expect(useEditorStore.getState().document).toBe(document);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(state.history.undoStack.length);
  expect(h.maskStore.has(keptLayer!.id)).toBe(false);
  expect(h.layerStore.get('base')?.data).toEqual(pixels);
});

describe('Ask crop, straighten and denoise end-to-end through the canvas host', () => {
  it('renders and keeps the effect before the crop on the source and the effects after it on the framed backdrop', async () => {
    const h = createRealSessionHarness({ width: 400, height: 300 });
    const before = useEditorStore.getState();
    const document = before.document!;
    expect(await h.session.admitSource(document)).toEqual({ code: 'admitted' });
    const send = async (text: string) => {
      expect(h.session.client.dispatch({ type: 'submit', text, context: h.session.client.getView().inputContext }).code).toBe('accepted');
      await waitForState(() => expect(h.session.client.getView().publicationReview).not.toBeNull());
    };
    await send('Brighten it, crop to square and warm it a little');
    const preview = h.shownPreview();
    expect(preview).toMatchObject({ width: 300, height: 300,
      layers: [{ type: 'raster', effects: [{ type: 'exposure' }] }, { type: 'adjustment', effects: [{ type: 'color-temperature' }] }],
    });
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history).toBe(before.history);
    const pixels = h.layerStore.get('base')!.data.slice();
    expect(await h.session.keep(h.session.client.getView().publicationReview!)).toMatchObject({ code: 'committed' });
    const kept = useEditorStore.getState();
    expect(kept.history.undoStack).toHaveLength(before.history.undoStack.length + 1);
    expect(kept.document?.layers.map(layer => layer.effects.map(effect => effect.type))).toEqual([['exposure'], ['color-temperature']]);
    expect(kept.document?.layers[1]?.sourceSize).toEqual({ w: 300, h: 300 });
    // j-askmarquee: neither the photo layer's kept look nor the frame's look layer is clipped by a later marquee.
    expect(kept.document?.layers[0]?.effects.map(effect => effect.selection)).toEqual(['ignore']);
    expect(kept.document?.layers[1]?.adjustmentSelection).toBe('ignore');
    kept.undo();
    expect(useEditorStore.getState().document).toBe(document);
    expect(h.layerStore.get('base')?.data).toEqual(pixels);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(before.history.undoStack.length);
  });

  it('records a kept whole-photo look on the whole photo, without asking about a selection that does not hold it', async () => {
    const h = createRealSessionHarness({ width: 400, height: 300 });
    expect(await h.session.admitSource(useEditorStore.getState().document!)).toEqual({ code: 'admitted' });
    expect(h.session.client.dispatch({ type: 'submit', text: 'Brighten it, crop to square and warm it a little', context: h.session.client.getView().inputContext }).code).toBe('accepted');
    await waitForState(() => expect(h.session.client.getView().publicationReview).not.toBeNull());
    expect(await h.session.keep(h.session.client.getView().publicationReview!)).toMatchObject({ code: 'committed' });
    const kept = useEditorStore.getState();
    const look = kept.document!.layers[1]!;
    expect(look).toMatchObject({ type: 'adjustment', hasMask: false, adjustmentSelection: 'ignore' });

    const startIndex = kept.history.undoStack.length;
    const capture = startRecordedContextCaptureV1(kept.document!.id, kept.history.undoStack);
    const side = (state: typeof kept) => ({ document: state.document, length: state.history.undoStack.length, entries: state.history.undoStack });
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (state.history.undoStack !== previous.history.undoStack) observeRecordedTransitionV1(capture, side(previous), side(state));
    });
    kept.setSelectionDirect(createSelectionFromMask(300, 300, Float32Array.from({ length: 90_000 }, (_, index) => (index % 300 < 150 ? 1 : 0))));
    kept.setEffectOpacity(look.id, look.effects[0]!.id, 0.5);
    unsubscribe();
    const { document, history } = useEditorStore.getState();
    const { steps } = recordedFromHistoryV1(history.undoStack, { startIndex, endIndex: history.undoStack.length - 1 }, recordedContextsOfV1(capture), { document: document! });
    expect(steps).toMatchObject([{ status: 'decided', binding: { kind: 'role', where: { role: 'full-frame' } } }]);
    expect(steps[0]!.candidates).toBeUndefined();
  });

  it('previews, keeps and replays the same square crop at half strength', async () => {
    const start = async () => {
      const h = createRealSessionHarness({ width: 400, height: 300 });
      expect(await h.session.admitSource(useEditorStore.getState().document!)).toEqual({ code: 'admitted' });
      return h;
    };
    const words = 'Crop to square and brighten it';
    const h = await start();
    expect(h.session.client.dispatch({ type: 'submit', text: words, context: h.session.client.getView().inputContext }).code).toBe('accepted');
    await waitForState(() => expect(h.session.client.getView().publicationReview).not.toBeNull());
    expect(h.session.client.dispatch({ type: 'set-strength', percent: 50, context: h.session.client.getView().inputContext! }).code).toBe('accepted');
    await waitForState(() => expect(h.session.client.getView()).toMatchObject({ strength: { percent: 50 }, publicationReview: expect.anything() }));
    const half = h.session.client.getView().currentDraft!.graph.operations;
    expect(half.find(operation => operation.kind === 'crop')).toMatchObject({ leftPixels: 50, rightPixels: 50, topPixels: 0, bottomPixels: 0 });
    expect(h.shownPreview()).toMatchObject({ width: 300, height: 300 });
    expect(await h.session.keep(h.session.client.getView().publicationReview!)).toMatchObject({ code: 'committed' });
    expect(useEditorStore.getState().document).toMatchObject({ width: 300, height: 300 });

    const again = await start();
    expect(await replayAskPhotoRequests(again.session, [words], new AbortController().signal, () => true, undefined, 50)).toBe(true);
    expect(again.session.client.getView().currentDraft!.graph.operations).toEqual(half);
  });

  const conversing = async (pixels?: Uint8Array, beforeAdmission?: (h: ReturnType<typeof createRealSessionHarness>) => void, mayRefuse = false) => {
    const h = createRealSessionHarness({ width: 400, height: 300, ...(pixels ? { pixels } : {}) });
    beforeAdmission?.(h);
    const admission = await h.session.admitSource(useEditorStore.getState().document!);
    if (!mayRefuse) expect(admission).toEqual({ code: 'admitted' });
    const view = () => h.session.client.getView();
    const settled = () => waitForState(() => expect(view()).toMatchObject({ execution: 'idle', publicationReview: expect.anything() }));
    const operation = (kind: string) => view().currentDraft!.graph.operations.find(item => item.kind === kind);
    return { h, view, operation, admitted: admission.code === 'admitted',
      say: async (text: string) => {
        expect(h.session.client.dispatch({ type: 'submit', text, context: view().inputContext }).code).toBe('accepted');
        await settled();
      },
      strength: async (percent: number) => {
        expect(h.session.client.dispatch({ type: 'set-strength', percent, context: view().inputContext! }).code).toBe('accepted');
        await settled();
      } };
  };
  const exposure = (operation: unknown) => (operation as { exposureMilliEv: number }).exposureMilliEv;

  it('reads the photo again when a redraw ends its first check, and drafts the request', async () => {
    const h = createRealSessionHarness({ width: 400, height: 300, pixels: createTiltedHorizonPixels(400, 300, 2) });
    h.reading.redraws = 2;
    expect(await h.session.admitSource(useEditorStore.getState().document!)).toEqual({ code: 'admitted' });
    expect(h.reading.opened).toBe(3);
    const view = () => h.session.client.getView();
    expect(h.session.client.dispatch({ type: 'submit', text: 'straighten it', context: view().inputContext }).code).toBe('accepted');
    await waitForState(() => expect(view().currentDraft?.graph.operations.map(item => item.kind)).toEqual(['straighten']));
  });

  it('never reads again once the photo itself has changed', async () => {
    const h = createRealSessionHarness({ width: 400, height: 300 });
    h.reading.redraws = 1; h.reading.intact = false;
    expect(await h.session.admitSource(useEditorStore.getState().document!)).toMatchObject({ code: 'refused', reason: 'unsupported' });
    expect(h.reading.opened).toBe(1);
  });

  it.each(['history', 'mask'] as const)('never reads again once the %s has changed', async changed => {
    const h = createRealSessionHarness({ width: 400, height: 300 });
    const look = { ...createAdjustmentLayer({ id: 'look', name: 'Look', width: 400, height: 300, effects: [] }), hasMask: true };
    const mask = { width: 400, height: 300, data: new Float32Array(400 * 300).fill(1), storageMutationGeneration: 1 };
    h.maskStore.set('look', mask);
    const state = useEditorStore.getState();
    const document = { ...state.document!, layers: [...state.document!.layers, look] };
    useEditorStore.setState({ document });
    h.reading.redraws = 1;
    h.reading.onRedraw = () => {
      if (changed === 'mask') mask.storageMutationGeneration++;
      else useEditorStore.setState({ history: { ...useEditorStore.getState().history } });
    };
    expect(await h.session.admitSource(document)).toMatchObject({ code: 'refused' });
    expect(h.reading.opened).toBe(1);
    h.reading.onRedraw = () => {}; h.reading.redraws = 1;
    expect(await h.session.admitSource(document)).toEqual({ code: 'admitted' });
    expect(h.reading.opened).toBe(3);
  });

  it('stops reading the photo as soon as the person stops the request', async () => {
    const h = createRealSessionHarness({ width: 400, height: 300 });
    let wanted = true;
    h.reading.redraws = Infinity;
    h.reading.onRedraw = () => { wanted = h.reading.opened < 2; };
    expect(await h.session.admitSource(useEditorStore.getState().document!, () => wanted)).toEqual({ code: 'refused', reason: 'cancelled' });
    expect(h.reading.opened).toBe(2);
  });

  it('still refuses a photo it truly cannot edit, after one read', async () => {
    const h = createRealSessionHarness({ width: 400, height: 300, pixels: new Uint8Array(400 * 300 * 4) });
    expect(await h.session.admitSource(useEditorStore.getState().document!)).toMatchObject({ code: 'refused', reason: 'unsupported' });
    expect(h.reading.opened).toBe(1);
  });

  it('says the check failed, not that the change is impossible, when the redraws never stop', async () => {
    const h = createRealSessionHarness({ width: 400, height: 300 });
    h.reading.redraws = Infinity;
    expect(await h.session.admitSource(useEditorStore.getState().document!)).toEqual({ code: 'refused', reason: 'internal-failure' });
    expect(h.reading.opened).toBe(6);
  });

  it('reads "a bit less" and "a bit more" as the look of a mixed draft, and as the crop of a crop alone', async () => {
    const ask = await conversing();
    await ask.say('Crop to square and brighten it');
    const square = ask.operation('crop'), asked = exposure(ask.operation('exposure'));
    expect(square).toMatchObject({ leftPixels: 50, rightPixels: 50, topPixels: 0, bottomPixels: 0 });
    await ask.say('a bit less');
    const less = exposure(ask.operation('exposure'));
    expect(less).toBeLessThan(asked); expect(less).toBeGreaterThan(0);
    expect(ask.operation('crop')).toEqual(square);
    await ask.say('a bit more');
    expect(exposure(ask.operation('exposure'))).toBeGreaterThan(less);
    expect(ask.operation('crop')).toEqual(square);

    const cropOnly = await conversing();
    await cropOnly.say('Crop to square');
    await cropOnly.say('a bit more');
    expect(cropOnly.operation('crop')).not.toMatchObject({ leftPixels: 50, rightPixels: 50, topPixels: 0, bottomPixels: 0 });
  });

  it('keeps the strength of an earlier look after a straighten, and scales that look alone', async () => {
    const ask = await conversing(createTiltedHorizonPixels(400, 300, 2));
    await ask.say('brighten it');
    const asked = exposure(ask.operation('exposure'));
    await ask.say('straighten it');
    const level = ask.operation('straighten');
    expect(level).toBeDefined();
    expect(ask.view().strength).toMatchObject({ percent: 100 });
    await ask.strength(50);
    expect(ask.view().strength).toMatchObject({ percent: 50 });
    expect(exposure(ask.operation('exposure'))).toBe(asked / 2);
    expect(ask.operation('straighten')).toEqual(level);
    expect(ask.view().reply?.text).not.toMatch(/straighten/i);
  });

  it.each([['too much', -1], ['a bit less', -1], ['half that', -1], ['more', 1]] as const)(
    'reads "%s" after a straighten as the straighten, never the look before it', async (words, way) => {
      const ask = await conversing(createTiltedHorizonPixels(400, 300, 2));
      const angle = () => Math.abs((ask.operation('straighten') as { angleMillidegrees: number }).angleMillidegrees);
      await ask.say('brighten it');
      await ask.say('straighten it');
      const look = ask.operation('exposure'), level = angle();
      await ask.say(words);
      expect(Math.sign(angle() - level)).toBe(way);
      expect(ask.operation('exposure')).toEqual(look);
      // Strength still looks back to the newest look.
      expect(ask.view().strength).toMatchObject({ percent: 100 });
    });

  it('says which look the strength scales only while a later request has none', async () => {
    const ask = await conversing(createTiltedHorizonPixels(400, 300, 2));
    await ask.say('brighten it');
    expect(ask.view().strength).toEqual({ percent: 100 });
    await ask.strength(50);
    await ask.say('straighten it');
    const bright = ask.operation('exposure'), turned = ask.operation('straighten');
    expect(ask.view().strength).toEqual({ percent: 50, earlierLook: expect.stringMatching(/^Brighter/u) });
    await ask.say('A bit more');
    expect(ask.operation('straighten')).not.toEqual(turned);
    expect(ask.operation('exposure')).toEqual(bright);
    expect(ask.view().strength).toMatchObject({ percent: 50, earlierLook: expect.any(String) });
    await ask.say('make it warmer');
    expect(ask.view().strength).toEqual({ percent: 100 });

    const mixed = await conversing();
    await mixed.say('Crop to square and brighten it');
    expect(mixed.view().strength).toEqual({ percent: 100 });
  });

  it('steps back over a straighten to the look at the strength it was given', async () => {
    const ask = await conversing(createTiltedHorizonPixels(400, 300, 2));
    await ask.say('brighten it');
    const asked = exposure(ask.operation('exposure'));
    await ask.say('straighten it');
    await ask.strength(50);
    await ask.say('undo that');
    expect(ask.operation('straighten')).toMatchObject({ angleMillidegrees: 0 });
    expect(exposure(ask.operation('exposure'))).toBe(asked / 2);
    expect(ask.view().strength).toEqual({ percent: 50 });
    expect(ask.view().reply?.text).toBe('Undid the straightening.');
    await ask.strength(100);
    expect(exposure(ask.operation('exposure'))).toBe(asked);
  });

  /** A product on an even backdrop with a little grain. */
  const standing = (backdrop: number, product: readonly number[]) => {
    const rgba = new Uint8Array(400 * 300 * 4);
    for (let i = 0; i < 400 * 300; i++) {
      const x = i % 400, y = Math.floor(i / 400), grain = (x * 7 + y * 13) % 5 - 2;
      rgba.set([...(x >= 130 && x < 270 && y >= 70 && y < 230 ? product : [backdrop, backdrop, backdrop]).map(value => value + grain), 255], i * 4);
    }
    return rgba;
  };
  /** Sends each message once the one before it is answered, whatever the answer. */
  const talk = async (pixels: Uint8Array, ...turns: readonly string[]) => {
    const { h, view } = await conversing(pixels);
    for (const text of turns) {
      const before = view().viewRevision;
      expect(h.session.client.dispatch({ type: 'submit', text, context: view().inputContext }).code).toBe('accepted');
      await waitForState(() => {
        expect(view().viewRevision).toBeGreaterThan(before);
        expect(view()).toMatchObject({ execution: expect.stringMatching(/^(?:idle|awaiting-choice)$/u), reply: expect.anything() });
      }, 5000);
    }
    const { id, revision } = useEditorStore.getState().document!;
    return { reply: view().reply!.text, execution: view().execution, noted: peekAskVagueReadings({ id, revision }, turns.at(-1)!),
      made: (view().currentDraft?.graph.operations ?? []).map(({ instanceId: _instance, ...operation }) => operation) };
  };

  it('offers to straighten after "fix this" on a photo that leans, and not after words about the light', async () => {
    const readings = async (words: string, tilt: number) => (await talk(createTiltedHorizonPixels(400, 300, tilt), words)).noted.readings;
    expect(await readings('fix this', 2)).toContain('straighten');
    expect(await readings('fix this', 0)).not.toContain('straighten');
    expect(await readings('the lighting is bad', 2)).not.toContain('straighten');
  });

  it('gives a photo its measured lift once, however often it is asked for', async () => {
    const ask = await conversing(standing(80, [70, 48, 38])), light = () => exposure(ask.operation('exposure'));
    await ask.say('fix this');
    const lift = light();
    await ask.say('Make it brighter');
    const brighter = light();
    expect([lift, brighter]).toEqual([2600, 2950]);
    for (const words of ['fix this', 'something is off', 'fix this and make it warmer']) {
      await ask.say(words);
      expect(light(), words).toBe(brighter);
    }
    expect(ask.view().reply?.text).not.toContain('wasn’t applied');
  });

  it.each(['clean it up and make it warmer', 'fix this and make it warmer'])('drafts both steps of “%s”', async words => {
    const { reply, execution, made } = await talk(standing(160, [130, 120, 100]), words);
    expect([execution, reply.includes('wasn’t applied')]).toEqual(['idle', false]);
    expect(made.map(({ kind }) => kind)).toEqual(expect.arrayContaining(['temperature']));
    expect(made.length).toBeGreaterThan(1);
  });

  it.each([['darken it, it looks off', 'darken it'], ['the lighting is bad, darken it', 'darken it'], ['make it brighter, the lighting is bad', 'make it brighter'],
    ['make it warmer, it looks cheap', 'make it warmer']])('takes “%s” for the change it names', async (words, named) => {
    const photo = standing(165, [70, 30, 20]), { made } = await talk(photo, words);
    expect(made).toEqual((await talk(photo, named)).made);
    expect(made).toHaveLength(1);
  });

  it('changes nothing for a fault in a named thing, and undoes when a complaint is only the reason', async () => {
    for (const [backdrop, words] of [[80, 'something is off with the label'], [234, 'something is wrong with the logo']] as const) {
      expect((await talk(standing(backdrop, [70, 48, 38]), words)).made, words).toEqual([]);
    }
    // The reason is no wish of its own: the answer is that of a plain "undo that", and nothing is listed as not applied.
    for (const [first, words] of [['make it darker', 'undo that, it looks bad'], ['make it warmer', 'undo that, it looks weird']] as const) {
      const photo = standing(80, [70, 48, 38]), { made } = await talk(photo, first, 'undo that');
      expect(await talk(photo, first, words), words).toMatchObject({ made, execution: 'idle', reply: 'Back to your photo.' });
    }
  });

  it('notes what it saw when a complaint changes nothing: a photo that may be too dark, or an open draft', async () => {
    // The glint on the product is as bright as white would be, so the photo cannot tell gray from dim paper.
    const dim = standing(160, [70, 48, 38]);
    for (let y = 100; y < 130; y++) for (let x = 180; x < 220; x++) dim.set([245, 245, 245], (y * 400 + x) * 4);
    for (const words of ['it looks bad', 'something is off']) expect((await talk(dim, words)).noted, words).toMatchObject({ readings: ['brighter'], seen: 'dim' });
    const dark = standing(80, [70, 48, 38]), { made, noted } = await talk(dark, 'fix this');
    expect([made.length > 0, noted.seen]).toEqual([true, null]);
    expect(await talk(dark, 'fix this', 'something is off')).toMatchObject({ made, noted: { seen: 'settled' } });
  });

  it('offers no strength for a straighten alone, which has no look to scale', async () => {
    const width = 400, height = 300;
    const h = createRealSessionHarness({ width, height, pixels: createTiltedHorizonPixels(width, height, 2) });
    expect(await h.session.admitSource(useEditorStore.getState().document!)).toEqual({ code: 'admitted' });
    expect(h.session.client.dispatch({ type: 'submit', text: 'straighten it', context: h.session.client.getView().inputContext }).code).toBe('accepted');
    await waitForState(() => expect(h.session.client.getView().publicationReview).not.toBeNull());
    expect(h.session.client.getView().currentDraft?.graph.operations).toMatchObject([{ kind: 'straighten' }]);
    expect(h.session.client.getView().strength).toBeNull();
  });

  it('keeps the unserved step eligible for review after a compound crop changes the live pixel source', async () => {
    const h = createRealSessionHarness({ width: 400, height: 300 });
    await h.session.admitSource(useEditorStore.getState().document!);
    const text = 'Crop to square and erase the shipping label';
    h.session.client.dispatch({ type: 'submit', text, context: h.session.client.getView().inputContext });
    await waitForState(() => expect(h.session.client.getView().publicationReview).not.toBeNull());
    expect(await h.session.keep(h.session.client.getView().publicationReview!)).toMatchObject({ code: 'committed' });
    const view = h.session.client.getView();
    expect(view.publication).toBe('committed');
    expect(view.currentDraft).toBeNull();
    expect(view.brief?.clauses).toMatchObject([{ wording: 'erase the shipping label', operation: null, support: 'guided' }]);
  });

  it('places crop around available subject bounds, repositions and steers follow-ups without History, and commits 1 Undoable History command on Keep', async () => {
    const h = createRealSessionHarness({ width: 400, height: 300 });
    // Subject sits near the right side of the frame (x in [250, 350], y in [60, 240]).
    const alpha = new Uint8Array(400 * 300);
    for (let y = 60; y < 240; y++) {
      for (let x = 250; x < 350; x++) alpha[y * 400 + x] = 255;
    }
    subjectCutout.compute.mockResolvedValue({ alpha, method: 'portrait' });

    expect(await h.session.admitSource(useEditorStore.getState().document!)).toEqual({ code: 'admitted' });
    expect(await h.session.subjectBackground!.prepare()).toBe('ready');

    const historyBefore = useEditorStore.getState().history.undoStack.length;
    expect(
      h.session.client.dispatch({
        type: 'submit',
        text: 'crop it for Instagram',
        context: h.session.client.getView().inputContext,
      }).code,
    ).toBe('accepted');

    await waitForState(() => expect(h.session.client.getView().publicationReview).not.toBeNull());
    const firstCrop = h.session.client.getView().currentDraft!.graph.operations[0]!;
    expect(firstCrop.kind).toBe('crop');
    if (firstCrop.kind === 'crop') {
      // Landscape 400x300 Instagram crop chooses 1:1 (300x300) and shifts right to keep subject [250, 350] inside.
      expect(firstCrop.aspectWidth).toBe(1);
      expect(firstCrop.aspectHeight).toBe(1);
      expect(400 - firstCrop.leftPixels - firstCrop.rightPixels).toBe(300);
      expect(firstCrop.leftPixels).toBeGreaterThan(50);
    }
    // Nothing changed in the document or History during preview.
    expect(useEditorStore.getState().document?.width).toBe(400);
    expect(useEditorStore.getState().history.undoStack.length).toBe(historyBefore);

    // Dragging the draft frame updates the draft crop to x = 24 without mutating History.
    expect(h.session.repositionCrop?.({ x: 24, y: 0 })).toBe(true);
    await waitForState(() =>
      expect(h.session.client.getView().currentDraft?.graph.operations[0]).toMatchObject({
        kind: 'crop',
        leftPixels: 24,
        rightPixels: 76,
      }),
    );

    // Follow-up "a bit tighter" tightens the crop while keeping 1:1 aspect.
    expect(
      h.session.client.dispatch({
        type: 'steer',
        text: 'a bit tighter',
        context: h.session.client.getView().inputContext!,
      }).code,
    ).toBe('accepted');
    await waitForState(() => expect(h.session.client.getView().execution).toBe('idle'));
    const tighterCrop = h.session.client.getView().currentDraft!.graph.operations[0]!;
    expect(tighterCrop.kind).toBe('crop');
    if (tighterCrop.kind === 'crop') {
      const w = 400 - tighterCrop.leftPixels - tighterCrop.rightPixels;
      const ch = 300 - tighterCrop.topPixels - tighterCrop.bottomPixels;
      expect(w).toBeLessThan(300);
      expect(w).toBe(ch);
    }

    // Follow-up "wider" opens it back out; "make it landscape" switches to 16:9 on a 400x300 source (3:2 is close, let's check aspectWidth > aspectHeight).
    expect(
      h.session.client.dispatch({
        type: 'steer',
        text: 'make it landscape',
        context: h.session.client.getView().inputContext!,
      }).code,
    ).toBe('accepted');
    await waitForState(() => expect(h.session.client.getView().publicationReview).not.toBeNull());
    const landscapeCrop = h.session.client.getView().currentDraft!.graph.operations[0]!;
    expect(landscapeCrop.kind).toBe('crop');
    if (landscapeCrop.kind === 'crop') {
      expect(landscapeCrop.aspectWidth).toBeGreaterThan(landscapeCrop.aspectHeight);
    }

    // Keep commits exactly one History command and updates document dimensions.
    // The crop Keep's History step carries the name Ask's surface gave it, as every other Ask Keep does.
    const review = h.session.client.getView().publicationReview!;
    const release = nameCreativeAssignmentKeepV1(h.session.client.getView().currentDraft!.graph, 'Ask: Cropped to 16:9');
    const keepRes = await h.session.keep(review).finally(release);
    if (keepRes.code !== 'committed') throw new Error('Expected a committed Keep.');
    expect(keepRes.historyCommand).toBe(useEditorStore.getState().history.undoStack.at(-1));
    expect(useEditorStore.getState().history.undoStack.at(-1)!.label).toBe('Ask: Cropped to 16:9');
    expect(h.commitDocumentGeometry).toHaveBeenCalledTimes(1);
    // A kept crop refits the view, so the photo is not left in the canvas's corner at the old zoom.
    expect(h.commitDocumentGeometry.mock.calls[0]![2]).toBe(true);
    expect(useEditorStore.getState().history.undoStack.length).toBe(historyBefore + 1);
    expect(useEditorStore.getState().document!.height).toBeLessThan(300);

    // Exact Undo restores 400x300 in one step.
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document!.width).toBe(400);
    expect(useEditorStore.getState().document!.height).toBe(300);
    expect(useEditorStore.getState().history.undoStack.length).toBe(historyBefore);
  });

  it.each(['verified', 'unreadable', 'oversized'])('checks publication of a square crop with source-bound listing masks (%s)', async scenario => {
    const h = createRealSessionHarness({ width: 80, height: 60, maxTextureSize: 90 });
    const edge = scenario === 'oversized' ? 100 : 30;
    const before = useEditorStore.getState().document!;
    const beforeHistory = useEditorStore.getState().history;
    const raster = h.layerStore.get('base');
    expect(await h.session.admitSource(before)).toEqual({ code: 'admitted' });
    setAskMarkedArea({ documentId: before.id, revision: before.revision, width: 80, height: 60 },
      Float32Array.from({ length: 80 * 60 }, (_, index) => index % 80 >= 31 && index % 80 < 51 && Math.floor(index / 80) > 20 ? 1 : 0));
    expect(h.session.client.dispatch({
      type: 'submit', text: `Make it a ${edge} × ${edge} square, turn the background white, and brighten the locker a little.`,
      context: h.session.client.getView().inputContext,
    }).code).toBe('accepted');
    if (scenario === 'oversized') {
      // Larger than the graphics card can draw: refused while drafting, so nothing that cannot be kept is shown.
      await waitForState(() => expect(h.session.client.getView()).toMatchObject({ execution: 'idle', refusal: 'unsupported' }));
      expect(h.session.client.getView()).toMatchObject({ currentDraft: null, publicationReview: null });
      expect(h.shownPreview()).toBeNull();
      expect(useEditorStore.getState().document).toBe(before);
      return;
    }
    await waitForState(() => expect(h.session.client.getView().currentDraft?.graph.operations.map(op => op.kind))
      .toEqual(['crop', 'color-fill', 'exposure']));
    expect(useEditorStore.getState().document).toBe(before);
    expect(useEditorStore.getState().history).toBe(beforeHistory);

    if (scenario === 'unreadable') h.readMaskPixels.mockReturnValueOnce(null);
    const result = await h.session.keep(h.session.client.getView().publicationReview!);
    if (scenario !== 'verified') {
      expect(result).toMatchObject({ code: 'refused', reason: 'publication-refused' });
      expect(useEditorStore.getState().document).toBe(before);
      expect(useEditorStore.getState().history).toBe(beforeHistory);
      expect(useEditorStore.getState().automationIsolationQuarantine).toBeNull();
      expect(h.layerStore.get('base')).toBe(raster);
      // The draft is offered again, and keeping it now works.
      await waitForState(() => expect(h.session.client.getView().actions.keep).toEqual({ enabled: true }));
      expect(await h.session.keep(h.session.client.getView().publicationReview!)).toMatchObject({ code: 'committed' });
      return;
    }
    expect(result).toMatchObject({ code: 'committed' });
    const kept = useEditorStore.getState().document!;
    expect(kept).toMatchObject({ width: 30, height: 30 });
    expect(kept.layers.map(layer => layer.hasMask)).toEqual([false, true, true]);
    expect(h.layerStore.get('base')).toBe(raster);
    const maskIds = kept.layers.slice(1).map(layer => layer.id);
    const masks = maskIds.map(id => h.maskStore.get(id)!);
    expect(masks.map(({ width, height }) => [width, height])).toEqual([[30, 30], [30, 30]]);
    // GPU masks are bottom-up. The lower center is the locker; the upper center and left are background.
    for (const index of [15, 29 * 30 + 15, 15 * 30]) {
      const lowerCenter = index === 15;
      expect(masks.map(mask => mask.data[index])).toEqual(lowerCenter ? [0, 1] : [1, 0]);
    }
    expect(useEditorStore.getState().history.undoStack).toHaveLength(beforeHistory.undoStack.length + 1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(before);
    expect(h.layerStore.get('base')).toBe(raster);
    expect(maskIds.every(id => !h.maskStore.has(id))).toBe(true);
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document).toEqual(kept);
    expect(maskIds.map(id => h.maskStore.get(id)?.data)).toEqual(masks.map(mask => mask.data));
  });

  // On a plain light background a look is drawn on the product alone, through a mask the crop has to carry along.
  it.each([['brighten it', 'crop to square'], ['warmer', 'crop to square'], ['make it pop', 'crop to square'], ['sharpen it', 'crop to 4:5'],
    ['crop to square', 'brighten it']])('keeps "%s" then "%s" on a product photo in one step', async (first, second) => {
    const pixels = new Uint8Array(400 * 300 * 4);
    for (let y = 0; y < 300; y++) for (let x = 0; x < 400; x++) {
      pixels.set((x - 200) ** 2 + (y - 150) ** 2 < 60 ** 2 ? [136, 85, 34, 255] : [244, 244, 244, 255], (y * 400 + x) * 4);
    }
    const ask = await conversing(pixels);
    await ask.say(first);
    const before = ask.view().currentDraft!.graph.operations;
    await ask.say(second);
    const graph = ask.view().currentDraft!.graph;
    const looks = graph.operations.filter(item => item.kind !== 'crop');
    expect(ask.operation('crop')).toBeDefined();
    expect(looks.length).toBeGreaterThan(0);
    expect(looks.every(item => item.scope.kind === 'region')).toBe(true);
    for (const item of before) expect(graph.operations).toContainEqual(item);
    const undo = useEditorStore.getState().history.undoStack.length;
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    const kept = useEditorStore.getState().document!;
    expect([kept.width, kept.height]).toEqual(second === 'crop to 4:5' ? [240, 300] : [300, 300]);
    expect(useEditorStore.getState().history.undoStack.length).toBe(undo + 1);
    const masked = kept.layers.filter(layer => layer.hasMask);
    expect(masked.length).toBeGreaterThan(0);
    for (const layer of masked) expect(ask.h.maskStore.get(layer.id)).toMatchObject({ width: kept.width, height: kept.height });
  });

  it.each(['tighter', 'a bit more', 'warmer'])('follows a crop over a product look with "%s"', async words => {
    const pixels = new Uint8Array(400 * 300 * 4);
    for (let y = 0; y < 300; y++) for (let x = 0; x < 400; x++) {
      pixels.set((x - 200) ** 2 + (y - 150) ** 2 < 60 ** 2 ? [136, 85, 34, 255] : [244, 244, 244, 255], (y * 400 + x) * 4);
    }
    const ask = await conversing(pixels);
    await ask.say('brighten it');
    await ask.say('crop to square');
    const before = ask.view().currentDraft!.graph;
    await ask.say(words);
    expect(ask.view().refusal).toBeNull();
    const after = ask.view().currentDraft!.graph;
    expect(after.operations).not.toEqual(before.operations);
    expect(after.operations.filter(item => item.kind !== 'crop').every(item => item.scope.kind === 'region')).toBe(true);
  });

  it('cannot report a replacement edit as the crop Keep even at the same revision and History depth', async () => {
    const h = createRealSessionHarness({ width: 360, height: 240, pixels: createTiltedHorizonPixels(360, 240, 4.0) });
    const before = useEditorStore.getState().document!;
    expect(await h.session.admitSource(before)).toEqual({ code: 'admitted' });
    expect(h.session.client.dispatch({
      type: 'submit', text: 'crop it for Instagram', context: h.session.client.getView().inputContext,
    }).code).toBe('accepted');
    await waitForState(() => expect(h.session.client.getView().publicationReview).not.toBeNull());
    const publishCrop = h.commitDocumentGeometry.getMockImplementation()!;
    h.commitDocumentGeometry.mockImplementationOnce(async (...args) => {
      const witness = await publishCrop(...args);
      if (!witness) throw new Error('Expected a crop publication.');
      useEditorStore.getState().undo();
      useEditorStore.getState().setLayerName(before.activeLayerId!, 'Manual edit');
      return witness;
    });

    const result = await h.session.keep(h.session.client.getView().publicationReview!);
    expect(result.code).toBe('uncertain');
    const { document, history } = useEditorStore.getState();
    expect(document?.revision).toBe(before.revision + 1);
    expect(document?.layers[0]?.name).toBe('Manual edit');
    expect(history.undoStack).toHaveLength(1);
  });

  it('estimates horizon tilt for "straighten it", previews rotated auto-cropped layer, nudges by 0.25°, and commits 1 History command on Keep', async () => {
    const pixels = createTiltedHorizonPixels(360, 240, 4.0);
    const h = createRealSessionHarness({ width: 360, height: 240, pixels });
    expect(await h.session.admitSource(useEditorStore.getState().document!)).toEqual({ code: 'admitted' });

    expect(
      h.session.client.dispatch({
        type: 'submit',
        text: 'straighten it',
        context: h.session.client.getView().inputContext,
      }).code,
    ).toBe('accepted');

    await waitForState(() => expect(h.session.client.getView().publicationReview).not.toBeNull());
    const op0 = h.session.client.getView().currentDraft!.graph.operations[0]!;
    expect(op0.kind).toBe('straighten');
    const initialMillidegrees = op0.kind === 'straighten' ? op0.angleMillidegrees : 0;
    // Correcting a +4° downward-right slope rotates by roughly -4° (-4000 millidegrees).
    expect(Math.abs(initialMillidegrees + 4000)).toBeLessThan(800);

    // Transient preview document rotates and scales the base layer to auto-crop corners without mutating source.
    const previewBase = h.shownPreview()?.layers[0];
    expect(previewBase?.type).toBe('raster');
    if (previewBase?.type === 'raster') {
      expect(previewBase.rotation).not.toBe(0);
      expect(previewBase.size.w).toBeGreaterThan(360);
    }
    expect(useEditorStore.getState().history.undoStack.length).toBe(0);

    // Steer "More" nudges magnitude by +250 millidegrees (0.25°).
    expect(
      h.session.client.dispatch({
        type: 'steer',
        text: 'More',
        context: h.session.client.getView().inputContext!,
      }).code,
    ).toBe('accepted');
    await waitForState(() => expect(h.session.client.getView().execution).toBe('idle'));
    const opMore = h.session.client.getView().currentDraft!.graph.operations[0]!;
    expect(opMore).toMatchObject({
      kind: 'straighten',
      angleMillidegrees: initialMillidegrees + Math.sign(initialMillidegrees) * 250,
    });

    // Keep commits 1 History command with non-zero rotation angle and auto-cropped interior rect.
    const review = h.session.client.getView().publicationReview!;
    const keepRes = await h.session.keep(review);
    if (keepRes.code !== 'committed') throw new Error('Expected a committed Keep.');
    expect(keepRes.historyCommand).toBe(useEditorStore.getState().history.undoStack.at(-1));
    expect(h.commitDocumentGeometry).toHaveBeenCalledTimes(1);
    const committedOp = h.commitDocumentGeometry.mock.calls[0]![0];
    expect(committedOp.kind).toBe('crop');
    if (committedOp.kind === 'crop') {
      expect(committedOp.angle).toBeCloseTo((initialMillidegrees + Math.sign(initialMillidegrees) * 250) * Math.PI / 180_000, 5);
      expect(committedOp.width).toBeLessThan(360);
      expect(committedOp.height).toBeLessThan(240);
    }
    expect(useEditorStore.getState().history.undoStack.length).toBe(1);

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document!.width).toBe(360);
    expect(useEditorStore.getState().document!.height).toBe(240);
  });

  it('turns a photo by the angle Crop\'s Auto finds', async () => {
    const pixels = createTiltedHorizonPixels(400, 300, 2.6);
    const ask = await conversing(pixels);
    await ask.say('straighten it');
    const found = proposeSureAutoLevel({ width: 400, height: 300, data: pixels })!;
    expect(ask.operation('straighten')).toMatchObject({ angleMillidegrees: straightenTenths(found.angle) * 100 });
  });

  it.each(['nothing in it', 'a pen lying askew on a plain backdrop'])('says it is not sure and turns nothing: %s', async scene => {
    const pixels = new Uint8Array(200 * 150 * 4).fill(240), lean = 8 * Math.PI / 180;
    for (let y = 0; y < 150; y++) for (let x = 0; x < 200; x++) {
      const dx = x - 100, dy = y - 75;
      const pen = Math.abs(dx * Math.cos(lean) + dy * Math.sin(lean)) < 60 && Math.abs(dy * Math.cos(lean) - dx * Math.sin(lean)) < 5;
      if (scene !== 'nothing in it' && pen) pixels.fill(60, (y * 200 + x) * 4, (y * 200 + x) * 4 + 3);
    }
    for (let i = 3; i < pixels.length; i += 4) pixels[i] = 255;
    const h = createRealSessionHarness({ width: 200, height: 150, pixels });
    expect(await h.session.admitSource(useEditorStore.getState().document!)).toEqual({ code: 'admitted' });

    expect(
      h.session.client.dispatch({
        type: 'submit',
        text: 'straighten it',
        context: h.session.client.getView().inputContext,
      }).code,
    ).toBe('accepted');

    await waitForState(() => expect(h.session.client.getView().execution).toBe('idle'));
    const view = h.session.client.getView();
    expect(view.currentDraft).toBeNull();
    expect(view.reply).toEqual({
      kind: 'hint',
      reason: 'not-understood',
      text: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.noStraightenLine,
    });
    expect(useEditorStore.getState().history.undoStack.length).toBe(0);
  });

  it('previews "reduce noise" at 1792-px draft resolution, steers strength, and applies full-size denoise on Keep as 1 History command', async () => {
    const noisy = new Uint8Array(1920 * 1440 * 4);
    for (let i = 0; i < noisy.length; i += 4) {
      const v = (i / 4) % 2 === 0 ? 40 : 220;
      noisy[i] = v;
      noisy[i + 1] = v;
      noisy[i + 2] = v;
      noisy[i + 3] = 255;
    }
    const h = createRealSessionHarness({ width: 1920, height: 1440, pixels: noisy });
    expect(await h.session.admitSource(useEditorStore.getState().document!)).toEqual({ code: 'admitted' });

    expect(
      h.session.client.dispatch({
        type: 'submit',
        text: 'reduce noise',
        context: h.session.client.getView().inputContext,
      }).code,
    ).toBe('accepted');

    await waitForState(() => expect(h.session.client.getView().publicationReview).not.toBeNull());
    // Preview ran at 1792x1344 draft resolution (500 permille -> NLM h = 32), leaving the 1920x1440 base pixels and History untouched.
    expect(h.denoiseCalls).toEqual([{ width: 1792, height: 1344, strength: 32 }]);
    expect(h.layerStore.get('base')!.data[0]).toBe(40);
    expect(useEditorStore.getState().history.undoStack.length).toBe(0);

    // Steer "more" increases denoise strength (750 permille -> NLM h = 48) and re-renders at draft resolution.
    expect(
      h.session.client.dispatch({
        type: 'steer',
        text: 'more',
        context: h.session.client.getView().inputContext!,
      }).code,
    ).toBe('accepted');
    await waitForState(() => expect(h.session.client.getView().publicationReview).not.toBeNull());
    expect(h.denoiseCalls.at(-1)).toEqual({ width: 1792, height: 1344, strength: 48 });

    // Keep runs full-size 1920x1440 denoise and commits 1 History command.
    const review = h.session.client.getView().publicationReview!;
    const keepRes = await h.session.keep(review);
    if (keepRes.code !== 'committed') throw new Error('Expected a committed Keep.');
    expect(keepRes.historyCommand).toBe(useEditorStore.getState().history.undoStack.at(-1));
    expect(h.denoiseCalls.at(-1)).toEqual({ width: 1920, height: 1440, strength: 48 });
    expect(useEditorStore.getState().history.undoStack.length).toBe(1);
    expect(h.layerStore.get('base')!.data[0]).not.toBe(40);

    // One Undo restores the exact original noisy pixels.
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().history.undoStack.length).toBe(0);
    expect(h.layerStore.get('base')!.data[0]).toBe(40);
    expect(h.layerStore.get('base')!.data[4]).toBe(220);
  });

  it.each([
    ['brighten it', 'reduce noise', true], ['reduce noise', 'brighten it', true], ['warmer', 'reduce noise', true],
    ['cinematic', 'reduce noise', false], ['brighten it and reduce noise', null, null],
  ] as const)('keeps "%s" then "%s" with the mask its look needs, and takes both back in one Undo', async (first, second, masked) => {
    const pixels = new Uint8Array(400 * 300 * 4);
    for (let y = 0; y < 300; y++) for (let x = 0; x < 400; x++) {
      pixels.set((x - 200) ** 2 + (y - 150) ** 2 < 60 ** 2 ? [136, 85, 34, 255] : [244, 244, 244, 255], (y * 400 + x) * 4);
    }
    const ask = await conversing(pixels);
    await ask.say(first);
    if (second) await ask.say(second);
    expect(ask.operation('denoise')).toBeDefined();
    const before = useEditorStore.getState().document!;
    const original = ask.h.layerStore.get('base')!.data.slice();
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    const kept = useEditorStore.getState().document!;
    const keptPixels = ask.h.layerStore.get('base')!.data.slice();
    expect(keptPixels).not.toEqual(original);
    const maskedLayers = kept.layers.filter(layer => layer.hasMask);
    if (masked !== null) expect(maskedLayers.length > 0).toBe(masked);
    const masksPresent = () => maskedLayers.every(layer => {
      const mask = ask.h.maskStore.get(layer.id);
      return mask?.width === 400 && mask.height === 300 && mask.data.some(value => value === 0) && mask.data.some(value => value === 1);
    });
    expect(masksPresent()).toBe(true);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(before);
    expect(ask.h.layerStore.get('base')!.data).toEqual(original);
    expect(maskedLayers.some(layer => ask.h.maskStore.has(layer.id))).toBe(false);
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document!.layers).toEqual(kept.layers);
    expect(ask.h.layerStore.get('base')!.data).toEqual(keptPixels);
    expect(masksPresent()).toBe(true);
  });

  it('drafts "extend to square" on a transparent cutout PNG with 0 History steps, resizes on Keep in 1 step, and restores exact dimensions + alpha on Undo', async () => {
    const width = 54, height = 100;
    const pixels = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = (y * width + x) * 4;
        const inside = x >= 4 && x < 50 && y >= 4 && y < 96;
        if (inside) {
          pixels[i] = 35; pixels[i + 1] = 95; pixels[i + 2] = 175; pixels[i + 3] = 255;
        } else {
          // Garbage red RGB under alpha=0 must stay clean white after extension.
          pixels[i] = 255; pixels[i + 1] = 0; pixels[i + 2] = 0; pixels[i + 3] = 0;
        }
      }
    }
    const h = createRealSessionHarness({ width, height, pixels });
    expect(await h.session.admitSource(useEditorStore.getState().document!)).toEqual({ code: 'admitted' });

    expect(
      h.session.client.dispatch({
        type: 'submit',
        text: 'extend to square',
        context: h.session.client.getView().inputContext,
      }).code,
    ).toBe('accepted');

    await waitForState(() => expect(h.session.client.getView().publicationReview).not.toBeNull());
    expect(h.session.client.getView().reply?.text).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.extendedSquareBackdrop);
    expect(h.shownPreview()?.width).toBe(100);
    expect(h.shownPreview()?.height).toBe(100);
    expect(useEditorStore.getState().document!.width).toBe(54);
    expect(useEditorStore.getState().document!.height).toBe(100);
    expect(useEditorStore.getState().history.undoStack.length).toBe(0);

    const review = h.session.client.getView().publicationReview!;
    const keepRes = await h.session.keep(review);
    if (keepRes.code !== 'committed') throw new Error(`Expected committed Keep, got ${keepRes.code}`);
    expect(useEditorStore.getState().history.undoStack.length).toBe(1);
    const keptDoc = useEditorStore.getState().document!;
    expect(keptDoc.width).toBe(100);
    expect(keptDoc.height).toBe(100);
    const keptPixels = h.layerStore.get(keptDoc.layers[0]!.id)!;
    // Top-left corner of the extended square must be exact opaque white (no red fringe).
    expect([keptPixels.data[0], keptPixels.data[1], keptPixels.data[2], keptPixels.data[3]]).toEqual([255, 255, 255, 255]);

    // One Undo restores original 54x100 dimensions and transparent cutout pixels.
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().history.undoStack.length).toBe(0);
    expect(useEditorStore.getState().document!.width).toBe(54);
    expect(useEditorStore.getState().document!.height).toBe(100);
    expect(h.layerStore.get('base')!.data[3]).toBe(0);
  });

  it('drafts "centre the product with an even margin" and "add a soft floor shadow" on-device with 1-step Keep and exact Undo', async () => {
    const width = 100, height = 100;
    const pixels = new Uint8Array(width * height * 4);
    const alpha = new Uint8Array(width * height);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = (y * width + x) * 4;
        // Off-centre dark grey product on a pure white studio backdrop.
        const inside = x >= 10 && x < 46 && y >= 15 && y < 75;
        if (inside) {
          pixels[i] = 60; pixels[i + 1] = 65; pixels[i + 2] = 75; pixels[i + 3] = 255;
          alpha[y * width + x] = 255;
        } else {
          pixels[i] = 255; pixels[i + 1] = 255; pixels[i + 2] = 255; pixels[i + 3] = 255;
        }
      }
    }
    subjectCutout.compute.mockResolvedValue({ alpha, method: 'plain-background' });
    const h = createRealSessionHarness({ width, height, pixels });
    expect(await h.session.admitSource(useEditorStore.getState().document!)).toEqual({ code: 'admitted' });

    // 1. Centre with an even margin.
    expect(
      h.session.client.dispatch({
        type: 'submit',
        text: 'centre the product with an even margin',
        context: h.session.client.getView().inputContext,
      }).code,
    ).toBe('accepted');
    await waitForState(() => expect(h.session.client.getView().publicationReview).not.toBeNull());
    expect(h.session.client.getView().reply?.text).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.framedEvenMargin);
    expect(useEditorStore.getState().history.undoStack.length).toBe(0);

    // 2. Add a soft floor shadow on top (or standalone), Keep in 1 step, Undo cleanly.
    expect(
      h.session.client.dispatch({
        type: 'steer',
        text: 'add a soft floor shadow',
        context: h.session.client.getView().inputContext!,
      }).code,
    ).toBe('accepted');
    await waitForState(() => expect(h.session.client.getView().publicationReview).not.toBeNull());
    expect(h.session.client.getView().reply?.text).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.addedFloorShadow);
    expect(useEditorStore.getState().history.undoStack.length).toBe(0);

    const review = h.session.client.getView().publicationReview!;
    const keepRes = await h.session.keep(review);
    if (keepRes.code !== 'committed') throw new Error(`Expected committed Keep, got ${keepRes.code}`);
    expect(useEditorStore.getState().history.undoStack.length).toBe(1);

    // Verify the product is now centred (pixel at centre 50,50 is dark grey instead of white) and Undo restores white at (50,50).
    const centerOff = (50 * width + 50) * 4;
    expect(h.layerStore.get('base')!.data[centerOff]!).toBeLessThan(120);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().history.undoStack.length).toBe(0);
    expect(h.layerStore.get('base')!.data[centerOff]!).toBe(255);
  });

  const markedPhoto = async (left: number, right: number, top: number, bottom: number, options: Readonly<{ maxTextureSize?: number }> = {}) => {
    const width = 240, height = 160;
    const h = createRealSessionHarness({ width, height, ...options });
    const mask = new Float32Array(width * height);
    for (let y = height - bottom; y < height - top; y++) mask.fill(1, y * width + left, y * width + right);
    const document = { ...useEditorStore.getState().document!, selection: createSelectionFromMask(width, height, mask, 0) };
    useEditorStore.setState({ document });
    expect(await h.session.admitSource(document)).toEqual({ code: 'admitted' });
    const view = () => h.session.client.getView();
    return { h, view, document, say: async (text: string) => {
      expect(h.session.client.dispatch({ type: 'submit', text, context: view().inputContext }).code).toBe('accepted');
      await waitForState(() => { expect(view().execution).toBe('idle'); expect(view().publicationReview !== null || view().refusal !== null).toBe(true); });
    } };
  };

  it.each([
    ['drops a look whose area the crop leaves out', 4, 30, 4, 60, 0],
    ['keeps a look whose area fills the crop, over all of it', 30, 210, 0, 160, 1],
  ] as const)('%s', async (_name, left, right, top, bottom, looks) => {
    const photo = await markedPhoto(left, right, top, bottom);
    await photo.say('make this area warmer');
    await photo.say('crop to square');
    expect(photo.view().currentDraft!.graph.operations).toHaveLength(2);
    expect(await photo.h.session.keep(photo.view().publicationReview!)).toMatchObject({ code: 'committed' });
    const kept = useEditorStore.getState().document!;
    expect([kept.width, kept.height]).toEqual([160, 160]);
    const added = kept.layers.filter(layer => layer.type === 'adjustment');
    expect(added).toHaveLength(looks);
    for (const layer of added) expect(photo.h.maskStore.get(layer.id)!.data.every(value => value === 1)).toBe(true);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(photo.document);
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document!.layers).toHaveLength(1 + looks);
  });

  it.each(['pixelate this area', 'add film grain to this area', 'add a vignette to this area'])('refuses to crop after "%s", before any draft is shown', async text => {
    const photo = await markedPhoto(60, 180, 20, 140);
    await photo.say(text);
    const before = photo.view().currentDraft?.graph.operations.map(item => item.kind) ?? [];
    await photo.say('crop to square');
    expect(photo.view().refusal).not.toBeNull();
    expect(photo.view().currentDraft?.graph.operations.map(item => item.kind) ?? []).toEqual(before);
  });

  it('reduces noise over a look kept earlier, and Undo leaves that look in place', async () => {
    const pixels = new Uint8Array(400 * 300 * 4);
    for (let y = 0; y < 300; y++) for (let x = 0; x < 400; x++) {
      pixels.set((x - 200) ** 2 + (y - 150) ** 2 < 60 ** 2 ? [136, 85, 34, 255] : [244, 244, 244, 255], (y * 400 + x) * 4);
    }
    const ask = await conversing(pixels);
    for (const request of ['brighten it', 'reduce noise']) {
      await ask.say(request);
      expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    }
    const look = useEditorStore.getState().document!.layers.find(layer => layer.hasMask)!;
    expect(ask.h.maskStore.get(look.id)).toBeTruthy();
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document!.layers.some(layer => layer.id === look.id)).toBe(true);
    expect(ask.h.maskStore.get(look.id)).toBeTruthy();
  });

  it.each([['brighten it', 'reduce noise'], ['brighten it', 'crop to square'], ['crop to square', null], ['rotate it 3 degrees', null]])('draws the next look after keeping "%s" then "%s"', async (first, second) => {
    const pixels = new Uint8Array(400 * 300 * 4);
    for (let y = 0; y < 300; y++) for (let x = 0; x < 400; x++) {
      pixels.set((x - 200) ** 2 + (y - 150) ** 2 < 60 ** 2 ? [136, 85, 34, 255] : [244, 244, 244, 255], (y * 400 + x) * 4);
    }
    const ask = await conversing(pixels);
    await ask.say(first);
    if (second) await ask.say(second);
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    for (const next of ['warmer', 'cinematic']) {
      await ask.say(next);
      expect(ask.view().refusal).toBeNull();
    }
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(2);
  });

  it.each([
    ['brighten it', 'crop to square'], ['brighten it', 'crop to square and brighten it'], ['brighten it', 'crop to square and make it cinematic'],
    ['brighten it', 'reduce noise'], ['reduce noise', 'make it warmer'], ['brighten it', 'crop to square', 'reduce noise'],
  ].map(requests => ({ requests })))('undoes and redoes $requests, each kept', async ({ requests }) => {
    const pixels = new Uint8Array(400 * 300 * 4);
    for (let y = 0; y < 300; y++) for (let x = 0; x < 400; x++) {
      pixels.set((x - 200) ** 2 + (y - 150) ** 2 < 60 ** 2 ? [136, 85, 34, 255] : [244, 244, 244, 255], (y * 400 + x) * 4);
    }
    const ask = await conversing(pixels);
    const before = useEditorStore.getState().document!;
    for (const request of requests) {
      await ask.say(request);
      expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    }
    const after = useEditorStore.getState().document!;
    const kinds = after.layers.flatMap(layer => layer.effects).map(effect => effect.type);
    expect(kinds.length).toBeGreaterThan(0);
    expect(kinds).toHaveLength(new Set(kinds).size);
    for (let round = 0; round < 2; round++) {
      for (const _ of requests) useEditorStore.getState().undo();
      expect(useEditorStore.getState().document!.layers).toEqual(before.layers);
      for (const _ of requests) useEditorStore.getState().redo();
      expect(useEditorStore.getState().document!.layers).toEqual(after.layers);
    }
  });

  it.each([
    { requests: ['crop to 4:5'], edit: 'opacity' }, { requests: ['cinematic', 'crop to 4:5'], edit: 'opacity' },
    { requests: ['cinematic', 'crop to 4:5'], edit: 'undo' },
  ] as const)('stays usable when the photo changes just after $requests was kept ($edit)', async ({ requests, edit }) => {
    const ask = await conversing(productPhoto(400, 300).pixels);
    for (const text of requests) await ask.say(text);
    const publishCrop = ask.h.commitDocumentGeometry.getMockImplementation()!;
    ask.h.commitDocumentGeometry.mockImplementationOnce(async (...args) => {
      const witness = await publishCrop(...args);
      if (edit === 'undo') useEditorStore.getState().undo();
      else useEditorStore.getState().setLayerOpacity(useEditorStore.getState().document!.layers[0]!.id, 0.3);
      return witness;
    });
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: edit === 'undo' ? 'refused' : 'committed' });
    const { document, history } = useEditorStore.getState();
    expect(document).toMatchObject(edit === 'undo' ? { width: 400, height: 300 } : { width: 240, height: 300 });
    expect(history.undoStack).toHaveLength(edit === 'undo' ? 0 : 2);
    expect(ask.view().publication).not.toBe('uncertain');
    expect(ask.view().sourceStatus).toBe('changed');
    if (edit === 'opacity') {
      // A faint photo is not a photo Ask can work on. Taking that change back is enough to go on.
      expect(await ask.h.session.admitSource(document!)).toMatchObject({ code: 'refused', reason: 'unsupported' });
      useEditorStore.getState().undo();
    }
    expect(await ask.h.session.admitSource(useEditorStore.getState().document!)).toEqual({ code: 'admitted' });
    expect(ask.h.session.client.dispatch({ type: 'submit', text: 'brighten it', context: ask.view().inputContext! }).code).toBe('accepted');
    await waitForState(() => expect(ask.view().publicationReview).not.toBeNull());
  });

  it.each(([
    ['reduce noise'], ['brighten it', 'reduce noise'], ['add a soft floor shadow'], ['cinematic', 'add a soft floor shadow'],
    ['centre the product with an even margin'], ['extend to square'], ['crop to square'], ['brighten it', 'crop to square'], ['warmer'],
  ] as string[][]).flatMap(requests => (['opacity', 'stored pixels'] as const)
    // A crop alone carries whatever pixels are stored into its result, so there is nothing to lose.
    .filter(change => change === 'opacity' || requests[0] !== 'crop to square').map(change => ({ requests, change }))))(
    'refuses to keep $requests when the $change changed meanwhile, and leaves that change alone', async ({ requests, change }) => {
      const { width, height, pixels, alpha } = productPhoto();
      subjectCutout.compute.mockResolvedValue({ alpha, method: 'plain-background' });
      const h = createRealSessionHarness({ width, height, pixels });
      expect(await h.session.admitSource(useEditorStore.getState().document!)).toEqual({ code: 'admitted' });
      const view = () => h.session.client.getView();
      for (const text of requests) {
        expect(h.session.client.dispatch({ type: 'submit', text, context: view().inputContext! }).code).toBe('accepted');
        await waitForState(() => expect(view()).toMatchObject({ execution: 'idle', publicationReview: expect.anything() }));
      }
      const before = useEditorStore.getState(), stored = h.layerStore.get('base')!.data.slice();
      let changed = false;
      h.reading.onKeepRead = () => {
        changed = true;
        if (change === 'opacity') useEditorStore.getState().setLayerOpacity('base', 0.5);
        else h.reading.intact = false;
      };
      expect(await h.session.keep(view().publicationReview!)).toMatchObject({ code: 'refused' });
      expect(changed).toBe(true);
      const live = useEditorStore.getState();
      expect(live.document!.layers).toHaveLength(1);
      expect(live.document!.layers[0]!.opacity).toBe(change === 'opacity' ? 0.5 : 1);
      expect(live.history.undoStack).toHaveLength(before.history.undoStack.length + (change === 'opacity' ? 1 : 0));
      expect(live.document!.layers[0]!.effects).toEqual([]);
      expect(h.layerStore.get('base')!.data).toEqual(stored);
      expect(h.maskStore.size).toBe(0);
      expect([...h.layerStore.keys()]).toEqual(['base']);
    });

  it.each(['crop to square', 'rotate it 3 degrees'])('drafts noise reduction on the photo layer itself, where a kept "%s" left it', async framing => {
    const ask = await conversing(productPhoto(400, 300).pixels);
    await ask.say(framing);
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    const kept = useEditorStore.getState().document!;
    expect(kept.layers[0]!.size.w).toBeGreaterThan(kept.width);
    await ask.say('reduce noise');
    const [drawn] = ask.h.shownPreview()!.layers, [photo] = kept.layers;
    expect(drawn).toMatchObject({ offset: photo!.offset, size: photo!.size, rotation: photo!.rotation });
    expect(drawn!.sourceSize.w / drawn!.sourceSize.h).toBeCloseTo(photo!.sourceSize.w / photo!.sourceSize.h, 2);
  });

  it.each([
    { first: ['sharpen it'] }, { first: ['sharpen it', 'crop to 4:5'] }, { first: ['crop to 4:5', 'sharpen it'] }, { first: ['sharpen it', 'reduce noise'] },
    { first: ['reduce noise', 'sharpen it'] }, { first: ['sharpen it across the whole photo', 'add a soft floor shadow'] },
  ])('asks again for a look kept by $first and has one look, stronger', async ({ first }) => {
    const { pixels, alpha } = productPhoto(400, 300);
    subjectCutout.compute.mockResolvedValue({ alpha, method: 'plain-background' });
    const ask = await conversing(pixels);
    // Noise reduction leaves a plain white background white, so the product is found on it again.
    ask.h.runDenoiseKernel.mockImplementation(async rgba => rgba.slice());
    const looks = () => useEditorStore.getState().document!.layers.flatMap(layer => layer.effects).filter(effect => effect.type === 'sharpen');
    for (const text of first) await ask.say(text);
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    const [once] = looks();
    await ask.say('sharpen it');
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    const twice = looks();
    expect(twice).toHaveLength(1);
    expect(twice[0]!.params.scale).toBeGreaterThan(once!.params.scale as number);
    expect(twice[0]!.params.stdDev).toBe(once!.params.stdDev);
    useEditorStore.getState().undo();
    expect(looks()).toEqual([once]);
    useEditorStore.getState().redo();
    expect(looks()).toEqual(twice);
  });

  it.each([
    { kept: ['make it warmer', 'crop to square'], opposite: 'make it cooler' }, { kept: ['make it warmer', 'reduce noise'], opposite: 'make it cooler' },
    { kept: ['make it cooler', 'crop to square'], opposite: 'make it warmer' },
  ])('lets $opposite be kept after $kept, though it takes the kept look to nothing', async ({ kept, opposite }) => {
    const ask = await conversing(productPhoto(400, 300).pixels);
    for (const text of kept) await ask.say(text);
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    await ask.say(opposite);
    expect(ask.view().actions.keep.enabled).toBe(true);
    expect(ask.view().currentDraft!.graph.operations.every(askOperationChangesNothing)).toBe(false);
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
  });

  it('covers the whole photo with the opposite of a look kept across the whole photo', async () => {
    const ask = await conversing(productPhoto(400, 300).pixels);
    await ask.say('make it warmer across the whole photo and crop to square');
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    for (const text of ['make it cooler', 'sharpen it']) await ask.say(text);
    expect(ask.view().currentDraft!.graph.operations.find(operation => operation.kind === 'temperature')!.scope).toEqual({ kind: 'whole-photo' });
    expect(ask.view().actions.keep.enabled).toBe(true);
  });

  it.each(['undo that', 'Strength 0'])('goes back to the kept look, not below it, with "%s" after asking for it again', async back => {
    const ask = await conversing(productPhoto(400, 300).pixels);
    for (const text of ['sharpen it', 'crop to square']) await ask.say(text);
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    const kept = useEditorStore.getState().document!.layers.flatMap(layer => layer.effects)[0]!.params;
    await ask.say('sharpen it');
    if (back === 'undo that') {
      ask.h.session.client.dispatch({ type: 'submit', text: back, context: ask.view().inputContext });
    } else ask.h.session.client.dispatch({ type: 'set-strength', percent: 0, context: ask.view().inputContext! });
    await waitForState(() => expect(ask.view()).toMatchObject({ execution: 'idle', reply: { text: 'Back to what you kept.' } }));
    expect(ask.h.shownPreview()!.layers.flatMap(layer => layer.effects).map(effect => effect.params)).toEqual([kept]);
    expect(ask.view().actions.keep).toEqual({ enabled: false, reason: 'invalid-input' });
  });

  it.each(['undo that', 'Strength 0'])('has nothing to keep after "%s", though the looks it took back were in another area', async back => {
    const ask = await conversing(productPhoto(400, 300).pixels);
    await ask.say('brighten it and crop to square');
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    await ask.say('brighten it and make it warmer');
    expect(ask.view().actions.keep.enabled).toBe(true);
    if (back === 'undo that') ask.h.session.client.dispatch({ type: 'submit', text: back, context: ask.view().inputContext });
    else ask.h.session.client.dispatch({ type: 'set-strength', percent: 0, context: ask.view().inputContext! });
    await waitForState(() => expect(ask.view()).toMatchObject({ execution: 'idle', reply: { text: 'Back to what you kept.' } }));
    expect(ask.view().actions.keep).toEqual({ enabled: false, reason: 'invalid-input' });
  });

  it('can keep the draft it goes back to when a request was asked again before the first one finished', async () => {
    const ask = await conversing(createTiltedHorizonPixels(400, 300, 2));
    await ask.say('brighten it');
    const draft = ask.view().currentDraft;
    let finish!: () => void;
    subjectCutout.compute.mockReturnValueOnce(new Promise(resolve => { finish = () => resolve(null as never); })).mockResolvedValue(null as never);
    for (const code of ['accepted', 'queued']) {
      expect(ask.h.session.client.dispatch({ type: 'submit', text: 'remove the background', context: ask.view().inputContext }).code).toBe(code);
      await waitForState(() => expect(subjectCutout.compute).toHaveBeenCalled());
    }
    finish();
    await waitForState(() => expect(ask.view()).toMatchObject({ execution: 'idle', actions: { keep: { enabled: true } } }));
    expect(ask.view().currentDraft).toEqual(draft);
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
  });

  it('changes only the look that is asked for again, and leaves the one kept beside it alone', async () => {
    const ask = await conversing(productPhoto(400, 300).pixels);
    const looks = () => useEditorStore.getState().document!.layers.flatMap(layer => layer.effects.map(effect => ({ layer: layer.id, type: effect.type, effect: unmarked(effect) })));
    // Noise reduction leaves a plain white background white, so the product is found on it again.
    ask.h.runDenoiseKernel.mockImplementation(async rgba => rgba.slice());
    for (const text of ['sharpen it', 'make it warmer', 'reduce noise']) await ask.say(text);
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    const warmer = looks().find(look => look.type === 'color-temperature')!;
    await ask.say('sharpen it');
    expect(ask.view().currentDraft!.graph.operations.map(item => item.kind)).toEqual(['sharpen']);
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    expect(looks().map(look => look.type).sort()).toEqual(['color-temperature', 'sharpen']);
    expect(looks().find(look => look.type === 'color-temperature')).toEqual(warmer);
    expect(ask.h.maskStore.has(warmer.layer)).toBe(true);
  });

  it.each([[[]], [['crop to square']]])('changes a look kept through a marked area with %j when it is asked for on the same area again', async (framing: string[]) => {
    const mask = new Float32Array(400 * 300);
    for (let y = 100; y < 200; y++) mask.fill(1, y * 400 + 100, y * 400 + 250);
    const h = createRealSessionHarness({ width: 400, height: 300, pixels: productPhoto(400, 300).pixels });
    useEditorStore.setState({ document: { ...useEditorStore.getState().document!, selection: createSelectionFromMask(400, 300, mask, 0) } });
    expect(await h.session.admitSource(useEditorStore.getState().document!)).toEqual({ code: 'admitted' });
    const view = () => h.session.client.getView();
    const say = async (text: string) => {
      expect(h.session.client.dispatch({ type: 'submit', text, context: view().inputContext }).code).toBe('accepted');
      await waitForState(() => expect(view()).toMatchObject({ execution: 'idle', publicationReview: expect.anything() }));
    };
    const exposures = () => useEditorStore.getState().document!.layers.flatMap(layer => layer.effects).filter(effect => effect.type === 'exposure');
    await say('make it brighter');
    for (const text of framing) await say(text);
    expect(await h.session.keep(view().publicationReview!)).toMatchObject({ code: 'committed' });
    const [once] = exposures();
    await say('make it brighter');
    expect(await h.session.keep(view().publicationReview!)).toMatchObject({ code: 'committed' });
    expect(exposures()).toHaveLength(1);
    expect(exposures()[0]!.params.exposure).toBeGreaterThan(once!.params.exposure as number);
  });

  /**
   * The photo as it comes back: written to a project file, read, and given new ids, as every open and restore does.
   * `edit` is what the person did by hand after that; `reload: false` starts a new session on the open document instead.
   */
  const reopened = async (from: ReturnType<typeof createRealSessionHarness>, edit?: (h: ReturnType<typeof createRealSessionHarness>) => void, reload = true, mayRefuse = false) => {
    const saved = useEditorStore.getState().document!, base = from.layerStore.get('base')!;
    const packed = async ({ width, height, data }: { width: number; height: number; data: Uint8Array | Uint8ClampedArray }) => {
      const bytes = new Uint8Array(8 + data.length);
      bytes.set(new Uint8Array(new Uint32Array([width, height]).buffer));
      bytes.set(data, 8);
      return bytes;
    };
    const project = await parseGimpshopProject(new File([(await createGimpshopArchive({ document: saved, viewport: useEditorStore.getState().viewport,
      readLayerPixels: () => base, readMaskPixels: from.readMaskPixels, encodePixels: packed })).slice()], 'Photo.gimpshop'));
    const { document, sourceLayerIdByRuntimeId } = remapImportedDocumentIds(project.document);
    return conversing(base.data, h => {
      if (!reload) {
        for (const [id, mask] of from.maskStore) h.maskStore.set(id, { ...mask, data: mask.data.slice() });
        h.layerStore.set(saved.layers[0]!.id, { ...base, data: base.data.slice() });
      } else for (const layer of document.layers) {
        if (!layer.hasMask) { h.layerStore.set(layer.id, { ...base, data: base.data.slice() }); continue; }
        const bytes = project.files[`masks/${sourceLayerIdByRuntimeId.get(layer.id)}.png`]!, [width, height] = new Uint32Array(bytes.slice(0, 8).buffer) as unknown as [number, number];
        h.maskStore.set(layer.id, { width, height, storageMutationGeneration: 1,
          data: Float32Array.from({ length: width * height }, (_, at) => bytes[8 + ((height - 1 - Math.floor(at / width)) * width + at % width) * 4]! / 255) });
      }
      useEditorStore.getState().setDocument(reload ? document : { ...saved, selection: null });
      edit?.(h);
    }, mayRefuse);
  };
  /** An effect whatever its layer holds. */
  const unmarked = ({ asLeft: _asLeft, ...effect }: AdjustmentNode) => effect;
  const nodes = () => useEditorStore.getState().document!.layers.flatMap(layer => layer.effects);
  const horizon = () => createTiltedHorizonPixels(400, 300, 2);

  describe('"undo" on a reopened project photo', () => {
    const stored = new Map<string, string>();
    beforeEach(() => {
      stored.clear();
      vi.stubGlobal('localStorage', { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value); }, removeItem: (key: string) => { stored.delete(key); } });
    });
    afterEach(() => { vi.unstubAllGlobals(); });
    /** One visit's Keep, remembered as the workspace does it. */
    const visit = async (ask: Awaited<ReturnType<typeof conversing>>, name: string, words: string) => {
      await ask.say(words);
      const before = useEditorStore.getState().document!, graph = ask.view().currentDraft!.graph;
      expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
      recordAskPhotoKeep('photo', askPhotoKeepMemory({ visit: name, graph, wordings: [words], before, after: useEditorStore.getState().document!, storageKey: 'photo' })!);
    };
    const undo = () => {
      const { document, deleteEffects } = useEditorStore.getState();
      const target = askEarlierKeepUndoTarget({ text: 'undo', keptUndoAvailable: false, hasDraft: false, undoStack: [], storageKey: 'photo', document });
      if (!target) return false;
      expect(deleteEffects('Take off', target.nodes, target.changed)).toBe(true);
      markAskPhotoKeepTakenOff('photo', target.visit);
      return true;
    };
    const values = () => nodes().map(({ type, params }) => ({ type, params }));

    it.each([
      { requests: ['make it warmer', 'add a vignette'] },
      { requests: ['make it warmer and add a vignette', 'make it warmer'] },
      { requests: ['make it warmer', 'add a vignette', 'make it warmer'] },
      { requests: ['make it warmer', 'make it warmer', 'make it warmer'] },
      // The last Keep has a layer of its own, which stays behind empty. Ask takes such a layer for the person's and lays the next look on top.
      { requests: ['make it warmer', 'make it warmer and add a vignette', 'brighten it'], onTop: 1 },
    ])('takes off one Keep at a time, newest first: $requests', async ({ requests, onTop = 0 }) => {
      let ask = await conversing(horizon());
      const after: ReturnType<typeof values>[] = [[]];
      for (const [index, words] of requests.entries()) {
        if (index) ask = await reopened(ask.h);
        const ids = nodes().map(effect => effect.id);
        await visit(ask, `visit-${index}`, words);
        // A later Keep never changes the id of a look, not even of one it changes in place.
        expect(nodes().map(effect => effect.id)).toEqual(expect.arrayContaining(ids));
        after.push(values());
      }
      ask = await reopened(ask.h);
      const whole = nodes();
      for (const expected of after.slice(0, -1).reverse()) {
        expect(undo()).toBe(true);
        expect(values()).toEqual(expected);
      }
      expect(undo()).toBe(false);
      // Undo puts each back, and then "undo" starts over from the newest.
      for (const _ of after.slice(1)) useEditorStore.getState().undo();
      expect(nodes()).toEqual(whole);
      expect(undo()).toBe(true);
      expect(values()).toEqual(after.at(-2));
      // What is left in the layer is still Ask's: after another reload it changes in place.
      const left = nodes();
      ask = await reopened(ask.h);
      await ask.say('make it warmer');
      expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
      expect(nodes()).toHaveLength(left.length + onTop);
    });
    it('takes off a look kept inside a selection with its area, and leaves the same look over the whole photo', async () => {
      const first = await conversing(horizon()), mask = new Float32Array(400 * 300), same = ({ id: _id, ...effect }: AdjustmentNode) => effect;
      for (let y = 100; y < 200; y++) mask.fill(1, y * 400 + 100, y * 400 + 250);
      const select = (selection: Document['selection']) => { useEditorStore.getState().setDocument({ ...useEditorStore.getState().document!, selection }); };
      await visit(first, 'whole', 'make it warmer');
      const marked = await reopened(first.h, () => { select(createSelectionFromMask(400, 300, mask, 0)); });
      await visit(marked, 'marked', 'make the whole photo warmer');
      const [whole, within] = nodes().map(same);
      expect(within).toMatchObject({ params: whole!.params, asLeft: whole!.asLeft, area: { id: expect.any(String) } });
      for (const step of ['undo', 'redo'] as const) { useEditorStore.getState()[step](); expect(nodes().map(effect => !!effect.area)).toEqual(step === 'undo' ? [false] : [false, true]); }
      const again = await reopened(marked.h), document = useEditorStore.getState().document!;
      expect(documentAdjustmentAreaRecords(document)[0]!.bounds).toEqual({ x: 100, y: 100, w: 150, h: 100 });
      for (const layer of [document.layers[0]!, cloneLayerForest(document, [document.layers[0]!.id]).clones[0]!]) expect(layer.effects.map(same)).toEqual([whole, within]);
      expect(undo()).toBe(true);
      expect(nodes().map(same)).toEqual([{ ...whole, asLeft: expect.any(String) }]);
      await visit(await reopened(again.h, () => { select(null); }), 'last', 'make it warmer');
      expect(nodes()).toHaveLength(1); // What was left is Ask's again, so it changed in place.
    });
  });

  it('knows its looks in a project saved with the fingerprint in their ids', async () => {
    const first = await conversing(horizon());
    await first.say('make it warmer and add a vignette');
    expect(await first.h.session.keep(first.view().publicationReview!)).toMatchObject({ code: 'committed' });
    const { document } = useEditorStore.getState();
    useEditorStore.getState().setDocument({ ...document!, layers: document!.layers.map(layer => ({ ...layer, effects: layer.effects.map(({ asLeft, ...effect }) =>
      ({ ...effect, id: effect.id.replace(/^cp-(global|effect|local)-/u, `cp-$1-${asLeft}-`) })) })) });
    const ask = await reopened(first.h), saved = nodes();
    expect(saved.every(effect => /^cp-[a-z]+-[0-9a-f]{16}-/u.test(effect.id) && !effect.asLeft)).toBe(true);
    await ask.say('make it warmer');
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    expect(nodes().map(effect => effect.id)).toEqual(saved.map(effect => effect.id));
    expect(nodes()[0]!.params).not.toEqual(saved[0]!.params);
    const again = await reopened(ask.h);
    await again.say('make it warmer');
    expect(await again.h.session.keep(again.view().publicationReview!)).toMatchObject({ code: 'committed' });
    expect(nodes()).toHaveLength(saved.length);
  });

  it('keeps the selected adjustment selected through the next Keep and its Undo', async () => {
    const ask = await conversing(horizon());
    for (const words of ['brighten it', 'add a vignette']) {
      await ask.say(words);
      expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    }
    const vignette = nodes().find(effect => effect.type === 'vignette')!.id;
    useEditorStore.setState({ selectedEffectId: vignette });
    await ask.say('make it warmer');
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    expect(useEditorStore.getState().selectedEffectId).toBe(vignette);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().selectedEffectId).toBe(vignette);
  });

  it.each([
    { where: 'on the photo', photo: horizon, kept: ['brighten it'], again: 'brighten it', field: 'exposure' },
    { where: 'kept to the product', photo: () => productPhoto(400, 300).pixels, kept: ['brighten it'], again: 'brighten it', field: 'exposure' },
    { where: 'kept to the product, sharpened', photo: () => productPhoto(400, 300).pixels, kept: ['sharpen it'], again: 'sharpen it', field: 'scale' },
    { where: 'in a layer of its own', photo: horizon, kept: ['make it warmer', 'reduce noise', 'Keep', 'brighten it'], again: 'brighten it', field: 'exposure' },
  ])('changes a look $where that was kept before the photo was reopened, in one Undo step', async ({ photo, kept, again, field }) => {
    const first = await conversing(photo());
    for (const text of [...kept, 'Keep']) {
      if (text === 'Keep') expect(await first.h.session.keep(first.view().publicationReview!)).toMatchObject({ code: 'committed' });
      else await first.say(text);
    }
    const ask = await reopened(first.h);
    const saved = nodes(), once = saved.find(effect => field in effect.params)!;
    await ask.say(again);
    expect(ask.h.shownPreview()!.layers.flatMap(layer => layer.effects).filter(effect => effect.type === once.type)).toHaveLength(1);
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    const twice = nodes();
    expect(twice.map(effect => effect.type).sort()).toEqual(saved.map(effect => effect.type).sort());
    expect(twice.find(effect => effect.type === once.type)!.params[field]).toBeGreaterThan(once.params[field] as number);
    // A look nobody asked about again stays the very same one.
    if (kept[0] === 'make it warmer') for (const other of saved.filter(effect => effect !== once)) expect(twice.map(unmarked)).toContainEqual(unmarked(other));
    useEditorStore.getState().undo();
    expect(nodes()).toEqual(saved);
    for (const layer of useEditorStore.getState().document!.layers) if (layer.hasMask) expect(ask.h.maskStore.has(layer.id)).toBe(true);
    useEditorStore.getState().redo();
    expect(nodes()).toEqual(twice);
  });

  const editLayer = (change: (layer: Layer) => Layer) => () => {
    const document = useEditorStore.getState().document!;
    useEditorStore.getState().setDocument({ ...document, layers: document.layers.map((layer, index) => index ? change(layer) : layer) });
  };
  const maskSet = (properties: Partial<NonNullable<Layer['maskProperties']>>) => editLayer(layer => ({ ...layer, maskProperties: { inverted: false, feather: 0, density: 1, ...properties } }));
  /** Paints `size` by `size` pixels out of (or, off the product, into) the mask, as one touch of the brush does. */
  const paintMask = (size: number, x = 25, y = 30) => (h: ReturnType<typeof createRealSessionHarness>) => {
    for (const mask of h.maskStore.values()) for (let row = y; row < y + size; row++) for (let at = x; at < x + size; at++) {
      const index = (mask.height - 1 - row) * mask.width + at;
      mask.data[index] = mask.data[index]! > 0.5 ? 0 : 1;
    }
  };
  it.each([
    { what: 'a look with a value Ask cannot set', edit: editLayer(layer => ({ ...layer, effects: layer.effects.map(effect => effect.type === 'exposure' ? { ...effect, params: { ...effect.params, blackLevel: 0.1 } } : effect) })) },
    { what: 'a look whose slider was moved', edit: editLayer(layer => ({ ...layer, effects: layer.effects.map(effect => effect.type === 'exposure' ? { ...effect, params: { ...effect.params, exposure: 0.5 } } : effect) })) },
    { what: 'a layer made see-through by hand', edit: editLayer(layer => ({ ...layer, opacity: 0.5 })) },
    { what: 'a look made by hand', edit: editLayer(layer => ({ ...layer, effects: layer.effects.map((effect, index) => ({ ...effect, id: `effect-by-hand-${index}` })) })) },
    { what: 'an inverted mask', edit: maskSet({ inverted: true }) }, { what: 'a thinned mask', edit: maskSet({ density: 0.4 }) },
    { what: 'a feathered mask', edit: maskSet({ feather: 40 }) }, { what: 'a moved mask', edit: maskSet({ offset: { x: 60, y: 0 } }) },
    { what: 'a mask with one pixel painted out', edit: paintMask(1) }, { what: 'a mask with a label painted out', edit: paintMask(6) },
    { what: 'a mask with a pixel painted in', edit: paintMask(1, 200, 200) },
  ].flatMap(change => [true, false].map(reload => ({ ...change, reload }))))('leaves $what alone, and lays the new look beside it (after a reload: $reload)', async ({ edit, reload }) => {
    const first = await conversing(productPhoto(400, 300).pixels);
    await first.say('brighten it');
    expect(await first.h.session.keep(first.view().publicationReview!)).toMatchObject({ code: 'committed' });
    const ask = await reopened(first.h, edit, reload);
    const before = useEditorStore.getState().document!.layers, masks = [...ask.h.maskStore].map(([id, mask]) => [id, mask.data.slice()] as const);
    await ask.say('brighten it');
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    expect(useEditorStore.getState().document!.layers.slice(0, before.length)).toEqual(before);
    for (const [id, data] of masks) expect(ask.h.maskStore.get(id)!.data).toEqual(data);
    expect(nodes().filter(effect => effect.type === 'exposure')).toHaveLength(2);
  });

  it('leaves a look kept in a marked area alone when the whole reopened photo is asked for', async () => {
    const mask = new Float32Array(400 * 300);
    for (let y = 100; y < 200; y++) mask.fill(1, y * 400 + 100, y * 400 + 150);
    const first = await conversing(productPhoto(400, 300).pixels, () => {
      useEditorStore.setState({ document: { ...useEditorStore.getState().document!, selection: createSelectionFromMask(400, 300, mask, 0) } });
    });
    await first.say('make it brighter');
    expect(await first.h.session.keep(first.view().publicationReview!)).toMatchObject({ code: 'committed' });
    const ask = await reopened(first.h);
    const marked = nodes();
    await ask.say('brighten it');
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    expect(nodes().slice(0, marked.length)).toEqual(marked);
    expect(nodes().filter(effect => effect.type === 'exposure')).toHaveLength(2);
  });

  const layersNow = () => useEditorStore.getState().document!.layers;
  const keepsSaying = async (ask: Awaited<ReturnType<typeof conversing>>, words: string) => {
    await ask.say(words);
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
  };

  it.each([true, false])('leaves a product look cut by a selection alone (after a reload: %s)', async reload => {
    const mask = new Float32Array(400 * 300);
    for (let y = 20; y < 50; y++) mask.fill(1, y * 400 + 15, y * 400 + 30);
    const first = await conversing(productPhoto(400, 300).pixels, () => {
      useEditorStore.setState({ document: { ...useEditorStore.getState().document!, selection: createSelectionFromMask(400, 300, mask, 0) } });
    });
    await keepsSaying(first, 'make the whole photo brighter');
    const ask = await reopened(first.h, undefined, reload), before = layersNow();
    await keepsSaying(ask, 'brighten it');
    expect(layersNow().slice(0, before.length)).toEqual(before);
  });

  it.each([true, false].flatMap(reload => ['make it warmer', 'make it warmer, including the background'].map(under => [under, reload] as const)))(
    'does not reach under a hand-painted product mask for "%s" (after a reload: %s)', async (under, reload) => {
      const first = await conversing(productPhoto(400, 300).pixels);
      await keepsSaying(first, under);
      const second = await reopened(first.h, undefined, reload);
      await keepsSaying(second, 'brighten it');
      const ask = await reopened(second.h, h => {
        const { data } = h.maskStore.get(layersNow().at(-1)!.id)!, at = (299 - 35) * 400 + 30;
        data[at] = data[at]! > 0.5 ? 0 : 1;
      }, reload);
      const before = layersNow();
      await keepsSaying(ask, 'make it warmer');
      expect(layersNow().slice(0, before.length)).toEqual(before);
    });

  it('forgets what it knew of a layer on Continue From This Photo', async () => {
    const first = await conversing(productPhoto(400, 300).pixels);
    await keepsSaying(first, 'sharpen it');
    const ask = await reopened(first.h);
    await ask.say('sharpen it');
    const document = useEditorStore.getState().document!, mask = ask.h.maskStore.get(document.layers[1]!.id)!.data, base = ask.h.layerStore.get(document.layers[0]!.id)!.data;
    for (let at = 264 * 400 + 25; at < 264 * 400 + 35; at++) mask[at] = mask[at]! > 0.5 ? 0 : 1;
    // On this background Ask no longer looks for a product.
    for (let at = 0; at < base.length; at += 4) if (Math.min(base[at]!, base[at + 1]!, base[at + 2]!) > 220) base.fill(80, at, at + 3);
    useEditorStore.getState().setDocument({ ...document, revision: document.revision + 1 });
    expect(await ask.h.session.admitSource(useEditorStore.getState().document!)).toEqual({ code: 'admitted' });
    const before = layersNow();
    await keepsSaying(ask, 'sharpen it');
    expect(layersNow().slice(0, before.length)).toEqual(before);
  });

  /** Asks and keeps, where the photo may be one Ask cannot edit or the request one it cannot serve. Gives the draft that was kept. */
  const asks = async (ask: Awaited<ReturnType<typeof conversing>>, text: string) => {
    if (!ask.admitted) return null;
    ask.h.session.client.dispatch({ type: 'submit', text, context: ask.view().inputContext });
    await waitForState(() => { expect(ask.view().execution).toBe('idle'); expect(ask.view().publicationReview ?? ask.view().refusal).not.toBeNull(); }).catch(() => null);
    const draft = ask.view().publicationReview ? ask.h.shownPreview() : null;
    if (draft) expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    return draft;
  };
  /** Every layer is as it was. On the photo, a new look of Ask's own may follow the effects already there. */
  const sameUnder = (after: readonly Layer[], before: readonly Layer[]) => {
    const [photo, ...rest] = before;
    if (!photo) return;
    expect({ ...after[0]!, effects: after[0]!.effects.slice(0, photo.effects.length) }).toEqual(photo);
    expect(after.slice(1, before.length)).toEqual(rest);
  };

  const maskPhoto = (h: ReturnType<typeof createRealSessionHarness>) => {
    h.maskStore.set(layersNow()[0]!.id, { width: 400, height: 300, storageMutationGeneration: 1, data: new Float32Array(400 * 300).fill(1, 0, 60000) });
  };
  it.each(([
    ['locked', { locked: true }], ['given a style', { styles: [createLayerStyle('color-overlay')] }], ['moved', { offset: { x: 40, y: 0 } }], ['given a mask', { hasMask: true }],
    ['turned', { rotation: 0.1 }], ['made smaller', { size: { w: 300, h: 225 } }], ['blended by tone', { blendIf: { thisLayer: [0, 0, 200, 220] } as never }],
    ['labelled', { colorLabel: 'red' }], ['given a property Ask has never heard of', { futureSetting: 1 } as Partial<Layer>],
  ] satisfies [string, Partial<Layer>][]).flatMap(([what, more]) => [null, 'brighten it'].map(second => ({ what, more: more as Partial<Layer>, second }))))(
    'leaves the looks on a photo layer that was $what alone (another Ask look above it: $second)', async ({ more, second }) => {
    const first = await conversing(productPhoto(400, 300).pixels);
    await keepsSaying(first, 'make it warmer, including the background');
    const between = await reopened(first.h, undefined, false);
    if (second) await keepsSaying(between, second);
    const ask = await reopened(between.h, h => {
      const document = useEditorStore.getState().document!;
      useEditorStore.getState().setDocument({ ...document, layers: document.layers.map((layer, index) => index ? layer : { ...layer, ...more }) });
      if (more.hasMask) maskPhoto(h);
    }, false, true);
    const before = layersNow();
    await asks(ask, 'make it warmer');
    sameUnder(layersNow(), before);
  });

  it.each([true, false])('changes a look where the person put its layer (after a reload: %s)', async reload => {
    const first = await conversing(productPhoto(400, 300).pixels);
    await keepsSaying(first, 'brighten it');
    const second = await reopened(first.h, undefined, reload);
    await keepsSaying(second, 'add contrast');
    const ask = await reopened(second.h, () => {
      const document = useEditorStore.getState().document!, [photo, light, contrast] = document.layers;
      useEditorStore.getState().setDocument({ ...document, layers: [photo!, contrast!, light!] });
    }, reload);
    const before = layersNow();
    await keepsSaying(ask, 'add contrast');
    expect(layersNow().map(layer => layer.id)).toEqual(before.map(layer => layer.id));
    expect([layersNow()[0], layersNow()[2]]).toEqual([before[0], before[2]]);
    expect(layersNow()[1]!.effects).not.toEqual(before[1]!.effects);
  });

  const totalOf = (type: string, field: string) => nodes().filter(effect => effect.type === type).reduce((sum, effect) => sum + ((effect.params as Readonly<Record<string, number>>)[field] ?? 0), 0);
  it.each([
    { photo: () => productPhoto(400, 300).pixels, follow: 'including the background' }, { photo: horizon, follow: 'only the top' },
  ])('counts a kept look once when the open draft moves: "$follow"', async ({ photo, follow }) => {
    const first = await conversing(photo());
    await keepsSaying(first, 'brighten it');
    const kept = totalOf('exposure', 'exposure'), ask = await reopened(first.h);
    await ask.say('brighten it');
    await keepsSaying(ask, follow);
    expect(totalOf('exposure', 'exposure')).toBeCloseTo(kept + 0.35, 2);
  });

  it.each([
    { deleted: 'the first look', effects: (layer: Layer) => layer.effects.slice(1) }, { deleted: 'every look', effects: () => [] },
  ].flatMap(value => ['make it warmer', 'lift shadows'].map(words => ({ ...value, words }))))('does not reach under, or change, a layer where the person deleted $deleted: "$words"', async ({ effects, words }) => {
    const first = await conversing(productPhoto(400, 300).pixels);
    await keepsSaying(first, 'make it warmer, including the background');
    const second = await reopened(first.h);
    await keepsSaying(second, 'brighten it');
    const ask = await reopened(second.h, editLayer(layer => ({ ...layer, effects: effects(layer) }))), before = structuredClone(layersNow());
    await keepsSaying(ask, words);
    expect(layersNow().slice(0, 2)).toEqual(before);
  });

  it('remembers the other looks beside a kept sharpening and a kept blur, and either of the two', async () => {
    let ask = await conversing(horizon());
    for (const words of ['brighten it', 'sharpen it', 'blur it']) { await keepsSaying(ask, words); ask = await reopened(ask.h); }
    for (const [words, type] of [['brighten it', 'exposure'], ['sharpen it', 'sharpen'], ['blur it', 'gaussian-blur']] as const) {
      await keepsSaying(ask, words);
      expect([type, nodes().filter(effect => effect.type === type).length]).toEqual([type, 1]);
      ask = await reopened(ask.h);
    }
  });

  it('leaves a vignette from before the crop alone when one is asked for after it', async () => {
    const first = await conversing(horizon());
    await keepsSaying(first, 'add a vignette');
    const kept = structuredClone(nodes().find(effect => effect.type === 'vignette')!), ask = await reopened(first.h);
    await ask.say('crop to square and make it warmer');
    await keepsSaying(ask, 'add a vignette');
    const [under, ...above] = nodes().filter(effect => effect.type === 'vignette');
    expect(under!.params).toEqual(kept.params);
    expect(above.map(effect => effect.params.amount)).toEqual([kept.params.amount]);
  });

  it('leaves a look on the whole photo as it was while something is selected', async () => {
    const first = await conversing(horizon());
    await keepsSaying(first, 'brighten it');
    const ask = await reopened(first.h, () => {
      useEditorStore.setState({ document: { ...useEditorStore.getState().document!, selection: createSelectionFromMask(400, 300, new Float32Array(400 * 300).fill(1, 0, 40000), 0) } });
    });
    const before = structuredClone(layersNow());
    await keepsSaying(ask, 'make the whole photo brighter');
    sameUnder(layersNow(), before);
  });

  /** A small repeatable source of chance, so a failing case can be run again by its number. */
  const chance = (seed: number) => {
    let state = seed * 2654435761 >>> 0;
    const next = () => { state = Math.imul(state ^ state >>> 15, 0x2c1b3c6d) + 0x9e3779b9 >>> 0; return (state ^ state >>> 13) >>> 0; };
    return { below: (count: number) => next() % count, pick: <T,>(from: readonly T[]) => from[next() % from.length]! };
  };
  const ASKS = ['brighten it', 'make it warmer', 'add contrast', 'sharpen it', 'make the whole photo brighter', 'make it warmer, including the background', 'darken it', 'make it pop'];
  /** What a person may do to one layer, other than move it. */
  const HAND: readonly ((layer: Layer) => Partial<Layer>)[] = [
    () => ({ opacity: 0.6 }), () => ({ visible: false }), () => ({ locked: true }), layer => ({ name: `${layer.name} mine` }), () => ({ colorLabel: 'blue' }),
    () => ({ blendMode: 'multiply' }), () => ({ styles: [createLayerStyle('drop-shadow')] }), () => ({ clipToBelow: true }), () => ({ maskEnabled: false }), () => ({ maskLinked: false }),
    () => ({ maskProperties: { inverted: true, feather: 0, density: 1 } }), () => ({ maskProperties: { inverted: false, feather: 0, density: 0.5 } }),
    () => ({ maskProperties: { inverted: false, feather: 9, density: 1 } }), () => ({ adjustmentSelection: undefined }), () => ({ futureSetting: true } as Partial<Layer>),
    layer => ({ effects: layer.effects.map(effect => ({ ...effect, enabled: false })) }), layer => ({ effects: layer.effects.map(effect => ({ ...effect, opacity: 0.5 })) }),
    layer => ({ effects: layer.effects.slice(1) }), () => ({ rotation: 0.1 }), () => ({ offset: { x: 3, y: 0 } }),
    layer => ({ effects: [...layer.effects, { id: 'effect-by-hand', type: 'exposure', enabled: true, params: { exposure: -0.2, blackLevel: 0 } }] }),
    layer => ({ effects: layer.effects.map((effect, index) => index ? effect : { ...effect, params: Object.fromEntries(Object.entries(effect.params).map(([key, value]) => [key, typeof value === 'number' ? value * 0.5 + 0.01 : value])) as AdjustmentNode['params'] }) }),
  ];

  const editAt = (at: number, change: (layer: Layer) => Partial<Layer>) => () => {
    const document = useEditorStore.getState().document!;
    useEditorStore.getState().setDocument({ ...document, layers: document.layers.map((layer, index) => index === at ? { ...layer, ...change(layer) } : layer) });
  };
  const HAND_EDITS: readonly Readonly<{ what: string; at: number; edit: (h: ReturnType<typeof createRealSessionHarness>) => void }>[] = [
    // A photo is not clipped, has no mask here and no selection setting, and its name is no setting of the look.
    ...[0, 1].flatMap(at => HAND.filter(change => at || !/maskEnabled|maskLinked|clipToBelow|adjustmentSelection|name/u.test(String(change))).map(change => ({ what: String(change), at, edit: editAt(at, change) }))),
    ...[0, 1].flatMap(at => ([
      ['all looks deleted', () => []], ['the last look deleted', effects => effects.slice(0, -1)], ['the looks turned round', effects => [...effects].reverse()],
      ['a look doubled', effects => [...effects, { ...effects[0]!, id: 'effect-copy' }]], ['a look doubled with its id kept', effects => [...effects, effects[0]!]],
    ] satisfies [string, (effects: readonly AdjustmentNode[]) => AdjustmentNode[]][]).map(([what, change]) => ({ what, at, edit: editAt(at, layer => ({ effects: change(layer.effects) })) }))),
    { what: 'a pixel of the mask painted', at: 1, edit: paintMask(1) },
    { what: 'a layer of the person\'s on top', at: 2, edit: () => {
      const document = useEditorStore.getState().document!;
      useEditorStore.getState().setDocument({ ...document, layers: [...document.layers, createAdjustmentLayer({ id: 'mine', name: 'Mine', width: 400, height: 300,
        effects: [{ id: 'mine-1', type: 'exposure', enabled: true, params: { exposure: 0.1, blackLevel: 0 } }] })] });
    } },
  ];
  // Live and reopened photos take turns: both come to a kept look by the same way in.
  it.each(HAND_EDITS.map((edit, index) => ({ ...edit, reload: index % 2 === 0 })))('leaves alone what the person changed, and all under it: layer $at, $what (after a reload: $reload)', async ({ at, edit, reload }) => {
    const first = await conversing(productPhoto(400, 300).pixels);
    await keepsSaying(first, 'make it warmer, including the background');
    await keepsSaying(first, 'add contrast, including the background');
    const second = await reopened(first.h, undefined, reload);
    await keepsSaying(second, 'brighten it');
    let last = second.h;
    const untouched = layersNow().length;
    for (const words of ['make it warmer, including the background', 'brighten it', 'lift shadows']) {
      const ask = await reopened(last, last === second.h ? edit : undefined, reload && last === second.h, true);
      const before = structuredClone(layersNow()), masks = [...ask.h.maskStore].map(([id, mask]) => [id, mask.data.slice()] as const);
      await asks(ask, words);
      sameUnder(layersNow(), before.slice(0, at + 1));
      for (const [id, data] of masks) if (before.some(layer => layer.id === id)) expect(ask.h.maskStore.get(id)!.data).toEqual(data);
      last = ask.h;
    }
    expect(untouched).toBe(2);
  });

  /** Where the totals below are read: the product, and the backdrop or scene in each half. */
  const PLACES = [{ at: [25, 30], product: true, top: true }, { at: [200, 40], product: false, top: true }, { at: [200, 260], product: false, top: false }] as const;
  const totals = (layers: readonly Layer[], masks: ReadonlyMap<string, { width: number; height: number; data: Float32Array }>, type: string, field: string, dx = 0) =>
    PLACES.map(({ at: [x, y] }) => layers.reduce((sum, layer) => {
      const mask = layer.hasMask ? masks.get(layer.id)! : null;
      const sx = mask ? Math.max(0, Math.min(mask.width - 1, x - dx)) : x;
      const covered = mask ? mask.data[(mask.height - 1 - y) * mask.width + sx]! : 1;
      return sum + covered * layer.effects.filter(effect => effect.type === type).reduce((all, effect) => all + ((effect.params as Readonly<Record<string, number>>)[field] ?? 0), 0);
    }, 0));
  // What each request adds to a look, and what asking for less takes off it, the first and the second time. A look that
  // is all the draft holds, with none under it to go on from, is taken back in full by its opposite (`alone`). A kept
  // look changed in place stops at the limit of its effect (`most`).
  const LOOKS: readonly Readonly<{ words: string; type: string; field: string; more: number; step?: number; less: string; off: readonly number[]; alone?: number; most?: number }>[] = [
    { words: 'brighten it', type: 'exposure', field: 'exposure', more: 0.35, less: 'darken it', off: [0.35, 0.35] },
    { words: 'make it warmer', type: 'color-temperature', field: 'temperature', more: 0.48, less: 'make it cooler', off: [0.24, 0.48], alone: 0.48, most: 1 },
    { words: 'add contrast', type: 'brightness-contrast', field: 'contrast', more: 0.15, less: 'less contrast', off: [0.05, 0.05] },
    { words: 'sharpen it', type: 'sharpen', field: 'scale', more: 0.6, step: 0.9, less: 'less sharp', off: [0.3, 0.15] },
  ];
  type Place = typeof PLACES[number];
  it('takes a look that was never kept back in full by its opposite, as the model below says', async () => {
    const ask = await conversing(productPhoto(400, 300).pixels);
    for (const text of ['make it warmer', 'including the background']) await ask.say(text);
    expect(ask.view().currentDraft!.graph.operations).toMatchObject([{ kind: 'temperature', temperaturePermille: 480 }]);
    ask.h.session.client.dispatch({ type: 'submit', text: 'make it cooler', context: ask.view().inputContext });
    await waitForState(() => { expect(ask.view().execution).toBe('idle'); expect(ask.view().currentDraft?.graph.operations ?? []).not.toMatchObject([{ temperaturePermille: 480 }]); });
    expect(ask.view().currentDraft?.graph.operations.filter(operation => operation.kind === 'temperature' && operation.temperaturePermille !== 0) ?? []).toEqual([]);
  });
  const SCOPES: Readonly<Record<string, (place: Place, all: boolean) => boolean>> = {
    'including the background': () => true, 'the whole photo instead': () => true,
    // Half of a product photo is half of the product, until the backdrop is asked for too.
    'only the top': (place, all) => place.top && (all || place.product), 'only the bottom': (place, all) => !place.top && (all || place.product),
    'only the product': place => place.product, 'only the background': place => !place.product,
  };
  const MOVES = [...Object.keys(SCOPES), 'undo that'];
  const followUpSequences = (look: typeof LOOKS[number]) => {
    const other = look.words === 'make it warmer' ? 'add contrast' : 'make it warmer';
    return [
      [],
      ...MOVES.map(move => [move]),
      ['including the background', 'undo that'],
      ['the whole photo instead', 'undo that'],
      ['only the top', 'undo that'],
      ['including the background', 'only the bottom'],
      ['only the top', 'the whole photo instead'],
      ['only the background', 'only the product'],
      ['only the top', 'undo that', look.words],
      ['including the background', other, 'go back to the first'],
      [other, 'only the top', 'undo that'],
      [other, 'go back to the first'],
      ['the whole photo instead', 'crop to square'],
      ['including the background', 'crop to square'],
      ['crop to square', 'undo that'],
      [look.less],
      [look.less, look.less],
      [look.less, 'including the background'],
      [look.less, 'undo that'],
      ['including the background', look.less],
      [look.less, 'only the top'],
    ];
  };
  it.each(['product', 'scene'].flatMap(photo => LOOKS.flatMap(look => followUpSequences(look)
    .map((follows, index) => ({ photo, look, follows, reload: index % 2 === (photo === 'scene' ? 0 : 1), name: [look.words, ...follows].join('", "') })))))(
    'counts nothing twice in a look kept on a $photo and asked for again: "$name" (after a reload: $reload)', async ({ photo, look, follows, reload }) => {
      const { words, type, field, more, less, off } = look;
      const other = words === 'make it warmer' ? 'add contrast' : 'make it warmer';
      const first = await conversing(photo === 'product' ? productPhoto(400, 300).pixels : horizon());
      await keepsSaying(first, words);
      const ask = await reopened(first.h, undefined, reload), before = structuredClone(layersNow()), kept = totals(before, ask.h.maskStore, type, field);
      let amount = 0, all = photo === 'scene', where: (place: Place) => boolean = photo === 'scene' ? () => true : place => place.product, took = 0;
      const past: [number, typeof where][] = [];
      let firstState: [number, typeof where] | null = null;
      for (const text of [words, ...follows]) {
        const rev = ask.view().viewRevision;
        const beforeDigest = ask.view().currentDraft?.graphDigest ?? null;
        ask.h.session.client.dispatch({ type: 'submit', text, context: ask.view().inputContext });
        await waitForState(() => {
          expect(ask.view().viewRevision).toBeGreaterThan(rev);
          expect(['idle', 'awaiting-choice']).toContain(ask.view().execution);
          if (ask.view().execution === 'idle' && ask.view().refusal === null && ask.view().currentDraft !== null && ask.view().actions.keep.enabled) {
            expect(ask.view().publicationReview).not.toBeNull();
          }
        });
        expect(ask.view().execution, `after "${text}"`).toBe('idle');
        expect(ask.view().decision, `after "${text}"`).toBeNull();
        // A part Ask cannot find, or a crop over a regional mask, is refused and leaves the draft as it was.
        if (ask.view().refusal) { expect(SCOPES[text] !== undefined || text === 'crop to square', `refused "${text}"`).toBe(true); continue; }
        // A no-op follow-up (e.g. "the whole photo instead" on an already whole-photo scene draft) pushes no step.
        if ((ask.view().currentDraft?.graphDigest ?? null) === beforeDigest) continue;
        if (text === 'undo that') { [amount, where] = past.pop()!; }
        else if (text === 'go back to the first') { [amount, where] = firstState!; past.splice(1); }
        else if (Math.abs(amount) < 0.001 && SCOPES[text]) {
          // Moving an empty draft changes nothing; stay at zero without pushing a step.
          all ||= text === 'including the background' || text === 'the whole photo instead';
        } else {
          past.push([amount, where]);
          if (SCOPES[text]) { all ||= text === 'including the background' || text === 'the whole photo instead'; const wide = all, scope = SCOPES[text]; where = place => scope(place, wide); }
          else if (text !== 'crop to square' && text !== other) {
            const add = firstState === null ? more : (look.step ?? more);
            amount += text !== less ? add : photo === 'product' && all && look.alone ? -look.alone : -off[took++]!;
          }
          firstState ??= [amount, where];
        }
      }
      const expected = PLACES.map((place, index) => Math.min(look.most ?? Infinity, kept[index]! + (where(place) ? amount : 0))), review = ask.view().publicationReview;
      const committed = review ? (await ask.h.session.keep(review)).code === 'committed' : false;
      // A draft that came back to what was kept has nothing to keep.
      if (!committed) { expect(layersNow()).toEqual(before); expect(Math.abs(amount)).toBeLessThan(0.001); return; }
      const cropCall = ask.h.commitDocumentGeometry.mock.calls.at(-1)?.[0] as Extract<DocumentGeometryOperation, { kind: 'crop' }> | undefined;
      const dx = useEditorStore.getState().document!.width < 400 ? (cropCall?.x ?? 0) : 0;
      totals(layersNow(), ask.h.maskStore, type, field, dx).forEach((value, index) => expect(value, `place ${index}`).toBeCloseTo(expected[index]!, 2));
      const keptAfter = structuredClone(layersNow());
      useEditorStore.getState().undo();
      expect(layersNow()).toEqual(before);
      useEditorStore.getState().redo();
      expect(layersNow()).toEqual(keptAfter);
    });

  it.each([
    // Kept over the whole photo, asked again for the product alone: the backdrop keeps what it had.
    { photo: 'product', first: 'make the whole photo brighter', then: ['brighten it, but not the background'], adds: [0.35, 0, 0] },
    // A part of a product photo leaves its white alone until the backdrop is asked for.
    { photo: 'product', first: 'make the whole photo brighter', then: ['brighten it', 'only the top'], adds: [0.35, 0, 0] },
    { photo: 'product', first: 'brighten it', then: ['brighten it, including the background'], adds: [0.35, 0.35, 0.35] },
    { photo: 'scene', first: 'brighten it', then: ['brighten it', 'crop to square'], adds: [0.35, 0.35, 0.35] },
    { photo: 'scene', first: 'brighten it', then: ['crop to square', 'brighten it'], adds: [0.35, 0.35, 0.35] },
    { photo: 'scene', first: 'brighten it', then: ['crop to square and brighten it'], adds: [0.35, 0.35, 0.35] },
    // Ask cannot move a look to a part of the frame a crop makes: it says so, and the draft stays.
    { photo: 'scene', first: 'brighten it', then: ['crop to square and brighten it', 'only the top'], adds: [0.35, 0.35, 0.35], refused: true },
    { photo: 'scene', first: 'brighten it', then: ['crop to square and add a vignette', 'brighten it', 'brighten it'], adds: [0.7, 0.7, 0.7] },
    // Each step of one message in its own place, and only the newest look moves when a place is named next.
    { photo: 'scene', first: 'brighten it', then: ['brighter on the bottom and a bit warmer overall'], adds: [0, 0, 0.35] },
    { photo: 'scene', first: 'brighten it', then: ['make it warmer', 'brighter on the top', 'the other side'], adds: [0, 0, 0.35] },
    { photo: 'scene', first: 'brighten it', then: ['brighten it', 'warmer on the top', 'only the bottom'], adds: [0.35, 0.35, 0.35] },
    // The first "brighter" a part gets is a measured mix, the same as on a photo with nothing kept.
    { photo: 'scene', first: 'make the top half brighter', then: ['brighter on the bottom and a bit warmer overall'], adds: [0, 0, 0.107] },
  ].flatMap(item => [true, false].map(reload => ({ ...item, reload, name: item.then.join('", "') }))))('adds $adds to "$first" kept on a $photo: "$name" (after a reload: $reload)', async ({ photo, first, then, adds, reload, ...item }) => {
    const start = await conversing(photo === 'product' ? productPhoto(400, 300).pixels : horizon());
    await keepsSaying(start, first);
    const ask = await reopened(start.h, undefined, reload), kept = totals(layersNow(), ask.h.maskStore, 'exposure', 'exposure');
    for (const text of then) await ask.say(text);
    expect(ask.view().refusal !== null).toBe('refused' in item && item.refused === true);
    const draft = ask.view().currentDraft!.graph.operations.map(({ kind }) => kind);
    expect(await ask.h.session.keep(ask.view().publicationReview!), draft.join()).toMatchObject({ code: 'committed' });
    totals(layersNow(), ask.h.maskStore, 'exposure', 'exposure').forEach((value, index) => expect(value, `place ${index}`).toBeCloseTo(kept[index]! + adds[index]!, 2));
  });

  const submit = async (ask: Awaited<ReturnType<typeof conversing>>, text: string) => {
    const rev = ask.view().viewRevision;
    expect(ask.h.session.client.dispatch({ type: 'submit', text, context: ask.view().inputContext }).code).toBe('accepted');
    await waitForState(() => {
      expect(ask.view().viewRevision).toBeGreaterThan(rev);
      expect(['idle', 'awaiting-choice']).toContain(ask.view().execution);
      if (ask.view().execution === 'idle' && ask.view().refusal === null && ask.view().currentDraft !== null && ask.view().actions.keep.enabled) {
        expect(ask.view().publicationReview).not.toBeNull();
      }
    });
  };

  /** What a person may say or press, one after the other, over a photo with kept looks. */
  const COMMANDS = ['make it warmer', 'less', 'sharpen it', 'start over', 'go back to the first', 'the whole photo instead', 'only the product', 'crop to square', 'undo that', 'Keep',
    'less sharp', 'darken it', 'add a vignette', 'including the background', 'only the top', 'go back to the first and make it warmer', 'undo that and make it warmer'];
  /** Chains that were found to lose track of a kept look, each over the look it was found with. */
  const FOUND: Readonly<Record<string, readonly (readonly string[])[]>> = {
    'add a vignette': [['make it warmer', 'start over', 'make it warmer'], ['add a vignette', 'undo that', 'darken it'], ['make it warmer', 'undo the warmth', 'add contrast']],
    'make it warmer': [['make it warmer', 'sharpen it', 'the whole photo instead'], ['make it warmer', 'darken it', 'the whole photo instead', 'undo that'], ['make it warmer', 'add contrast', 'undo the warmth and the contrast', 'make it warmer']],
    'sharpen it': [['less sharp', 'sharpen it', 'including the background', 'go back to the first and make it warmer'], ['less sharp', 'sharpen it', 'including the background', 'undo that', 'undo that and make it warmer']],
    'add film grain': [['less grain', 'add film grain', 'only the top', 'go back to the first and make it warmer']],
    'brighten it': [['brighten it', 'darken it', 'start over'], ['brighten it', 'darken it', 'including the background']],
    'make it warmer+sharpen it': [['make it warmer', 'sharpen it', 'the whole photo instead'], ['sharpen it', 'less', 'less sharp']],
  };
  const mine = () => createAdjustmentLayer({ id: 'mine', name: 'Mine', width: 400, height: 300, effects: [{ id: 'mine-1', type: 'exposure', enabled: true, params: { exposure: 0.1, blackLevel: 0 } }] });
  it.each(['product', 'scene'].flatMap(photo => Object.keys(FOUND).map((kept, seed) => ({ photo, kept, seed }))))(
    'ends every chain of requests over "$kept", kept on a $photo, where a photo with nothing kept by Ask does', async ({ photo, kept, seed }) => {
      const { below, pick } = chance(seed * 7 + photo.length), byHand = seed % 2 === 0;
      const start = await conversing(photo === 'product' ? productPhoto(400, 300).pixels : horizon(), () => {
        const document = useEditorStore.getState().document!;
        if (byHand) useEditorStore.getState().setDocument({ ...document, layers: [...document.layers, mine()] });
      });
      for (const words of kept.split('+')) await keepsSaying(start, words);
      const saved = useEditorStore.getState().document!;
      const chains = [...FOUND[kept]!, ...Array.from({ length: 10 }, () => [pick(COMMANDS.filter(text => !/undo|first|start over|Keep/u.test(text))), ...Array.from({ length: 1 + below(2) }, () => pick(COMMANDS))])];
      type Seen = Readonly<{ at: string; state: string; keep: boolean; picture: Readonly<Record<string, readonly number[]>>; count: Readonly<Record<string, number>> }>;
      const picture = (layers: readonly Layer[], masks: Parameters<typeof totals>[1]) => Object.fromEntries([...LOOKS, { type: 'vignette', field: 'amount' }, { type: 'film-grain', field: 'intensity' }]
        .map(({ type, field }) => [type, totals(layers, masks, type, field)]));
      const count = (layers: readonly Layer[]) => layers.flatMap(layer => layer.effects).reduce<Record<string, number>>((all, { type }) => ({ ...all, [type]: (all[type] ?? 0) + 1 }), {});
      const was = picture(saved.layers, start.h.maskStore);
      /** With `theirs`, the looks are not known as Ask's: the photo is any photo with looks on it. */
      const run = async (chain: readonly string[], reload: boolean, theirs: boolean): Promise<readonly Seen[]> => {
        useEditorStore.getState().setDocument(saved);
        const ask = await reopened(start.h, () => {
          const document = useEditorStore.getState().document!;
          if (theirs) useEditorStore.getState().setDocument({ ...document, layers: document.layers.map(layer => ({ ...layer, effects: layer.effects.map((effect, at) => ({ ...effect, id: `theirs-${layer.id}-${at}` })) })) });
        }, reload);
        // A crop cuts every layer to the new frame; nothing else may touch the person's own.
        const own = () => layersNow().filter(layer => layer.name === 'Mine').map(({ id, visible, opacity, effects, hasMask, blendMode }) => ({ id, visible, opacity, effects, hasMask, blendMode }));
        const under = structuredClone(own()), seen: Seen[] = [];
        for (const [index, text] of [...chain, 'Keep'].entries()) {
          const at = [...chain, 'Keep'].slice(0, index + 1).join('", "'), before = layersNow(), review = ask.view().publicationReview;
          if (text !== 'Keep') await submit(ask, text);
          else if (review && ask.view().actions.keep.enabled) {
            expect(await ask.h.session.keep(review), at).toMatchObject({ code: 'committed' });
            const after = layersNow();
            useEditorStore.getState().undo(); expect(layersNow(), at).toEqual(before);
            useEditorStore.getState().redo(); expect(layersNow(), at).toEqual(after);
            // Undo and Redo leave the photo at a revision Ask has not seen.
            if (index < chain.length) expect(await ask.h.session.admitSource(useEditorStore.getState().document!)).toEqual({ code: 'admitted' });
          }
          expect(own(), at).toEqual(under);
          const layers = text !== 'Keep' && ask.h.shownPreview() ? ask.h.shownPreview()!.layers : layersNow();
          seen.push({ at, state: `${ask.view().execution}${text !== 'Keep' && ask.view().refusal ? ', refused' : ''}`, keep: ask.view().actions.keep.enabled, picture: picture(layers, ask.h.maskStore), count: count(layers) });
        }
        for (const session of sessions.splice(0)) if (session !== start.h.session) session.dispose();
        return seen;
      };
      for (const [index, chain] of chains.entries()) {
        const plain = await run(chain, index % 2 === 0, true);
        for (const reload of index < FOUND[kept]!.length ? [true, false] : [index % 2 === 0]) {
          const own = await run(chain, reload, false);
          for (const [step, { at, ...now }] of own.entries()) {
            const then = plain[step]!;
            // Less of a kept sharpening or grain is something only Ask's own look can give.
            if (/less (?:sharp|grain)/u.test(at)) { expect(now.keep || !then.keep, at).toBe(true); continue; }
            const cropped = at.includes('crop'), types = Object.keys(now.picture);
            const same = types.every(type => now.picture[type]!.every((value, place) => Math.abs(value - was[type]![place]!) < 0.002));
            // A draft that came back to just what was kept has nothing to keep.
            expect({ at, state: now.state, keep: now.keep || same && !cropped }).toEqual({ at, state: then.state, keep: then.keep || same && !cropped });
            for (const type of types) {
              // The kept look itself is changed, or the new one lies on it as it would on anyone's: never more of them.
              expect(now.count[type] ?? 0, `${at}: ${type}`).toBeLessThanOrEqual(then.count[type] ?? 0);
              now.picture[type]!.forEach((value, place) => {
                if (cropped) return;
                const by = value - was[type]![place]!, wanted = then.picture[type]![place]! - was[type]![place]!, about = `${at}: ${type} at ${place}, ${by} for ${wanted}`;
                // The same places change, the same way, by about as much: a look known as
                // kept goes on by a full step where a new one is measured on the photo, and stops at its effect's limit.
                if (Math.abs(wanted) < 0.002) expect(Math.abs(by), about).toBeLessThan(0.002);
                else { expect(by * wanted, about).toBeGreaterThanOrEqual(0); expect(Math.abs(by), about).toBeLessThan(Math.abs(wanted) + 0.4); }
              });
            }
          }
        }
      }
    }, 60_000);

  it.each([
    { label: 'undo that', steps: ['brighten it', 'including the background', 'undo that'] },
    { label: 'go back to the first', steps: ['brighten it', 'including the background', 'make it warmer', 'go back to the first'] },
  ].flatMap(item => [true, false].map(reload => ({ ...item, reload }))))('$label after "including the background" does not double-count kept exposure (after a reload: $reload)', async ({ steps, reload }) => {
    const first = await conversing(productPhoto(400, 300).pixels);
    await keepsSaying(first, 'brighten it');
    const kept = totals(layersNow(), first.h.maskStore, 'exposure', 'exposure')[0]!;
    const ask = await reopened(first.h, undefined, reload);
    for (const text of steps) await submit(ask, text);
    expect(ask.view().execution).toBe('idle');
    expect(ask.view().decision).toBeNull();
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    expect(totals(layersNow(), ask.h.maskStore, 'exposure', 'exposure')[0]).toBeCloseTo(kept + 0.35, 2);
  });

  it.each([true, false])('"the whole photo instead" then "crop to square" succeeds over a kept product look (after a reload: %s)', async reload => {
    const first = await conversing(productPhoto(400, 300).pixels);
    await keepsSaying(first, 'brighten it');
    const ask = await reopened(first.h, undefined, reload);
    await submit(ask, 'brighten it');
    await submit(ask, 'the whole photo instead');
    await submit(ask, 'crop to square');
    expect(ask.view().refusal).toBeNull();
    expect(ask.view().publicationReview).not.toBeNull();
  });

  it.each([true, false])('brighten -> darken (back to kept) -> "including the background" settles idle (after a reload: %s)', async reload => {
    const first = await conversing(productPhoto(400, 300).pixels);
    await keepsSaying(first, 'brighten it');
    const ask = await reopened(first.h, undefined, reload);
    await submit(ask, 'brighten it');
    await submit(ask, 'darken it');
    await submit(ask, 'including the background');
    expect(ask.view().execution).toBe('idle');
    expect(ask.view().decision).toBeNull();
  });

  it.each([true, false])('go back to the first restores a kept sharpening reduced below its kept value without double-counting (after a reload: %s)', async reload => {
    const first = await conversing(productPhoto(400, 300).pixels);
    await keepsSaying(first, 'sharpen it');
    const kept = totals(layersNow(), first.h.maskStore, 'sharpen', 'scale')[0]!;
    const ask = await reopened(first.h, undefined, reload);
    for (const text of ['less sharp', 'sharpen it', 'including the background', 'go back to the first']) await submit(ask, text);
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    expect(totals(layersNow(), ask.h.maskStore, 'sharpen', 'scale')[0]).toBeCloseTo(kept - 0.3, 2);
  });

  it.each([
    { photo: 'product', first: 'sharpen it', type: 'sharpen', field: 'scale', off: 0.3, steps: ['less sharp', 'sharpen it', 'including the background', 'go back to the first and make it warmer'] },
    { photo: 'product', first: 'sharpen it', type: 'sharpen', field: 'scale', off: 0.3, steps: ['less sharp', 'sharpen it', 'including the background', 'undo that', 'undo that and make it warmer'] },
    { photo: 'scene', first: 'add film grain', type: 'film-grain', field: 'intensity', off: 0.07, steps: ['less grain', 'add film grain', 'only the top', 'go back to the first and make it warmer'] },
  ].flatMap(item => [true, false].map(reload => ({ ...item, reload }))))('goes back to less of a kept look and on in one request: $steps (after a reload: $reload)', async ({ photo, first: words, type, field, off, steps, reload }) => {
    const first = await conversing(photo === 'product' ? productPhoto(400, 300).pixels : horizon());
    await keepsSaying(first, words);
    const kept = totals(layersNow(), first.h.maskStore, type, field)[0]!, ask = await reopened(first.h, undefined, reload);
    for (const text of steps) await submit(ask, text);
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    expect(totals(layersNow(), ask.h.maskStore, type, field)[0]).toBeCloseTo(kept - off, 2);
  });

  it('compares a draft with less of a kept look to a full one as it stands, with no room to show the look in', async () => {
    const ask = await conversing(horizon()), scope = { kind: 'whole-photo' as const };
    await ask.say('sharpen it');
    const { operations: [sharpen], ...graph } = ask.view().currentDraft!.graph, look = { operation: { ...sharpen!, instanceId: 'kept' }, effectId: 'kept', area: null, edge: 400 };
    const like = { ...graph, operations: [{ ...look.operation, scope: { ...scope } }] };
    const kinds = ['exposure', 'temperature', 'vibrance', 'brightness-contrast', 'clarity', 'vignette', 'film-grain', 'shadows-highlights'];
    const full = { ...graph, operations: kinds.map(kind => ({ kind, instanceId: kind, scope: { ...scope } })) } as unknown as typeof like;
    expect(graphBeforeKeptLooksV1(full, like, [look])).toBe(full);
    expect(graphBeforeKeptLooksV1({ ...full, operations: full.operations.slice(1) }, like, [look]).operations).toHaveLength(8);
  });

  it.each([true, false])('says the draft already looks like that when "start over" finds it back at the kept look, as with a look of its own (after a reload: %s)', async reload => {
    const first = await conversing(productPhoto(400, 300).pixels);
    await keepsSaying(first, 'brighten it');
    const ask = await reopened(first.h, undefined, reload);
    for (const text of ['brighten it', 'darken it', 'start over']) await submit(ask, text);
    expect(ask.view().reply).toMatchObject({ kind: 'hint', reason: 'already-there' });
  });

  it.each([
    { photo: 'product', steps: ['brighten it', 'including the background', 'undo that'], keep: true, expectedExposure: [0.18, 0, 0] },
    { photo: 'product', steps: ['brighten it', 'including the background', 'make it warmer', 'go back to the first'], keep: true, expectedExposure: [0.18, 0, 0] },
    { photo: 'product', steps: ['brighten it', 'the whole photo instead', 'crop to square'], keep: true, expectedExposure: [0.18, 0.18, 0.18] },
    { photo: 'product', steps: ['make it warmer', 'undo that', 'including the background'], keep: false, expectedExposure: [0, 0, 0] },
    { photo: 'scene', steps: ['brighten it', 'only the top', 'undo that'], keep: true, expectedExposure: [0.188, 0.188, 0.188] },
  ])('matches main reply and state without any kept look on a $photo: $steps', async ({ photo, steps, keep, expectedExposure }) => {
    const ask = await conversing(photo === 'product' ? productPhoto(400, 300).pixels : horizon());
    const before = structuredClone(layersNow());
    for (const text of steps) await submit(ask, text);
    expect(ask.view().execution).toBe('idle');
    expect(ask.view().decision).toBeNull();
    expect(ask.view().refusal).toBeNull();
    if (!keep) {
      expect(ask.view().actions.keep.enabled).toBe(false);
      return;
    }
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    const cropCall = ask.h.commitDocumentGeometry.mock.calls.at(-1)?.[0] as Extract<DocumentGeometryOperation, { kind: 'crop' }> | undefined;
    const dx = useEditorStore.getState().document!.width < 400 ? (cropCall?.x ?? 0) : 0;
    totals(layersNow(), ask.h.maskStore, 'exposure', 'exposure', dx).forEach((value, index) => expect(value, `place ${index}`).toBeCloseTo(expectedExposure[index]!, 2));
    const after = structuredClone(layersNow());
    useEditorStore.getState().undo();
    expect(layersNow()).toEqual(before);
    useEditorStore.getState().redo();
    expect(layersNow()).toEqual(after);
  });

  it.each(Array.from({ length: 30 }, (_, seed) => seed))('keeps everything the person did between two requests, whatever it was (case %i)', async seed => {
    const { below, pick } = chance(seed + 1), pixels = below(3) ? productPhoto(400, 300).pixels : horizon(), words = pick(ASKS), reload = below(2) === 0;
    const boxed = () => {
      const mask = new Float32Array(400 * 300), left = below(200), top = below(150);
      for (let y = top; y < top + 120; y++) mask.fill(1, y * 400 + left, y * 400 + left + 160);
      useEditorStore.setState({ document: { ...useEditorStore.getState().document!, selection: createSelectionFromMask(400, 300, mask, 0) } });
    };
    let last = await conversing(pixels, below(5) ? undefined : boxed);
    await keepsSaying(last, words);
    for (let more = below(3); more > 0; more--) {
      last = await reopened(last.h, undefined, below(2) === 0);
      await keepsSaying(last, pick(ASKS));
    }
    const touched = new Set<string>(), cut = below(5) === 0;
    const ask = await reopened(last.h, h => {
      for (let edits = below(4); edits > 0; edits--) {
        const document = useEditorStore.getState().document!, at = below(document.layers.length), layer = document.layers[at]!, kind = below(6);
        let layers = [...document.layers];
        if (kind === 0 && layers.length > 2) layers.splice(1 + below(layers.length - 1), 0, ...layers.splice(1 + below(layers.length - 1), 1));
        else if (kind === 1) {
          const own = createAdjustmentLayer({ name: 'Mine', width: 400, height: 300, effects: [{ id: `mine-${edits}`, type: 'exposure', enabled: true, params: { exposure: 0.1, blackLevel: 0 } }] });
          touched.add(own.id); layers.splice(1 + below(layers.length), 0, own);
        } else if (kind === 2 && layer.hasMask) {
          const { data } = h.maskStore.get(layer.id)!, pixel = below(data.length);
          data[pixel] = data[pixel]! > 0.5 ? 0 : 1; touched.add(layer.id);
        } else { layers = layers.map(value => value === layer ? { ...value, ...pick(HAND)(value) } : value); touched.add(layer.id); }
        useEditorStore.getState().setDocument({ ...document, layers });
      }
      if (cut) boxed();
    }, reload, true);
    const before = structuredClone(layersNow()), masks = [...ask.h.maskStore].map(([id, mask]) => [id, mask.data.slice()] as const);
    const draft = await asks(ask, below(3) ? words : pick(ASKS));
    const after = layersNow(), ids = new Set(before.map(layer => layer.id));
    // Nothing earlier is gone or moved, and anything new lies on top.
    expect(after.slice(0, before.length).map(layer => layer.id)).toEqual(before.map(layer => layer.id));
    // What the person changed, and all under it, is as they left it; elsewhere at most the value of a look is new.
    const highest = before.reduce((found, layer, index) => touched.has(layer.id) ? index : found, -1);
    sameUnder(after, before.slice(0, highest + 1));
    for (const [index, layer] of before.entries()) {
      expect({ ...after[index]!, effects: [] }).toEqual({ ...layer, effects: [] });
      const lessValue = (effects: readonly AdjustmentNode[]) => effects.map(effect => ({ ...unmarked(effect), params: Object.keys(effect.params) }));
      expect(lessValue(after[index]!.effects.slice(0, layer.effects.length))).toEqual(lessValue(layer.effects));
    }
    for (const [id, data] of masks) if (ids.has(id)) expect(ask.h.maskStore.get(id)!.data).toEqual(data);
    if (!draft) return expect(after).toEqual(before);
    // The kept picture is the draft: the same layers, in the same order, with the same values.
    const plain = (layers: readonly Layer[]) => layers.map(({ id, effects, ...layer }) => ({ ...layer, id: ids.has(id) ? id : 'new', effects: effects.map(({ id: _id, ...effect }) => effect) }));
    expect(plain(after)).toEqual(plain(draft.layers));
    useEditorStore.getState().undo();
    expect(layersNow()).toEqual(before);
    useEditorStore.getState().redo();
    expect(layersNow()).toEqual(after);
  });

  /** A photo reopened with a look already on it: the look is a layer of its own, with or without a mask. */
  const reopenedWithLook = (mask: Float32Array | null, maskEnabled = true, effect: AdjustmentNode = { id: 'look-effect', type: 'exposure', enabled: true, params: { exposure: 0.2 } }) => conversing(undefined, h => {
    const document = useEditorStore.getState().document!;
    const look = { ...createAdjustmentLayer({ id: 'look', name: 'Look', width: 400, height: 300,
      effects: [effect] }), hasMask: mask !== null, maskEnabled };
    if (mask) h.maskStore.set('look', { width: 400, height: 300, data: mask, storageMutationGeneration: 1 });
    useEditorStore.getState().setDocument({ ...document, layers: [...document.layers, look] });
  });

  it.each([true, false])('crops the mask of a look on a reopened photo with the photo, and Undo and Redo put it back (mask on: %s)', async maskEnabled => {
    const mask = Float32Array.from({ length: 400 * 300 }, (_, i) => (i % 251) / 250);
    const ask = await reopenedWithLook(mask, maskEnabled);
    await ask.say('crop to square');
    expect(ask.view().refusal).toBeNull();
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    const [operation] = ask.h.commitDocumentGeometry.mock.calls[0]! as [Extract<DocumentGeometryOperation, { kind: 'crop' }>];
    const cropped = Float32Array.from({ length: 300 * 300 }, (_, i) => mask[Math.floor(i / 300) * 400 + operation.x + i % 300]!);
    const { undo, redo } = useEditorStore.getState();
    for (const [step, size, expected] of [[() => {}, 300, cropped], [undo, 400, mask], [redo, 300, cropped]] as const) {
      step();
      expect(useEditorStore.getState().document!.width).toBe(size);
      expect(useEditorStore.getState().document!.layers[1]).toMatchObject({ id: 'look', hasMask: true, maskEnabled });
      expect(ask.h.maskStore.get('look')!.data).toEqual(expected);
    }
  });

  it('does not crop a reopened photo whose look is laid out from the edges of the frame: the draft could not show the kept photo', async () => {
    const ask = await reopenedWithLook(null, true, { id: 'look-effect', type: 'vignette', enabled: true, params: { amount: -0.5 } });
    ask.h.session.client.dispatch({ type: 'submit', text: 'crop to square', context: ask.view().inputContext });
    await waitForState(() => expect(ask.view().refusal).not.toBeNull());
    expect(ask.view().currentDraft).toBeNull();
  });

  it.each([['dissolve', true], ['legacy-dissolve', true], ['dissolve', false]] as const)('does not crop a reopened photo with a Dissolve layer, whose speckle the crop would lay out again, unless it is hidden (%s, visible: %s)', async (blendMode, visible) => {
    const ask = await conversing(undefined, () => {
      const document = useEditorStore.getState().document!;
      const look = createAdjustmentLayer({ id: 'look', name: 'Look', width: 400, height: 300, visible, effects: [{ id: 'look-effect', type: 'exposure', enabled: true, params: { exposure: 0.2 } }] });
      useEditorStore.getState().setDocument({ ...document, layers: [...document.layers, { ...look, blendMode }] });
    });
    ask.h.session.client.dispatch({ type: 'submit', text: 'crop to square', context: ask.view().inputContext });
    await waitForState(() => expect(visible ? ask.view().refusal : ask.view().publicationReview).not.toBeNull());
    expect(ask.view().currentDraft === null).toBe(visible);
  });

  it.each([null, new Float32Array(400 * 300).fill(1)])('turns a reopened photo with a look on it, with or without a mask, in one Undo step', async mask => {
    const ask = await reopenedWithLook(mask);
    await ask.say('rotate it 3 degrees');
    expect(ask.h.shownPreview()!.layers[1]!.rotation).toBeCloseTo(mask ? 3 * Math.PI / 180 : 0);
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    expect(ask.h.commitDocumentGeometry.mock.calls[0]![0]).toMatchObject({ kind: 'crop', angle: expect.any(Number) });
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toMatchObject({ width: 400, height: 300 });
    if (mask) expect(ask.h.maskStore.get('look')!.data).toEqual(mask);
  });

  /** The first and last columns of a mask's middle row (lower-left rows, as the renderer holds it) that are at least half on. */
  const maskBand = (data: Float32Array, width: number, height: number) => {
    const row = Math.floor((height - 1) / 2) * width, on = [...data.subarray(row, row + width)].flatMap((value, x) => value >= 0.5 ? [x] : []);
    return [on[0], on.at(-1)];
  };
  /** One step: Keep makes one History command, Undo puts the photo back as it was and Redo puts the kept photo back exactly. */
  const keepsInOneStep = async (ask: Awaited<ReturnType<typeof conversing>>, size: readonly [number, number] | null) => {
    const before = useEditorStore.getState().document!, depth = useEditorStore.getState().history.undoStack.length;
    const masks = new Map([...ask.h.maskStore].filter(([id]) => before.layers.some(layer => layer.id === id)).map(([id, mask]) => [id, mask.data.slice()]));
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    const kept = useEditorStore.getState().document!;
    if (size) expect([kept.width, kept.height]).toEqual(size);
    expect(useEditorStore.getState().history.undoStack.length).toBe(depth + 1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toMatchObject({ width: before.width, height: before.height, layers: before.layers });
    for (const [id, data] of masks) expect(ask.h.maskStore.get(id)!.data).toEqual(data);
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document).toEqual(kept);
    return kept;
  };
  /** A light product photo: Ask keeps a look asked for alone to the product. */
  const lightProduct = () => {
    const pixels = new Uint8Array(400 * 300 * 4);
    for (let y = 0; y < 300; y++) for (let x = 0; x < 400; x++) {
      pixels.set((x - 200) ** 2 + (y - 150) ** 2 < 60 ** 2 ? [136, 85, 34, 255] : [244, 244, 244, 255], (y * 400 + x) * 4);
    }
    return pixels;
  };

  // A look asked for while a crop or turn draft is open joins that draft in the order asked, as both in one message.
  it.each([['rotate it 3 degrees', 'add a vignette'], ['crop to square', 'add a vignette'], ['add a vignette', 'rotate it 3 degrees'],
    ['add a vignette', 'crop to square']])('adds "%s" then "%s" on a photo with a masked look, and keeps the draft it shows', async (first, second) => {
    const mask = Float32Array.from({ length: 400 * 300 }, (_, i) => i % 400 > 100 && i % 400 < 300 ? 1 : 0);
    const ask = await reopenedWithLook(mask);
    await ask.say(first);
    await ask.say(second);
    expect(ask.view().refusal).toBeNull();
    const graph = ask.view().currentDraft!.graph;
    expect(graph).toMatchObject({ operationOrder: 'request' });
    expect(graph.operations.map(operation => operation.kind)).toEqual([first, second].map(words => words.includes('vignette') ? 'vignette'
      : words.includes('rotate') ? 'straighten' : 'crop'));
    const shown = ask.h.shownPreview()!;
    const drawn = ask.h.maskStore.get(shown.layers.find(layer => layer.effects.some(effect => effect.id === 'look-effect'))!.id)?.data.slice();
    const kept = await keepsInOneStep(ask, first.includes('square') || second.includes('square') ? [300, 300] : [shown.width, shown.height]);
    // The draft is the cropped photo itself, with the vignette laid out on the new frame as Keep lays it.
    expect([shown.width, shown.height]).toEqual([kept.width, kept.height]);
    const vignette = (document: Document) => document.layers.find(layer => layer.effects.some(effect => effect.type === 'vignette'));
    expect(vignette(shown)).toMatchObject({ size: { w: kept.width, h: kept.height }, offset: { x: 0, y: 0 }, rotation: 0 });
    expect(vignette(kept)).toMatchObject({ size: { w: kept.width, h: kept.height }, offset: { x: 0, y: 0 }, rotation: 0 });
    // The masked look lies where the kept photo has it: on the new frame, its mask cut as Keep cuts it.
    const look = shown.layers.find(layer => layer.effects.some(effect => effect.id === 'look-effect'))!;
    expect(look).toMatchObject({ size: { w: kept.width, h: kept.height }, offset: { x: 0, y: 0 }, rotation: 0, hasMask: true });
    expect(kept.layers.find(layer => layer.id === 'look')).toMatchObject({ size: { w: kept.width, h: kept.height }, offset: { x: 0, y: 0 }, rotation: 0 });
    expect(maskBand(drawn!, kept.width, kept.height)).toEqual(maskBand(ask.h.maskStore.get('look')!.data, kept.width, kept.height));
    // The band of the look (x 101 to 299 of 400) on the middle row: moved by a crop, turned about the middle by a turn.
    const [left, right] = maskBand(drawn!, kept.width, kept.height);
    const operation = ask.h.commitDocumentGeometry.mock.calls[0]![0] as Extract<DocumentGeometryOperation, { kind: 'crop' }>;
    if (operation.angle) {
      expect(left).toBeCloseTo(kept.width / 2 - 99.5 / Math.cos(operation.angle), -0.5);
      expect(right).toBeCloseTo(kept.width / 2 + 99.5 / Math.cos(operation.angle), -0.5);
    } else expect([left, right]).toEqual([101 - operation.x, 299 - operation.x]);
  });

  /** A product on a pure white background, which a look asked for alone leaves white. */
  const whiteProduct = () => {
    const pixels = new Uint8Array(400 * 300 * 4);
    for (let y = 0; y < 300; y++) for (let x = 0; x < 400; x++) {
      pixels.set((x - 200) ** 2 + (y - 150) ** 2 < 60 ** 2 ? [136, 85, 34, 255] : [255, 255, 255, 255], (y * 400 + x) * 4);
    }
    return pixels;
  };
  /**
   * The white background stays 255, 255, 255: the photo there is white, and every look over it is held off by its mask,
   * which is 0 in each corner of the frame and on in the product's middle. `masks` is how the renderer holds them.
   */
  const whiteStays = (document: Document, masks: Map<string, { width: number; height: number; data: Float32Array }>) => {
    const looks = document.layers.filter(layer => layer.type !== 'raster' && layer.effects.length > 0);
    expect(looks.length).toBeGreaterThan(0);
    for (const look of looks) {
      expect(look).toMatchObject({ hasMask: true, maskEnabled: true });
      const { width, height, data } = masks.get(look.id)!;
      const at = (x: number, y: number) => data[(height - 1 - y) * width + x]!;
      expect([at(2, 2), at(width - 3, 2), at(2, height - 3), at(width - 3, height - 3)]).toEqual([0, 0, 0, 0]);
      expect(at(width >> 1, height >> 1)).toBeGreaterThan(0.9);
    }
  };

  // A look kept to the product, with a crop or turn, in either order, in one message or after a Keep: the product keeps
  // its look, the background stays white and the photo turns. What the draft shows is what Keep gives: the photo framed
  // as Keep frames it, or the whole photo under the crop frame Ask draws, of the kept shape.
  it.each([
    [['make it warmer', 'rotate it 3 degrees']], [['darken it', 'rotate it 3 degrees']], [['rotate it 3 degrees', 'make it warmer']],
    [['make it warmer', 'crop to square']], [['crop to square', 'make it warmer']], [['rotate it 3 degrees and make it warmer']],
    [['make it warmer and crop to square']], [['crop to square and make it warmer']], [['rotate it 3 degrees, crop to square and make it warmer']],
    [['make it warmer', 'Keep', 'crop to square']],
  ])('keeps %j to the product and the background white, in the draft and in the kept photo', async steps => {
    const ask = await conversing(whiteProduct());
    for (const step of steps) {
      if (step === 'Keep') expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
      else await ask.say(step);
    }
    expect(ask.view().refusal).toBeNull();
    const graph = ask.view().currentDraft!.graph, framing = new Set(['crop', 'straighten']);
    expect(graph.regions).toHaveLength(1);
    expect(graph.operations.filter(operation => !framing.has(operation.kind)).map(operation => operation.scope))
      .toEqual(graph.operations.filter(operation => !framing.has(operation.kind)).map(() => ({ kind: 'region', regionId: graph.regions[0]!.regionId })));
    const shown = ask.h.shownPreview()!;
    whiteStays(shown, ask.h.maskStore);
    const turned = graph.operations.some(operation => operation.kind === 'straighten');
    const cropped = graph.operations.some(operation => operation.kind === 'crop');
    if (turned) expect(shown.layers[0]!.rotation).toBeCloseTo(3 * Math.PI / 180);
    const frame = creativeAssignmentDraftCropFrameV1(graph);
    const kept = await keepsInOneStep(ask, turned ? null : cropped ? [300, 300] : null);
    whiteStays(kept, ask.h.maskStore);
    if (frame) {
      expect([shown.width, shown.height]).toEqual([400, 300]);
      expect(frame.aspectWidth / frame.aspectHeight).toBeCloseTo(kept.width / kept.height, 2);
    } else {
      expect(shown.width / shown.height).toBeCloseTo(kept.width / kept.height, 2);
      if (!turned) expect([shown.width, shown.height]).toEqual([kept.width, kept.height]);
    }
    expect([...ask.h.layerStore.get('base')!.data.subarray(0, 4)]).toEqual([255, 255, 255, 255]);
  });

  /**
   * A white cabinet on a white background: faces of 246 in a faint 228 outline, panels with faint bevels and a dark lock.
   * With `fades` its right side brightens into the background with no edge, so no mask can hold it whole; only the
   * lock differs enough from the background for the flood by tone to hold it.
   */
  const whiteCabinet = (fades = false) => {
    const pixels = new Uint8Array(400 * 300 * 4).fill(255);
    for (let y = 60; y < 240; y++) for (let x = 110; x < 290; x++) {
      const rim = x === 110 || x === 289 || y === 60 || y === 239;
      const bevel = (x - 110) % 60 === 2 || (y - 60) % 90 === 2;
      const lock = Math.abs(x - 200) < 4 && Math.abs(y - 150) < 6;
      const v = lock ? 95 : fades ? Math.min(255, 244 + Math.max(0, x - 200) / 4) : rim ? 228 : bevel ? 253 : 246;
      pixels.set([v, v, v, 255], (y * 400 + x) * 4);
    }
    return pixels;
  };
  // A look asked alone and one said with a crop take the same product mask: the flood's, with the faces it missed.
  it.each(['darken it', 'darken it and crop to square'])('keeps "%s" on the whole white cabinet and the background white', async words => {
    const ask = await conversing(whiteCabinet());
    await ask.say(words);
    const graph = ask.view().currentDraft!.graph;
    expect(graph.regions).toHaveLength(1);
    const shown = ask.h.shownPreview()!;
    whiteStays(shown, ask.h.maskStore);
    const look = shown.layers.find(layer => layer.hasMask && layer.effects.length > 0)!;
    const { width, height, data } = ask.h.maskStore.get(look.id)!;
    // A panel face, left of and above the lock, is held; the backdrop beside the cabinet is not.
    expect(data[(height - 1 - (height / 2 - 50)) * width + width / 2 - 60]).toBeGreaterThan(0.99);
    expect(data[(height - 1 - height / 2) * width + width / 2 - 100]).toBe(0);
    const kept = await keepsInOneStep(ask, words.includes('square') ? [300, 300] : null);
    whiteStays(kept, ask.h.maskStore);
  });

  // When the mask leaves much of the product out, a look asked alone keeps the flood's own mask, and one said with a crop
  // goes on the whole photo, so that no seam shows inside the product.
  it('keeps "darken it" to the flood\'s own mask when a white product fades into the background', async () => {
    const ask = await conversing(whiteCabinet(true));
    await ask.say('darken it');
    const graph = ask.view().currentDraft!.graph;
    expect(graph.regions).toHaveLength(1);
    const shown = ask.h.shownPreview()!;
    const look = shown.layers.find(layer => layer.hasMask && layer.effects.length > 0)!;
    const { width, height, data } = ask.h.maskStore.get(look.id)!;
    // The lock is held; a face beside it is not, as the flood had it.
    expect(data[(height - 1 - height / 2) * width + width / 2]).toBeGreaterThan(0.99);
    expect(data[(height - 1 - (height / 2 - 50)) * width + width / 2 - 60]).toBe(0);
  });
  it('puts "darken it and crop to square" on the whole photo when a white product fades into the background', async () => {
    const ask = await conversing(whiteCabinet(true));
    await ask.say('darken it and crop to square');
    const graph = ask.view().currentDraft!.graph;
    expect(graph.regions).toHaveLength(0);
    expect(graph.operations.filter(operation => operation.kind !== 'crop').every(operation => operation.scope.kind === 'whole-photo')).toBe(true);
  });
  // A white mug, its middle brightening towards the backdrop, with a blue print.
  it('leaves no seam inside a white mug for "darken it and crop to square"', async () => {
    const pixels = new Uint8Array(400 * 300 * 4).fill(255);
    for (let y = 70; y < 240; y++) for (let x = 125; x < 275; x++) {
      const v = Math.round(253 - 28 * Math.abs((x - 200) / 75) ** 3), print = Math.hypot(x - 200, y - 155) < 30;
      pixels.set(print ? [40, 90, 170, 255] : [v, v, v, 255], (y * 400 + x) * 4);
    }
    const ask = await conversing(pixels);
    await ask.say('darken it and crop to square');
    const graph = ask.view().currentDraft!.graph;
    expect(graph.regions).toHaveLength(0);
    expect(graph.operations.map(operation => [operation.kind, operation.scope.kind])).toEqual([['exposure', 'whole-photo'], ['crop', 'whole-photo']]);
    await keepsInOneStep(ask, [300, 300]);
  });
  // A grainy white bowl that brightens towards its foot, and a stored cutout that ends where it gets pale, as
  // the app's own cutout does on the same drawing.
  it('leaves no seam inside a white bowl whose stored cutout misses its pale foot', async () => {
    const pixels = new Uint8Array(400 * 300 * 4).fill(255), alpha = new Uint8Array(400 * 300);
    for (let y = 80; y < 220; y++) for (let x = 60; x < 340; x++) {
      if (Math.hypot(x - 200, y - 80) >= 139) continue;
      const speck = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663)) >>> 0, tone = Math.min(253, 236 + (y - 80) / 6);
      const v = Math.min(255, Math.round(tone + ((speck >>> 7) % 5) - 2));
      pixels.set([v, v, v, 255], (y * 400 + x) * 4);
      if (tone < 245) alpha[y * 400 + x] = 255;
    }
    subjectCutout.compute.mockResolvedValue({ alpha, method: 'plain-background' });
    const ask = await conversing(pixels);
    await ask.say('darken it and crop to square');
    const graph = ask.view().currentDraft!.graph;
    expect(graph.operations.map(operation => [operation.kind, operation.scope.kind])).toEqual([['exposure', 'whole-photo'], ['crop', 'whole-photo']]);
  });
  // REVIEW 2 (agy-neon): two-panel white cabinet whose real app cutout holds only the lower panel and stops at the
  // internal seam, leaving the fading upper panel (33%) outside the mask.
  it('leaves no seam inside a two-panel white cabinet whose app cutout misses its fading upper panel', async () => {
    const pixels = new Uint8Array(400 * 300 * 4).fill(255);
    for (let y = 96; y < 230; y++) for (let x = 100; x < 300; x++) {
      const v = y >= 140 ? 230 : Math.round(244 + 10 * ((140 - y) / 44));
      pixels.set([v, v, v, 255], (y * 400 + x) * 4);
    }
    const alpha = plainBackgroundCutout({ width: 400, height: 300, data: pixels })!;
    subjectCutout.compute.mockResolvedValue({ alpha, method: 'plain-background' });
    const ask = await conversing(pixels);
    await ask.say('darken it and crop to square');
    const graph = ask.view().currentDraft!.graph;
    expect(graph.operations.map(operation => [operation.kind, operation.scope.kind])).toEqual([['exposure', 'whole-photo'], ['crop', 'whole-photo']]);
  });
  // REVIEW 2 (agy-neon): two-tone mug with a fading white rim when no cutout is stored (also fails with app cutout).
  it('leaves no seam inside a two-tone mug with a fading white rim when no cutout is stored', async () => {
    const pixels = new Uint8Array(400 * 300 * 4).fill(255);
    for (let y = 98; y < 230; y++) for (let x = 135; x < 265; x++) {
      if (y >= 120) pixels.set([45, 70, 120, 255], (y * 400 + x) * 4);
      else { const v = Math.round(244 + 10 * ((120 - y) / 22)); pixels.set([v, v, v, 255], (y * 400 + x) * 4); }
    }
    subjectCutout.compute.mockResolvedValue(null as never);
    const ask = await conversing(pixels);
    await ask.say('darken it and crop to square');
    const graph = ask.view().currentDraft!.graph;
    expect(graph.operations.map(operation => [operation.kind, operation.scope.kind])).toEqual([['exposure', 'whole-photo'], ['crop', 'whole-photo']]);
  });
  // REVIEW 2 (agy-neon): navy jar with a pale yellow upper section ([255,255,246], tone=9, |light-255|=3) missed by app cutout.
  it('leaves no seam inside a navy jar whose app cutout misses its pale yellow upper section', async () => {
    const pixels = new Uint8Array(400 * 300 * 4).fill(255);
    for (let y = 68; y < 235; y++) for (let x = 145; x < 255; x++) {
      pixels.set(y >= 135 ? [35, 60, 120, 255] : [255, 255, 246, 255], (y * 400 + x) * 4);
    }
    const alpha = plainBackgroundCutout({ width: 400, height: 300, data: pixels })!;
    subjectCutout.compute.mockResolvedValue({ alpha, method: 'plain-background' });
    const ask = await conversing(pixels);
    await ask.say('darken it and crop to square');
    const graph = ask.view().currentDraft!.graph;
    expect(graph.operations.map(operation => [operation.kind, operation.scope.kind])).toEqual([['exposure', 'whole-photo'], ['crop', 'whole-photo']]);
  });
  // REVIEW 2 (agy-neon): 100%-masked dark gold cuff on a gently vignetted white studio backdrop (248..255) with app cutout.
  it('keeps the white background white for a gold cuff on a mildly vignetted white sweep', async () => {
    const pixels = new Uint8Array(400 * 300 * 4);
    for (let y = 0; y < 300; y++) for (let x = 0; x < 400; x++) {
      const dx = (x - 200) / 200, dy = (y - 150) / 150;
      const bg = Math.round(255 - 7 * Math.min(1, (dx * dx + dy * dy) / 1.5));
      const d = Math.hypot(x - 200, y - 150);
      const cuff = d >= 60 && d <= 74 && !(x > 200 && Math.abs(y - 150) < 28);
      pixels.set(cuff ? [180, 140, 50, 255] : [bg, bg, bg, 255], (y * 400 + x) * 4);
    }
    const alpha = plainBackgroundCutout({ width: 400, height: 300, data: pixels })!;
    subjectCutout.compute.mockResolvedValue({ alpha, method: 'plain-background' });
    const ask = await conversing(pixels);
    await ask.say('darken it and crop to square');
    const graph = ask.view().currentDraft!.graph;
    expect(graph.operations.map(operation => [operation.kind, operation.scope.kind])).toEqual([['exposure', 'region'], ['crop', 'whole-photo']]);
  });
  // REVIEW 2 (agy-neon): 100%-masked dark desk lamp on pure 255 white with a smooth soft shadow inside its C-shape.
  it('keeps the white background white for a dark desk lamp over a soft shadow', async () => {
    const pixels = new Uint8Array(400 * 300 * 4);
    for (let y = 0; y < 300; y++) for (let x = 0; x < 400; x++) {
      const base = x >= 115 && x < 245 && y >= 220 && y < 236;
      const post = x >= 120 && x < 134 && y >= 80 && y < 220;
      const arm = x >= 120 && x < 255 && y >= 78 && y < 92;
      const shade = x >= 230 && x < 275 && y >= 92 && y < 120;
      if (base || post || arm || shade) pixels.set([35, 35, 40, 255], (y * 400 + x) * 4);
      else {
        const sh = Math.round(255 - 16 * Math.exp(-(((x - 195) / 85) ** 2 + ((y - 165) / 60) ** 2)));
        pixels.set([sh, sh, sh, 255], (y * 400 + x) * 4);
      }
    }
    subjectCutout.compute.mockResolvedValue(null as never);
    const ask = await conversing(pixels);
    await ask.say('darken it and crop to square');
    const graph = ask.view().currentDraft!.graph;
    expect(graph.operations.map(operation => [operation.kind, operation.scope.kind])).toEqual([['exposure', 'region'], ['crop', 'whole-photo']]);
  });
  // REVIEW 2 (agy-neon): 100%-masked solid box with a smooth Gaussian cast shadow (sigma=4, 16px penumbra, grain=1) to the frame edge.
  it('keeps the white background white for a solid product casting a smooth Gaussian shadow to the frame edge', async () => {
    const erf = (z: number) => {
      const s = Math.sign(z), a = Math.abs(z), t = 1 / (1 + 0.3275911 * a);
      const p = (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t;
      return s * (1 - p * Math.exp(-a * a));
    };
    const pixels = new Uint8Array(400 * 300 * 4);
    let seed = 1;
    for (let y = 0, i = 0; y < 300; y++) for (let x = 0; x < 400; x++, i += 4) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const n = Math.round(((seed / 0xffffffff) * 2 - 1) * 1);
      const sx = 0.5 * (1 + erf((x - 190) / (4 * Math.SQRT2)));
      const sy = 0.5 * (erf((y - 185) / (4 * Math.SQRT2)) - erf((y - 220) / (4 * Math.SQRT2)));
      const [r, g, b] = x >= 120 && x < 200 && y >= 70 && y < 220 ? [40, 70, 120] : [255 - 11 * sx * sy, 255 - 11 * sx * sy, 255 - 11 * sx * sy];
      pixels.set([Math.max(0, Math.min(255, Math.round(r + n))), Math.max(0, Math.min(255, Math.round(g + n))), Math.max(0, Math.min(255, Math.round(b + n))), 255], i);
    }
    const alpha = plainBackgroundCutout({ width: 400, height: 300, data: pixels })!;
    subjectCutout.compute.mockResolvedValue({ alpha, method: 'plain-background' });
    const ask = await conversing(pixels);
    await ask.say('darken it and crop to square');
    const graph = ask.view().currentDraft!.graph;
    expect(graph.operations.map(operation => [operation.kind, operation.scope.kind])).toEqual([['exposure', 'region'], ['crop', 'whole-photo']]);
  });
  // REVIEW 2 (agy-neon): 100%-masked solid bottle with a smooth interior elliptical softbox shadow (sigma=2.5, grain=2).
  it('keeps the white background white for a solid bottle over a smooth softbox floor shadow', async () => {
    const erf = (z: number) => {
      const s = Math.sign(z), a = Math.abs(z), t = 1 / (1 + 0.3275911 * a);
      const p = (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t;
      return s * (1 - p * Math.exp(-a * a));
    };
    const pixels = new Uint8Array(400 * 300 * 4);
    let seed = 1;
    for (let y = 0, i = 0; y < 300; y++) for (let x = 0; x < 400; x++, i += 4) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const n = Math.round(((seed / 0xffffffff) * 2 - 1) * 2);
      const pxOutside = (Math.hypot((x - 235) / 100, (y - 210) / 24) - 0.75) * 24;
      const v = 255 - 9 * 0.5 * (1 - erf(pxOutside / (2.5 * Math.SQRT2)));
      const [r, g, b] = x >= 165 && x < 235 && y >= 55 && y < 210 ? [35, 65, 115] : [v, v, v];
      pixels.set([Math.max(0, Math.min(255, Math.round(r + n))), Math.max(0, Math.min(255, Math.round(g + n))), Math.max(0, Math.min(255, Math.round(b + n))), 255], i);
    }
    const alpha = plainBackgroundCutout({ width: 400, height: 300, data: pixels })!;
    subjectCutout.compute.mockResolvedValue({ alpha, method: 'plain-background' });
    const ask = await conversing(pixels);
    await ask.say('darken it and crop to square');
    const graph = ask.view().currentDraft!.graph;
    expect(graph.operations.map(operation => [operation.kind, operation.scope.kind])).toEqual([['exposure', 'region'], ['crop', 'whole-photo']]);
  });
  it('crops, and changes no white, when "darken it and crop to square" finds no product on the white', async () => {
    // One white face within the background's own tone all over: nothing for the look to hold.
    const pixels = new Uint8Array(400 * 300 * 4).fill(255);
    for (let y = 60; y < 240; y++) for (let x = 110; x < 290; x++) pixels.set([250, 250, 250, 255], (y * 400 + x) * 4);
    subjectCutout.compute.mockResolvedValue(null as never);
    const ask = await conversing(pixels);
    await ask.say('darken it and crop to square');
    expect(ask.view().refusal).toBeNull();
    expect(ask.view().currentDraft!.graph.operations.map(operation => operation.kind)).toEqual(['crop']);
    expect(ask.view().reply).toMatchObject({ skipped: ['darken it'] });
    const kept = await keepsInOneStep(ask, [300, 300]);
    expect(kept.layers.filter(layer => layer.effects.length > 0)).toEqual([]);
  });

  // Said in one message, a crop and a look keep the order asked, so Ask draws no crop frame: the draft itself is the
  // square Keep makes, not the whole photo.
  it.each(['make it warmer and crop to square', 'crop to square and make it warmer'])('shows "%s" cropped to the square Keep makes', async words => {
    const ask = await conversing(whiteProduct());
    await ask.say(words);
    expect(creativeAssignmentDraftCropFrameV1(ask.view().currentDraft!.graph)).toBeNull();
    const shown = ask.h.shownPreview()!;
    expect([shown.width, shown.height]).toEqual([300, 300]);
    whiteStays(shown, ask.h.maskStore);
    const kept = await keepsInOneStep(ask, [300, 300]);
    whiteStays(kept, ask.h.maskStore);
  });

  // On a light backdrop that is not white the look lies over the whole photo, as before; the draft is still the square.
  it('lays a crop and a look said in one message over the whole of a light grey photo, cropped as Keep crops it', async () => {
    const ask = await conversing(lightProduct());
    await ask.say('make it warmer and crop to square');
    const graph = ask.view().currentDraft!.graph;
    expect(graph.regions).toHaveLength(0);
    expect(creativeAssignmentDraftCropFrameV1(graph)).toBeNull();
    const shown = ask.h.shownPreview()!;
    expect([shown.width, shown.height]).toEqual([300, 300]);
    await keepsInOneStep(ask, [300, 300]);
  });

  // A turn over a look already kept with a mask is refused, as before: Keep would take that mask away before it is
  // published (see `localMaskedCrop`). The kept photo stays as it was, its background white.
  it('refuses a turn after a look kept to the product, and leaves the kept photo and its white background alone', async () => {
    const ask = await conversing(whiteProduct());
    await ask.say('make it warmer');
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    const kept = useEditorStore.getState().document!;
    const history = useEditorStore.getState().history;
    expect(ask.h.session.client.dispatch({ type: 'submit', text: 'rotate it 3 degrees', context: ask.view().inputContext }).code).toBe('accepted');
    await waitForState(() => expect(ask.view()).toMatchObject({ execution: 'idle', refusal: expect.any(String) }));
    expect(ask.h.shownPreview()).toBeNull();
    expect(useEditorStore.getState().document).toBe(kept);
    expect(useEditorStore.getState().history).toBe(history);
    whiteStays(kept, ask.h.maskStore);
    expect([...ask.h.layerStore.get('base')!.data.subarray(0, 4)]).toEqual([255, 255, 255, 255]);
  });

  it('keeps a look on the product alone through a crop, which carries its mask', async () => {
    const ask = await conversing(lightProduct());
    await ask.say('crop to square');
    await ask.say('brighten it');
    const graph = ask.view().currentDraft!.graph;
    expect(graph.operationOrder).toBeUndefined();
    expect(graph.operations.filter(operation => operation.kind !== 'crop').every(operation => operation.scope.kind === 'region')).toBe(true);
  });

  it('leaves a turn refused on a photo with a see-through background when a vignette joins it: its draft cannot show the background turned', async () => {
    const ask = await conversing(undefined, h => {
      h.maskStore.set('backdrop', { width: 400, height: 300, storageMutationGeneration: 1,
        data: Float32Array.from({ length: 400 * 300 }, (_, i) => (i % 400 - 200) ** 2 + (Math.floor(i / 400) - 150) ** 2 < 60 ** 2 ? 0 : 1) });
      const document = useEditorStore.getState().document!;
      const backdrop = { ...createAdjustmentLayer({ id: 'backdrop', name: 'Background', width: 400, height: 300,
        effects: [{ id: 'backdrop-fill', type: 'color-fill', enabled: true, params: { r: 0, g: 0, b: 0, subjectSafeMask: true, transparent: true } }] }), hasMask: true };
      useEditorStore.getState().setDocument({ ...document, layers: [...document.layers, backdrop] });
    });
    await ask.say('rotate it 3 degrees');
    ask.h.session.client.dispatch({ type: 'submit', text: 'add a vignette', context: ask.view().inputContext });
    await waitForState(() => expect(ask.view()).toMatchObject({ execution: 'idle', refusal: 'turn-hides-backdrop' }));
    expect(ask.view().currentDraft!.graph.operations.map(operation => operation.kind)).toEqual(['straighten']);
    expect(askPreviousDraftLine(ask.view().refusal)).toMatch(/see-through background.*Turn it and Keep/u);
  });

  it('accepts the next request after a crop rebuilt the mask of a look kept earlier', async () => {
    const ask = await conversing(productPhoto(400, 300).pixels);
    const keep = async (...requests: string[]) => {
      for (const text of requests) await ask.say(text);
      expect(ask.view().refusal).toBeNull();
      expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    };
    await keep('brighten it', 'reduce noise');
    expect(ask.h.maskStore.size).toBe(1);
    await keep('crop to square and make it cinematic');
    await keep('warmer');
  });

  it('refuses to keep over a mask that changed after an earlier Keep made it', async () => {
    const ask = await conversing(productPhoto(400, 300).pixels);
    for (const text of ['brighten it', 'reduce noise']) await ask.say(text);
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    await ask.say('warmer');
    const document = useEditorStore.getState().document;
    [...ask.h.maskStore.values()][0]!.storageMutationGeneration++;
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'refused' });
    expect(useEditorStore.getState().document).toBe(document);
  });

  /** An off-centre product on white whose cutout is read from the pixels. */
  const findProduct = () => {
    subjectCutout.compute.mockImplementation(async (image: { width: number; height: number; rgba: Uint8Array }) => ({
      alpha: Uint8Array.from({ length: image.width * image.height }, (_, i) => [0, 1, 2].every(c => image.rgba[i * 4 + c]! < 128) ? 255 : 0), method: 'plain-background' }));
  };
  const shopPhoto = async () => { findProduct(); return conversing(productPhoto(400, 300).pixels); };
  /** The same, with a product large enough for a small listing square and wholly inside a centred square crop. */
  const largePixels = () => {
    const pixels = new Uint8Array(400 * 300 * 4);
    for (let y = 0; y < 300; y++) for (let x = 0; x < 400; x++) pixels.set(x >= 80 && x < 200 && y >= 60 && y < 200 ? [60, 65, 75, 255] : [255, 255, 255, 255], (y * 400 + x) * 4);
    return pixels;
  };
  const largeProduct = async () => { findProduct(); return conversing(largePixels()); };

  it.each([
    ['brighten it and sharpen it and add a soft floor shadow', ['exposure', 'shadows-highlights', 'sharpen']],
    ['crop to square and centre the product', ['crop']],
    ['rotate it 3 degrees and add a soft floor shadow', ['straighten']],
    ['reduce noise and centre the product and add a soft floor shadow', ['denoise']],
  ] as const)('drafts the rest of "%s", and keeps it in one step', async (text, kinds) => {
    const ask = await shopPhoto();
    const before = useEditorStore.getState().document!;
    expect(ask.h.session.client.dispatch({ type: 'submit', text, context: ask.view().inputContext }).code).toBe('accepted');
    // The part left out leaves the request partly answered, which Ask shows as a choice beside the draft. The last look at a cut-out takes its time on a busy Mac.
    await waitForState(() => expect(ask.view()).toMatchObject({ execution: 'awaiting-choice', refusal: null, publicationReview: expect.anything() }));
    expect(ask.view().currentDraft!.graph.operations.map(operation => operation.kind)).toEqual(kinds);
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document!.layers).toEqual(before.layers);
  });

  it.each(['make the background white and centre the product', 'centre the product and make the background white'])('drafts and keeps both parts of "%s"', async text => {
    const ask = await shopPhoto();
    await ask.say(text);
    expect(ask.view().currentDraft!.graph.operations.map(operation => operation.kind)).toEqual(['frame-subject', 'color-fill']);
    expect(ask.view().reply).not.toHaveProperty('skipped');
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  });

  it.each([
    ['white background, square, 10 % margin', { isWhite: true }], ['160 x 160 on light gray', { isWhite: false }], ['remove the background, 160x160', { transparentPermille: 1000 }],
  ])('drafts one framed photo on the background named in "%s"', async (text, fill) => {
    const ask = await largeProduct();
    await ask.say(text);
    const { operations } = ask.view().currentDraft!.graph, last = operations.at(-1)!;
    expect(operations.map(operation => operation.kind)).toEqual(['frame-subject', 'color-fill']);
    const white = last.kind === 'color-fill' && last.redByte === 255 && last.greenByte === 255 && last.blueByte === 255;
    if ('isWhite' in fill) expect(white).toBe(fill.isWhite);
    else expect(last).toMatchObject(fill);
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  });

  it.each([
    ['crop to square', 'centre the product', PRODUCT_DRAFT_COPY.besideDraft],
    ['reduce noise', 'centre the product', PRODUCT_DRAFT_COPY.besideNoise],
    ['add a soft floor shadow', 'brighten it', PRODUCT_DRAFT_COPY.besideProduct],
  ])('leaves the draft of "%s" open when "%s" cannot join it, and says what to do first', async (first, second, reason) => {
    const ask = await shopPhoto();
    await ask.say(first);
    const { operations } = ask.view().currentDraft!.graph;
    expect(ask.h.session.client.dispatch({ type: 'steer', text: second, context: ask.view().inputContext! }).code).toBe('accepted');
    await waitForState(() => expect(ask.view()).toMatchObject({ execution: 'idle', refusal: 'unsupported' }));
    expect(ask.h.session.subjectBackground!.getFailure!()).toBe(reason);
    expect(ask.view().currentDraft!.graph.operations).toEqual(operations);
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
  });

  /** Alpha at a corner, and the product's own first and last solid column and row. */
  const seeThrough = (layer: { width: number; height: number; data: Uint8Array }) => {
    let left = layer.width, right = -1, top = layer.height, bottom = -1;
    for (let y = 0; y < layer.height; y++) for (let x = 0; x < layer.width; x++) {
      const i = (y * layer.width + x) * 4;
      if (layer.data[i + 3]! < 250 || layer.data[i]! > 128) continue;
      left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
    }
    return { corners: [0, layer.width - 1, (layer.height - 1) * layer.width, layer.width * layer.height - 1].map(p => layer.data[p * 4 + 3]),
      offCentre: Math.max(Math.abs(left + right + 1 - layer.width), Math.abs(top + bottom + 1 - layer.height)) };
  };

  it.each([
    ['remove the background and centre the product'], ['centre the product and remove the background'],
    ['remove the background', 'centre the product'], ['remove the background and centre the product and add a soft floor shadow'],
    ['make the background green', 'KEEP', 'remove the background and centre the product'],
    ['remove the background', 'KEEP', 'centre the product'], ['remove the background', 'KEEP', 'centre the product and add a soft floor shadow'],
  ])('keeps the removed background see-through for %j', async (...requests) => {
    const ask = await shopPhoto();
    const before = useEditorStore.getState().document!;
    for (const text of requests) {
      if (text === 'KEEP') expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
      else await ask.say(text);
    }
    expect(ask.view().refusal).toBeNull();
    expect(ask.view().currentDraft!.graph.operations.map(operation => operation.kind)).toEqual(expect.arrayContaining(['frame-subject', 'color-fill']));
    expect(ask.view().reply).not.toHaveProperty('skipped');
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    const kept = useEditorStore.getState().document!;
    expect(kept.layers).toHaveLength(1);
    const { corners, offCentre } = seeThrough(ask.h.layerStore.get(kept.layers[0]!.id)!);
    expect(corners).toEqual([0, 0, 0, 0]);
    expect(offCentre).toBeLessThanOrEqual(3);
    for (const text of ['KEEP', ...requests]) if (text === 'KEEP') useEditorStore.getState().undo();
    expect(useEditorStore.getState().document!.layers).toEqual(before.layers);
    expect(ask.h.layerStore.get(before.layers[0]!.id)!.data[3]).toBe(255);
  });

  it.each(['centre the product', 'centre the product and add a soft floor shadow', 'add a soft floor shadow'])('leaves a see-through photo see-through for "%s"', async text => {
    const { pixels } = productPhoto(400, 300);
    for (let i = 0; i < pixels.length; i += 4) if (pixels[i]! > 128) pixels.set([255, 0, 0, 0], i);
    const ask = await conversing(pixels);
    await ask.say(text);
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    const kept = useEditorStore.getState().document!;
    expect(kept.layers).toHaveLength(1);
    const photo = ask.h.layerStore.get(kept.layers[0]!.id)!;
    const { corners, offCentre } = seeThrough(photo);
    expect(corners).toEqual([0, 0, 0, 0]);
    if (text.startsWith('centre')) expect(offCentre).toBeLessThanOrEqual(3);
    const shaded = photo.data.some((value, i) => i % 4 === 3 && value > 0 && value < 200 && photo.data[i - 1]! < 40);
    expect(shaded).toBe(text.includes('shadow'));
  });

  type Asked = Awaited<ReturnType<typeof shopPhoto>>;
  /** Sends a request and says how Ask answered it: a draft on the photo, or the sentence that says why not. */
  const answered = async (ask: Asked, text: string): Promise<'drafted' | string> => {
    expect(ask.h.session.client.dispatch({ type: 'submit', text, context: ask.view().inputContext }).code).toBe('accepted');
    await waitForState(() => {
      const { execution, publicationReview, refusal } = ask.view();
      expect(execution === 'idle' || execution === 'awaiting-choice').toBe(true);
      expect(refusal !== null || publicationReview !== null).toBe(true);
    });
    return ask.view().refusal === null ? 'drafted' : ask.h.session.subjectBackground!.getFailure!() ?? `no reason given (${ask.view().refusal})`;
  };
  const keepDraft = async (ask: Asked) => expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
  /** What Flatten Image and Continue From This Photo leave: one photo layer holding the picture as it was shown. */
  const flatten = async (ask: Asked) => {
    const document = useEditorStore.getState().document!, shown = ask.h.composite(document);
    ask.h.layerStore.set('flat', shown);
    useEditorStore.getState().setDocument({ ...document, layers: [createRasterLayer({ id: 'flat', name: 'Background', width: shown.width, height: shown.height })], activeLayerId: 'flat' });
    expect(await ask.h.session.admitSource(useEditorStore.getState().document!)).toEqual({ code: 'admitted' });
  };
  /** The share of pixels that differ enough to see. Colors under fully clear pixels are not part of the picture. */
  const farApart = (a: ReturnType<Asked['h']['composite']>, b: ReturnType<Asked['h']['composite']>) => {
    expect([a.width, a.height]).toEqual([b.width, b.height]);
    let far = 0;
    for (let i = 0; i < a.data.length; i += 4) {
      const alpha = [a.data[i + 3]!, b.data[i + 3]!];
      if (Math.abs(alpha[0]! - alpha[1]!) > 24 || Math.max(...alpha) > 24 && [0, 1, 2].some(c => Math.abs(a.data[i + c]! - b.data[i + c]!) * Math.min(...alpha) / 255 > 24)) far++;
    }
    return far / (a.data.length / 4);
  };
  /** The draft as the person sees it: a crop is shown as a frame over the whole photo, and what lies in the frame is kept. */
  const shownDraft = (ask: Asked) => {
    const shown = ask.h.composite(ask.h.shownPreview() ?? useEditorStore.getState().document!), frame = creativeAssignmentDraftCropFrameV1(ask.view().currentDraft!.graph);
    if (!frame) return shown;
    const { x, y, width, height } = buildGeometryKeepOperationV1(shown, frame, null);
    return { width, height, data: cropTopLeftRgba8(shown.data, shown.width, shown.height, x, y, width, height) };
  };
  const cornerPixels = ({ width, height, data }: ReturnType<Asked['h']['composite']>) =>
    [0, width - 1, (height - 1) * width, width * height - 1].map(p => [...data.subarray(p * 4, p * 4 + 4)]);

  // One rule for every edit here: what Ask says, what the draft shows and what Keep saves are the same picture.
  const EDITS = ['remove the background', 'centre the product', 'add a soft floor shadow', 'crop to square', 'make it warmer'];
  const SEQUENCES = EDITS.flatMap(a => EDITS.flatMap(b => EDITS.filter(c => a !== b && b !== c && a !== c).map(c => [a, b, c] as const)));
  it.each(SEQUENCES)('says, shows and keeps one picture for "%s", "%s", "%s"', async (...requests) => {
    const ask = await largeProduct();
    /** The photo before each step on the History list, so Undo and Redo can be compared at the end. */
    const pictures: ReturnType<typeof ask.h.composite>[] = [];
    let cleared = false, flattened = false;
    for (const [step, text] of requests.entries()) {
      const document = useEditorStore.getState().document!, said = `step ${step + 1}, "${text}"`;
      const answer = await answered(ask, text);
      if (answer !== 'drafted') {
        // A request that has to wait for a flat photo says so, and works once that is done.
        expect(answer, said).toBe(PRODUCT_DRAFT_COPY.layered);
        expect(useEditorStore.getState().document).toBe(document);
        await flatten(ask);
        flattened = true;
        expect(await answered(ask, text), `${said}, on the flat photo`).toBe('drafted');
      }
      cleared ||= text === 'remove the background';
      const draft = shownDraft(ask), reply = ask.view().reply!.text;
      if (cleared) expect(cornerPixels(draft).map(corner => corner[3]), said).toEqual([0, 0, 0, 0]);
      if (/transparent/u.test(reply)) expect(cleared, reply).toBe(true);
      // A shadow kept earlier is part of the photo, and is centred with the product.
      if (/[Cc]entered/u.test(reply) && !requests.slice(0, step).some(earlier => earlier.includes('shadow'))) expect(seeThrough(draft).offCentre, reply).toBeLessThanOrEqual(4);
      pictures.push(ask.h.composite(useEditorStore.getState().document!));
      await keepDraft(ask);
      expect(farApart(draft, ask.h.composite(useEditorStore.getState().document!)), `${said}: draft and kept photo`).toBeLessThan(0.002);
    }
    if (flattened) return;
    pictures.push(ask.h.composite(useEditorStore.getState().document!));
    for (const picture of pictures.slice(0, -1).reverse()) { useEditorStore.getState().undo(); expect(farApart(picture, ask.h.composite(useEditorStore.getState().document!))).toBe(0); }
    for (const picture of pictures.slice(1)) { useEditorStore.getState().redo(); expect(farApart(picture, ask.h.composite(useEditorStore.getState().document!))).toBe(0); }
  });

  it.each([
    ['remove the background', 'KEEP', 'center the product on pure white at 150 x 150 with 6% margin'],
    ['remove the background and center the product on pure white at 150 x 150 with 6% margin'],
    ['remove the background', 'center the product on pure white at 150 x 150 with 6% margin'],
  ])('puts the product on white when %j ends by asking for white', async (...requests) => {
    const ask = await largeProduct();
    for (const text of requests) {
      if (text === 'KEEP') { await keepDraft(ask); continue; }
      const answer = await answered(ask, text);
      if (answer !== 'drafted') { expect(answer).toBe(PRODUCT_DRAFT_COPY.layered); await flatten(ask); expect(await answered(ask, text)).toBe('drafted'); }
    }
    const draft = shownDraft(ask);
    await keepDraft(ask);
    const kept = ask.h.composite(useEditorStore.getState().document!);
    for (const picture of [draft, kept]) expect(cornerPixels(picture)).toEqual(Array(4).fill([255, 255, 255, 255]));
    expect(farApart(draft, kept)).toBeLessThan(0.002);
  });

  it.each([
    [['center the product on pure white at 150 x 150 with 6% margin', 'remove the background'], [0, 0, 0, 0]],
    [['center the product on pure white at 150 x 150 with 6% margin and remove the background'], [0, 0, 0, 0]],
    [['remove the background and frame as a 150 x 150 product photo with 6% margin'], [0, 0, 0, 0]],
    [['make the background green', 'frame as a 150 x 150 product photo with 6% margin'], [46, 158, 91, 255]],
    [['make the background green', 'center the product on white at 150 x 150 with 6% margin'], [255, 255, 255, 255]],
  ] as const)('gives %j the background asked for last, and says so', async (requests, corner) => {
    const ask = await largeProduct();
    for (const text of requests) expect(await answered(ask, text)).toBe('drafted');
    expect(/on white/u.test(ask.view().reply!.text)).toBe(corner.every(value => value === 255));
    const draft = shownDraft(ask);
    await keepDraft(ask);
    for (const picture of [draft, ask.h.composite(useEditorStore.getState().document!)]) {
      for (const [r, g, b, alpha] of cornerPixels(picture)) expect(alpha === 0 ? [0, 0, 0, 0] : [r, g, b, alpha]).toEqual(corner);
    }
  });

  // Finding 1: white is painted only when the sized white frame is actually in the plan; leaving it out beside
  // crop, reduce noise, a look or straighten leaves a removed or coloured background untouched and names the drafted step.
  const WHITE_FRAME = 'center the product on pure white at 150 x 150 with 6% margin';
  // The background asked for last in a message wins, wherever its clause is stored, and the reply names it.
  const BACKDROPS = {
    'remove the background': [[0, 0, 0, 0], 'transparent'],
    'make the background green': [[46, 158, 91, 255], 'green'],
    'make the background blue': [[45, 114, 210, 255], 'blue'],
    [WHITE_FRAME]: [[255, 255, 255, 255], 'on white'],
  } as const;
  type Backdrop = keyof typeof BACKDROPS;
  const ORDERS = (Object.keys(BACKDROPS) as Backdrop[]).flatMap((a, _, all) => all.flatMap(b => all.flatMap(c => all.map(d => [a, b, c, d] as const)))).filter(order => new Set(order).size === 4);
  const endsOn = async (ask: Asked, text: string, last: Backdrop) => {
    const reply = ask.view().reply!.text, [corner, name] = BACKDROPS[last];
    const named = Object.values(BACKDROPS).map(([, word]) => word).filter(word => reply.toLowerCase().includes(word));
    expect(named, `"${text}" was answered "${reply}"`).toEqual([name]);
    const draft = shownDraft(ask);
    await keepDraft(ask);
    const kept = ask.h.composite(useEditorStore.getState().document!);
    for (const picture of [draft, kept]) for (const [r, g, b, a] of cornerPixels(picture)) expect(a === 0 ? [0, 0, 0, 0] : [r, g, b, a], text).toEqual(corner);
    expect(farApart(draft, kept), text).toBeLessThan(0.002);
  };
  it.each(ORDERS)('ends on the background asked for last: "%s", "%s", "%s", "%s"', async (...order) => {
    const whole = await largeProduct();
    expect(await answered(whole, order.join(', then '))).toBe('drafted');
    await endsOn(whole, order.join(', then '), order[3]!);
    for (const keepBetween of [false, true]) {
      const ask = await largeProduct();
      const [first, second] = [order.slice(0, 2).join(' and '), order.slice(2).join(' and ')];
      expect(await answered(ask, first)).toBe('drafted');
      if (keepBetween) {
        await endsOn(ask, first, order[1]!);
        // Centring needs one flat layer again; without this it is left out by name, which has its own tests.
        await flatten(ask);
      }
      expect(await answered(ask, second)).toBe('drafted');
      await endsOn(ask, `${first} / ${second}${keepBetween ? ' (kept between)' : ''}`, order[3]!);
    }
  });
  it.each([
    [`remove the background, ${WHITE_FRAME}, then remove the background`, 'remove the background'],
    [`frame as a 150 x 150 product photo with 6% margin, remove the background and ${WHITE_FRAME}`, WHITE_FRAME],
    [`remove the background, ${WHITE_FRAME}, then frame as a 150 x 150 product photo with 8% margin`, WHITE_FRAME],
    [`make the background white, remove the background and ${WHITE_FRAME}`, WHITE_FRAME],
    [`make the background white, ${WHITE_FRAME} and make the background green`, 'make the background green'],
  ] as const)('ends "%s" on the background asked for last', async (text, last) => {
    const ask = await largeProduct();
    expect(await answered(ask, text)).toBe('drafted');
    await endsOn(ask, text, last);
  });

  it.each([
    ['remove the background', true, 'crop to square', [0, 0, 0, 0], 'Cropped to 1:1'],
    ['remove the background', false, 'crop to square', [0, 0, 0, 0], 'Cropped to 1:1'],
    ['make the background green', true, 'crop to square', [46, 158, 91, 255], 'Cropped to 1:1'],
    ['make the background green', false, 'crop to square', [46, 158, 91, 255], 'Cropped to 1:1'],
    ['remove the background', true, 'reduce noise', [0, 0, 0, 0], 'Reduced noise'],
    ['make the background green', true, 'reduce noise', [46, 158, 91, 255], 'Reduced noise'],
    ['remove the background', true, 'make it warmer', [0, 0, 0, 0], 'Warmer'],
    ['make the background green', true, 'make it warmer', [52, 158, 85, 255], 'Warmer'],
    ['remove the background', false, 'rotate it 3 degrees', [0, 0, 0, 0], 'Straightened'],
    ['make the background green', false, 'rotate it 3 degrees', [46, 158, 91, 255], 'Straightened'],
  ] as const)('leaves a %s background (kept: %s) untouched when the sized white frame is left out beside "%s"', async (bg, kept, other, corner, changeText) => {
    const ask = await largeProduct();
    expect(await answered(ask, bg)).toBe('drafted');
    if (kept) await keepDraft(ask);
    expect(await answered(ask, `${other} and ${WHITE_FRAME}`)).toBe('drafted');
    const reply = ask.view().reply!.text;
    expect(reply).toContain(changeText);
    expect(reply).toContain('Flatten Image');
    expect(ask.h.session.subjectBackground!.getFailure!()).toBeNull();
    const draft = shownDraft(ask);
    await keepDraft(ask);
    const saved = ask.h.composite(useEditorStore.getState().document!);
    for (const picture of [draft, saved]) {
      for (const [r, g, b, alpha] of cornerPixels(picture)) expect(alpha === 0 ? [0, 0, 0, 0] : [r, g, b, alpha]).toEqual(corner);
    }
    expect(farApart(draft, saved)).toBeLessThan(0.002);
  });

  it.each([
    ['remove the background', [0, 0, 0, 0]],
    ['make the background green', [46, 158, 91, 255]],
  ] as const)('leaves a kept %s background untouched when a turn beside the sized white frame is refused', async (bg, corner) => {
    const ask = await largeProduct();
    expect(await answered(ask, bg)).toBe('drafted');
    await keepDraft(ask);
    const document = useEditorStore.getState().document!;
    expect(await answered(ask, `rotate it 3 degrees and ${WHITE_FRAME}`)).not.toBe('drafted');
    expect(useEditorStore.getState().document).toBe(document);
    for (const [r, g, b, alpha] of cornerPixels(ask.h.composite(document))) expect(alpha === 0 ? [0, 0, 0, 0] : [r, g, b, alpha]).toEqual(corner);
  });

  it('leaves a removed background untouched when a masked look in the draft blocks the sized white frame', async () => {
    const ask = await largeProduct();
    expect(await answered(ask, 'make it warmer')).toBe('drafted');
    expect(await answered(ask, 'remove the background')).toBe('drafted');
    expect(await answered(ask, WHITE_FRAME)).toBe(PRODUCT_DRAFT_COPY.besideDraft);
    for (const [r, g, b, alpha] of cornerPixels(shownDraft(ask))) expect(alpha === 0 ? [0, 0, 0, 0] : [r, g, b, alpha]).toEqual([0, 0, 0, 0]);
  });

  // Finding 2 + crop beside a refused product step: layered refusals always name Flatten Image, and other
  // checkCreativePartnerProductDraftV1 refusals reach the reply instead of falling back to "One part wasn't applied here."
  it.each([
    ['remove the background', `make it warmer and ${WHITE_FRAME}`, 'Warmer'],
    ['remove the background', `${WHITE_FRAME} and make it warmer`, 'Warmer'],
    ['remove the background', 'make it warmer and add a contact shadow', 'Warmer'],
    ['make the background green', 'make it warmer and add a contact shadow', 'Warmer'],
    ['remove the background', `${WHITE_FRAME} and crop to square`, 'Cropped to 1:1'],
    ['remove the background', 'add a contact shadow and crop to square', 'Cropped to 1:1'],
  ] as const)('after keeping "%s", "%s" drafts the other part and names Flatten Image', async (kept, text, changeText) => {
    const ask = await largeProduct();
    expect(await answered(ask, kept)).toBe('drafted');
    await keepDraft(ask);
    expect(await answered(ask, text)).toBe('drafted');
    const reply = ask.view().reply!.text;
    expect(reply).toContain(changeText);
    expect(reply).toContain('Flatten Image');
    expect(ask.view().photoNeedsFlattening).toBe(true);
    expect(ask.h.session.subjectBackground!.getFailure!()).toBeNull();
  });

  it.each([
    ['make it warmer and center the product on pure white at 1000 x 1000 with 6% margin', 'Warmer', PRODUCT_DRAFT_COPY.enlargement],
    ['center the product on pure white at 1000 x 1000 with 6% margin and crop to square', 'Cropped to 1:1', PRODUCT_DRAFT_COPY.enlargement],
  ] as const)('names the product draft refusal in the reply for "%s"', async (text, changeText, reason) => {
    const ask = await largeProduct();
    expect(await answered(ask, text)).toBe('drafted');
    const reply = ask.view().reply!.text;
    expect(reply).toContain(changeText);
    expect(reply).toContain(reason);
    expect(ask.h.session.subjectBackground!.getFailure!()).toBeNull();
  });

  it.each([
    ['make it warmer and add a contact shadow', 'Warmer'],
    ['add a contact shadow and crop to square', 'Cropped to 1:1'],
  ] as const)('names the missing floor in the reply for "%s"', async (text, changeText) => {
    const pixels = largePixels();
    for (let y = 200; y < 300; y++) for (let x = 80; x < 200; x++) pixels.set([60, 65, 75, 255], (y * 400 + x) * 4);
    findProduct();
    const ask = await conversing(pixels);
    expect(await answered(ask, text)).toBe('drafted');
    const reply = ask.view().reply!.text;
    expect(reply).toContain(changeText);
    expect(reply).toContain(PRODUCT_DRAFT_COPY.noFloor);
    expect(ask.h.session.subjectBackground!.getFailure!()).toBeNull();
  });

  it.each(['add a contact shadow', 'reduce noise and make it warmer'])('after keeping "%s", which leaves a layer over the photo, centring says to flatten first', async kept => {
    const ask = await largeProduct();
    expect(await answered(ask, kept)).toBe('drafted');
    await keepDraft(ask);
    const { layers } = useEditorStore.getState().document!, answer = await answered(ask, 'centre the product');
    if (layers.length > 1) expect(answer).toBe(PRODUCT_DRAFT_COPY.layered);
    else expect(answer).toBe('drafted');
    if (answer !== 'drafted') { await flatten(ask); expect(await answered(ask, 'centre the product')).toBe('drafted'); }
  });

  it.each(['make it warmer and centre the product', 'centre the product and make it warmer', 'add a contact shadow and make it warmer'])('after a kept crop, the draft of "%s" is not reported as a failure', async text => {
    const ask = await largeProduct();
    await ask.say('crop to square');
    await keepDraft(ask);
    expect(await answered(ask, text)).toBe('drafted');
    expect(ask.view().currentDraft!.graph.operations.map(operation => operation.kind)).toContain('temperature');
    expect(ask.h.session.subjectBackground!.getFailure!()).toBeNull();
  });

  /** Every sentence of this kind of advice, and a request that is answered with it. */
  it.each([
    ...['centre the product', 'add a soft floor shadow'].flatMap(product => [
      ...['reduce noise', 'crop to square'].flatMap(other => [
        [[], `${other} and ${product}`, product], [['crop to square'], `${other} and ${product}`, product],
        [['make it warmer'], `${other} and ${product}`, product], [['remove the background'], `${other} and ${product}`, product],
      ] as const),
      [['crop to square'], product, product], [['make it warmer'], product, product],
    ] as const),
    [[], 'crop to square THEN centre the product', 'centre the product'], [[], 'reduce noise THEN centre the product', 'centre the product'],
    [['crop to square'], 'reduce noise THEN centre the product', 'centre the product'], [[], 'centre the product THEN crop to square', 'crop to square'],
    [[], 'add a soft floor shadow THEN reduce noise', 'reduce noise'],
  ] as const)('advice given after keeping %j for "%s" works when it is followed', async (kept, text, again) => {
    const ask = await largeProduct();
    for (const earlier of kept) { await ask.say(earlier); await keepDraft(ask); }
    let advice = '';
    for (const part of text.split(' THEN ')) {
      const answer = await answered(ask, part);
      advice = answer === 'drafted' ? ask.view().reply!.text : answer;
    }
    if (!/Keep (?:this|that)|Flatten/u.test(advice)) return;
    // The list of parts not done yet gives its advice from this.
    if (ask.view().refusal === null) expect(ask.view().photoNeedsFlattening).toBe((kept as readonly string[]).includes('crop to square'));
    if (ask.view().currentDraft && /Keep (?:this|that)/u.test(advice)) await keepDraft(ask);
    if (advice.includes('Flatten Image')) await flatten(ask);
    expect(await answered(ask, again), advice).toBe('drafted');
  });

  it.each(['crop to square', 'crop to square and add a soft floor shadow', 'crop to square and centre the product'])('after "%s", "brighten it" keeps to the product on a pale grey backdrop', async first => {
    subjectCutout.compute.mockImplementation(async (image: { width: number; height: number; rgba: Uint8Array }) => ({
      alpha: Uint8Array.from({ length: image.width * image.height }, (_, i) => image.rgba[i * 4]! < 128 ? 255 : 0), method: 'plain-background' }));
    const pixels = productPhoto(400, 300).pixels.map((value, i) => i % 4 !== 3 && value > 200 ? 236 : value) as Uint8Array;
    const ask = await conversing(pixels);
    expect(ask.h.session.client.dispatch({ type: 'submit', text: first, context: ask.view().inputContext }).code).toBe('accepted');
    await waitForState(() => expect(ask.view().publicationReview).toEqual(expect.anything()));
    expect(ask.view().currentDraft!.graph.operations.map(operation => operation.kind)).toEqual(['crop']);
    expect(ask.h.session.client.dispatch({ type: 'steer', text: 'brighten it', context: ask.view().inputContext! }).code).toBe('accepted');
    await waitForState(() => expect(ask.view().currentDraft!.graph.operations.length).toBeGreaterThan(1));
    expect(ask.view().currentDraft!.graph.operations.filter(operation => operation.kind !== 'crop').map(operation => operation.scope.kind)).not.toContain('whole-photo');
  });

  it.each(['add a soft floor shadow', 'centre the product with an even margin'])('refuses "%s" while the photo layer is larger than the canvas, as a kept crop leaves it', async text => {
    const pixels = new Uint8Array(400 * 300 * 4);
    for (let y = 0; y < 300; y++) for (let x = 0; x < 400; x++) {
      pixels.set((x - 200) ** 2 + (y - 150) ** 2 < 60 ** 2 ? [60, 65, 75, 255] : [255, 255, 255, 255], (y * 400 + x) * 4);
    }
    subjectCutout.compute.mockImplementation(async (image: { width: number; height: number; rgba: Uint8Array }) => ({
      alpha: Uint8Array.from({ length: image.width * image.height }, (_, i) => image.rgba[i * 4]! < 128 ? 255 : 0), method: 'plain-background' }));
    const ask = await conversing(pixels);
    await ask.say('crop to square');
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
    const document = useEditorStore.getState().document!;
    expect(document).toMatchObject({ width: 300, height: 300, layers: [{ size: { w: 400, h: 300 } }] });
    expect(ask.h.session.client.dispatch({ type: 'submit', text, context: ask.view().inputContext }).code).toBe('accepted');
    await waitForState(() => expect(ask.view()).toMatchObject({ execution: 'idle', refusal: 'unsupported' }));
    expect([ask.h.shownPreview(), useEditorStore.getState().document]).toEqual([null, document]);
  });

  /** A second draft settles at the very moment another edit holds the photo. */
  const settlesWhileBusy = async () => {
    const ask = await conversing(productPhoto(400, 300).pixels);
    await ask.say('brighten it');
    let worked = false;
    const settled = new Promise<void>(resolve => {
      const off = ask.h.session.client.subscribe(() => {
        const { execution, currentDraft } = ask.view();
        if (execution !== 'idle') worked = true;
        else if (worked && currentDraft) { off(); ask.h.reading.readable = false; resolve(); }
      });
    });
    expect(ask.h.session.client.dispatch({ type: 'submit', text: 'warmer', context: ask.view().inputContext }).code).toBe('accepted');
    await settled;
    await waitForState(() => expect(ask.view()).toMatchObject({ execution: 'idle', publicationReview: null, actions: { keep: { enabled: false, reason: 'proof-unavailable' } } }));
    return ask;
  };

  it('checks the draft again by itself once the photo can be read', async () => {
    const ask = await settlesWhileBusy();
    ask.h.reading.readable = true;
    await waitForState(() => expect(ask.view().actions.keep).toEqual({ enabled: true }));
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
  });

  it('says the draft cannot be checked while the photo stays busy, and still offers Keep when it is free', async () => {
    skippableClock();
    const ask = await settlesWhileBusy();
    await passTime(1_600);
    await waitForState(() => expect(ask.view().actions.keep).toEqual({ enabled: false, reason: 'busy' }));
    ask.h.reading.readable = true;
    await waitForState(() => expect(ask.view().actions.keep).toEqual({ enabled: true }));
  });

  it.each(['stop', 'dismiss-preview'] as const)('stops checking after %s', async type => {
    skippableClock();
    const ask = await settlesWhileBusy();
    ask.h.session.client.dispatch({ type });
    // Stop leaves the settled draft on the photo, so the bar must not go on saying it is being checked.
    await waitForState(() => expect(ask.view()).toMatchObject(type === 'stop'
      ? { currentDraft: expect.anything(), actions: { keep: { enabled: false, reason: 'busy' } } }
      : { currentDraft: null }));
    const reads = ask.h.reading.environmentReads;
    await passTime(1_000);
    expect(ask.h.reading.environmentReads).toBe(reads);
    ask.h.reading.readable = true;
    await passTime(300);
    expect(ask.view().publicationReview).toBeNull();
  });

  it('leaves the old draft and checks the new one when something else is asked', async () => {
    const ask = await settlesWhileBusy(), old = ask.view().displayedFrame!.frameId;
    ask.h.reading.readable = true;
    ask.h.session.client.dispatch({ type: 'submit', text: 'reduce noise', context: ask.view().inputContext });
    await waitForState(() => expect(ask.view()).toMatchObject({ execution: 'idle', actions: { keep: { enabled: true } } }));
    expect(ask.view().publicationReview!.finalFrameId).not.toBe(old);
  });

  it('offers Keep again when it was refused with the draft still on the photo', async () => {
    const { pixels } = productPhoto(400, 300);
    const ask = await conversing(pixels);
    await ask.say('brighten it');
    maskDigest.failing = true;
    try { expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'refused', reason: 'stale-region' }); }
    finally { maskDigest.failing = false; }
    expect(ask.h.shownPreview()).not.toBeNull();
    await waitForState(() => expect(ask.view().actions.keep).toEqual({ enabled: true }));
    expect(await ask.h.session.keep(ask.view().publicationReview!)).toMatchObject({ code: 'committed' });
  });

  it.each(['add a soft floor shadow', 'centre the product with an even margin'])('keeps a whole-photo look with "%s"', async framing => {
    const pixels = new Uint8Array(100 * 100 * 4), alpha = new Uint8Array(100 * 100);
    for (let y = 0; y < 100; y++) for (let x = 0; x < 100; x++) {
      const inside = x >= 10 && x < 46 && y >= 15 && y < 75;
      pixels.set(inside ? [60, 65, 75, 255] : [255, 255, 255, 255], (y * 100 + x) * 4);
      if (inside) alpha[y * 100 + x] = 255;
    }
    subjectCutout.compute.mockResolvedValue({ alpha, method: 'plain-background' });
    const h = createRealSessionHarness({ width: 100, height: 100, pixels });
    expect(await h.session.admitSource(useEditorStore.getState().document!)).toEqual({ code: 'admitted' });
    const view = () => h.session.client.getView();
    for (const [type, text] of [['submit', 'cinematic'], ['steer', framing]] as const) {
      expect(h.session.client.dispatch({ type, text, context: view().inputContext! }).code).toBe('accepted');
      await waitForState(() => expect(view().publicationReview).not.toBeNull());
    }
    expect(view().refusal).toBeNull();
    const before = useEditorStore.getState().document!;
    expect(await h.session.keep(view().publicationReview!)).toMatchObject({ code: 'committed' });
    expect(useEditorStore.getState().document!.layers.flatMap(layer => layer.effects).length).toBeGreaterThan(0);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(before);
  });

  it('refuses "extend to square" honestly on a busy non-plain background without fabricating edges', async () => {
    const width = 80, height = 100;
    const pixels = new Uint8Array(width * height * 4);
    const alpha = new Uint8Array(width * height);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = (y * width + x) * 4;
        // High-variance busy border (alternating bright/dark stripes) + centred subject.
        pixels[i] = ((x + y) & 1) === 0 ? 20 : 230;
        pixels[i + 1] = ((x * 3 + y) & 1) === 0 ? 190 : 40;
        pixels[i + 2] = ((x + y * 5) & 1) === 0 ? 240 : 30;
        pixels[i + 3] = 255;
        if (x >= 20 && x < 60 && y >= 20 && y < 80) alpha[y * width + x] = 255;
      }
    }
    subjectCutout.compute.mockResolvedValue({ alpha, method: 'portrait' });
    const h = createRealSessionHarness({ width, height, pixels });
    expect(await h.session.admitSource(useEditorStore.getState().document!)).toEqual({ code: 'admitted' });

    expect(
      h.session.client.dispatch({
        type: 'submit',
        text: 'extend to square',
        context: h.session.client.getView().inputContext,
      }).code,
    ).toBe('accepted');
    await waitForState(() => expect(h.session.client.getView().execution).toBe('idle'));
    expect(h.session.client.getView().publicationReview).toBeNull();
    expect(useEditorStore.getState().history.undoStack.length).toBe(0);
    expect(useEditorStore.getState().document!.width).toBe(80);
  });
});

describe('Undo of a marked-area Keep through the canvas host', () => {
  const keptArea = async () => {
    const width = 17, height = 11;
    const h = createRealSessionHarness({ width, height });
    const mask = new Float32Array(width * height);
    for (let x = 3; x <= 8; x++) mask[4 * width + x] = 1;
    const document = { ...useEditorStore.getState().document!, selection: createSelectionFromMask(width, height, mask, 2) };
    useEditorStore.setState({ document });
    expect(await h.session.admitSource(document)).toEqual({ code: 'admitted' });
    expect(h.session.client.dispatch({ type: 'submit', text: 'make this area much brighter', context: h.session.client.getView().inputContext }).code).toBe('accepted');
    await waitForState(() => expect(h.session.client.getView().publicationReview).not.toBeNull());
    const kept = h.session.client.getView().currentDraft!.graph;
    expect(kept.regions).toHaveLength(1);
    expect(await h.session.keep(h.session.client.getView().publicationReview!)).toMatchObject({ code: 'committed' });
    const snapshot = h.session.peekRestorableKeep?.() ?? null;
    const depth = useEditorStore.getState().history.undoStack.length;
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(document);
    expect(await h.session.admitSource(document)).toEqual({ code: 'admitted' });
    return { h, document, kept, snapshot, depth };
  };

  it('brings the kept edit back as the draft on the same area, and keeping it again is one History step', async () => {
    const { h, document, kept, snapshot, depth } = await keptArea();
    expect(snapshot).not.toBeNull();
    expect(await h.session.restoreUndoneKeep?.(snapshot)).toBe(true);
    await waitForState(() => expect(h.session.client.getView().publicationReview).not.toBeNull());
    const restored = h.session.client.getView().currentDraft!.graph;
    // The same edit on the same area: only the area's binding is new, because the restored photo is a new source.
    const strip = (graph: typeof kept) => graph.operations.map(({ scope: _scope, ...value }) => value);
    expect(strip(restored)).toEqual(strip(kept));
    expect(restored.regions).toHaveLength(1);
    expect(restored.regions[0]!.maskDigest).toBe(kept.regions[0]!.maskDigest);
    expect(restored.regions[0]!.source).toEqual(h.session.client.getView().source);
    expect(restored.operations.every(op => op.scope.kind === 'region' && op.scope.regionId === restored.regions[0]!.regionId)).toBe(true);
    expect(useEditorStore.getState().document).toBe(document);
    expect(await h.session.keep(h.session.client.getView().publicationReview!)).toMatchObject({ code: 'committed' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(depth);
  });

  it('stays a plain Undo when the selection the Keep used has changed', async () => {
    const { h, document, snapshot } = await keptArea();
    const other = new Float32Array(17 * 11);
    other.fill(1, 0, 30);
    const changed = { ...document, selection: createSelectionFromMask(17, 11, other, 0) };
    useEditorStore.setState({ document: changed });
    expect(await h.session.admitSource(changed)).toEqual({ code: 'admitted' });
    expect(await h.session.restoreUndoneKeep?.(snapshot)).toBe(false);
    expect(h.session.client.getView().currentDraft).toBeNull();
  });
});
