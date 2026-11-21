import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createGeneralImageFollowupController, generalImageFollowups } from '@/automationRuntime/generalImage/generalImageFollowupController';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { candidateFixtureResult, candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { digestGeneralImageImageServiceContext } from '@/lib/automation/generalImage/imageServiceContext';
import { digestGeneralImagePixelBytes, digestGeneralImagePixels } from '@/lib/automation/generalImage/pixelDigest';
import { digestGeneralImageWorkingScope } from '@/lib/automation/generalImage/workingInputProtocol';
import { GENERAL_IMAGE_REPAIR_INPUT_SCHEMA } from '@/lib/automation/generalImage/repairInputTypes';
import type { GeneralImageImageVariantOutcome } from '@/lib/automation/generalImage/imageVariantTypes';
import type { GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import {
  compositeWithInwardMaskLock,
  createCanonicalApprovedRegion,
  generalImageResultScopeSentence,
} from '@/lib/automation/generalImage/pixelLock';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import * as editScopeModule from '@/lib/automation/generalImage/editScope';
import type { GeneralImageLocalProgramKeepConditions, GeneralImageWholePhotoFlag } from '@/lib/automation/generalImage/editScope';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCanvasPort, type GeneralImageTaskInput, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { createDocument } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { createGeneralImageCanvasPort } from './generalImageCanvasHost';

const REPO_ROOT = fileURLToPath(new URL('../../../../..', import.meta.url));
const SRC_ROOT = join(REPO_ROOT, 'src');

function collectTsFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      collectTsFiles(full, out);
    } else if (/\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

function createTestHost(docWidth: number, docHeight: number, baseRgba: Uint8Array) {
  const layerBuffers = new Map<string, { width: number; height: number; offset: { x: number; y: number }; data: Uint8Array }>();
  const docWitness = Object.freeze(Object.create(null));

  const readRect = (
    doc: { width: number; height: number; layers: readonly Layer[] },
    rect: { x: number; y: number; w: number; h: number },
  ): Uint8Array => {
    const out = new Uint8Array(rect.w * rect.h * 4);
    if (doc.layers.some(layer => layer.id === 'base' && layer.visible)) {
      for (let ry = 0; ry < rect.h; ry += 1) {
        const srcStart = ((rect.y + ry) * docWidth + rect.x) * 4;
        out.set(baseRgba.subarray(srcStart, srcStart + rect.w * 4), ry * rect.w * 4);
      }
    }
    for (const layer of doc.layers) {
      if (!layer.visible || layer.id === 'base' || layer.type !== 'raster') continue;
      const buf = layerBuffers.get(layer.id);
      if (!buf) continue;
      const ox = Math.round(layer.offset.x);
      const oy = Math.round(layer.offset.y);
      const ix0 = Math.max(rect.x, ox);
      const iy0 = Math.max(rect.y, oy);
      const ix1 = Math.min(rect.x + rect.w, ox + buf.width);
      const iy1 = Math.min(rect.y + rect.h, oy + buf.height);
      for (let y = iy0; y < iy1; y += 1) {
        for (let x = ix0; x < ix1; x += 1) {
          const sIdx = ((y - oy) * buf.width + (x - ox)) * 4;
          const sA = buf.data[sIdx + 3]!;
          if (sA === 0) continue;
          const dIdx = ((y - rect.y) * rect.w + (x - rect.x)) * 4;
          out[dIdx] = buf.data[sIdx]!;
          out[dIdx + 1] = buf.data[sIdx + 1]!;
          out[dIdx + 2] = buf.data[sIdx + 2]!;
          out[dIdx + 3] = sA;
        }
      }
    }
    return out;
  };

  const compositor = {
    readCompositePixelsSrgb: vi.fn((doc: { width: number; height: number; layers: readonly Layer[] }) => ({
      width: docWidth,
      height: docHeight,
      data: readRect(doc, { x: 0, y: 0, w: docWidth, h: docHeight }),
    })),
    readCompositeRegionPixelsSrgb: vi.fn((doc: { width: number; height: number; layers: readonly Layer[] }, rect: { x: number; y: number; w: number; h: number }) => ({
      width: rect.w,
      height: rect.h,
      data: readRect(doc, rect),
    })),
    captureDocumentResourceWitness: vi.fn(() => docWitness),
    documentResourceWitnessMatches: vi.fn(() => true),
    captureLayerResourceWitness: vi.fn((layerId: string) =>
      layerId === 'base' || layerBuffers.has(layerId) ? Object.freeze({ layerId }) : null,
    ),
    layerResourceWitnessMatches: vi.fn((witness: { layerId: string }) =>
      witness.layerId === 'base' || layerBuffers.has(witness.layerId),
    ),
  };

  const bridge: LayerResourceBridge = {
    installLayerPixelsChecked: vi.fn((layer, width, height, data) => {
      layerBuffers.set(layer.id, { width, height, offset: { ...layer.offset }, data: data.slice() });
      return true;
    }),
    createMask: vi.fn(),
    uploadMask: vi.fn(),
    disposeLayer: vi.fn((layerId) => {
      layerBuffers.delete(layerId);
    }),
  } as unknown as LayerResourceBridge;

  const baseLayer = createRasterLayer({ id: 'base', name: 'Background', width: docWidth, height: docHeight });
  const doc = createDocument({
    id: 'doc-canonical-key',
    name: 'Lockers',
    width: docWidth,
    height: docHeight,
    layers: [baseLayer],
    activeLayerId: 'base',
  });
  useEditorStore.getState().setDocument(doc);
  useEditorStore.setState({ resourceBridge: bridge });

  const port = createGeneralImageCanvasPort({
    compositor: () => compositor as unknown as import('@/engine/Compositor').Compositor,
    generation: () => 1,
  });

  return { port, layerBuffers, readRect, doc };
}

function makeRichPhoto(width: number, height: number): Uint8Array {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const off = (row + x) * 4;
      rgba[off] = (40 + ((x * 7 + y * 3) % 150)) & 255;
      rgba[off + 1] = (50 + ((x * 5 + y * 11) % 140)) & 255;
      rgba[off + 2] = (60 + ((x * 13 + y * 2) % 130)) & 255;
      rgba[off + 3] = 255;
    }
  }
  return rgba;
}

