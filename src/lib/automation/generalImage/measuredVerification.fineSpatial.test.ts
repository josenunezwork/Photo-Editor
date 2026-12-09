import { describe, expect, it } from 'vitest';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { applyAdjustmentNodeToRaster } from './layerProgramAdjustments';
import type { AdjustmentNodeValue, Layer, LayerProgram, Raster, ReframeSpec, ResolvedMatte } from './layerProgramTypes';
import { draftSpatialScale, evaluateProgramMeasuredChecks, fineSpatialAdjustNote, measureLayerEffectPresent } from './measuredVerification';

/** A spatial adjust drawn on a quarter-size draft: what the draft shows, and how the measured check reads it. */
const NATIVE = 1024;
const RATIO = 4;
const DRAFT = NATIVE / RATIO;
const BYTE_IDENTICAL_NOTE = 'Layer matte is byte-identical to the source with zero changed pixels.';

/** Product-like texture: hard 24 px blocks, thin print lines and a soft gradient, all synthetic. */
function nativePhoto(): Raster {
  const data = new Uint8Array(NATIVE * NATIVE * 4);
  for (let y = 0; y < NATIVE; y += 1) {
    for (let x = 0; x < NATIVE; x += 1) {
      const block = (Math.floor(x / 24) + Math.floor(y / 24)) % 2 === 0;
      const line = x % 37 < 2 || y % 53 < 2;
      const base = line ? 30 : block ? 200 : 70;
      const o = (y * NATIVE + x) * 4;
      data[o] = Math.min(255, base + Math.round((x / NATIVE) * 30));
      data[o + 1] = base;
      data[o + 2] = Math.max(0, base - Math.round((y / NATIVE) * 30));
      data[o + 3] = 255;
    }
  }
  return { width: NATIVE, height: NATIVE, data };
}

/** Linear-light box downsample by `RATIO`, the way a working draft is made from the photo. */
function shrink(image: Raster): Raster {
  const width = image.width / RATIO;
  const height = image.height / RATIO;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      for (let c = 0; c < 3; c += 1) {
        let sum = 0;
        for (let dy = 0; dy < RATIO; dy += 1) {
          for (let dx = 0; dx < RATIO; dx += 1) sum += SRGB8_TO_LINEAR[image.data[((RATIO * y + dy) * image.width + RATIO * x + dx) * 4 + c]!]!;
        }
        data[(y * width + x) * 4 + c] = encodeLinear(sum / (RATIO * RATIO));
      }
      data[(y * width + x) * 4 + 3] = 255;
    }
  }
  return { width, height, data };
}

const whole = (raster: Raster) => ({ x: 0, y: 0, width: raster.width, height: raster.height });
const apply = (raster: Raster, node: AdjustmentNodeValue, scale = 1) =>
  applyAdjustmentNodeToRaster(raster, whole(raster), null, node, undefined, undefined, scale);

function wholeMatte(size: number): ResolvedMatte {
  return { roi: { x: 0, y: 0, width: size, height: size }, alpha: new Uint8Array(size * size).fill(255),
    band: new Uint8Array(size * size), reliable: true };
}

function program(layer: Layer): LayerProgram {
  return { programId: 'fine', sourceSha256: 'a'.repeat(64), steerEpoch: 0, intent: [], queries: [],
    pre: [layer], reframe: null, post: [], attempts: [] };
}

const SHARPEN: AdjustmentNodeValue = { type: 'sharpen', params: { stdDev: 0.75 } };
const sharpenLayer: Layer = { id: 'sharp', kind: 'adjust', where: { part: 'whole-photo' }, node: SHARPEN };
const photo = nativePhoto();
const draft = shrink(photo);

function verify(layer: Layer, after: Raster, nativeSize = NATIVE) {
  return evaluateProgramMeasuredChecks({ program: program(layer), before: draft, after,
    mattes: [{ layerId: layer.id, matte: wholeMatte(DRAFT) }], nativeSourceSize: { width: nativeSize, height: nativeSize } });
}

