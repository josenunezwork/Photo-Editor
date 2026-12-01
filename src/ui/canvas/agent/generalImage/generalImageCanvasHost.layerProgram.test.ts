import { beforeEach, describe, expect, it, vi } from 'vitest';
import { measureOutsideMatteMaxDelta } from '@/lib/automation/generalImage/detailTransfer';
import { issueLayerProgramFrameKeep } from '@/lib/automation/generalImage/layerProgramKeep';
import { createLayerRenderCache, executeLayerProgram } from '@/lib/automation/generalImage/layerProgramRunner';
import { steerProgramParam } from '@/lib/automation/generalImage/layerProgramSteering';
import type { LayerProgram, PartAtlas, ResolveMatteFn, RunSourceFn } from '@/lib/automation/generalImage/layerProgramTypes';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageUpscaler } from '@/lib/automation/generalImage/upscaleRaster';
import { createLargeDocumentHost, makeLargeRgba } from '@/test/generalImageNativeCanvasFixture';
import { useEditorStore } from '@/state/editorStore';

describe('LayerProgram to CanvasHost Keep at 12 MP and 16 MP', () => {
  beforeEach(() => {
    useEditorStore.getState().setDocument(null);
    useEditorStore.setState({ resourceBridge: null });
  });

  it('publishes a selective crop from native pixels as one undoable History command', async () => {
    const nativeSize = { width: 4000, height: 3000 };
    const native = makeLargeRgba(nativeSize.width, nativeSize.height);
    const { port, originalDoc, installedRasters } = createLargeDocumentHost(nativeSize.width, nativeSize.height, native);
    const signal = new AbortController().signal;
    const capture = (await port.capture(signal))!;
    const { width, height } = capture.asset;
    const atlas: PartAtlas = {
      workingSize: { width, height }, nativeSize,
      getMask: () => null, isReliable: () => false, listPicks: () => [], listParts: () => [],
    };
    const program: LayerProgram = {
      programId: 'crop-proof', sourceSha256: 'b'.repeat(64), steerEpoch: 0,
      intent: [], queries: [], pre: [], post: [], attempts: [],
      reframe: { kind: 'crop', width: 4, height: 5, native: true, margin: 0, padding: 'refuse',
        box: { left: 2000, top: 500, right: 8000, bottom: 9500 } },
    };
    const execution = await executeLayerProgram({
      program, atlas, cache: createLayerRenderCache(), target: 'preview',
      workingSource: { width, height, data: decodeGeneralImagePixels(capture.asset)! },
      resolveMatte: () => { throw new Error('A selective crop uses a box.'); },
      runSource: () => { throw new Error('A selective crop needs no pixel service.'); },
    });
    expect(execution.raster.width).toBeLessThan(2400);
    expect(useEditorStore.getState().document).toBe(originalDoc);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    const { pixels, frameKeep } = issueLayerProgramFrameKeep({
      binding: capture.binding, sourcePixels: capture.asset, execution, nativeSize,
    })!;
    const publish = (receipt: typeof frameKeep) => port.publish({
      binding: capture.binding, pixels, frameKeep: receipt, signal, name: 'Selective crop', form: 'replacement',
    });
    expect(await publish({ ...frameKeep })).toMatchObject({ status: 'invalid' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(await publish(frameKeep)).toMatchObject({ status: 'published' });
    const state = useEditorStore.getState();
    expect(state.history.undoStack).toHaveLength(1);
    expect(state.document).toMatchObject({ width: 2400, height: 3000 });
    const installed = installedRasters.get(state.document!.layers.at(-1)!.id)!;
    const expected = new Uint8Array(2400 * 3000 * 4);
    for (let y = 0; y < 3000; y++) {
      const start = (y * 4000 + 800) * 4;
      expected.set(native.subarray(start, start + 2400 * 4), y * 2400 * 4);
    }
    expect(Buffer.compare(installed.data, expected)).toBe(0);
    state.undo();
    expect(useEditorStore.getState().document).toEqual(originalDoc);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  }, 30_000);

  it('publishes a scaled implicit square frame at the native long edge with one exact Undo', async () => {
    const size = { width: 2201, height: 2001 };
    const native = makeLargeRgba(size.width, size.height);
    const { port, originalDoc, installedRasters } = createLargeDocumentHost(size.width, size.height, native);
    const signal = new AbortController().signal;
    const capture = (await port.capture(signal))!;
    expect(capture.scaledPhoto?.downscaled).toBe(true);
    const workingSource = { width: capture.asset.width, height: capture.asset.height, data: decodeGeneralImagePixels(capture.asset)! };
    const atlas: PartAtlas = {
      workingSize: workingSource, nativeSize: size, getMask: () => null, isReliable: () => false,
      listPicks: () => [], listParts: () => [],
    };
    const program: LayerProgram = {
      programId: 'square-keep', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
      queries: [], intent: [], attempts: [], pre: [], post: [],
      reframe: { kind: 'frame', width: 0, height: 0, square: true, margin: 0, marginPixels: null, padding: 'auto' },
    };
    const execution = await executeLayerProgram({
      program, atlas, cache: createLayerRenderCache(), target: 'preview', workingSource,
      resolveMatte: vi.fn(), runSource: vi.fn(), signal,
    });
    const issued = issueLayerProgramFrameKeep({ binding: capture.binding, sourcePixels: capture.asset, execution, nativeSize: size })!;
    const publish = (frameKeep: typeof issued.frameKeep) => port.publish({
      binding: capture.binding, pixels: issued.pixels, frameKeep, name: 'Square photo', form: 'replacement', signal,
    });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    await expect(publish({ ...issued.frameKeep })).resolves.toEqual({ status: 'invalid' });
    expect(installedRasters.size).toBe(0);
    const kept = await publish(issued.frameKeep);
    expect(kept.status).toBe('published');
    expect(useEditorStore.getState().document).toMatchObject({ width: size.width, height: size.width });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toEqual(originalDoc);
    expect(installedRasters.size).toBe(0);
  }, 30_000);

  it('discards native upscale inference when the document changes after Keep starts', async () => {
    const size = { width: 16, height: 12 };
    const native = makeLargeRgba(size.width, size.height);
    const { port, originalDoc, installedRasters } = createLargeDocumentHost(size.width, size.height, native);
    const signal = new AbortController().signal;
    const capture = (await port.capture(signal))!;
    const previewData = native.slice();
    previewData[0] = previewData[0]! + 1;
    const atlas: PartAtlas = {
      workingSize: size, nativeSize: size, getMask: () => null, isReliable: () => false,
      listPicks: () => [], listParts: () => [],
    };
    const program: LayerProgram = {
      programId: 'upscale-keep', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
      queries: [], intent: [], attempts: [], pre: [], post: [],
      reframe: { kind: 'upscale', width: 0, height: 0, scale: 2 },
    };
    const modelPixels = encodeGeneralImagePixels(size.width * 2, size.height * 2, makeLargeRgba(size.width * 2, size.height * 2))!;
    let finishInference!: (pixels: typeof modelPixels) => void;
    let startedInference!: () => void;
    const inferenceStarted = new Promise<void>(resolve => { startedInference = resolve; });
    const pendingInference = new Promise<typeof modelPixels>(resolve => { finishInference = resolve; });
    const upscaleReframe = vi.fn<GeneralImageUpscaler>()
      .mockResolvedValueOnce(modelPixels)
      .mockImplementationOnce(() => { startedInference(); return pendingInference; });
    const execution = await executeLayerProgram({
      program, atlas, cache: createLayerRenderCache(), target: 'preview', workingSource: { ...size, data: previewData },
      resolveMatte: vi.fn(), runSource: vi.fn(), signal, upscaleReframe,
    });
    const issued = issueLayerProgramFrameKeep({ binding: capture.binding, sourcePixels: capture.asset, execution, nativeSize: size })!;
    const pendingKeep = port.publish({
      binding: capture.binding, pixels: issued.pixels, frameKeep: issued.frameKeep, name: 'Upscaled photo', form: 'replacement', signal,
    });
    await Promise.race([inferenceStarted, pendingKeep.then(result => { throw new Error(`Keep finished before inference: ${result.status}`); })]);
    const otherDocument = { ...originalDoc, id: 'other-document' };
    useEditorStore.getState().setDocument(otherDocument);
    finishInference(modelPixels);
    await expect(pendingKeep).resolves.toEqual({ status: 'stale' });
    expect(upscaleReframe).toHaveBeenCalledTimes(2);
    expect(installedRasters.size).toBe(0);
    expect(useEditorStore.getState().document?.id).toBe(otherDocument.id);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it.each([
    { label: '12 MP (4000x3000)', docW: 4000, docH: 3000 },
    { label: '16 MP (4608x3456)', docW: 4608, docH: 3456 },
  ])('keeps a combined patch + live masked adjustment LayerProgram at $label with 0 History before Keep, 1 at Keep, and exact Undo', async ({ docW, docH }) => {
    const nativeRgba = makeLargeRgba(docW, docH);
    const { port, compositor, originalDoc, installedRasters, uploadedMasks, disposedLayers } = createLargeDocumentHost(docW, docH, nativeRgba);
    const signal = new AbortController().signal;

    // 1. Capture downscaled working copy for preview (must write 0 History).
    const capture = (await port.capture(signal))!;
    expect(capture).not.toBeNull();
    expect(capture.scaledPhoto?.downscaled).toBe(true);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

    const workW = capture.asset.width;
    const workH = capture.asset.height;
    const workingData = decodeGeneralImagePixels(capture.asset)!;
    const workingSource = { width: workW, height: workH, data: workingData };

    // Define a compact patch ROI and a separate adjustment ROI on the working grid.
    const patchRoi = {
      x: Math.floor(workW * 0.72),
      y: Math.floor(workH * 0.72),
      width: Math.max(32, Math.floor(workW * 0.12)),
      height: Math.max(32, Math.floor(workH * 0.12)),
    };
    const adjRoi = {
      x: Math.floor(workW * 0.2),
      y: Math.floor(workH * 0.2),
      width: Math.max(48, Math.floor(workW * 0.25)),
      height: Math.max(48, Math.floor(workH * 0.25)),
    };

    const atlas: PartAtlas = {
      workingSize: { width: workW, height: workH },
      nativeSize: { width: docW, height: docH },
      getMask: () => null,
      isReliable: () => true,
      listPicks: () => [1, 2],
      listParts: () => ['badge', 'subject'],
    };

    const resolveMatte: ResolveMatteFn = (where) => {
      const box = 'part' in where && where.part === 'badge' ? patchRoi : adjRoi;
      const alpha = new Uint8Array(box.width * box.height).fill(255);
      return { roi: box, alpha, band: new Uint8Array(box.width * box.height), reliable: true };
    };

    const runSource: RunSourceFn = (_src, crop) => {
      const out = new Uint8Array(crop.data.length);
      for (let i = 0; i < out.length; i += 4) {
        out[i] = 235;
        out[i + 1] = 232;
        out[i + 2] = 228;
        out[i + 3] = 255;
      }
      return { ...crop, data: out };
    };

    const program: LayerProgram = {
      programId: `lp-${docW}x${docH}`,
      sourceSha256: 'b'.repeat(64),
      steerEpoch: 0,
      intent: [
        { id: 'i1', say: 'Clean corner mark', layerId: 'patch-badge' },
        { id: 'i2', say: 'Lift subject exposure', layerId: 'adjust-subject' },
      ],
      queries: [],
      pre: [
        {
          id: 'patch-badge',
          kind: 'patch',
          where: { part: 'badge' },
          source: { fill: [235, 232, 228] },
          detail: 'preserve-hf',
        },
        {
          id: 'adjust-subject',
          kind: 'adjust',
          where: { part: 'subject' },
          node: { type: 'exposure', params: { blackLevel: 0, exposure: 0.45 }, opacity: 0.9 },
        },
      ],
      reframe: null,
      post: [],
      attempts: [],
    };

    // 2. Render preview and steer slider before Keep -> still 0 History entries!
    const cache = createLayerRenderCache();
    await executeLayerProgram({ program, atlas, cache, target: 'preview', workingSource, resolveMatte, runSource });
    const steered = steerProgramParam(program, {
      kind: 'adjust-param',
      layerId: 'adjust-subject',
      paramName: 'exposure',
      value: 0.75,
    })!;
    const steeredExecution = await executeLayerProgram({
      program: steered,
      atlas,
      cache,
      target: 'preview',
      workingSource,
      resolveMatte,
      runSource,
    });
    expect(steeredExecution.cacheHits).toBe(1);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

    // 3. Issue Keep receipt and publish -> exactly 1 History entry, native raster + live masked adjustment layer!
    const issued = issueLayerProgramFrameKeep({
      binding: capture.binding,
      sourcePixels: capture.asset,
      execution: steeredExecution,
      nativeSize: { width: docW, height: docH },
    })!;
    expect(issued).not.toBeNull();
    expect(issued.operationRaster.steps).toHaveLength(1);
    expect(issued.operationRaster.adjustments).toHaveLength(1);

    // Forged receipt copy is rejected with 0 History entries.
    const forged = await port.publish({
      binding: capture.binding,
      pixels: issued.pixels,
      name: 'Forged keep',
      form: 'replacement',
      frameKeep: { ...issued.frameKeep },
      signal,
    });
    expect(forged).toMatchObject({ status: 'invalid' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

    const stripReadsBefore = compositor.readCompositeRegionPixelsSrgbAsync.mock.calls.length;
    const kept = await port.publish({
      binding: capture.binding,
      pixels: issued.pixels,
      name: 'Clean mark & brighten subject',
      form: 'replacement',
      frameKeep: issued.frameKeep,
      signal,
    });
    expect(kept.status).toBe('published');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    // Keep reads the native composite in 8 MiB strips: each strip waits on its own GPU fence.
    const stripRows = Math.floor((8 * 1024 * 1024) / (docW * 4));
    expect(compositor.readCompositeRegionPixelsSrgbAsync.mock.calls.length - stripReadsBefore).toBe(Math.ceil(docH / stripRows));

    const publishedDoc = useEditorStore.getState().document!;
    expect(publishedDoc.width).toBe(docW);
    expect(publishedDoc.height).toBe(docH);
    expect(publishedDoc.layers).toHaveLength(3);
    expect(publishedDoc.layers[0]).toMatchObject({ id: 'base', visible: false });
    expect(publishedDoc.layers[1]).toMatchObject({ type: 'raster', visible: true, sourceSize: { w: docW, h: docH } });
    expect(publishedDoc.layers[2]).toMatchObject({
      type: 'adjustment',
      hasMask: true,
      effects: [{ type: 'exposure', params: { exposure: 0.75 }, opacity: 0.9 }],
    });

    // Verify native raster preserved every byte outside the projected badge ROI!
    const nativeRaster = installedRasters.get(publishedDoc.layers[1]!.id)!;
    expect(nativeRaster.width).toBe(docW);
    expect(nativeRaster.height).toBe(docH);
    const nativeBadgeRoi = {
      x: Math.floor((patchRoi.x * docW) / workW),
      y: Math.floor((patchRoi.y * docH) / workH),
      width: Math.ceil(((patchRoi.x + patchRoi.width) * docW) / workW) - Math.floor((patchRoi.x * docW) / workW),
      height: Math.ceil(((patchRoi.y + patchRoi.height) * docH) / workH) - Math.floor((patchRoi.y * docH) / workH),
    };
    expect(measureOutsideMatteMaxDelta(
      { width: docW, height: docH, data: nativeRgba },
      { width: docW, height: docH, data: nativeRaster.data },
      nativeBadgeRoi,
      null,
    )).toBe(0);

    // Live adjustment layer has a native-resolution uploaded GPU mask.
    const adjMask = uploadedMasks.get(publishedDoc.layers[2]!.id)!;
    expect(adjMask).toBeDefined();
    expect(adjMask.length).toBe(docW * docH);

    // 4. Exact single Undo restores original document, visibility, and disposes both added layers.
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toEqual(originalDoc);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(disposedLayers).toEqual([publishedDoc.layers[2]!.id, publishedDoc.layers[1]!.id]);

    // 5. Redo restores both raster and masked adjustment layer identically.
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document?.layers).toHaveLength(3);
    expect(installedRasters.has(publishedDoc.layers[1]!.id)).toBe(true);
    expect(uploadedMasks.has(publishedDoc.layers[2]!.id)).toBe(true);
  }, 30_000);

  it.each([false, true])('adjustments-only Keep with an empty native mask=%s', async emptyAtNative => {
    const docW = 320;
    const docH = 240;
    const nativeRgba = makeLargeRgba(docW, docH);
    const { port, originalDoc, installedRasters, uploadedMasks } = createLargeDocumentHost(docW, docH, nativeRgba);
    const signal = new AbortController().signal;
    const capture = (await port.capture(signal))!;
    const workingSource = { width: docW, height: docH, data: decodeGeneralImagePixels(capture.asset)! };

    const atlas: PartAtlas = {
      workingSize: { width: docW, height: docH },
      nativeSize: { width: docW, height: docH },
      getMask: () => null,
      isReliable: () => true,
      listPicks: () => [1],
      listParts: () => ['subject'],
    };
    const resolveMatte: ResolveMatteFn = () => ({
      roi: { x: 40, y: 40, width: 120, height: 100 },
      alpha: new Uint8Array(120 * 100).fill(255),
      band: new Uint8Array(120 * 100),
      reliable: true,
    });
    const program: LayerProgram = {
      programId: 'lp-adjust-only',
      sourceSha256: 'c'.repeat(64),
      steerEpoch: 0,
      intent: [{ id: 'i1', say: 'Warm subject', layerId: 'warm-subject' }],
      queries: [],
      pre: [{
        id: 'warm-subject',
        kind: 'adjust',
        where: { part: 'subject' },
        node: { type: 'color-temperature', params: { temperature: 0.35, tint: 0.05 }, opacity: 1 },
      }],
      reframe: null,
      post: [],
      attempts: [],
    };
    const exec = await executeLayerProgram({
      program,
      atlas,
      cache: createLayerRenderCache(),
      target: 'preview',
      workingSource,
      resolveMatte,
      runSource: (_s, crop) => crop,
    });
    const issued = issueLayerProgramFrameKeep({
      binding: capture.binding,
      sourcePixels: capture.asset,
      execution: emptyAtNative ? {
        ...exec,
        retainedAdjustments: exec.retainedAdjustments.map(adjustment => ({
          ...adjustment, nativeWriteLimit: roi => new Uint8Array(roi.width * roi.height),
        })),
      } : exec,
      nativeSize: { width: docW, height: docH },
    })!;
    const kept = await port.publish({
      binding: capture.binding,
      pixels: issued.pixels,
      name: 'Warm subject',
      form: 'replacement',
      frameKeep: issued.frameKeep,
      signal,
    });
    if (emptyAtNative) {
      expect(kept.status).toBe('invalid');
      expect(useEditorStore.getState().document).toBe(originalDoc);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
      expect(installedRasters.size + uploadedMasks.size).toBe(0);
      return;
    }
    expect(kept.status).toBe('published');
    expect(installedRasters.size).toBe(0);
    expect(uploadedMasks.size).toBe(1);
    const doc = useEditorStore.getState().document!;
    expect(doc.layers).toHaveLength(2);
    expect(doc.layers[0]).toMatchObject({ id: 'base', visible: true });
    expect(doc.layers[1]).toMatchObject({
      type: 'adjustment',
      hasMask: true,
      effects: [{ type: 'color-temperature', params: { temperature: 0.35, tint: 0.05 } }],
    });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toEqual(originalDoc);
  });

  it('allows maskedTone alongside raster steps and fails closed on invalid adjustment ops or empty masks', async () => {
    const docW = 64;
    const docH = 48;
    const nativeRgba = makeLargeRgba(docW, docH);
    const { port, originalDoc, installedRasters, uploadedMasks } = createLargeDocumentHost(docW, docH, nativeRgba);
    const signal = new AbortController().signal;
    const capture = (await port.capture(signal))!;
    const workingSource = { width: docW, height: docH, data: decodeGeneralImagePixels(capture.asset)! };
    const atlas: PartAtlas = {
      workingSize: { width: docW, height: docH },
      nativeSize: { width: docW, height: docH },
      getMask: () => null,
      isReliable: () => true,
      listPicks: () => [1],
      listParts: () => ['patch'],
    };
    const resolveMatte: ResolveMatteFn = () => ({
      roi: { x: 8, y: 8, width: 16, height: 16 },
      alpha: new Uint8Array(16 * 16).fill(255),
      band: new Uint8Array(16 * 16),
      reliable: true,
    });
    const program: LayerProgram = {
      programId: 'lp-combined-masked-tone',
      sourceSha256: 'd'.repeat(64),
      steerEpoch: 0,
      intent: [{ id: 'i1', say: 'Patch mark', layerId: 'patch-1' }],
      queries: [],
      pre: [{
        id: 'patch-1',
        kind: 'patch',
        where: { part: 'patch' },
        source: { fill: [210, 210, 210] },
        detail: 'none',
      }],
      reframe: null,
      post: [],
      attempts: [],
    };
    const exec = await executeLayerProgram({
      program,
      atlas,
      cache: createLayerRenderCache(),
      target: 'preview',
      workingSource,
      resolveMatte,
      runSource: (_s, crop) => ({ ...crop, data: new Uint8Array(crop.data.length).fill(210) }),
    });
    const issued = issueLayerProgramFrameKeep({
      binding: capture.binding,
      sourcePixels: capture.asset,
      execution: exec,
      nativeSize: { width: docW, height: docH },
    })!;
    const { issueGeneralImageFrameKeep } = await import('@/lib/automation/generalImage/framing');

    // Empty adjustment mask must be refused fail-closed with 0 History entries.
    const badMaskKeep = issueGeneralImageFrameKeep({
      binding: capture.binding,
      source: capture.asset,
      pixels: issued.pixels,
      transform: issued.frameKeep.transform,
      requestedSize: { width: docW, height: docH },
      subjectMask: null,
      operationRaster: {
        steps: issued.operationRaster.steps,
        tone: [],
        adjustments: [{
          id: 'bad-mask',
          name: 'Bad mask',
          node: { type: 'exposure', params: { exposure: 0.4 } },
          mask: new Uint8Array(docW * docH),
          maskSize: { width: docW, height: docH },
        }],
      },
    });
    const badMaskRes = await port.publish({
      binding: capture.binding,
      pixels: issued.pixels,
      name: 'Bad mask keep',
      form: 'replacement',
      frameKeep: badMaskKeep,
      signal,
    });
    expect(badMaskRes).toMatchObject({ status: 'invalid' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

    // Unknown adjustment op type must be refused fail-closed with 0 History entries.
    const badOpKeep = issueGeneralImageFrameKeep({
      binding: capture.binding,
      source: capture.asset,
      pixels: issued.pixels,
      transform: issued.frameKeep.transform,
      requestedSize: { width: docW, height: docH },
      subjectMask: null,
      operationRaster: {
        steps: [],
        tone: [],
        adjustments: [{
          id: 'bad-op',
          name: 'Unknown op',
          node: { type: 'not-a-real-op' as never, params: {} },
          mask: null,
          maskSize: { width: docW, height: docH },
        }],
      },
    });
    const badOpRes = await port.publish({
      binding: capture.binding,
      pixels: issued.pixels,
      name: 'Bad op keep',
      form: 'replacement',
      frameKeep: badOpKeep,
      signal,
    });
    expect(badOpRes).toMatchObject({ status: 'invalid' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

    // Combined raster step + maskedTone succeeds in one History command (exclusivity lifted per design §1.9).
    const toneMask = new Uint8Array(docW * docH);
    for (let y = 24; y < 40; y += 1) for (let x = 24; x < 44; x += 1) toneMask[y * docW + x] = 255;
    const combinedKeep = issueGeneralImageFrameKeep({
      binding: capture.binding,
      source: capture.asset,
      pixels: issued.pixels,
      transform: issued.frameKeep.transform,
      requestedSize: { width: docW, height: docH },
      subjectMask: null,
      operationRaster: {
        steps: issued.operationRaster.steps,
        tone: [{ kind: 'vibrance', saturationPermille: 120, vibrancePermille: 0 }],
        maskedTone: { mask: toneMask, size: { width: docW, height: docH }, exposureMilliEv: 350 },
      },
    });
    const combinedRes = await port.publish({
      binding: capture.binding,
      pixels: issued.pixels,
      name: 'Combined patch and masked tone',
      form: 'replacement',
      frameKeep: combinedKeep,
      signal,
    });
    expect(combinedRes.status).toBe('published');
    expect(installedRasters.size).toBe(1);
    expect(uploadedMasks.size).toBe(1);
    expect(useEditorStore.getState().document?.layers).toHaveLength(3);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toEqual(originalDoc);
  });
});
