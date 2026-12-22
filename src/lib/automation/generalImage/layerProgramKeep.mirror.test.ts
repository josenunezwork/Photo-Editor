import { describe, expect, it } from 'vitest';
import {
  issueGeneralImageFrameKeep,
  mirrorGeneralImageFrameMask,
  parseGeneralImageFrameTransform,
  unmirrorGeneralImageFrameMask,
  verifyGeneralImageFrameKeep,
  type GeneralImageFrameMirror,
  type GeneralImageRetainedFrame,
} from './framing';
import { buildLayerProgramOperationRaster, layerProgramKeepRegion, renderLayerProgramPublication } from './layerProgramKeep';
import type { LayerProgramExecutionResult } from './layerProgramRunner';
import { renderRetainedOperationFrame } from './operationPlanRunner';
import { encodeGeneralImagePixels } from './pixels';

// ag-mirror2: Keep composes a frame's mirror into every source<->output mask mapping it owns.
const W = 64, H = 48;
const BOX = { x: 48, y: 0, width: 12, height: 12 };
const MIRROR: GeneralImageFrameMirror = { axis: 'horizontal', keepReadable: [BOX] };
const transform = parseGeneralImageFrameTransform({
  source: { width: W, height: H }, output: { width: W, height: H }, centerX: W / 2, centerY: H / 2, scale: 1, rotation: 0,
})!;
const FRAME: GeneralImageRetainedFrame = { transform, requestedSize: { width: W, height: H }, subjectMask: null, mirror: MIRROR };

/** Expected placement of a source-grid mask: plain flip, the box's own mask at its mirrored place. */
function placed(mask: Uint8Array): Uint8Array {
  const out = new Uint8Array(mask.length);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) out[y * W + x] = mask[y * W + W - 1 - x]!;
  for (let y = BOX.y; y < BOX.y + BOX.height; y += 1) {
    for (let x = BOX.x; x < BOX.x + BOX.width; x += 1) out[y * W + W - BOX.x - BOX.width + x - BOX.x] = mask[y * W + x]!;
  }
  return out;
}

const leftBand = () => Uint8Array.from({ length: W * H }, (_, i) => (i % W < 20 || (i % W >= 50 && Math.floor(i / W) < 6) ? 255 : 0));

function execution(overrides: Partial<LayerProgramExecutionResult>): LayerProgramExecutionResult {
  const raster = { width: W, height: H, data: new Uint8Array(W * H * 4).fill(200) };
  return {
    raster, outputDigest: '0'.repeat(64), steerEpoch: 0, target: 'preview', preReframeRaster: raster, postReframeRaster: raster,
    retainedPatches: [], retainedAdjustments: [], reframeFrame: FRAME, reframeFromCache: false, cacheHits: 0, cacheMisses: 0,
    traces: [], aborted: false, ...overrides,
  };
}

describe('Keep composes the frame mirror (ag-mirror2)', () => {
  it('the map is its own inverse off the boxes and unmirror recovers the source region', () => {
    const mask = leftBand();
    const there = mirrorGeneralImageFrameMask(mask, { width: W, height: H }, MIRROR, transform.source);
    expect(there).toEqual(placed(mask));
    expect(unmirrorGeneralImageFrameMask(there, { width: W, height: H }, MIRROR, transform.source)).toEqual(mask);
  });

  it('the user permission follows the mirrored pixels onto the framed output at native size', () => {
    const permission = leftBand();
    const source = { width: W, height: H, data: new Uint8Array(W * H * 4).fill(90) };
    const { postPermission } = renderLayerProgramPublication(source, [{ kind: 'frame', frame: FRAME }], permission);
    expect(postPermission).toEqual(placed(permission));
  });

  it('a pre adjustment mask is placed through the mirror before the frame warp', () => {
    const mask = leftBand();
    const operation = buildLayerProgramOperationRaster(execution({
      retainedAdjustments: [{
        layerId: 'tone', section: 'pre', name: 'Exposure', node: { type: 'exposure', params: { exposure: 0.2 }, opacity: 1 },
        roi: { x: 0, y: 0, width: W, height: H }, mask, maskSize: { width: W, height: H },
      }] as unknown as LayerProgramExecutionResult['retainedAdjustments'],
    }));
    expect(operation.adjustments?.[0]?.mask).toEqual(placed(mask));
  });

  it('the Keep region of an output-grid patch maps back to the source pixels it came from', () => {
    const output = placed(leftBand());
    const region = layerProgramKeepRegion(execution({
      retainedPatches: [{ layerId: 'p', section: 'post', sourceSize: { width: W, height: H }, roi: { x: 0, y: 0, width: W, height: H }, alpha: output }] as unknown as LayerProgramExecutionResult['retainedPatches'],
    }), { width: W, height: H });
    expect(region).toEqual(leftBand());
  });

  it('verify and the native replay refuse a mirror the frame cannot carry; frames without one verify as before', () => {
    const binding = { documentId: 'doc', revision: 1, generation: 1 };
    const source = encodeGeneralImagePixels(W, H, new Uint8Array(W * H * 4).fill(255))!;
    const pixels = encodeGeneralImagePixels(W, H, new Uint8Array(W * H * 4).fill(255))!;
    const keep = (frame: GeneralImageRetainedFrame, top: Partial<GeneralImageRetainedFrame> = {}) => issueGeneralImageFrameKeep({
      binding, source, pixels, transform, requestedSize: { width: W, height: H }, subjectMask: null, ...top,
      operationRaster: { steps: [], tone: [], programSteps: [{ kind: 'frame', frame }] },
    });
    const { mirror: _mirror, ...plain } = FRAME;
    expect(verifyGeneralImageFrameKeep(keep(plain), binding, source, pixels)).toBe(true);
    expect(verifyGeneralImageFrameKeep(keep(FRAME), binding, source, pixels)).toBe(true);
    const outside: GeneralImageRetainedFrame = { ...FRAME, mirror: { axis: 'horizontal', keepReadable: [{ ...BOX, x: 60 }] } };
    const badAxis = { ...FRAME, mirror: { axis: 'diagonal', keepReadable: [] } } as unknown as GeneralImageRetainedFrame;
    const resized: GeneralImageRetainedFrame = { ...FRAME, resizeSource: { width: 2 * W, height: 2 * H } };
    for (const frame of [outside, badAxis, resized]) {
      expect(verifyGeneralImageFrameKeep(keep(frame), binding, source, pixels)).toBe(false);
      expect(() => renderRetainedOperationFrame({ width: W, height: H, data: new Uint8Array(W * H * 4) }, { width: W, height: H }, frame))
        .toThrow(/cannot be mirrored/);
    }
    // The mirror rides on the frame step only; a top-level mirror is never issued.
    expect(verifyGeneralImageFrameKeep(keep(plain, { mirror: MIRROR }), binding, source, pixels)).toBe(false);
  });
});
