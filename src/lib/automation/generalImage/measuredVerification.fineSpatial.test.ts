import { describe, expect, it } from 'vitest';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { applyAdjustmentNodeToRaster } from './layerProgramAdjustments';
import type { AdjustmentNodeValue, Layer, LayerProgram, Raster, ResolvedMatte } from './layerProgramTypes';
import { evaluateProgramMeasuredChecks, fineSpatialAdjustNote, measureLayerEffectPresent } from './measuredVerification';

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
