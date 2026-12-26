import { describe, expect, it } from 'vitest';
import {
  parseGeneralImageFrameTransform,
  verifyGeneralImageFrameKeep,
  type GeneralImageRetainedFrame,
} from './framing';
import {
  bindNativePreviewOperationRaster,
  buildLayerProgramOperationRaster,
  getNativePreviewOperationRaster,
  isNativeResolutionKeepExecution,
  issueLayerProgramFrameKeep,
  renderLayerProgramPublication,
} from './layerProgramKeep';
import type { LayerProgramExecutionResult } from './layerProgramRunner';
import { encodeGeneralImagePixels } from './pixels';
import type { GeneralImageSourceBinding } from './types';

function makeSolidRgba(width: number, height: number, rgb: readonly [number, number, number]): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = rgb[0];
    data[i + 1] = rgb[1];
    data[i + 2] = rgb[2];
    data[i + 3] = 255;
  }
  return data;
}

function makeBinding(id = 'doc-1'): GeneralImageSourceBinding {
  return {
    documentId: id,
    revision: 1,
    generation: 1,
  };
}

function makeExecution(overrides?: Partial<LayerProgramExecutionResult>): LayerProgramExecutionResult {
  const width = 16;
  const height = 16;
  const raster = { width, height, data: makeSolidRgba(width, height, [120, 130, 140]) };
  return {
    raster,
    outputDigest: '0'.repeat(64),
    steerEpoch: 0,
    target: 'preview',
    preReframeRaster: raster,
    postReframeRaster: null,
    retainedPatches: [],
    retainedAdjustments: [],
    reframeFrame: null,
    reframeFromCache: false,
    cacheHits: 0,
    cacheMisses: 0,
    traces: [],
    aborted: false,
    ...overrides,
  };
}

