import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { directPicturePressed } from '@/automationRuntime/generalImage/directPicturePress';
import { createGeneralImageFollowupController, generalImageFollowups } from '@/automationRuntime/generalImage/generalImageFollowupController';
// Loaded with the file, not by the first task: its modules would otherwise load inside a test's time limit.
import '@/automationRuntime/generalImage/generalImageProgramTask';
import { createGeneralImageTaskController as createTaskControllerUnderTest } from '@/automationRuntime/generalImage/generalImageTaskController';
import { withSimulatedWholePhotoHoldYes } from '@/test/generalImageWholePhotoHoldTestHelper';
import { createTestHost, keepsScaledEditInsideNativeRegion, makeRichPhoto } from '@/test/canonicalRegionKeepCase';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { digestGeneralImagePixelBytes } from '@/lib/automation/generalImage/pixelDigest';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import {
  createCanonicalApprovedRegion,
} from '@/lib/automation/generalImage/pixelLock';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import * as editScopeModule from '@/lib/automation/generalImage/editScope';
import type { GeneralImageLocalProgramKeepConditions, GeneralImageWholePhotoFlag } from '@/lib/automation/generalImage/editScope';
import {
  GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCanvasPort, type GeneralImageCapture, type GeneralImagePixels, type GeneralImageTaskInput, type GeneralImageWorkerPort,
} from '@/lib/automation/generalImage/types';
import { encodePixelsToBlob } from '@/lib/export/exportFormats';
import { exportAiMark } from '@/lib/layer/aiMark';
import { useEditorStore } from '@/state/editorStore';
/** Marked-area fixtures that plan a whole-photo call answer the whole-photo hold re-ask (ADR draft-paidturns3). */
const createGeneralImageTaskController: typeof createTaskControllerUnderTest = (...args) => withSimulatedWholePhotoHoldYes(createTaskControllerUnderTest(...args));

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

// Read while the file loads, where no limit runs: on a busy machine the disk can take 20 s for all of src/.
const PRODUCTION_SOURCES = collectTsFiles(SRC_ROOT).map(file => ({ file, text: readFileSync(file, 'utf8') }));

