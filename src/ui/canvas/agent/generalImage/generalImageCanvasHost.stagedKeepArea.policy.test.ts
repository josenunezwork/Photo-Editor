import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { sha256Bytes } from '@/lib/automation/core/digest';
import {
  createCanonicalApprovedRegion,
  verifyDocumentPixelsAgainstCanonicalRegion,
} from '@/lib/automation/generalImage/pixelLock';
import * as pixelLockModule from '@/lib/automation/generalImage/pixelLock';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageRegionResource } from '@/lib/automation/generalImage/regionTypes';
import {
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageAsset,
  type GeneralImageWorkerPort,
} from '@/lib/automation/generalImage/types';
import { createDocument, setDocumentSelection, type Document } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { createGeneralImageCanvasPort } from './generalImageCanvasHost';

const DOC_W = 64;
const DOC_H = 64;

function makePhoto(width: number, height: number): Uint8Array {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const off = (y * width + x) * 4;
      rgba[off] = (60 + ((x * 5 + y * 3) % 140)) & 255;
      rgba[off + 1] = (70 + ((x * 3 + y * 7) % 130)) & 255;
      rgba[off + 2] = (80 + ((x * 11 + y * 2) % 120)) & 255;
      rgba[off + 3] = 255;
    }
  }
  return rgba;
}

function makeRegionAlpha(width: number, height: number, x0: number, y0: number, x1: number, y1: number): Uint8Array {
  const alpha = new Uint8Array(width * height);
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      alpha[y * width + x] = 255;
    }
  }
  return alpha;
}

/**
 * In-memory compositor that accurately composites visible raster layers (including layer masks)
 * and adjustment layers (brightness-contrast) so outside-pixel changes are genuinely measured.
 */
