import { describe, expect, it } from 'vitest';

import { defaultLevelsMap } from '@/engine/ops/registry';
import { applyAdjustmentNodeToRaster } from '@/lib/automation/generalImage/layerProgramAdjustments';

function singlePixel(r: number, g: number, b: number, a = 255) {
  return {
    width: 1,
    height: 1,
    data: new Uint8Array([r, g, b, a]),
  };
}

describe('CPU/batch adjustment parity against WebGL2 editor shaders', () => {
  it.fails('Defect: Levels applies per-channel red/green/blue before master value to match levelsFragmentShader (tone.ts:265-267)', () => {
    // src/engine/shaders/ops/tone.ts:265-267 evaluates `mapLevel(mapLevel(color.r, 1), 0)`
    // (per-channel first, master value second).
    // src/lib/automation/generalImage/layerProgramAdjustments.ts:557-560 evaluates master value
    // FIRST (`v1 = evaluateLevelsChannel(value, v0)`) and per-channel SECOND (`red(v1)`).
    // On black input (0), setting red.lowOutput=0.5 and value.highInput=0.5 yields:
    //   - Editor shader: 0 -> Red: 0.5 -> Value (0..0.5 -> 0..1): 1.0 (255)
    //   - CPU batch:     0 -> Value: 0 -> Red (lowOutput=0.5): 0.5 (128) — a 127-level error!
    const levels = defaultLevelsMap();
    levels.red = { ...levels.red, lowOutput: 0.5, highOutput: 1 };
    levels.value = { ...levels.value, lowInput: 0, highInput: 0.5 };

    const out = applyAdjustmentNodeToRaster(
      singlePixel(0, 0, 0),
      { x: 0, y: 0, width: 1, height: 1 },
      null,
      { type: 'levels', params: { levels, space: 'perceptual' } },
      undefined,
      'editor',
    );

    expect(out.data[0]).toBeGreaterThanOrEqual(253);
  });

  it.fails('Defect: Exposure with non-zero blackLevel preserves white point using GEGL gain = 1/(2^-exposure - blackLevel) (tone.ts:154-158)', () => {
    // src/engine/shaders/ops/tone.ts:154-158 computes:
    //   white = exp2(-uExposure); gain = 1.0 / max(white - uBlackLevel, 1e-6);
    //   out = (src - uBlackLevel) * gain
    // At exposure=0, blackLevel=0.5, white input (1.0 linear) stays 1.0 (255 sRGB).
    // src/lib/automation/generalImage/layerProgramAdjustments.ts:505-507 computes
    // `(lin - blackLevel) * 2^exposure` = (1 - 0.5) * 1 = 0.5 linear (~188 sRGB), darkening white!
    const out = applyAdjustmentNodeToRaster(
      singlePixel(255, 255, 255),
      { x: 0, y: 0, width: 1, height: 1 },
      null,
      { type: 'exposure', params: { blackLevel: 0.5, exposure: 0 } },
    );

    expect(out.data[0]).toBeGreaterThanOrEqual(253);
    expect(out.data[1]).toBeGreaterThanOrEqual(253);
    expect(out.data[2]).toBeGreaterThanOrEqual(253);
  });

  it.fails('Defect: Hue-Saturation positive lightness lightens pure saturated red toward white like HSL hueSaturationFragmentShader (color.ts:121)', () => {
    // src/engine/shaders/ops/color.ts:95-122 converts RGB -> HSL and adjusts L:
    //   L = hsl.z + lv * (1.0 - hsl.z)
    // Pure red (255, 0, 0) has HSL L=0.5; at lightness=+1.0, L becomes 1.0 -> white (255, 255, 255).
    // src/lib/automation/generalImage/layerProgramAdjustments.ts:823-859 uses HSV where V=max=1.0,
    // so `nextV = max + (1 - max) * dl = 1.0`, leaving pure red completely unchanged at (255, 0, 0)!
    const out = applyAdjustmentNodeToRaster(
      singlePixel(255, 0, 0),
      { x: 0, y: 0, width: 1, height: 1 },
      null,
      {
        type: 'hue-saturation',
        params: {
          hue: [0, 0, 0, 0, 0, 0, 0],
          saturation: [0, 0, 0, 0, 0, 0, 0],
          lightness: [1, 0, 0, 0, 0, 0, 0],
          overlap: 0,
        },
      },
    );

    expect(out.data[0]).toBeGreaterThanOrEqual(250);
    expect(out.data[1]).toBeGreaterThanOrEqual(250);
    expect(out.data[2]).toBeGreaterThanOrEqual(250);
  });

  it('handles 0-opacity no-op, white-balance neutralization, and out-of-bounds ROI guard cleanly', () => {
    const src = singlePixel(160, 140, 115);

    const zeroOpacity = applyAdjustmentNodeToRaster(
      src,
      { x: 0, y: 0, width: 1, height: 1 },
      null,
      { type: 'exposure', params: { blackLevel: 0, exposure: 4 }, opacity: 0 },
    );
    expect(Array.from(zeroOpacity.data)).toEqual([160, 140, 115, 255]);

    // Color temperature cooling a warm pixel lowers R relative to B and preserves alpha.
    const cooled = applyAdjustmentNodeToRaster(
      src,
      { x: 0, y: 0, width: 1, height: 1 },
      null,
      { type: 'color-temperature', params: { temperature: -0.5, tint: 0 } },
    );
    expect(cooled.data[0]!).toBeLessThan(src.data[0]!);
    expect(cooled.data[2]!).toBeGreaterThan(src.data[2]!);
    expect(cooled.data[3]).toBe(255);

    // Zero-size ROI throws RangeError instead of silently writing out of bounds.
    expect(() =>
      applyAdjustmentNodeToRaster(
        src,
        { x: 0, y: 0, width: 0, height: 1 },
        null,
        { type: 'brightness-contrast', params: { brightness: 0.2, contrast: 0 } },
      ),
    ).toThrow(RangeError);
  });
});