describe('spatial adjusts on a draft smaller than the photo', () => {
  it('measures how close the scaled draft is to the full-size edit seen at draft size', () => {
    // Pixel-sharp synthetic edges, and the same scene through a camera-like 1 px optical blur.
    const optical = apply(photo, { type: 'gaussian-blur', params: { stdDevX: 1, stdDevY: 1 } });
    const sources = [['crisp', photo, draft], ['optical', optical, shrink(optical)]] as const;
    const nodes = [
      ['sharpen 0.75', SHARPEN],
      ['unsharp 3', { type: 'unsharp-mask', params: { stdDev: 3 } }],
      ['blur 1.5', { type: 'gaussian-blur', params: { stdDevX: 1.5, stdDevY: 1.5 } }],
    ] as const;
    const rows = sources.flatMap(([kind, native, small]) => nodes.map(([op, node]) => {
      const name = `${op} (${kind})`;
      const truth = shrink(apply(native, node));
      const drawn = apply(small, node, 1 / RATIO);
      let max = 0;
      let sum = 0;
      let edgeOver2 = 0;
      for (let i = 0; i < truth.data.length; i += 4) {
        for (let c = 0; c < 3; c += 1) {
          const d = Math.abs(truth.data[i + c]! - drawn.data[i + c]!);
          max = Math.max(max, d);
          sum += d;
          if (d > 2) edgeOver2 += 1;
        }
      }
      const trueChange = measureLayerEffectPresent(small, truth, wholeMatte(DRAFT));
      return { name, max, mean: sum / (DRAFT * DRAFT * 3), over2: edgeOver2 / (DRAFT * DRAFT * 3), trueChanged: trueChange.changedFraction };
    }));
    for (const row of rows) {
      console.info(`draft accuracy ${row.name}: max ${row.max} mean ${row.mean.toFixed(3)} levels; `
        + `${(row.over2 * 100).toFixed(2)}% channels off by >2; true downsampled change on ${(row.trueChanged * 100).toFixed(2)}% of pixels`);
      // The scaled draft is not exact: on edges it misses the full-size change by more than two levels (a draft follow-up).
      expect(row.max).toBeGreaterThan(2);
    }
  });

  it('records a sharpen too fine for a quarter-size draft as a non-gating note, not a skipped edit', () => {
    const after = apply(draft, SHARPEN, 1 / RATIO);
    expect(measureLayerEffectPresent(draft, after, wholeMatte(DRAFT)).changedPixels).toBe(0);
    const result = verify(sharpenLayer, after);
    expect(result.fastFailed).toBe(false);
    expect(result.doubts).toEqual([{ layerId: 'sharp', primitive: 'edit-effect', about: 'what', box: null,
      from: 'measured', gating: false, actionable: false, note: fineSpatialAdjustNote('sharpen') }]);
    expect(fineSpatialAdjustNote('sharpen')).toBe('This sharpening is finer than the draft can show; it applies at full size.');
  });

  it('still gates a truly unchanged sharpen on a full-size draft', () => {
    const result = verify(sharpenLayer, draft, DRAFT);
    expect(result.fastFailed).toBe(true);
    expect(result.doubts.map(doubt => [doubt.gating, doubt.note])).toEqual([[true, BYTE_IDENTICAL_NOTE]]);
  });

  it('still gates a sharpen that does nothing even at full size', () => {
    const none: Layer = { ...sharpenLayer, node: { type: 'sharpen', params: { stdDev: 0.75, scale: 0 } } };
    const result = verify(none, draft);
    expect(result.fastFailed).toBe(true);
    expect(result.doubts.map(doubt => doubt.note)).toEqual([BYTE_IDENTICAL_NOTE]);
  });

  it('still gates an unchanged pointwise adjust and an unchanged removal on the same small draft', () => {
    const exposure: Layer = { id: 'tone', kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'exposure', params: { exposure: 0.2 } } };
    const removal: Layer = { id: 'mark', kind: 'patch', where: { part: 'whole-photo' }, source: { fill: 'match-ring' }, detail: 'none' };
    for (const layer of [exposure, removal]) {
      const result = verify(layer, draft);
      expect(result.fastFailed).toBe(true);
      expect(result.doubts.find(doubt => doubt.layerId === layer.id)).toMatchObject({ gating: true, note: BYTE_IDENTICAL_NOTE });
    }
  });

  it('passes a blur that visibly changes the draft as before', () => {
    const blur: Layer = { id: 'soft', kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'gaussian-blur', params: { stdDevX: 8, stdDevY: 8 } } };
    const result = verify(blur, apply(draft, blur.node, 1 / RATIO));
    expect(result.fastFailed).toBe(false);
    expect(result.doubts).toEqual([]);
    expect(result.passedCheckIds).toContain('soft:effect-present');
  });
});