describe('Keep canonical region key contract (no caller mask, no reconstruction)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('structural guard: no Keep entry point accepts a mask/region argument and no Keep path reconstructs/rebuilds a region', () => {
    const typesPath = join(SRC_ROOT, 'lib/automation/generalImage/types.ts');
    const hostPath = join(SRC_ROOT, 'ui/canvas/agent/generalImage/generalImageCanvasHost.ts');
    const typesSource = readFileSync(typesPath, 'utf8');
    const hostSource = readFileSync(hostPath, 'utf8');

    // 1) GeneralImageCanvasPort.publish signature must not accept permissionMask, mask, or canonicalRegion object.
    const portMatch = typesSource.match(/export interface GeneralImageCanvasPort\s*\{[\s\S]*?\n\}/);
    expect(portMatch).not.toBeNull();
    const publishSigMatch = portMatch![0].match(/publish\(([\s\S]*?)\):\s*Promise<GeneralImagePublication>/);
    expect(publishSigMatch).not.toBeNull();
    const publishSig = publishSigMatch![1]!;
    expect(publishSig).not.toMatch(/\bpermissionMask\b/);
    expect(publishSig).not.toMatch(/\bcanonicalRegion\s*[?:]/);
    expect(publishSig).not.toMatch(/\bmask\s*[?:]/);

    // 2) Canvas host Keep path must not contain region reconstruction/rebuilding or resamplePermissionMaskAlpha8.
    const publishStart = hostSource.indexOf('publish: async');
    const stageStart = hostSource.indexOf('stageComposition: async');
    const publishCompStart = hostSource.indexOf('publishComposition: async');
    const publishBody = hostSource.slice(publishStart, stageStart);
    const publishCompBody = hostSource.slice(publishCompStart);
    const keepBodies = `${publishBody}\n${publishCompBody}`;
    expect(keepBodies).not.toMatch(/resamplePermissionMaskAlpha8/);
    expect(keepBodies).not.toMatch(/createCanonicalApprovedRegion/);
    expect(keepBodies).not.toMatch(/intersectCanonicalApprovedRegion/);
    expect(keepBodies).not.toMatch(/\b(reconstruct|rebuild)[A-Za-z0-9_]*(Region|Mask)\b/i);
    expect(hostSource).not.toMatch(/\bfunction\s+(reconstruct|rebuild)[A-Za-z0-9_]*(Region|Mask)\b/i);

    // 3) No production caller in src/ may pass permissionMask, mask, or canonicalRegion into canvas.publish / publishComposition.
    const violations: string[] = [];
    for (const file of collectTsFiles(SRC_ROOT)) {
      const text = readFileSync(file, 'utf8');
      const callMatches = [...text.matchAll(/\b(?:canvas|port|host)\.(?:publish|publishComposition)\s*\(\s*\{([\s\S]*?)\}\s*\)/g)];
      for (const match of callMatches) {
        const argBlock = match[1]!;
        if (/\bpermissionMask\b/.test(argBlock) || /\bcanonicalRegion\s*[:},]/.test(argBlock) || /\bmask\s*[:},]/.test(argBlock)) {
          violations.push(`${relative(REPO_ROOT, file)}: ${match[0].slice(0, 120)}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it('refuses Keep when an area edit has a missing, unknown, or digest-tampered canonical region (never reconstructs or falls back to whole-photo)', async () => {
    const docW = 64;
    const docH = 64;
    const base = makeRichPhoto(docW, docH);
    const { port, layerBuffers } = createTestHost(docW, docH, base);
    const signal = new AbortController().signal;

    const captured = await port.capture(signal, { selection: 'ignore' });
    expect(captured).not.toBeNull();
    const edited = base.slice();
    edited[(20 * docW + 20) * 4] = 250;
    const editedPixels = encodeGeneralImagePixels(docW, docH, edited)!;

    // Missing canonicalRegionKey on an area edit -> refused.
    const missingKeyPub = await port.publish({
      binding: captured!.binding,
      pixels: editedPixels,
      name: 'Missing area key',
      form: 'replacement',
      areaEdit: true,
      canonicalRegionKey: null,
      signal,
    });
    expect(missingKeyPub).toEqual({
      status: 'invalid',
      reason: PIXEL_LOCK_COPY.missingCanonicalRegion,
    });

    // Unknown canonicalRegionKey -> refused.
    const unknownKeyPub = await port.publish({
      binding: captured!.binding,
      pixels: editedPixels,
      name: 'Unknown area key',
      form: 'replacement',
      areaEdit: true,
      canonicalRegionKey: 'canonical-region-does-not-exist',
      signal,
    });
    expect(unknownKeyPub).toEqual({
      status: 'invalid',
      reason: PIXEL_LOCK_COPY.missingCanonicalRegion,
    });

    // Digest-tampered canonical region -> refused.
    const docMask = new Uint8Array(docW * docH);
    for (let y = 16; y < 48; y += 1) {
      for (let x = 16; x < 48; x += 1) {
        docMask[y * docW + x] = 255;
      }
    }
    const region = await createCanonicalApprovedRegion(docMask, docW, docH);
    const key = await port.registerCanonicalRegion!({ binding: captured!.binding, region });
    expect(typeof key).toBe('string');
    // Corrupt the stored region bytes in place to break its SHA-256 digest.
    region.alpha8[0] = 255;
    const tamperedPub = await port.publish({
      binding: captured!.binding,
      pixels: editedPixels,
      name: 'Tampered digest',
      form: 'replacement',
      areaEdit: true,
      canonicalRegionKey: key,
      signal,
    });
    expect(tamperedPub).toEqual({
      status: 'invalid',
      reason: PIXEL_LOCK_COPY.missingCanonicalRegion,
    });

    expect(layerBuffers.size).toBe(0);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('never registers an area after its request loses ownership during digest verification', async () => {
    const width = 64, height = 64;
    const { port } = createTestHost(width, height, makeRichPhoto(width, height));
    const capture = await port.capture(new AbortController().signal, { selection: 'ignore' });
    expect(capture).not.toBeNull();
    const mask = new Uint8Array(width * height);
    mask.fill(255, 0, width);
    const region = await createCanonicalApprovedRegion(mask, width, height);
    let current = true;
    const registration = port.registerCanonicalRegion!({ binding: capture!.binding, region, isCurrent: () => current });
    current = false;
    expect(await registration).toBeNull();
    expect(await port.registerCanonicalRegion!({ binding: capture!.binding, region })).toMatch(/^canonical-region-1-/);
  });

  it.each([
    { mode: 'cropped', width: 240, height: 180, areaEdit: true },
    { mode: 'scaled', width: 1800, height: 1200, areaEdit: false },
  ])('keeps a $mode working-mask exclusion protected at document resolution', async ({ width, height, areaEdit }) => {
    const { port, layerBuffers } = createTestHost(width, height, makeRichPhoto(width, height));
    const left = Math.floor(width / 3), right = Math.floor(width * 2 / 3);
    const top = Math.floor(height / 3), bottom = Math.floor(height * 2 / 3);
    const data = new Float32Array(width * height);
    for (let y = top; y < bottom; y += 1) data.fill(1, y * width + left, y * width + right);
    const state = useEditorStore.getState();
    state.setDocument({ ...state.document!, selection: {
      id: 'protected-working-area', width, height, data, feather: 0,
      bounds: { x: left, y: top, w: right - left, h: bottom - top },
    } });
    const signal = new AbortController().signal;
    const capture = (await port.capture(signal, {
      selection: 'editable', areaEdit,
      providerTarget: { provider: 'gemini', executionRevision: 'gemini-image-jpeg-v4' },
    }))!;
    expect(areaEdit ? capture.areaEdit?.cropped : capture.scaledPhoto?.downscaled).toBe(true);
    const requestWidth = capture.asset.width, requestHeight = capture.asset.height;
    const workingMask = new Uint8Array(requestWidth * requestHeight);
    const halfway = Math.floor(requestWidth / 2);
    for (let y = 0; y < requestHeight; y += 1) workingMask.fill(255, y * requestWidth, y * requestWidth + halfway);
    const region = await createCanonicalApprovedRegion(workingMask, requestWidth, requestHeight);
    const key = await port.registerCanonicalRegion!({ binding: capture.binding, region, workingCoordinates: true });
    expect(key).toBeTruthy();

    const edited = decodeGeneralImagePixels(capture.asset)!.slice();
    for (let i = 0; i < edited.length; i += 4) edited[i] = 255 - edited[i]!;
    const pixels = encodeGeneralImagePixels(requestWidth, requestHeight, edited)!;
    const kept = await port.publish({ binding: capture.binding, pixels, name: 'Protected sample', form: 'replacement', areaEdit: true, canonicalRegionKey: key, signal });
    expect(kept.status).toBe('published');
    if (kept.status !== 'published') return;
    expect(kept.pixelLockVerdict?.outsideChangedPixels).toBe(0);
    const bounds = capture.areaEdit?.cropRect ?? { x: 0, width };
    const layer = layerBuffers.get(kept.layerId)!;
    let editedPixels = 0, protectedPixels = 0;
    for (let y = 0; y < layer.height; y += 1) {
      for (let x = 0; x < layer.width; x += 1) {
        if (layer.data[(y * layer.width + x) * 4 + 3] === 0) continue;
        editedPixels += 1;
        const documentX = x + layer.offset.x, documentY = y + layer.offset.y;
        const workingX = Math.floor((documentX - bounds.x + 0.5) * requestWidth / bounds.width);
        if (workingX >= halfway || data[documentY * width + documentX] === 0) protectedPixels += 1;
      }
    }
    expect(editedPixels).toBeGreaterThan(0);
    expect(protectedPixels).toBe(0);
  });

  it('strength-adjusted and follow-up Keep on a 4000x3000 -> 1194x896 photo inherit canonicalRegionKey and change 0 pixels outside the original 4000x3000 area', async () => {
    const docW = 4000;
    const docH = 3000;
    const base = makeRichPhoto(docW, docH);
    const originalDocMaskAlpha8 = new Uint8Array(docW * docH);
    const selectionData = new Float32Array(docW * docH);
    for (let y = 413; y < 987; y += 1) {
      const row = y * docW;
      for (let x = 517; x < 1423; x += 1) {
        if ((x - 517) % 137 < 83 && (y - 413) % 179 < 111) {
          originalDocMaskAlpha8[row + x] = 255;
          selectionData[row + x] = 1;
        }
      }
    }

    const { port, layerBuffers } = createTestHost(docW, docH, base);
    const currentDoc = useEditorStore.getState().document!;
    useEditorStore.getState().setDocument({
      ...currentDoc,
      selection: { id: 'sel-strength-12mp', width: docW, height: docH, data: selectionData, feather: 0, bounds: { x: 517, y: 413, w: 906, h: 574 } },
    });

    const signal = new AbortController().signal;
    const captured = await port.capture(signal, {
      selection: 'editable',
      areaEdit: false,
      providerTarget: { provider: 'gemini', model: 'gemini-nano-banana-2.1', executionRevision: 'gemini-image-jpeg-v4' },
    });
    expect(captured).not.toBeNull();
    expect(captured!.scaledPhoto?.downscaled).toBe(true);
    expect((captured as { canonicalRegionKey?: string }).canonicalRegionKey).toBeTruthy();

    const reqW = captured!.asset.width;
    const reqH = captured!.asset.height;
    const workingSource = decodeGeneralImagePixels(captured!.asset)!;
    const workingMaskRgba = decodeGeneralImagePixels(captured!.selectionMask!)!;

    const makeLockedCandidate = (delta: number) => {
      const raw = new Uint8Array(workingSource);
      for (let i = 0; i < reqW * reqH; i += 1) {
        if (workingMaskRgba[i * 4 + 3]! > 0) {
          raw[i * 4] = Math.min(255, workingSource[i * 4]! + delta);
          raw[i * 4 + 1] = Math.max(0, workingSource[i * 4 + 1]! - Math.floor(delta / 2));
        }
      }
      const locked = compositeWithInwardMaskLock(workingSource, raw, workingMaskRgba, reqW, reqH);
      return encodeGeneralImagePixels(reqW, reqH, locked.pixels)!;
    };

    const firstCandPixels = makeLockedCandidate(70);
    const secondCandPixels = makeLockedCandidate(110);
    let runIndex = 0;

    const makeWorker = (): GeneralImageWorkerPort => ({
      status: vi.fn().mockResolvedValue({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'worker-followup',
        runtime: 'ready',
        provider: 'openai',
        model: 'test-model',
        providerReady: true,
        modelRouting: GENERAL_IMAGE_TEST_POLICY,
        generativeReview: { version: 'general-image-generative-review-v1', executionRevision: 'direct-expert-generative-review-v1', ready: true },
        imageService: { provider: 'gemini', model: 'gemini-nano-banana-2.1', maxCostMicrosPerCall: 1_500_000 },
      }),
      propose: vi.fn()
        .mockImplementationOnce(async request => generalImageTestTurn(request, {
          kind: 'image-edit',
          prompt: 'Edit marked panes.',
          sourceAssetId: 'source',
          maskAssetId: 'selection',
          explanation: 'Edit panes.',
        }))
        .mockImplementationOnce(async request => generalImageTestTurn(request, {
          kind: 'critique',
          verdict: 'accept',
          summary: 'Clean edit.',
          issues: [],
        })),
      experiment: vi.fn(),
      imageEdit: vi.fn().mockImplementation(async () => ({
        pixels: runIndex++ === 0 ? firstCandPixels : secondCandPixels,
        summary: 'Edited panes.',
        measurements: {},
        chargedMicros: 10,
        costStatus: 'actual' as const,
      })),
      cancel: vi.fn().mockResolvedValue(undefined),
    });

    const followupController = createGeneralImageFollowupController(
      () => createGeneralImageTaskController(makeWorker(), port, {
        createTaskId: () => `task-fu-${runIndex}`,
        createPreview: async (image, assetId, role) => ({ assetId, role, width: image.width, height: image.height, dataUrl: 'data:image/png;base64,AA==' }),
      }),
      port,
    );

    const taskInput: GeneralImageTaskInput = {
      goal: 'Warm up the lockers.',
      assets: [captured!.asset, captured!.selectionMask!],
      binding: captured!.binding,
      sourceKey: captured!.sourceKey,
      canonicalRegionKey: (captured as { canonicalRegionKey?: string }).canonicalRegionKey,
      canonicalRegion: captured!.canonicalRegion,
      areaEdit: true,
      sharePreviews: false,
      maxImageCostMicros: 5_000_000,
      maxModelCostMicros: 5_000_000,
    } as GeneralImageTaskInput;

    await followupController.start(taskInput);
    const fu = generalImageFollowups(followupController)!;
    expect(fu).not.toBeNull();

    // Preview sentence before Keep on a downscaled photo MUST be null (not computed at document resolution).
    const beforeKeepCand = followupController.getSnapshot().candidates[0]!;
    expect(generalImageResultScopeSentence(beforeKeepCand, {
      documentDimensions: { width: docW, height: docH },
      canonicalRegion: captured!.canonicalRegion ?? null,
    })).toBeNull();

    // Strength adjustment (0.5) -> Keep through generalImageFollowupController.ts!
    fu.strength(0.5);
    const strengthPub = await followupController.keep();
    expect(strengthPub.status).toBe('published');
    if (strengthPub.status !== 'published') return;
    expect(strengthPub.pixelLockVerdict?.ok).toBe(true);
    expect(strengthPub.pixelLockVerdict?.outsideChangedPixels).toBe(0);
    expect(strengthPub.pixelLockVerdict?.canonicalRegionSha256).toBe(captured!.canonicalRegion!.sha256);

    const installed = layerBuffers.get(strengthPub.layerId)!;
    let outsideChanged = 0;
    let insideChanged = 0;
    for (let y = 0; y < installed.height; y += 1) {
      const docY = installed.offset.y + y;
      for (let x = 0; x < installed.width; x += 1) {
        const docX = installed.offset.x + x;
        const localOff = (y * installed.width + x) * 4;
        const inside = originalDocMaskAlpha8[docY * docW + docX]! > 0;
        if (!inside) {
          if (strengthPub.form === 'overlay' ? installed.data[localOff + 3]! !== 0 : installed.data[localOff] !== base[(docY * docW + docX) * 4]) {
            outsideChanged += 1;
          }
        } else if (strengthPub.form === 'overlay' && installed.data[localOff + 3]! > 0) {
          insideChanged += 1;
        }
      }
    }
    expect(outsideChanged).toBe(0);
    expect(insideChanged).toBeGreaterThan(1000);

    // Follow-up pass after Keep -> inherits canonicalRegionKey and writes 0 pixels outside!
    await fu.send('make it slightly brighter');
    const followupPub = await followupController.keep('human');
    expect(followupPub.status).toBe('published');
    if (followupPub.status !== 'published') return;
    expect(followupPub.pixelLockVerdict?.ok).toBe(true);
    expect(followupPub.pixelLockVerdict?.outsideChangedPixels).toBe(0);
    expect(followupPub.pixelLockVerdict?.canonicalRegionSha256).toBe(captured!.canonicalRegion!.sha256);

    const followupInstalled = layerBuffers.get(followupPub.layerId)!;
    let followupOutsideChanged = 0;
    for (let y = 0; y < followupInstalled.height; y += 1) {
      const docY = followupInstalled.offset.y + y;
      for (let x = 0; x < followupInstalled.width; x += 1) {
        const docX = followupInstalled.offset.x + x;
        const localOff = (y * followupInstalled.width + x) * 4;
        const inside = originalDocMaskAlpha8[docY * docW + docX]! > 0;
        if (!inside && (followupPub.form === 'overlay' ? followupInstalled.data[localOff + 3]! !== 0 : followupInstalled.data[localOff] !== base[(docY * docW + docX) * 4])) {
          followupOutsideChanged += 1;
        }
      }
    }
    expect(followupOutsideChanged).toBe(0);
    followupController.dispose();
  }, 30000);

  it('variant choice, repair, and re-registered candidates all inherit canonicalRegionKey and pass it at Keep without any mask argument', async () => {
    const width = 48;
    const height = 48;
    const base = makeRichPhoto(width, height);
    const maskRgba = new Uint8Array(width * height * 4);
    for (let y = 12; y < 36; y += 1) {
      for (let x = 12; x < 36; x += 1) {
        const off = (y * width + x) * 4;
        maskRgba[off] = 255; maskRgba[off + 1] = 255; maskRgba[off + 2] = 255; maskRgba[off + 3] = 255;
      }
    }
    const canonical = await createCanonicalApprovedRegion(maskRgba, width, height);
    const source: GeneralImageAsset = { id: 'source', name: 'photo.png', role: 'source', ...encodeGeneralImagePixels(width, height, base)! };
    const mask: GeneralImageAsset = { id: 'mask', name: 'Mask', role: 'mask', ...encodeGeneralImagePixels(width, height, maskRgba)! };

    const editInside = (delta: number, shiftX = 0) => {
      const shifted = new Uint8Array(width * height * 4);
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const sx = Math.min(width - 1, Math.max(0, x + shiftX));
          const sOff = (y * width + sx) * 4;
          const dOff = (y * width + x) * 4;
          const inside = x >= 12 && x < 36 && y >= 12 && y < 36;
          shifted[dOff] = inside ? Math.min(255, base[sOff]! + delta) : base[sOff]!;
          shifted[dOff + 1] = base[sOff + 1]!;
          shifted[dOff + 2] = base[sOff + 2]!;
          shifted[dOff + 3] = 255;
        }
      }
      return encodeGeneralImagePixels(width, height, shifted)!;
    };

    const canonicalKey = 'canonical-region-inherited-test';
    const publishCalls: Array<Record<string, unknown>> = [];
    const canvas: GeneralImageCanvasPort = {
      capture: vi.fn(),
      publish: vi.fn(async (arg) => {
        publishCalls.push(arg as unknown as Record<string, unknown>);
        return { status: 'published' as const, historyEntryId: 'h1', layerId: 'l1', form: arg.form, binding: arg.binding, sourceKey: 's1' };
      }),
    };

    // 1) Re-register (1 px shifted model output aligned by enforceServiceCandidatePixelLock) + Keep
    const reregisterWorker: GeneralImageWorkerPort = {
      status: vi.fn().mockResolvedValue({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'w-rereg',
        runtime: 'ready',
        provider: 'openai',
        model: 'test-model',
        providerReady: true,
        modelRouting: GENERAL_IMAGE_TEST_POLICY,
        generativeReview: { version: 'general-image-generative-review-v1', executionRevision: 'direct-expert-generative-review-v1', ready: true },
        imageService: { provider: 'gemini', model: 'gemini-nano-banana-2.1', maxCostMicrosPerCall: 1_500_000 },
      }),
      propose: vi.fn()
        .mockImplementationOnce(async req => generalImageTestTurn(req, {
          kind: 'image-edit',
          prompt: 'Edit inside.',
          sourceAssetId: 'source',
          maskAssetId: 'mask',
          explanation: 'Edit.',
        }))
        .mockImplementationOnce(async req => generalImageTestTurn(req, {
          kind: 'critique',
          verdict: 'accept',
          summary: 'Good.',
          issues: [],
        })),
      experiment: vi.fn(),
      imageEdit: vi.fn().mockResolvedValue({
        pixels: editInside(45, 1), // shifted by 1 px -> re-registered!
        summary: 'Shifted candidate.',
        measurements: {},
        chargedMicros: 10,
        costStatus: 'actual',
      }),
      cancel: vi.fn().mockResolvedValue(undefined),
    };
    const reregController = createGeneralImageTaskController(reregisterWorker, canvas, {
      createTaskId: () => 'task-rereg',
      createPreview: async (img, assetId, role) => ({ assetId, role, width: img.width, height: img.height, dataUrl: 'data:image/png;base64,AA==' }),
    });
    await reregController.start({
      goal: 'Edit area.',
      assets: [source, mask],
      binding: { documentId: 'doc-1', revision: 1, generation: 1 },
      sourceKey: null,
      canonicalRegionKey: canonicalKey,
      canonicalRegion: canonical,
      areaEdit: true,
      sharePreviews: false,
      maxImageCostMicros: 5_000_000,
      maxModelCostMicros: 5_000_000,
    } as GeneralImageTaskInput);
    const reregCand = reregController.getSnapshot().candidates[0]!;
    expect(reregCand.canonicalRegionKey).toBe(canonicalKey);
    expect(reregCand.areaEdit).toBe(true);
    await reregController.keep('human');
    expect(publishCalls[0]).toMatchObject({ areaEdit: true, canonicalRegionKey: canonicalKey });
    expect(publishCalls[0]).not.toHaveProperty('permissionMask');
    expect(publishCalls[0]).not.toHaveProperty('canonicalRegion');
    reregController.dispose();

    // 2) Variant choice: selecting variant 2 inherits canonicalRegionKey
    publishCalls.length = 0;
    let variantPlanner!: GeneralImageModelRequest;
    const variantWorker: GeneralImageWorkerPort = {
      status: vi.fn().mockResolvedValue(candidateFixtureStatus),
      propose: vi.fn().mockImplementationOnce(async req => {
        variantPlanner = req;
        return generalImageTestTurn(req, {
          kind: 'image-edit',
          sourceAssetId: 'source',
          maskAssetId: 'mask',
          prompt: 'Warm up the marked area.',
          explanation: 'Warm up the area.',
        });
      }),
      experiment: vi.fn(),
      imageEdit: vi.fn(),
      imageVariants: vi.fn(async (req, _signal, onOutcome) => {
        const sourceBytes = decodeGeneralImagePixels(req.source)!;
        const sourceSha256 = await digestGeneralImagePixelBytes(sourceBytes);
        const protectionMaskSha256 = req.mask ? await digestGeneralImagePixels(req.mask) : null;
        const serviceContextDigest = await digestGeneralImageImageServiceContext(req.imageService);
        const scopeDigest = await digestGeneralImageWorkingScope({
          taskId: req.taskId,
          intentEpoch: req.intentEpoch,
          width: req.source.width,
          height: req.source.height,
          sourceSha256,
          protectionMaskSha256,
          serviceContextDigest,
          goal: variantPlanner.goal,
          userDirections: variantPlanner.userDirections,
          requirements: variantPlanner.requirements.map(({ id, text, proof }) => ({ id, text, ...(proof ? { proof } : {}) })),
        });
        const outcomes: GeneralImageImageVariantOutcome[] = [];
        for (let ordinal = 0; ordinal < req.variants.length; ordinal += 1) {
          const pixels = editInside((ordinal + 1) * 25);
          const candidatePixelDigest = await digestGeneralImagePixelBytes(decodeGeneralImagePixels(pixels)!);
          const arm: GeneralImageImageVariantOutcome = {
            kind: 'candidate',
            receipt: {
              taskId: req.taskId,
              intentEpoch: req.intentEpoch,
              batchId: 'batch',
              variantId: `variant-${ordinal}`,
              ordinal,
              reservedMicros: req.maxCostMicrosPerCall,
              retainedMicros: req.maxCostMicrosPerCall,
              dispatch: 'sent',
              dispatchedAt: 0,
              settledAt: 1,
            },
            result: {
              pixels,
              summary: `Variant ${ordinal}`,
              measurements: {},
              chargedMicros: req.maxCostMicrosPerCall,
              costStatus: 'upper-bound',
              workingOutput: {
                version: 'general-image-working-input-v1',
                taskId: req.taskId,
                intentEpoch: req.intentEpoch,
                outputId: `var-out-${ordinal}`,
                kind: 'image-service',
                sourceSha256,
                protectionMaskSha256,
                scopeDigest,
                serviceContextDigest,
                width: pixels.width,
                height: pixels.height,
                candidatePixelDigest,
                candidatePngDigest: 'b'.repeat(64),
                effectiveMaskSha256: protectionMaskSha256,
              },
            },
          };
          outcomes.push(arm);
          await onOutcome?.(arm);
        }
        return candidateFixtureResult(req, outcomes);
      }),
      selectImageVariants: vi.fn(),
      finishImageVariants: vi.fn(async req => ({ ...req, finished: true })),
      revokeImageVariants: vi.fn(),
      cancel: vi.fn().mockResolvedValue(undefined),
    };
    const varController = createGeneralImageTaskController(variantWorker, canvas, {
      createTaskId: () => 'task-var',
      createPreview: async (img, assetId, role) => ({ assetId, role, width: img.width, height: img.height, dataUrl: 'data:image/png;base64,AA==' }),
    });
    await varController.start({
      candidateCount: 3,
      goal: 'Give options.',
      assets: [source, mask],
      binding: { documentId: 'doc-1', revision: 1, generation: 1 },
      sourceKey: null,
      canonicalRegionKey: canonicalKey,
      canonicalRegion: canonical,
      areaEdit: true,
      sharePreviews: true,
      maxImageCostMicros: 5_000_000,
      maxModelCostMicros: 5_000_000,
    });
    const varCands = varController.getSnapshot().candidates;
    expect(varCands.length).toBe(3);
    for (const c of varCands) {
      expect(c.canonicalRegionKey).toBe(canonicalKey);
      expect(c.areaEdit).toBe(true);
    }
    varController.selectCandidate(varCands[1]!.id);
    await varController.keep('human');
    expect(publishCalls[0]).toMatchObject({ areaEdit: true, canonicalRegionKey: canonicalKey });
    expect(publishCalls[0]).not.toHaveProperty('permissionMask');
    varController.dispose();

    // 3) Repair candidate derived from an earlier area candidate inherits canonicalRegionKey
    publishCalls.length = 0;
    const repairImageService = { provider: 'gemini', model: 'gemini-nano-banana-2.1', executionRevision: 'fixed', maxCostMicrosPerCall: 100_000 };
    const sourceSha256 = await digestGeneralImagePixelBytes(base);
    const protectionMaskSha256 = await digestGeneralImagePixels(mask);
    const serviceContextDigest = await digestGeneralImageImageServiceContext(repairImageService);
    let repairPlanner!: GeneralImageModelRequest;
    let firstProof!: import('@/lib/automation/generalImage/workingInputTypes').GeneralImageWorkingOutputProof;
    let repairPlannerStep = 0;
    const repairWorker: GeneralImageWorkerPort = {
      status: vi.fn().mockResolvedValue({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'w-repair',
        runtime: 'ready',
        provider: 'openai',
        model: GENERAL_IMAGE_TEST_POLICY.routine.model,
        providerReady: true,
        modelRouting: GENERAL_IMAGE_TEST_POLICY,
        generativeReview: { version: 'general-image-generative-review-v1', executionRevision: 'direct-expert-generative-review-v1', ready: true },
        imageService: repairImageService,
        workingInput: { version: 'general-image-working-input-v1', executionRevision: 'working-input-v1', ready: true },
        repairInput: { version: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, ready: true },
        features: ['repair-input'],
      }),
      propose: vi.fn().mockImplementation(async req => {
        if (req.role === 'planner') {
          repairPlanner = req;
          const step = repairPlannerStep++;
          if (step === 0) {
            return generalImageTestTurn(req, {
              kind: 'experiment',
              program: 'first_pass',
              explanation: 'First local pass.',
            });
          }
          if (step === 1) {
            return generalImageTestTurn(req, {
              kind: 'image-edit',
              prompt: 'Repair corner.',
              sourceAssetId: 'REPAIR',
              maskAssetId: 'mask',
              explanation: 'Repair pass.',
            });
          }
          return generalImageTestTurn(req, { kind: 'finish', outcome: 'partial', summary: 'Done.', unmet: [] });
        }
        // Critic turns
        if (req.workingReview?.outputId === 'out-1') {
          const turn = generalImageTestTurn(req, {
            kind: 'critique',
            verdict: 'revise',
            summary: 'Needs repair.',
            issues: ['Fix corner.'],
          });
          return {
            ...turn,
            workingRepairReview: {
              version: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA,
              purpose: 'reviewed-repair' as const,
              verdict: 'revise' as const,
              taskId: req.taskId,
              intentEpoch: req.intentEpoch,
              outputId: firstProof.outputId,
              reviseReviewId: 'revise-1',
              reviewSequence: 1,
              scopeDigest: firstProof.scopeDigest,
              candidatePixelDigest: firstProof.candidatePixelDigest,
              candidatePngDigest: firstProof.candidatePngDigest,
              effectiveMaskSha256: firstProof.effectiveMaskSha256,
              reviewInputDigest: 'd'.repeat(64),
              routingPolicyId: req.routingPolicyId,
              route: turn.receipt.route === 'expert-critic' ? 'expert-critic' as const : 'critic' as const,
              model: turn.receipt.model,
              summary: 'Needs repair.',
              issues: ['Fix corner.'],
              metRequirementIds: [],
              unmetRequirementIds: [],
            },
          };
        }
        return generalImageTestTurn(req, {
          kind: 'critique',
          verdict: 'accept',
          summary: 'Repaired cleanly.',
          issues: [],
        });
      }),
      experiment: vi.fn(async req => {
        const pixels = editInside(30);
        const candidatePixelDigest = await digestGeneralImagePixelBytes(decodeGeneralImagePixels(pixels)!);
        const scopeDigest = await digestGeneralImageWorkingScope({
          taskId: req.taskId,
          intentEpoch: req.intentEpoch,
          width,
          height,
          sourceSha256,
          protectionMaskSha256,
          serviceContextDigest,
          goal: repairPlanner.goal,
          userDirections: repairPlanner.userDirections,
          requirements: repairPlanner.requirements.map(({ id, text, proof }) => ({ id, text, ...(proof ? { proof } : {}) })),
        });
        firstProof = {
          version: 'general-image-working-input-v1',
          taskId: req.taskId,
          intentEpoch: req.intentEpoch,
          outputId: 'out-1',
          kind: 'python',
          sourceSha256,
          protectionMaskSha256,
          scopeDigest,
          serviceContextDigest,
          width,
          height,
          candidatePixelDigest,
          candidatePngDigest: 'c'.repeat(64),
          effectiveMaskSha256: protectionMaskSha256,
        };
        return {
          kind: 'candidate' as const,
          pixels,
          workingOutput: firstProof,
          report: { summary: 'First pass.', measurements: {} },
        };
      }),
      imageEdit: vi.fn()
        .mockImplementationOnce(async () => ({
          pixels: editInside(55),
          summary: 'Repaired pass.',
          measurements: {},
          chargedMicros: 10,
          costStatus: 'actual' as const,
        })),
      activateRepairInput: vi.fn(async req => ({
        ...req,
        activationId: 'repair-act-1',
        candidatePixelDigest: firstProof.candidatePixelDigest,
        candidatePngDigest: firstProof.candidatePngDigest,
        expiresAt: Date.now() + 60_000,
      })),
      cancel: vi.fn().mockResolvedValue(undefined),
    };
    const repairController = createGeneralImageTaskController(repairWorker, canvas, {
      createTaskId: () => 'task-repair',
      createPreview: async (img, assetId, role) => ({ assetId, role, width: img.width, height: img.height, dataUrl: 'data:image/png;base64,AA==' }),
    });
    await repairController.start({
      goal: 'Edit and repair.',
      assets: [source, mask],
      binding: { documentId: 'doc-1', revision: 1, generation: 1 },
      sourceKey: null,
      canonicalRegionKey: canonicalKey,
      canonicalRegion: canonical,
      areaEdit: true,
      sharePreviews: true,
      maxImageCostMicros: 5_000_000,
      maxModelCostMicros: 5_000_000,
    });
    const repairCands = repairController.getSnapshot().candidates;
    expect(repairCands.length).toBe(2);
    for (const c of repairCands) {
      expect(c.canonicalRegionKey).toBe(canonicalKey);
      expect(c.areaEdit).toBe(true);
    }
    await repairController.keep();
    expect(publishCalls[0]).toMatchObject({ areaEdit: true, canonicalRegionKey: canonicalKey });
    expect(publishCalls[0]).not.toHaveProperty('permissionMask');
    repairController.dispose();
  });

  it('keeps unmasked local Python experiments and multi-step follow-ups via the shared keep-local-program scope function (never minting user-click)', async () => {
    const docW = 32;
    const docH = 24;
    const base = makeRichPhoto(docW, docH);
    const { port } = createTestHost(docW, docH, base);
    const signal = new AbortController().signal;
    const captured = await port.capture(signal, { selection: 'ignore' });
    expect(captured).not.toBeNull();

    const makeShifted = (src: typeof captured extends null ? never : NonNullable<typeof captured>['asset'], delta: number) => {
      const bytes = decodeGeneralImagePixels(src)!.slice();
      for (let i = 0; i < bytes.length; i += 4) bytes[i] = Math.min(255, bytes[i]! + delta);
      return encodeGeneralImagePixels(src.width, src.height, bytes)!;
    };

    const makeLocalWorker = (): GeneralImageWorkerPort => ({
      status: vi.fn().mockResolvedValue({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'w-local-python',
        runtime: 'ready',
        provider: 'openai',
        model: GENERAL_IMAGE_TEST_POLICY.routine.model,
        providerReady: true,
        modelRouting: GENERAL_IMAGE_TEST_POLICY,
        imageService: null,
      }),
      propose: vi.fn().mockImplementation(async req => generalImageTestTurn(
        req,
        req.role === 'critic'
          ? { kind: 'critique', verdict: 'accept', summary: 'Looks good.', issues: [] }
          : { kind: 'experiment', program: 'def edit(images, context): return images["source"]', explanation: 'Color treatment.' },
      )),
      experiment: vi.fn().mockImplementation(async req => {
        const src = (req.assets as readonly GeneralImageAsset[]).find(a => a.role === 'source')!;
        return { kind: 'candidate' as const, pixels: makeShifted(src, 35), report: { summary: 'Treated.', measurements: {} } };
      }),
      imageEdit: vi.fn(),
      cancel: vi.fn().mockResolvedValue(undefined),
    });

    const createScopeSpy = vi.spyOn(editScopeModule, 'createGeneralImageLocalProgramKeepScope');
    const publishCalls: Array<Parameters<GeneralImageCanvasPort['publish']>[0]> = [];
    const spyingPort: GeneralImageCanvasPort = {
      ...port,
      publish: async (input) => {
        publishCalls.push(input);
        return port.publish(input);
      },
    };

    // 1) Direct task controller: unmasked local Python experiment Keeps via createGeneralImageLocalProgramKeepScope.
    const singleController = createGeneralImageTaskController(makeLocalWorker(), spyingPort, {
      createTaskId: () => 'task-local-single',
      createPreview: async (img, assetId, role) => ({ assetId, role, width: img.width, height: img.height, dataUrl: 'data:image/png;base64,AA==' }),
    });
    await singleController.start({
      goal: 'Apply color treatment.',
      assets: [captured!.asset],
      binding: captured!.binding,
      sourceKey: captured!.sourceKey,
      sharePreviews: true,
      maxImageCostMicros: 0,
      maxModelCostMicros: 1_500_000,
    });
    expect(singleController.getSnapshot().phase).toBe('ready');
    const singleKeep = await singleController.keep();
    expect(singleKeep.status).toBe('published');
    expect(createScopeSpy).toHaveBeenCalledTimes(1);
    expect(publishCalls[0]?.wholePhotoScope).toEqual({
      taskId: 'task-local-single',
      turnId: 0,
      grantedBy: 'keep-local-program',
    });
    expect(publishCalls[0]?.localProgramKeep).toMatchObject({
      hasComposition: false,
      isPaidImageCandidate: false,
      isGenerativeDerived: false,
      editScope: undefined,
      hasEffectiveMask: false,
      taskId: 'task-local-single',
      currentTaskId: 'task-local-single',
      intentRevision: 0,
      currentIntentRevision: 0,
    });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    singleController.dispose();

    // 2) Follow-up controller: multi-step local Python chain uses the exact same scope producer function.
    const freshCapture = await port.capture(signal, { selection: 'ignore' });
    expect(freshCapture).not.toBeNull();
    let seq = 0;
    const followupController = createGeneralImageFollowupController(
      () => createGeneralImageTaskController(makeLocalWorker(), spyingPort, {
        createTaskId: () => `task-local-fu-${++seq}`,
        createPreview: async (img, assetId, role) => ({ assetId, role, width: img.width, height: img.height, dataUrl: 'data:image/png;base64,AA==' }),
      }),
      spyingPort,
    );
    await followupController.start({
      goal: 'Refine treatment.',
      assets: [freshCapture!.asset],
      binding: freshCapture!.binding,
      sourceKey: freshCapture!.sourceKey,
      sharePreviews: true,
      maxImageCostMicros: 0,
      maxModelCostMicros: 1_500_000,
    });
    const fu = generalImageFollowups(followupController)!;
    await fu.send('Preserve fine detail');
    const expectedFollowupTaskId = followupController.getSnapshot().taskId;
    expect(expectedFollowupTaskId).toBeTruthy();
    fu.strength(0.5);
    const followupKeep = await followupController.keep('human');
    expect(followupKeep.status).toBe('published');
    expect(createScopeSpy).toHaveBeenCalledTimes(2);
    expect(publishCalls[1]?.wholePhotoScope).toEqual({
      taskId: expectedFollowupTaskId,
      turnId: 0,
      grantedBy: 'keep-local-program',
    });
    expect(publishCalls[1]?.localProgramKeep).toMatchObject({
      hasComposition: false,
      isPaidImageCandidate: false,
      isGenerativeDerived: false,
      editScope: undefined,
      hasEffectiveMask: false,
      taskId: expectedFollowupTaskId,
      currentTaskId: expectedFollowupTaskId,
      intentRevision: 0,
      currentIntentRevision: 0,
    });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(2);
    followupController.dispose();
  });

  it('refuses any image-model, generative-derived, forged, area, or staged-composition candidate presenting keep-local-program at commit', async () => {
    const docW = 32;
    const docH = 24;
    const base = makeRichPhoto(docW, docH);
    const { port, layerBuffers } = createTestHost(docW, docH, base);
    const signal = new AbortController().signal;
    const captured = await port.capture(signal, { selection: 'ignore' });
    expect(captured).not.toBeNull();

    const editedBytes = base.slice();
    for (let i = 0; i < editedBytes.length; i += 4) editedBytes[i] = Math.min(255, editedBytes[i]! + 30);
    const editedPixels = encodeGeneralImagePixels(docW, docH, editedBytes)!;

    const validLocalConditions: GeneralImageLocalProgramKeepConditions = {
      hasComposition: false,
      isPaidImageCandidate: false,
      isGenerativeDerived: false,
      editScope: undefined,
      hasEffectiveMask: false,
      program: 'def edit(images, context): return images["source"]',
      taskId: 'task-local-legit',
      currentTaskId: 'task-local-legit',
      intentRevision: 0,
      currentIntentRevision: 0,
    };
    const genuineLocalScope = editScopeModule.createGeneralImageLocalProgramKeepScope(validLocalConditions)!;
    expect(genuineLocalScope).not.toBeNull();

    // 1) Forged plain literal with grantedBy: 'keep-local-program' and no conditions -> refused.
    const forgedNoConditions = await port.publish({
      binding: captured!.binding,
      pixels: editedPixels,
      name: 'Forged keep-local-program',
      form: 'replacement',
      wholePhotoScope: { taskId: 'task-img-1', turnId: 0, grantedBy: 'keep-local-program' },
      signal,
    });
    expect(forgedNoConditions).toEqual({ status: 'invalid', reason: PIXEL_LOCK_COPY.wholePhotoGrantRequired });

    // 2) Forged plain literal even WITH valid-looking localProgramKeep -> refused (not minted by single producer).
    const forgedWithConditions = await port.publish({
      binding: captured!.binding,
      pixels: editedPixels,
      name: 'Forged keep-local-program with fake conditions',
      form: 'replacement',
      wholePhotoScope: { taskId: 'task-local-legit', turnId: 0, grantedBy: 'keep-local-program' },
      localProgramKeep: validLocalConditions,
      signal,
    });
    expect(forgedWithConditions).toEqual({ status: 'invalid', reason: PIXEL_LOCK_COPY.wholePhotoGrantRequired });

    // 3) Genuine keep-local-program scope re-presented WITHOUT conditions -> refused (never trust flag alone).
    const genuineWithoutConditions = await port.publish({
      binding: captured!.binding,
      pixels: editedPixels,
      name: 'Genuine scope without commit-time conditions',
      form: 'replacement',
      wholePhotoScope: genuineLocalScope,
      signal,
    });
    expect(genuineWithoutConditions).toEqual({ status: 'invalid', reason: PIXEL_LOCK_COPY.wholePhotoGrantRequired });

    // 4) Genuine keep-local-program scope re-presented for an image-model / generative / masked / stale candidate -> refused.
    const imageModelViolations: GeneralImageLocalProgramKeepConditions[] = [
      { ...validLocalConditions, isPaidImageCandidate: true },
      { ...validLocalConditions, isGenerativeDerived: true },
      { ...validLocalConditions, editScope: { kind: 'whole-photo', taskId: 'task-local-legit', turnId: 0, grantedBy: 'user-click' } },
      { ...validLocalConditions, editScope: { kind: 'region' } },
      { ...validLocalConditions, program: null },
      { ...validLocalConditions, hasComposition: true },
      { ...validLocalConditions, hasEffectiveMask: true },
      { ...validLocalConditions, currentTaskId: 'task-other' },
      { ...validLocalConditions, currentIntentRevision: 1 },
    ];
    for (const violatingConditions of imageModelViolations) {
      const refused = await port.publish({
        binding: captured!.binding,
        pixels: editedPixels,
        name: 'Image-model candidate presenting keep-local-program',
        form: 'replacement',
        wholePhotoScope: genuineLocalScope,
        localProgramKeep: violatingConditions,
        signal,
      });
      expect(refused).toEqual({ status: 'invalid', reason: PIXEL_LOCK_COPY.wholePhotoGrantRequired });
    }

    // 5) >= 90% engine canonical region presenting keep-local-program -> refused (requires real 'user-click').
    const fullAlpha = new Uint8Array(docW * docH).fill(255);
    const fullEngineCanonical = await createCanonicalApprovedRegion(fullAlpha, docW, docH);
    const fullEngineKey = await port.registerCanonicalRegion!({
      binding: captured!.binding,
      region: fullEngineCanonical,
      origin: 'engine',
    });
    expect(fullEngineKey).toBeTruthy();
    const refusedEngineArea = await port.publish({
      binding: captured!.binding,
      pixels: editedPixels,
      name: '90% engine area presenting keep-local-program',
      form: 'replacement',
      areaEdit: true,
      canonicalRegionKey: fullEngineKey,
      wholePhotoScope: genuineLocalScope,
      localProgramKeep: validLocalConditions,
      signal,
    });
    expect(refusedEngineArea).toEqual({ status: 'invalid', reason: PIXEL_LOCK_COPY.wholePhotoGrantRequired });

    // 6) Staged composition (layer-transform) presenting keep-local-program -> refused.
    const sourceSha256 = await digestGeneralImagePixelBytes(base);
    const maskSha256 = await digestGeneralImagePixelBytes(fullAlpha);
    const stagedRefused = await port.stageComposition!({
      binding: captured!.binding,
      source: captured!.asset,
      plan: { kind: 'layer-transform', regionId: 'r-xform', x: 1, y: 1, scale: 1, rotation: 0, name: 'Transform' },
      regions: [{
        id: 'r-xform',
        taskId: 'task-local-legit',
        intentEpoch: 0,
        sourceAssetId: captured!.asset.id,
        sourceSha256,
        maskSha256,
        width: docW,
        height: docH,
        provenance: 'model',
        modelId: 'sam31',
        checkpointSha256: 'a'.repeat(64),
        version: 1,
        bounds: { x: 0, y: 0, width: docW, height: docH },
        coverage: 1,
        score: 0.95,
        scoreKind: 'predicted-iou',
        parentIds: [],
        overlayPreviewId: null,
        alpha8Base64: Buffer.from(fullAlpha).toString('base64'),
      }],
      protectionMask: null,
      wholePhotoScope: genuineLocalScope as unknown as GeneralImageWholePhotoFlag,
      signal,
    });
    expect(stagedRefused).toBeNull();

    // Nothing was written to the document or History across every refusal above.
    expect(layerBuffers.size).toBe(0);
    expect(useEditorStore.getState().document?.layers).toHaveLength(1);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });
});