describe('layerProgramKeep', () => {
  it('orders pre patches, frame, and post patches in buildLayerProgramOperationRaster and clones buffers', () => {
    const prePatchData = makeSolidRgba(4, 4, [200, 10, 10]);
    const postPatchData = makeSolidRgba(4, 4, [10, 200, 10]);
    const preMask = new Uint8Array(16).fill(255);
    const postMask = new Uint8Array(16).fill(255);
    const band = new Uint8Array(16);
    const transform = parseGeneralImageFrameTransform({
      source: { width: 16, height: 16 },
      output: { width: 20, height: 20 },
      centerX: 8,
      centerY: 8,
      scale: 1,
      rotation: 0,
    })!;
    const reframeFrame: GeneralImageRetainedFrame = {
      transform,
      subjectMask: null,
      requestedSize: { width: 20, height: 20 },
    };

    const execution = makeExecution({
      raster: { width: 20, height: 20, data: makeSolidRgba(20, 20, [255, 255, 255]) },
      reframeFrame,
      retainedPatches: [
        {
          layerId: 'post-patch',
          section: 'post',
          sourceSize: { width: 20, height: 20 },
          roi: { x: 2, y: 2, width: 4, height: 4 },
          patch: { width: 4, height: 4, data: postPatchData },
          workingSource: null,
          alpha: postMask,
          band,
          detail: 'match-grain',
        },
        {
          layerId: 'pre-patch',
          section: 'pre',
          sourceSize: { width: 16, height: 16 },
          roi: { x: 1, y: 1, width: 4, height: 4 },
          patch: { width: 4, height: 4, data: prePatchData },
          workingSource: { width: 4, height: 4, data: makeSolidRgba(4, 4, [50, 50, 50]) },
          alpha: preMask,
          band,
          detail: 'preserve-hf',
        },
      ],
    });

    const opRaster = buildLayerProgramOperationRaster(execution, 3);
    expect(opRaster.steps.map(step => step.kind)).toEqual(['masked-patch', 'frame', 'masked-patch']);
    const first = opRaster.steps[0]!;
    const last = opRaster.steps[2]!;
    expect(first.kind).toBe('masked-patch');
    expect(last.kind).toBe('masked-patch');
    if (first.kind === 'masked-patch' && last.kind === 'masked-patch') {
      expect(first.patch.detail).toBe('preserve-hf');
      expect(first.patch.featherPx).toBe(3);
      expect(first.patch.workingSource).not.toBeNull();
      expect(last.patch.detail).toBe('match-grain');
      expect(last.patch.featherPx).toBe(3);
      expect(last.patch.workingSource).toBeNull();
      // Mutating caller buffers afterwards must not alter the frozen operation raster.
      prePatchData[0] = 0;
      preMask[0] = 0;
      expect(first.patch.patch.data[0]).toBe(200);
      expect(first.patch.mask?.[0]).toBe(255);
    }
  });

  it('warps pre-reframe adjustment masks onto the output grid and drops empty masks', () => {
    const transform = parseGeneralImageFrameTransform({
      source: { width: 16, height: 16 },
      output: { width: 24, height: 24 },
      centerX: 8,
      centerY: 8,
      scale: 1,
      rotation: 0,
    })!;
    const reframeFrame: GeneralImageRetainedFrame = {
      transform,
      subjectMask: null,
      requestedSize: { width: 24, height: 24 },
    };

    const preMask = new Uint8Array(16 * 16);
    for (let y = 4; y < 12; y += 1) {
      for (let x = 4; x < 12; x += 1) {
        preMask[y * 16 + x] = 255;
      }
    }
    const postMask = new Uint8Array(24 * 24).fill(255);
    const emptyMask = new Uint8Array(24 * 24);

    const execution = makeExecution({
      raster: { width: 24, height: 24, data: makeSolidRgba(24, 24, [255, 255, 255]) },
      reframeFrame,
      retainedAdjustments: [
        {
          layerId: 'pre-adj',
          name: 'Warm pre',
          section: 'pre',
          node: { type: 'exposure', params: { exposure: 0.4 } },
          roi: { x: 4, y: 4, width: 8, height: 8 },
          mask: preMask,
          maskSize: { width: 16, height: 16 },
        },
        {
          layerId: 'post-adj',
          name: 'Crisp post',
          section: 'post',
          node: { type: 'vibrance', params: { vibrance: 0.25 } },
          roi: { x: 0, y: 0, width: 24, height: 24 },
          mask: postMask,
          maskSize: { width: 24, height: 24 },
        },
        {
          layerId: 'empty-adj',
          name: 'Empty',
          section: 'post',
          node: { type: 'exposure', params: { exposure: 0.2 } },
          roi: { x: 0, y: 0, width: 0, height: 0 },
          mask: emptyMask,
          maskSize: { width: 24, height: 24 },
        },
      ],
    });

    const opRaster = buildLayerProgramOperationRaster(execution);
    expect(opRaster.adjustments).toHaveLength(2);
    const warpedPre = opRaster.adjustments![0]!;
    expect(warpedPre.id).toBe('pre-adj');
    expect(warpedPre.maskSize).toEqual({ width: 24, height: 24 });
    expect(warpedPre.mask?.length).toBe(24 * 24);
    // Center pixel in 24x24 grid maps to (8, 8) in 16x16 source, which is inside the active box.
    expect(warpedPre.mask?.[12 * 24 + 12]).toBe(255);
    // Outer padded corner lies outside the 16x16 source box.
    expect(warpedPre.mask?.[0]).toBe(0);
    expect(opRaster.adjustments![1]?.id).toBe('post-adj');
  });

  it('says which kept layer an image model painted: the patch above a look, or the picture under it', () => {
    const size = { width: 16, height: 16 };
    const place = { section: 'pre' as const, roi: { x: 2, y: 2, width: 4, height: 4 } };
    const execution = (order: readonly string[]) => makeExecution({
      traces: order.map(layerId => ({ layerId, section: 'pre' })) as unknown as LayerProgramExecutionResult['traces'],
      retainedPatches: [{ ...place, layerId: 'painted', sourceSize: size, workingSource: null, detail: 'none',
        patch: { width: 4, height: 4, data: makeSolidRgba(4, 4, [200, 10, 10]) }, alpha: new Uint8Array(16).fill(255), band: new Uint8Array(16) }],
      retainedAdjustments: [{ ...place, layerId: 'look', name: 'Look', node: { type: 'exposure', params: { exposure: 0.3 } },
        mask: new Uint8Array(256).fill(255), maskSize: size }],
    });
    const kept = (...order: string[]) => {
      const { programSteps } = buildLayerProgramOperationRaster(execution(order), 0, null, undefined, new Set(['painted']));
      const { baseAiMade, layers } = renderLayerProgramPublication({ ...size, data: makeSolidRgba(16, 16, [90, 100, 110]) }, programSteps!);
      return { baseAiMade, layers: layers.map(item => item.kind === 'raster' && item.aiMade) };
    };
    expect(kept('look', 'painted')).toEqual({ baseAiMade: false, layers: [false, true] });
    expect(kept('painted', 'look')).toEqual({ baseAiMade: true, layers: [false] });
  });

  it('rejects an unissued Keep receipt before reading its retained operations', () => {
    const binding = makeBinding();
    const sourcePixels = encodeGeneralImagePixels(16, 16, makeSolidRgba(16, 16, [90, 100, 110]))!;
    const issued = issueLayerProgramFrameKeep({ binding, sourcePixels, execution: makeExecution() })!;
    const forged = { ...issued.frameKeep, get operationRaster(): never { throw new Error('Unissued receipt was read.'); } };
    expect(verifyGeneralImageFrameKeep(forged, binding, sourcePixels, issued.pixels)).toBe(false);
  });

  it('issues a verified GeneralImageFrameKeep receipt for un-reframed and reframed executions and returns null on abort', () => {
    const binding = makeBinding();
    const sourcePixels = encodeGeneralImagePixels(16, 16, makeSolidRgba(16, 16, [90, 100, 110]))!;

    const aborted = issueLayerProgramFrameKeep({
      binding,
      sourcePixels,
      execution: makeExecution({ aborted: true }),
      nativeSize: { width: 16, height: 16 },
    });
    expect(aborted).toBeNull();

    const sameGridExec = makeExecution({
      retainedAdjustments: [{
        layerId: 'tone-1',
        name: 'Tone',
        section: 'pre',
        node: { type: 'exposure', params: { exposure: 0.3 } },
        roi: { x: 0, y: 0, width: 16, height: 16 },
        mask: new Uint8Array(16 * 16).fill(255),
        maskSize: { width: 16, height: 16 },
      }],
    });
    const issued = issueLayerProgramFrameKeep({
      binding,
      sourcePixels,
      execution: sameGridExec,
      nativeSize: { width: 4000, height: 4000 },
    });
    expect(issued).not.toBeNull();
    expect(issued!.frameKeep.requestedSize).toEqual({ width: 4000, height: 4000 });
    expect(verifyGeneralImageFrameKeep(issued!.frameKeep, binding, sourcePixels, issued!.pixels)).toBe(true);
    expect(verifyGeneralImageFrameKeep(issued!.frameKeep, makeBinding('other'), sourcePixels, issued!.pixels)).toBe(false);

    // Reframed execution honours execution.reframeFrame.requestedSize over nativeSize.
    const reframeTransform = parseGeneralImageFrameTransform({
      source: { width: 16, height: 16 },
      output: { width: 20, height: 20 },
      centerX: 8,
      centerY: 8,
      scale: 1,
      rotation: 0,
    })!;
    const reframedExec = makeExecution({
      raster: { width: 20, height: 20, data: makeSolidRgba(20, 20, [255, 255, 255]) },
      reframeFrame: {
        transform: reframeTransform,
        subjectMask: null,
        requestedSize: { width: 20, height: 20 },
      },
    });
    const issuedReframed = issueLayerProgramFrameKeep({
      binding,
      sourcePixels,
      execution: reframedExec,
      nativeSize: { width: 4000, height: 3000 },
    });
    expect(issuedReframed).not.toBeNull();
    expect(issuedReframed!.frameKeep.requestedSize).toEqual({ width: 20, height: 20 });
    expect(verifyGeneralImageFrameKeep(issuedReframed!.frameKeep, binding, sourcePixels, issuedReframed!.pixels)).toBe(true);
  });

  it('classifies native-resolution asset replays honestly and binds preview operation rasters by identity', () => {
    const nativeSize = { width: 4000, height: 4000 };
    const workingSize = { width: 1000, height: 1000 };
    const roi = { x: 700, y: 100, width: 100, height: 100 }; // maps to 400x400 native
    const alpha = new Uint8Array(100 * 100).fill(255);
    const band = new Uint8Array(100 * 100);
    const makeAssetExec = (assetEdge: number) => makeExecution({
      raster: { width: workingSize.width, height: workingSize.height, data: makeSolidRgba(16, 16, [120, 130, 140]) },
      retainedPatches: [{
        layerId: 'badge',
        section: 'pre',
        sourceSize: workingSize,
        roi,
        patch: { width: 100, height: 100, data: makeSolidRgba(100, 100, [200, 30, 30]) },
        workingSource: null,
        alpha,
        band,
        detail: 'none',
        nativeReplay: {
          kind: 'flat-asset',
          asset: { width: assetEdge, height: assetEdge, data: makeSolidRgba(assetEdge, assetEdge, [200, 30, 30]) },
          fit: 'contain',
          finish: 'decal',
          insetPx: 0,
        },
      }],
    });

    // 400x400 asset into 400x400 native region replays at 1:1 native resolution.
    expect(isNativeResolutionKeepExecution(makeAssetExec(400), nativeSize)).toBe(true);
    // Tiny 64x64 asset stretched into 400x400 native region is upscaled > 1.25x, so keep the lower-resolution notice.
    expect(isNativeResolutionKeepExecution(makeAssetExec(64), nativeSize)).toBe(false);
    // A plain working-grid raster patch with no native replay is NOT native resolution.
    const workingOnlyExec = makeExecution({
      retainedPatches: [{
        layerId: 'gen',
        section: 'pre',
        sourceSize: workingSize,
        roi,
        patch: { width: 100, height: 100, data: makeSolidRgba(100, 100, [200, 30, 30]) },
        workingSource: null,
        alpha,
        band,
        detail: 'match-grain',
      }],
    });
    expect(isNativeResolutionKeepExecution(workingOnlyExec, nativeSize)).toBe(false);
    // Compression repair reruns on the native pixels at Keep (or writes nothing), so it is native resolution.
    const repairPatch = workingOnlyExec.retainedPatches[0]!;
    const repairExec = makeExecution({ retainedPatches: [{ ...repairPatch, nativeReplay: { kind: 'compression-repair' } }] });
    expect(isNativeResolutionKeepExecution(repairExec, nativeSize)).toBe(true);
    // A ground ratio falls back to the upsampled working patch when its field does not match the ROI: still not native.
    const ratio = { kind: 'ground-ratio' as const, ratio: new Float32Array(3).fill(1), width: 1, height: 1 };
    expect(isNativeResolutionKeepExecution(makeExecution({ retainedPatches: [{ ...repairPatch, nativeReplay: ratio }] }), nativeSize)).toBe(false);

    const pixels = encodeGeneralImagePixels(16, 16, makeSolidRgba(16, 16, [100, 100, 100]))!;
    const opRaster = buildLayerProgramOperationRaster(makeAssetExec(400));
    bindNativePreviewOperationRaster(pixels, opRaster);
    expect(getNativePreviewOperationRaster(pixels)).toBe(opRaster);
    expect(getNativePreviewOperationRaster({ ...pixels })).toBeUndefined();
  });
});