/** Synthetic crisp texture at any size: hard blocks and thin print lines. */
function texture(width: number, height: number): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const block = (Math.floor(x / 24) + Math.floor(y / 24)) % 2 === 0;
      const base = x % 37 < 2 || y % 53 < 2 ? 30 : block ? 200 : 70;
      const o = (y * width + x) * 4;
      data[o] = base;
      data[o + 1] = base;
      data[o + 2] = base;
      data[o + 3] = 255;
    }
  }
  return { width, height, data };
}

function rectMatte(raster: Raster): ResolvedMatte {
  const size = raster.width * raster.height;
  return { roi: whole(raster), alpha: new Uint8Array(size).fill(255), band: new Uint8Array(size), reliable: true };
}

function framed(reframe: ReframeSpec, layer: Layer): LayerProgram {
  return { ...program(layer), pre: [], reframe, post: [layer] };
}

const effectDoubts = (result: ReturnType<typeof evaluateProgramMeasuredChecks>, layerId: string) =>
  result.doubts.filter(doubt => doubt.layerId === layerId);

describe('post-reframe spatial adjusts are judged at the scale the runner drew them', () => {
  it('matches the runner post scale on a table of sizes', () => {
    // Restated from layerProgramRunner.ts:2249-2251 (not exported): keepSize = requestedSize ?? transform.output;
    // postRatio = min(current / keepSize); postScale = 0 < postRatio < 1 ? postRatio : 1 (preview target).
    const runnerPostScale = (current: { width: number; height: number }, keepSize: { width: number; height: number }) => {
      const postRatio = Math.min(current.width / keepSize.width, current.height / keepSize.height);
      return postRatio > 0 && postRatio < 1 ? postRatio : 1;
    };
    const table = [
      [[1600, 1200], [6400, 4800]], [[400, 300], [400, 300]], [[1024, 768], [4000, 3000]], [[1200, 1200], [800, 800]],
      [[1600, 900], [3000, 3000]], [[2048, 1365], [8192, 5460]], [[1, 1], [4000, 3000]], [[512, 2048], [1024, 2048]],
    ] as const;
    for (const [[cw, ch], [kw, kh]] of table) {
      const current = { width: cw, height: ch };
      const keep = { width: kw, height: kh };
      expect(draftSpatialScale(current, keep)).toBe(runnerPostScale(current, keep));
    }
  });

  it('notes a fine sharpen after a 4x upscale instead of failing it as skipped', () => {
    const source = texture(1600, 1200);
    const layer: Layer = { ...sharpenLayer, id: 'postSharp' };
    const after = apply(source, SHARPEN, 0.25);
    expect(measureLayerEffectPresent(source, after, rectMatte(source)).changedPixels).toBe(0);
    const result = evaluateProgramMeasuredChecks({
      program: framed({ kind: 'upscale', scale: 0, width: 6400, height: 4800 }, layer),
      before: source, after, preReframe: source, postReframe: source,
      mattes: [{ layerId: layer.id, matte: rectMatte(source) }],
      nativeSourceSize: { width: 1600, height: 1200 }, requestedOutputSize: { width: 6400, height: 4800 },
    });
    expect(result.fastFailed).toBe(false);
    expect(effectDoubts(result, layer.id)).toEqual([{ layerId: layer.id, primitive: 'edit-effect', about: 'what', box: null,
      from: 'measured', gating: false, actionable: false, note: fineSpatialAdjustNote('sharpen') }]);
  });

  it('keeps an unchanged sharpen after a tight crop a failure: the post raster is at Keep size', () => {
    const draftBefore = texture(1024, 768);
    const cropped = texture(400, 300);
    const layer: Layer = { ...sharpenLayer, id: 'postSharp' };
    const result = evaluateProgramMeasuredChecks({
      program: framed({ kind: 'crop', box: { left: 4000, top: 4000, right: 5000, bottom: 5000 }, width: 400, height: 300,
        margin: 0, padding: 'refuse' }, layer),
      before: draftBefore, after: cropped, preReframe: draftBefore, postReframe: cropped,
      mattes: [{ layerId: layer.id, matte: rectMatte(cropped) }],
      nativeSourceSize: { width: 4000, height: 3000 }, requestedOutputSize: { width: 400, height: 300 },
    });
    expect(effectDoubts(result, layer.id).map(doubt => doubt.note)).toEqual([BYTE_IDENTICAL_NOTE]);
  });
});