/** One picture for one press of Send, of which the engine laid in `laidIn` at `left`, `top`; it is ready for Keep. */
async function onePicture(port: GeneralImageCanvasPort, capture: GeneralImageCapture, words: string, laidIn: GeneralImagePixels, left = 0, top = 0) {
  const controller = createGeneralImageTaskController({
    status: vi.fn().mockResolvedValue({
      version: GENERAL_IMAGE_PROTOCOL, workerId: 'one-picture', runtime: 'ready', provider: 'openai', model: 'fixture', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, directPicture: true,
      imageService: { provider: 'gemini', model: 'gemini-nano-banana-3', maxCostMicrosPerCall: 1_500_000 },
    }),
    propose: vi.fn(), experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn().mockResolvedValue(undefined),
    agreeToDirectPicture: async yes => ({ version: yes.version, taskId: yes.taskId, expiresAt: Date.now() + 60_000 }),
    directPicture: async request => ({ pixels: laidIn, summary: 'New.', measurements: { laidInLeft: left, laidInTop: top }, chargedMicros: 54_497, costStatus: 'actual' as const, reservedMicros: request.maxCostMicros }),
  }, port, { createPreview: async (image, assetId, role) => ({ assetId, role, width: image.width, height: image.height, dataUrl: 'data:image/png;base64,AA==' }) });
  await controller.start({
    goal: words, assets: [capture.asset], binding: capture.binding, sourceKey: capture.sourceKey, sharePreviews: false, maxImageCostMicros: 2_000_000, maxModelCostMicros: 1_500_000,
    directPicture: { pressed: directPicturePressed('send'), share: 'whole-photo', part: null, words, mark: null, markPoints: false },
  });
  return controller;
}
const FOR_ONE_PICTURE = { selection: 'ignore', areaMask: null, areaEdit: false, providerTarget: { provider: 'gemini', onePicture: true } } as const;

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
    for (const { file, text } of PRODUCTION_SOURCES) {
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

  it('lays in all of one picture as it was shown, also after an edit that was kept with a region of its own', async () => {
    const width = 64, height = 48;
    const { port, readRect } = createTestHost(width, height, makeRichPhoto(width, height));
    const signal = new AbortController().signal;
    const first = (await port.capture(signal, { selection: 'ignore' }))!;
    const corner = new Uint8Array(width * height);
    for (let y = 0; y < 16; y += 1) corner.fill(255, y * width, y * width + 16);
    const canonicalRegionKey = await port.registerCanonicalRegion!({ binding: first.binding, region: await createCanonicalApprovedRegion(corner, width, height) });
    const edited = decodeGeneralImagePixels(first.asset)!.slice();
    edited[0] = 250;
    expect((await port.publish({ binding: first.binding, pixels: encodeGeneralImagePixels(width, height, edited)!, name: 'Corner', form: 'replacement', areaEdit: true, canonicalRegionKey, signal })).status).toBe('published');
    // The planner's next request goes on inside that region.
    expect((await port.capture(signal, { selection: 'ignore', areaEdit: false }))!.canonicalRegionKey).toBeTruthy();

    const capture = (await port.capture(signal, FOR_ONE_PICTURE))!;
    expect([capture.selectionMask, capture.canonicalRegionKey]).toEqual([undefined, undefined]);
    const picture = encodeGeneralImagePixels(width, height, new Uint8Array(width * height * 4).map((_, i) => (i % 4 === 3 ? 255 : 200 - (i * 5) % 90)))!;
    const controller = await onePicture(port, capture, 'place the mug in a kitchen scene', picture);
    const shown = decodeGeneralImagePixels(controller.getSnapshot().candidates[0]!.pixels)!;
    expect(shown).toEqual(decodeGeneralImagePixels(picture));
    expect((await controller.keep('human')).status).toBe('published');
    expect(readRect(useEditorStore.getState().document!, { x: 0, y: 0, w: width, h: height })).toEqual(shown);
    controller.dispose();
  });

  it('says in the saved file that a part was made with AI, once one picture is kept', async () => {
    const width = 64, height = 48;
    const { port, readRect } = createTestHost(width, height, makeRichPhoto(width, height));
    const capture = (await port.capture(new AbortController().signal, FOR_ONE_PICTURE))!;
    const controller = await onePicture(port, capture, 'put a cup on the table', encodeGeneralImagePixels(16, 12, new Uint8Array(16 * 12 * 4).fill(255))!, 20, 10);
    const savedFileSays = async () => {
      const document = useEditorStore.getState().document!;
      const file = await encodePixelsToBlob({ width, height, data: readRect(document, { x: 0, y: 0, w: width, h: height }) }, { format: 'png', quality: 1, aiMade: exportAiMark(document) });
      return /digitalsourcetype\/(\w+)/u.exec(new TextDecoder('latin1').decode(await file.arrayBuffer()))?.[1];
    };
    expect(await savedFileSays()).toBeUndefined();
    expect((await controller.keep('human')).status).toBe('published');
    expect(await savedFileSays()).toBe('compositeWithTrainedAlgorithmicMedia');
    controller.dispose();
  });

  it('keeps generative LayerProgram patches and follow-ups inside the original native region on a downscaled photo', async () => {
    await keepsScaledEditInsideNativeRegion(2800, 2100);
  });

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
      propose: vi.fn(async req => {
        if (req.layerProgram?.mode === 'review') {
          return generalImageTestTurn(req, {
            kind: 'layer-program-review',
            findings: [],
            summary: 'Good.',
          });
        }
        return generalImageTestTurn(req, {
          kind: 'layer-program-plan',
          intent: [{ id: 'int-1', say: 'Edit inside.', layerId: 'l-1' }],
          queries: [],
          pre: [{
            id: 'l-1',
            kind: 'patch',
            where: { part: 'whole-photo' },
            source: { generative: { prompt: 'Edit inside.', refs: [] } },
            detail: 'none',
          }],
          reframe: null,
          post: [],
          summary: 'Edit.',
        });
      }),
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
      goal: 'Use the image model to edit the area.',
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

    // 2) Repair candidate derived from an earlier area LayerProgram inherits canonicalRegionKey
    publishCalls.length = 0;
    let reviewCount = 0;
    const repairImageService = { provider: 'gemini', model: 'gemini-nano-banana-2.1', executionRevision: 'fixed', maxCostMicrosPerCall: 100_000 };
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
      }),
      propose: vi.fn().mockImplementation(async req => {
        if (req.layerProgram?.mode === 'review') {
          reviewCount += 1;
          if (reviewCount === 1) {
            return generalImageTestTurn(req, {
              kind: 'layer-program-review',
              findings: [{
                layerId: 'l-1',
                primitive: 'edit-effect',
                about: 'what',
                result: 'fail',
                box: null,
                preExisting: false,
                matchesControl: false,
                note: 'Fix corner.',
              }],
              summary: 'Needs repair.',
            });
          }
          return generalImageTestTurn(req, {
            kind: 'layer-program-review',
            findings: [],
            summary: 'Repaired cleanly.',
          });
        }
        if (req.layerProgram?.mode === 'repair') {
          return generalImageTestTurn(req, {
            kind: 'layer-program-repair',
            targetLayerId: 'l-1',
            queries: [],
            replacementLayers: [{
              id: 'l-1',
              kind: 'patch',
              where: { part: 'whole-photo' },
              source: { generative: { prompt: 'Repair corner.', refs: [] } },
              detail: 'none',
            }],
            reframe: null,
            summary: 'Repair pass.',
          });
        }
        return generalImageTestTurn(req, {
          kind: 'layer-program-plan',
          intent: [{ id: 'int-1', say: 'Edit inside area.', layerId: 'l-1' }],
          queries: [],
          pre: [{
            id: 'l-1',
            kind: 'patch',
            where: { part: 'whole-photo' },
            source: { fill: [180, 60, 40] },
            detail: 'none',
          }],
          reframe: null,
          post: [],
          summary: 'First local pass.',
        });
      }),
      experiment: vi.fn(),
      imageEdit: vi.fn()
        .mockImplementationOnce(async () => ({
          pixels: editInside(55),
          summary: 'Repaired pass.',
          measurements: {},
          chargedMicros: 10,
          costStatus: 'actual' as const,
        })),
      cancel: vi.fn().mockResolvedValue(undefined),
    };
    const repairController = createGeneralImageTaskController(repairWorker, canvas, {
      createTaskId: () => 'task-repair',
      createPreview: async (img, assetId, role) => ({ assetId, role, width: img.width, height: img.height, dataUrl: 'data:image/png;base64,AA==' }),
      layerProgramHooks: {
        review: async () => {
          reviewCount += 1;
          if (reviewCount === 1) {
            return {
              state: 'look',
              doubts: [{
                layerId: 'l-1',
                primitive: 'intent',
                about: 'intent',
                box: null,
                from: 'review',
                gating: true,
                note: 'Fix corner.',
              }],
            };
          }
          return { state: 'clean', doubts: [] };
        },
      },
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
    expect(repairCands.length).toBeGreaterThanOrEqual(1);
    for (const c of repairCands) {
      expect(c.canonicalRegionKey).toBe(canonicalKey);
      expect(c.areaEdit).toBe(true);
    }
    await repairController.keep();
    expect(publishCalls[0]).toMatchObject({ areaEdit: true, canonicalRegionKey: canonicalKey });
    expect(publishCalls[0]).not.toHaveProperty('permissionMask');
    repairController.dispose();
  });

  it('keeps unmasked local LayerPrograms and multi-step follow-ups via the shared keep-local-program scope function (never minting user-click)', async () => {
    const docW = 32;
    const docH = 24;
    const base = makeRichPhoto(docW, docH);
    const { port } = createTestHost(docW, docH, base);
    const signal = new AbortController().signal;
    const captured = await port.capture(signal, { selection: 'ignore' });
    expect(captured).not.toBeNull();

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
      propose: vi.fn<GeneralImageWorkerPort['propose']>(async req => {
        if (req.layerProgram?.mode === 'review') {
          return generalImageTestTurn(req, { kind: 'layer-program-review', findings: [], summary: 'Looks good.' });
        }
        if (req.layerProgram?.mode === 'diff') {
          return generalImageTestTurn(req, {
            kind: 'layer-program-diff', intent: [], queries: [], removeLayerIds: [],
            keepReframe: true, reframe: null, upsertPost: [],
            upsertPre: [{ id: 'l-1', kind: 'adjust', where: { part: 'whole-photo' },
              node: { type: 'exposure', params: { exposure: 0.8 }, opacity: 1 } }],
            summary: 'Refine the treatment.',
          });
        }
        return generalImageTestTurn(req, {
          kind: 'layer-program-plan',
          intent: [{ id: 'int-1', say: 'Apply color treatment.', layerId: 'l-1' }],
          queries: [],
          pre: [{
            id: 'l-1',
            kind: 'adjust',
            where: { part: 'whole-photo' },
            node: { type: 'exposure', params: { exposure: 0.6 }, opacity: 1 },
          }],
          reframe: null,
          post: [],
          summary: 'Color treatment.',
        });
      }),
      experiment: vi.fn(),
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
    expect(followupController.getSnapshot().intentRevision).toBe(1);
    expect(fu.snapshot().count).toBe(2);
    const strengthDraft = fu.strength(0.5);
    expect(await followupController.keep('human')).toEqual({ status: 'invalid' });
    expect(publishCalls).toHaveLength(1);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    await strengthDraft;
    expect(fu.snapshot().strength).toBe(0.5);
    const followupKeep = await followupController.keep('human');
    expect(followupKeep.status).toBe('published');
    expect(createScopeSpy).toHaveBeenCalledTimes(2);
    expect(publishCalls[1]?.frameKeep?.operationRaster?.adjustments).toEqual([
      expect.objectContaining({ node: expect.objectContaining({ type: 'exposure', params: expect.objectContaining({ exposure: 0.4 }) }) }),
    ]);
    expect(publishCalls[1]?.wholePhotoScope).toEqual({
      taskId: expectedFollowupTaskId,
      turnId: 1,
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
      intentRevision: 1,
      currentIntentRevision: 1,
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