function createRealCompositingHost(width: number, height: number, baseRgba: Uint8Array) {
  const baseLayer = createRasterLayer({ id: 'base', name: 'Background', width, height });
  const document = createDocument({
    id: 'staged-keep-doc',
    name: 'Staged Keep Doc',
    width,
    height,
    layers: [baseLayer],
    activeLayerId: baseLayer.id,
  });
  const layerPixels = new Map<string, Uint8Array>([[baseLayer.id, baseRgba.slice()]]);
  const layerMasks = new Map<string, Float32Array>();
  const witnesses = new Map<string, { id: string }>();

  const compositeDocument = (doc: Document): Uint8Array => {
    const out = new Uint8Array(width * height * 4);
    for (const layer of doc.layers) {
      if (!layer.visible) continue;
      if (layer.type === 'adjustment') {
        const mask = layer.hasMask ? layerMasks.get(layer.id) ?? null : null;
        const brightness = Number(layer.effects[0]?.params.brightness ?? 0);
        const delta = Math.round(brightness * 100);
        for (let y = 0; y < height; y += 1) {
          for (let x = 0; x < width; x += 1) {
            const idx = y * width + x;
            // Native mask upload uses flipped row origin (height - 1 - y).
            const m = mask ? mask[(height - 1 - y) * width + x]! : 1;
            if (m <= 0) continue;
            const off = idx * 4;
            out[off] = Math.max(0, Math.min(255, out[off]! + Math.round(delta * m)));
            out[off + 1] = Math.max(0, Math.min(255, out[off + 1]! + Math.round(delta * m)));
            out[off + 2] = Math.max(0, Math.min(255, out[off + 2]! + Math.round(delta * m)));
          }
        }
        continue;
      }
      const src = layerPixels.get(layer.id);
      if (!src) continue;
      const mask = layer.hasMask ? layerMasks.get(layer.id) ?? null : null;
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const idx = y * width + x;
          const m = mask ? mask[(height - 1 - y) * width + x]! : 1;
          if (m <= 0) continue;
          const off = idx * 4;
          const a = (src[off + 3]! / 255) * m;
          if (a <= 0) continue;
          if (a >= 1) {
            out[off] = src[off]!;
            out[off + 1] = src[off + 1]!;
            out[off + 2] = src[off + 2]!;
            out[off + 3] = 255;
          } else {
            out[off] = Math.round(src[off]! * a + out[off]! * (1 - a));
            out[off + 1] = Math.round(src[off + 1]! * a + out[off + 1]! * (1 - a));
            out[off + 2] = Math.round(src[off + 2]! * a + out[off + 2]! * (1 - a));
            out[off + 3] = Math.min(255, Math.round(255 * (a + (out[off + 3]! / 255) * (1 - a))));
          }
        }
      }
    }
    return out;
  };

  const bridge = {
    installLayerPixelsChecked: vi.fn((layer: Layer, _w: number, _h: number, pixels: Uint8Array) => {
      layerPixels.set(layer.id, pixels.slice());
      witnesses.set(layer.id, { id: layer.id });
      return true;
    }),
    createMask: vi.fn((layer: Layer) => {
      witnesses.set(layer.id, { id: layer.id });
    }),
    uploadMask: vi.fn((layerId: string, _w: number, _h: number, mask: Float32Array) => {
      layerMasks.set(layerId, mask.slice());
    }),
    disposeLayer: vi.fn((layerId: string) => {
      layerPixels.delete(layerId);
      layerMasks.delete(layerId);
      witnesses.delete(layerId);
    }),
    captureDrawableTiles: vi.fn((id: string, _kind: 'layer' | 'mask', _sourceId: string, rects: readonly { x: number; y: number; width: number; height: number }[]) => {
      const mask = layerMasks.get(id);
      return rects.map(rect => {
        const data = new Uint8Array(rect.width * rect.height * 4);
        for (let y = 0; y < rect.height; y += 1) {
          for (let x = 0; x < rect.width; x += 1) {
            const srcIdx = (rect.y + y) * width + (rect.x + x);
            const byte = mask ? Math.round(Math.min(1, Math.max(0, mask[srcIdx] ?? 0)) * 255) : 255;
            const off = (y * rect.width + x) * 4;
            data[off] = byte;
            data[off + 1] = byte;
            data[off + 2] = byte;
            data[off + 3] = 255;
          }
        }
        return {
          ...rect,
          glY: 0,
          role: 'resource-mask' as const,
          storage: 'rgba8' as const,
          data,
        };
      });
    }),
  } as unknown as LayerResourceBridge;

  const compositor = {
    readCompositePixelsSrgb: vi.fn((doc: Document) => ({ width, height, data: compositeDocument(doc) })),
    captureDocumentResourceWitness: vi.fn(() => Object.freeze({ doc: document.id })),
    documentResourceWitnessMatches: vi.fn(() => true),
    layerResourceAbsent: vi.fn((id: string) => !witnesses.has(id)),
    captureLayerResourceWitness: vi.fn((id: string) => witnesses.get(id) ?? null),
    layerResourceWitnessMatches: vi.fn((w: { id: string }) => witnesses.get(w.id) === w),
  };

  useEditorStore.getState().setDocument(document);
  useEditorStore.setState({ resourceBridge: bridge });
  const port = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => 1 });
  return { document, bridge, compositor, port, compositeDocument };
}

async function makeRegionResource(
  source: GeneralImageAsset,
  alpha: Uint8Array,
  id = 'r1',
  taskId = 'task-stage-1',
): Promise<GeneralImageRegionResource> {
  const srcBytes = decodeGeneralImagePixels(source)!;
  let covered = 0;
  for (const v of alpha) if (v > 0) covered += 1;
  return {
    id,
    taskId,
    intentEpoch: 0,
    sourceAssetId: source.id,
    sourceSha256: await sha256Bytes(srcBytes),
    maskSha256: await sha256Bytes(alpha),
    width: source.width,
    height: source.height,
    provenance: 'model',
    modelId: 'sam3.1-multiplex',
    checkpointSha256: 'c'.repeat(64),
    version: 1,
    bounds: { x: 16, y: 16, width: 16, height: 16 },
    coverage: covered / alpha.length,
    score: 0.94,
    scoreKind: 'detector-confidence',
    parentIds: [],
    overlayPreviewId: null,
    alpha8Base64: Buffer.from(alpha).toString('base64'),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  useEditorStore.getState().setDocument(null);
  useEditorStore.setState({ resourceBridge: null });
});