describe('a spatial adjust that moves a few draft pixels', () => {
  const SIDE = 100;
  const nativeSize = { width: 400, height: 400 };
  /** `before` with two pixels moved by five levels: the draft drew almost nothing. */
  const twoMoved = (before: Raster): Raster => {
    const data = before.data.slice();
    for (const i of [0, 5050]) for (let c = 0; c < 3; c += 1) data[i * 4 + c] = Math.min(255, data[i * 4 + c]! + 5);
    return { width: before.width, height: before.height, data };
  };
  const run = (before: Raster, layer: Layer) => {
    const after = twoMoved(before);
    expect(measureLayerEffectPresent(before, after, rectMatte(before)).changedPixels).toBe(2);
    return evaluateProgramMeasuredChecks({ program: program(layer), before, after,
      mattes: [{ layerId: layer.id, matte: rectMatte(before) }], nativeSourceSize: nativeSize });
  };
  const fullFraction = (before: Raster, node: AdjustmentNodeValue) =>
    measureLayerEffectPresent(before, apply(before, node), rectMatte(before)).changedFraction;

  it('notes it when full-size radii move more than 5% of the matte', () => {
    const before = texture(SIDE, SIDE);
    expect(fullFraction(before, SHARPEN)).toBeGreaterThan(0.05);
    const result = run(before, sharpenLayer);
    expect(result.fastFailed).toBe(false);
    expect(result.doubts).toEqual([{ layerId: 'sharp', primitive: 'edit-effect', about: 'what', box: null,
      from: 'measured', gating: false, actionable: false, note: fineSpatialAdjustNote('sharpen') }]);
  });

  it('keeps the doubt when the full-size edit is itself tiny', () => {
    // A flat field with one bright dot: full-size sharpening moves only the dot and its ring.
    const data = new Uint8Array(SIDE * SIDE * 4).fill(128);
    for (let c = 0; c < 3; c += 1) data[(50 * SIDE + 50) * 4 + c] = 220;
    const before: Raster = { width: SIDE, height: SIDE, data };
    const full = fullFraction(before, SHARPEN);
    expect(full).toBeGreaterThan(0);
    expect(full).toBeLessThan(0.005);
    const result = run(before, sharpenLayer);
    expect(result.doubts.map(doubt => [doubt.gating, doubt.actionable, doubt.note]))
      .toEqual([[false, undefined, 'Layer matte changed across only 0.02% of its area (target appears skipped).']]);
  });

  it('keeps the doubt for an amount 0 sharpen', () => {
    const none: Layer = { ...sharpenLayer, node: { type: 'sharpen', params: { stdDev: 0.75, scale: 0 } } };
    const result = run(texture(SIDE, SIDE), none);
    expect(result.doubts.map(doubt => doubt.note))
      .toEqual(['Layer matte changed across only 0.02% of its area (target appears skipped).']);
  });
});