describe('Staged Keep carries the canonical area and shares ONE internal commit function', () => {
  it('reviewer reproduction (R1): layer-transform staged for a 256-pixel region on 64x64 can NEVER publish 3,840 outside pixel changes', async () => {
    const base = makePhoto(DOC_W, DOC_H);
    const { port, compositeDocument } = createRealCompositingHost(DOC_W, DOC_H, base);
    const signal = new AbortController().signal;
    const capture = await port.capture(signal, { selection: 'ignore' });
    expect(capture).not.toBeNull();
    const regionAlpha = makeRegionAlpha(DOC_W, DOC_H, 16, 16, 32, 32); // 16x16 = 256 pixels
    const region = await makeRegionResource(capture!.asset, regionAlpha, 'r1', 'task-r1');

    // Run through the real task controller: segment 256px region -> compose layer-transform -> attempt Keep.
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'w-r1',
        runtime: 'ready' as const,
        provider: 'openai',
        model: 'routine',
        providerReady: true,
        modelRouting: GENERAL_IMAGE_TEST_POLICY,
        imageService: null,
        regionCapabilities: [{
          modelId: 'sam3.1-multiplex',
          checkpointSha256: 'c'.repeat(64),
          scoreModes: [{ promptKind: 'text' as const, scoreKind: 'detector-confidence' as const }],
        }],
      })),
      region: vi.fn(async () => ({
        regions: [region],
        outcome: { kind: 'instances' as const, matchedCount: 1, returnedCount: 1, hasMore: false },
      })),
      propose: vi.fn()
        .mockImplementationOnce(async req => generalImageTestTurn(req, {
          kind: 'region',
          operation: {
            kind: 'segment',
            sourceAssetId: capture!.asset.id,
            modelId: 'sam3.1-multiplex',
            prompt: { kind: 'text', text: 'badge', exemplarBox: null },
          },
          explanation: 'Locate badge.',
        }))
        .mockImplementationOnce(async req => generalImageTestTurn(req, {
          kind: 'compose',
          plan: { kind: 'layer-transform', regionId: 'r1', x: 0, y: 0, scale: 1, rotation: 0, name: 'Move badge' },
          explanation: 'Transform badge.',
        }))
        .mockImplementationOnce(async req => generalImageTestTurn(req, {
          kind: 'critique',
          verdict: 'accept',
          summary: 'Looks good.',
          issues: [],
        }))
        .mockImplementation(async req => generalImageTestTurn(req, {
          kind: 'finish',
          outcome: 'unsupported',
          summary: 'Could not stage within area.',
          unmet: ['Cannot transform without changing outside pixels.'],
        })),
      experiment: vi.fn(),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };

    const controller = createGeneralImageTaskController(worker, port, {
      createTaskId: () => 'task-r1',
      createPreview: async (img, assetId, role) => ({
        assetId, role, width: img.width, height: img.height, dataUrl: 'data:image/png;base64,AA==',
      }),
    });

    await controller.start({
      goal: 'Transform the badge only.',
      assets: [capture!.asset],
      binding: capture!.binding,
      sourceKey: capture!.sourceKey,
      sharePreviews: true,
      maxImageCostMicros: 0,
      maxModelCostMicros: 5_000_000,
    });

    // If a candidate somehow staged, Keep MUST refuse it; otherwise staging itself already blocked the outside-pixel change.
    if (controller.getSnapshot().candidates.length > 0) {
      const pub = await controller.keep('human');
      expect(pub.status).not.toBe('published');
    }

    // Document must have ZERO changed pixels outside the 256-pixel region and ZERO History entries!
    const finalDoc = useEditorStore.getState().document!;
    const afterRgba = compositeDocument(finalDoc);
    const canonical = await createCanonicalApprovedRegion(regionAlpha, DOC_W, DOC_H);
    const verdict = verifyDocumentPixelsAgainstCanonicalRegion({
      beforeDocumentRgba: base,
      afterDocumentRgba: afterRgba,
      canonicalRegion: canonical,
    });
    expect(verdict.outsideChangedPixels).toBe(0);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    controller.dispose();
  });

  it('stageComposition records canonicalRegionKey at creation (even with protectionMask: null) and staged Keep verifies against it from the stage record', async () => {
    const base = makePhoto(DOC_W, DOC_H);
    const { port, compositeDocument } = createRealCompositingHost(DOC_W, DOC_H, base);
    const signal = new AbortController().signal;
    const capture = await port.capture(signal, { selection: 'ignore' });
    expect(capture).not.toBeNull();
    const regionAlpha = makeRegionAlpha(DOC_W, DOC_H, 16, 16, 32, 32); // 256 pixels
    const region = await makeRegionResource(capture!.asset, regionAlpha, 'r-adj', 'task-adj');

    const staged = await port.stageComposition!({
      binding: capture!.binding,
      source: capture!.asset,
      plan: {
        kind: 'masked-adjustment',
        regionId: 'r-adj',
        adjustment: 'brightness-contrast',
        values: { brightness: 0.25, contrast: 0 },
        name: 'Brighten badge',
      },
      regions: [region],
      protectionMask: null,
      signal,
    });
    expect(staged).not.toBeNull();
    expect(staged && 'stagedId' in staged).toBe(true);
    if (!staged || !('stagedId' in staged)) return;

    // Stage must record a non-empty host-issued canonicalRegionKey even though protectionMask was null!
    expect(typeof staged.canonicalRegionKey).toBe('string');
    expect(staged.canonicalRegionKey!.length).toBeGreaterThan(0);

    const verifySpy = vi.spyOn(pixelLockModule, 'verifyDocumentPixelsAgainstCanonicalRegion');
    const pub = await port.publishComposition!({ stagedId: staged.stagedId, signal });
    expect(pub.status).toBe('published');
    expect(verifySpy).toHaveBeenCalledTimes(1);
    if (pub.status === 'published') {
      expect(pub.pixelLockVerdict?.ok).toBe(true);
      expect(pub.pixelLockVerdict?.outsideChangedPixels).toBe(0);
      expect(pub.pixelLockVerdict?.insideChangedPixels).toBe(256);
      expect(pub.pixelLockVerdict?.summarySentence).toBe(PIXEL_LOCK_COPY.zeroOutsideSentence);
    }

    const afterRgba = compositeDocument(useEditorStore.getState().document!);
    const canonical = await createCanonicalApprovedRegion(regionAlpha, DOC_W, DOC_H);
    const independent = verifyDocumentPixelsAgainstCanonicalRegion({
      beforeDocumentRgba: base,
      afterDocumentRgba: afterRgba,
      canonicalRegion: canonical,
    });
    expect(independent.ok).toBe(true);
    expect(independent.outsideChangedPixels).toBe(0);
    expect(independent.insideChangedPixels).toBe(256);
  });

  it('refuses staged Keep with PIXEL_LOCK_COPY.missingCanonicalRegion when the stage canonical region is tampered/mismatched', async () => {
    const base = makePhoto(DOC_W, DOC_H);
    const { port } = createRealCompositingHost(DOC_W, DOC_H, base);
    const signal = new AbortController().signal;
    const capture = await port.capture(signal, { selection: 'ignore' });
    expect(capture).not.toBeNull();
    const regionAlpha = makeRegionAlpha(DOC_W, DOC_H, 16, 16, 32, 32);
    const canonical = await createCanonicalApprovedRegion(regionAlpha, DOC_W, DOC_H);
    const key = await port.registerCanonicalRegion!({ binding: capture!.binding, region: canonical });
    expect(typeof key).toBe('string');
    const region = await makeRegionResource(capture!.asset, regionAlpha, 'r-tamper', 'task-tamper');

    const staged = await port.stageComposition!({
      binding: capture!.binding,
      source: capture!.asset,
      plan: {
        kind: 'masked-adjustment',
        regionId: 'r-tamper',
        adjustment: 'brightness-contrast',
        values: { brightness: 0.2, contrast: 0 },
        name: 'Brighten',
      },
      regions: [region],
      protectionMask: null,
      canonicalRegionKey: key,
      areaEdit: true,
      signal,
    });
    expect(staged && 'stagedId' in staged).toBe(true);
    if (!staged || !('stagedId' in staged)) return;

    // Tamper the canonical region bytes after staging -> digest mismatch at Keep!
    canonical.alpha8[0] = 255;
    const pub = await port.publishComposition!({ stagedId: staged.stagedId, signal });
    expect(pub).toEqual({
      status: 'invalid',
      reason: PIXEL_LOCK_COPY.missingCanonicalRegion,
    });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('stageNativeAdjustmentStep records canonicalRegionKey at creation (with protectionMask: null) and refuses Keep on tampered key', async () => {
    const base = makePhoto(DOC_W, DOC_H);
    const { port } = createRealCompositingHost(DOC_W, DOC_H, base);
    const signal = new AbortController().signal;
    const capture = await port.capture(signal, { selection: 'ignore' });
    expect(capture).not.toBeNull();
    const regionAlpha = makeRegionAlpha(DOC_W, DOC_H, 16, 16, 32, 32);
    const canonical = await createCanonicalApprovedRegion(regionAlpha, DOC_W, DOC_H);
    const key = await port.registerCanonicalRegion!({ binding: capture!.binding, region: canonical });
    expect(typeof key).toBe('string');
    const region = await makeRegionResource(capture!.asset, regionAlpha, 'r-native', 'task-native');

    const staged = await port.stageNativeAdjustmentStep!({
      binding: capture!.binding,
      source: capture!.asset,
      step: {
        base: 'ORIGINAL',
        operations: [{
          kind: 'masked-adjustment',
          regionId: 'r-native',
          adjustment: 'brightness-contrast',
          values: { brightness: 0.2, contrast: 0 },
          name: 'Native brighten',
        }],
      },
      regions: [region],
      protectionMask: null,
      base: null,
      canonicalRegionKey: key,
      areaEdit: true,
      signal,
    });
    expect(staged).not.toBeNull();
    expect(staged!.canonicalRegionKey).toBe(key);

    // Tamper canonical region -> Keep refused with missingCanonicalRegion.
    canonical.alpha8[0] = 255;
    const refused = await port.publishComposition!({ stagedId: staged!.stagedId, signal });
    expect(refused).toEqual({
      status: 'invalid',
      reason: PIXEL_LOCK_COPY.missingCanonicalRegion,
    });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

    // Clean re-stage without tampering -> publishes with verified zero-outside verdict.
    const cleanCanonical = await createCanonicalApprovedRegion(regionAlpha, DOC_W, DOC_H);
    const cleanKey = await port.registerCanonicalRegion!({ binding: capture!.binding, region: cleanCanonical });
    const cleanStaged = await port.stageNativeAdjustmentStep!({
      binding: capture!.binding,
      source: capture!.asset,
      step: {
        base: 'ORIGINAL',
        operations: [{
          kind: 'masked-adjustment',
          regionId: 'r-native',
          adjustment: 'brightness-contrast',
          values: { brightness: 0.2, contrast: 0 },
          name: 'Native brighten clean',
        }],
      },
      regions: [region],
      protectionMask: null,
      base: null,
      canonicalRegionKey: cleanKey,
      areaEdit: true,
      signal,
    });
    expect(cleanStaged?.canonicalRegionKey).toBe(cleanKey);
    const published = await port.publishComposition!({ stagedId: cleanStaged!.stagedId, signal });
    expect(published.status).toBe('published');
    if (published.status === 'published') {
      expect(published.pixelLockVerdict?.ok).toBe(true);
      expect(published.pixelLockVerdict?.outsideChangedPixels).toBe(0);
      expect(published.pixelLockVerdict?.summarySentence).toBe(PIXEL_LOCK_COPY.zeroOutsideSentence);
    }
  });

  it('refuses raster Keep when neither a verified canonical region nor a recorded whole-photo scope is supplied', async () => {
    const base = makePhoto(DOC_W, DOC_H);
    const { port } = createRealCompositingHost(DOC_W, DOC_H, base);
    const signal = new AbortController().signal;
    const capture = await port.capture(signal, { selection: 'ignore' });
    expect(capture).not.toBeNull();
    const edited = base.slice();
    edited[0] = 250;
    const editedPixels = encodeGeneralImagePixels(DOC_W, DOC_H, edited)!;

    // No canonicalRegionKey and no wholePhotoScope -> refused!
    const refused = await port.publish({
      binding: capture!.binding,
      pixels: editedPixels,
      name: 'Unscoped publish',
      form: 'replacement',
      signal,
    });
    expect(refused.status).toBe('invalid');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

    // Explicit recorded wholePhotoScope for this task and turn -> admitted!
    const allowed = await port.publish({
      binding: capture!.binding,
      pixels: editedPixels,
      name: 'Authorized whole-photo publish',
      form: 'replacement',
      wholePhotoScope: { taskId: 'task-whole', turnId: 0, grantedBy: 'user-click' },
      signal,
    });
    expect(allowed.status).toBe('published');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  });

  it('structural guard: ONE internal commit function in generalImageCanvasHost.ts requires VerifiedKeepScope (canonical-region | whole-photo) and EVERY publish site calls it', () => {
    const hostPath = fileURLToPath(new URL('./generalImageCanvasHost.ts', import.meta.url));
    const hostSource = readFileSync(hostPath, 'utf8');

    // 1) Exactly ONE call to commitCompletedDocumentResourceCommand in the entire canvas host, inside commitKeepDocument.
    const rawCommitCalls = [...hostSource.matchAll(/commitCompletedDocumentResourceCommand\s*\(/g)];
    expect(rawCommitCalls).toHaveLength(1);

    // 2) VerifiedKeepScope is a closed two-member union: canonical-region OR whole-photo — no third option.
    const scopeTypeMatch = hostSource.match(/type\s+VerifiedKeepScope\s*=([\s\S]*?\n\s*\}\s*>;)/);
    expect(scopeTypeMatch).not.toBeNull();
    const scopeMembers = [...scopeTypeMatch![1]!.matchAll(/kind:\s*'([^']+)'/g)].map(m => m[1]);
    expect(scopeMembers).toEqual(['canonical-region', 'whole-photo']);

    // 3) commitKeepDocument accepts scope: VerifiedKeepScope and owns the sole commitCompletedDocumentResourceCommand call.
    const fnStart = hostSource.indexOf('const commitKeepDocument =');
    expect(fnStart).toBeGreaterThan(-1);
    const fnSlice = hostSource.slice(fnStart, fnStart + 1800);
    expect(fnSlice).toContain('scope: VerifiedKeepScope');
    expect(fnSlice).toContain('commitCompletedDocumentResourceCommand(');

    // 4) Every publish method in generalImageCanvasHost.ts calls commitKeepDocument(.
    const publishStart = hostSource.indexOf('publish: async');
    const stageStart = hostSource.indexOf('stageComposition: async');
    const publishCompStart = hostSource.indexOf('publishComposition: async');
    expect(publishStart).toBeGreaterThan(-1);
    expect(stageStart).toBeGreaterThan(publishStart);
    expect(publishCompStart).toBeGreaterThan(stageStart);
    const publishBody = hostSource.slice(publishStart, stageStart);
    const publishCompBody = hostSource.slice(publishCompStart);
    expect(publishBody).toContain('commitKeepDocument(');
    expect(publishCompBody).toContain('commitKeepDocument(');
    expect(publishBody).not.toContain('commitCompletedDocumentResourceCommand(');
    expect(publishCompBody).not.toContain('commitCompletedDocumentResourceCommand(');
  });

  it('layer-transform stages and Keeps under the same scope rule: refused without click/area, succeeds with recorded whole-photo click or verified full area', async () => {
    const base = makePhoto(DOC_W, DOC_H);
    const { port } = createRealCompositingHost(DOC_W, DOC_H, base);
    const signal = new AbortController().signal;
    const capture = await port.capture(signal, { selection: 'ignore' });
    expect(capture).not.toBeNull();
    const regionAlpha = makeRegionAlpha(DOC_W, DOC_H, 16, 16, 32, 32); // 256 px on 64x64
    const region = await makeRegionResource(capture!.asset, regionAlpha, 'r-xform', 'task-xform-rule');

    // 1) Direct host: layer-transform without verified area or wholePhotoScope -> refused!
    const refusedDirect = await port.stageComposition!({
      binding: capture!.binding,
      source: capture!.asset,
      plan: { kind: 'layer-transform', regionId: 'r-xform', x: 4, y: 2, scale: 1, rotation: 0, name: 'Move badge' },
      regions: [region],
      protectionMask: null,
      signal,
    });
    expect(refusedDirect).toBeNull();

    // 2) Real controller + host: without whole-photo click, controller pauses for click (0 staged, 0 History);
    //    after clicking the whole-photo button for THIS turn, layer-transform stages AND Keeps cleanly with exact Undo!
    const authorizeWholePhoto = vi.fn(async (req: { taskId: string; turnId: number }) => ({
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: req.taskId,
      turnId: req.turnId,
      grantedBy: 'user-click' as const,
      expiresAt: Date.now() + 60_000,
    }));
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'w-xform',
        runtime: 'ready' as const,
        provider: 'openai',
        model: 'routine',
        providerReady: true,
        modelRouting: GENERAL_IMAGE_TEST_POLICY,
        imageService: null,
        regionCapabilities: [{
          modelId: 'sam3.1-multiplex',
          checkpointSha256: 'c'.repeat(64),
          scoreModes: [{ promptKind: 'text' as const, scoreKind: 'detector-confidence' as const }],
        }],
      })),
      region: vi.fn(async () => ({
        regions: [region],
        outcome: { kind: 'instances' as const, matchedCount: 1, returnedCount: 1, hasMore: false },
      })),
      propose: vi.fn()
        .mockImplementationOnce(async req => generalImageTestTurn(req, {
          kind: 'region',
          operation: { kind: 'segment', sourceAssetId: capture!.asset.id, modelId: 'sam3.1-multiplex', prompt: { kind: 'text', text: 'badge', exemplarBox: null } },
          explanation: 'Locate badge.',
        }))
        .mockImplementationOnce(async req => generalImageTestTurn(req, {
          kind: 'compose',
          plan: { kind: 'layer-transform', regionId: 'r-xform', x: 4, y: 2, scale: 1, rotation: 0, name: 'Move badge' },
          explanation: 'Isolate and move badge.',
        }))
        .mockImplementationOnce(async req => generalImageTestTurn(req, {
          kind: 'critique',
          verdict: 'accept',
          summary: 'Moved badge cleanly.',
          issues: [],
        })),
      experiment: vi.fn(),
      imageEdit: vi.fn(),
      authorizeWholePhoto,
      cancel: vi.fn(async () => undefined),
    };
    const ctrl = createGeneralImageTaskController(worker, port, {
      createTaskId: () => 'task-xform-rule',
      createPreview: async (img, assetId, role) => ({ assetId, role, width: img.width, height: img.height, dataUrl: 'data:image/png;base64,AA==' }),
    });
    await ctrl.start({
      goal: 'Isolate the badge and move it right.',
      assets: [capture!.asset],
      binding: capture!.binding,
      sourceKey: capture!.sourceKey,
      sharePreviews: true,
      maxImageCostMicros: 0,
      maxModelCostMicros: 5_000_000,
    });
    expect(ctrl.getSnapshot().phase).toBe('needs-input');
    expect(ctrl.getSnapshot().question?.canAuthorizeWholePhoto).toBe(true);
    expect(ctrl.getSnapshot().candidates).toHaveLength(0);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

    // Person clicks the whole-photo button -> layer-transform stages as a real candidate and Keeps!
    await ctrl.authorizeWholePhoto!();
    expect(ctrl.getSnapshot().phase).toBe('ready');
    expect(ctrl.getSnapshot().candidates).toHaveLength(1);
    expect(ctrl.getSnapshot().candidates[0]!.composition?.kind).toBe('layer-transform');
    const keptWhole = await ctrl.keep('human');
    expect(keptWhole.status).toBe('published');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    expect(useEditorStore.getState().document!.layers[0]!.visible).toBe(false);
    // Exact Undo restores the hidden background layer!
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document!.layers[0]!.visible).toBe(true);
    ctrl.dispose();

    // 3) Verified 100% person-drawn area: layer-transform stages and Keeps via canonical-region without a whole-photo click!
    const currentDoc = useEditorStore.getState().document!;
    useEditorStore.getState().setDocument(setDocumentSelection(currentDoc, createSelectionFromMask(DOC_W, DOC_H, new Float32Array(DOC_W * DOC_H).fill(1))));
    const personCapture = await port.capture(signal, { selection: 'editable', areaEdit: false });
    expect(personCapture).not.toBeNull();
    expect(personCapture!.areaOrigin).toBe('person');
    const personRegion = await makeRegionResource(personCapture!.asset, regionAlpha, 'r-xform-person', 'task-xform-person');
    const stagedPerson = await port.stageComposition!({
      binding: personCapture!.binding,
      source: personCapture!.asset,
      plan: { kind: 'layer-transform', regionId: 'r-xform-person', x: 2, y: 0, scale: 1, rotation: 0, name: 'Move inside full selection' },
      regions: [personRegion],
      protectionMask: personCapture!.selectionMask!,
      canonicalRegionKey: personCapture!.canonicalRegionKey,
      areaEdit: true,
      areaOrigin: 'person',
      signal,
    });
    expect(stagedPerson).not.toBeNull();
    expect(stagedPerson && 'stagedId' in stagedPerson).toBe(true);
    if (!stagedPerson || !('stagedId' in stagedPerson)) return;
    const keptPerson = await port.publishComposition!({ stagedId: stagedPerson.stagedId, signal });
    expect(keptPerson.status).toBe('published');
  });
});
