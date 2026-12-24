import { describe, expect, it } from 'vitest';
import { createGradientPixels, normalizeGradientStops, sampleGradientStops, type GradientLine, type GradientOptions } from './gradient';
import { GRADIENT_PRESETS, instantiateGradientPreset } from './gradientPresets';
import { srgbToLinearChannel, hexToRgba, lumaSrgb } from '@/lib/color/color';
import { gradientFillMaskValue, gradientFillPaintAt, gradientFillSpec, gradientFillDither } from './gradientRamp';
import { createSelectionFromMask } from '@/model/Selection';
import { gradientFillFragmentShader } from '@/engine/gl/gradientFill';

const NO_OFFSET = { x: 0, y: 0 };

function baseOptions(overrides: Partial<GradientOptions> = {}): GradientOptions {
  return {
    shape: 'linear',
    colorMode: 'fg-bg',
    blendSpace: 'perceptual',
    reverse: false,
    dither: false,
    ...overrides,
  };
}

/** Read the RGBA quad at pixel (x, y) from a row-major Uint8Array. */
function pixelAt(pixels: Uint8Array, width: number, x: number, y: number) {
  const offset = (y * width + x) * 4;
  return {
    r: pixels[offset],
    g: pixels[offset + 1],
    b: pixels[offset + 2],
    a: pixels[offset + 3],
  };
}

const BLACK = '#000000';
const WHITE = '#ffffff';

describe('createGradientPixels — buffer shape', () => {
  it('returns an RGBA8 buffer sized width*height*4', () => {
    const line: GradientLine = { start: { x: 0, y: 0 }, end: { x: 4, y: 0 } };
    const pixels = createGradientPixels(4, 3, NO_OFFSET, line, WHITE, BLACK, baseOptions(), null);
    expect(pixels).toBeInstanceOf(Uint8Array);
    expect(pixels.length).toBe(4 * 3 * 4);
  });

  it('handles a 1x1 buffer without throwing', () => {
    const line: GradientLine = { start: { x: 0, y: 0 }, end: { x: 1, y: 0 } };
    const pixels = createGradientPixels(1, 1, NO_OFFSET, line, WHITE, BLACK, baseOptions(), null);
    expect(pixels.length).toBe(4);
  });
});

describe('createGradientPixels — linear endpoints (black -> white)', () => {
  // Stored bytes are LINEAR-LIGHT. Black/white survive sRGB->linear unchanged (0 and 1),
  // so they are stable endpoint anchors regardless of blend space.
  const width = 5;
  const line: GradientLine = { start: { x: 0, y: 0 }, end: { x: width, y: 0 } };

  it('is (near) start color at the start edge and end color at the far edge', () => {
    const pixels = createGradientPixels(width, 1, NO_OFFSET, line, BLACK, WHITE, baseOptions(), null);
    // sample center of x=0 is at 0.5 -> ratio 0.5/5 = 0.1 (close to black/start)
    const first = pixelAt(pixels, width, 0, 0);
    const last = pixelAt(pixels, width, width - 1, 0);
    // start side is darker than the end side along a black->white ramp
    expect(first.r).toBeLessThan(last.r);
    expect(first.a).toBe(255);
    expect(last.a).toBe(255);
  });

  it('clamps ratio below 0 to the start color (everything left of start is start)', () => {
    // start at x=3 center, so pixel x=0 has negative projection -> clamped to start (black)
    const clampLine: GradientLine = { start: { x: 3.5, y: 0 }, end: { x: 7.5, y: 0 } };
    const pixels = createGradientPixels(width, 1, NO_OFFSET, clampLine, BLACK, WHITE, baseOptions(), null);
    const left = pixelAt(pixels, width, 0, 0);
    expect(left).toEqual({ r: 0, g: 0, b: 0, a: 255 });
  });

  it('clamps ratio above 1 to the end color (everything past end is end)', () => {
    // line ends well before the last pixel -> last pixel clamped to end (white)
    const clampLine: GradientLine = { start: { x: 0, y: 0 }, end: { x: 1, y: 0 } };
    const pixels = createGradientPixels(width, 1, NO_OFFSET, clampLine, BLACK, WHITE, baseOptions(), null);
    const right = pixelAt(pixels, width, width - 1, 0);
    expect(right).toEqual({ r: 255, g: 255, b: 255, a: 255 });
  });

  it('produces a monotonic non-decreasing ramp for black -> white', () => {
    const pixels = createGradientPixels(width, 1, NO_OFFSET, line, BLACK, WHITE, baseOptions(), null);
    let prev = -1;
    for (let x = 0; x < width; x += 1) {
      const v = pixelAt(pixels, width, x, 0).r!;
      expect(v).toBeGreaterThanOrEqual(prev);
      prev = v;
    }
  });
});

describe('createGradientPixels — exact midpoint math (perceptual)', () => {
  it('stores the linear-light encoding of the perceptual sRGB midpoint', () => {
    // Single pixel whose center (0.5) sits exactly at the midpoint of a [0,1] line.
    const line: GradientLine = { start: { x: 0, y: 0 }, end: { x: 1, y: 0 } };
    const pixels = createGradientPixels(1, 1, NO_OFFSET, line, BLACK, WHITE, baseOptions(), null);
    // perceptual mix at t=0.5 -> sRGB 0.5; stored as linear bytes -> srgbToLinear(0.5)*255 rounded.
    const expected = Math.round(srgbToLinearChannel(0.5) * 255);
    const px = pixelAt(pixels, 1, 0, 0);
    expect(px.r).toBe(expected);
    expect(px.g).toBe(expected);
    expect(px.b).toBe(expected);
    expect(px.a).toBe(255);
  });
});

describe('createGradientPixels — blend space', () => {
  it('linear blend differs from perceptual blend at the midpoint', () => {
    const line: GradientLine = { start: { x: 0, y: 0 }, end: { x: 1, y: 0 } };
    const perceptual = createGradientPixels(1, 1, NO_OFFSET, line, BLACK, WHITE, baseOptions({ blendSpace: 'perceptual' }), null);
    const linear = createGradientPixels(1, 1, NO_OFFSET, line, BLACK, WHITE, baseOptions({ blendSpace: 'linear' }), null);
    // linear-space midpoint of (0,1) is 0.5 in linear -> 0.5*255; perceptual midpoint is darker.
    expect(linear[0]).toBe(Math.round(0.5 * 255));
    expect(perceptual[0]).toBe(Math.round(srgbToLinearChannel(0.5) * 255));
    expect(linear[0]).not.toBe(perceptual[0]);
  });

  it('agrees at clamped t=0/t=1 endpoints regardless of blend space', () => {
    // A short line so the outer pixels project past [0,1] and clamp to pure black/white.
    // Both blend spaces collapse to the same color at t=0 and t=1 (only the middle differs).
    const width = 5;
    const line: GradientLine = { start: { x: 2, y: 0 }, end: { x: 3, y: 0 } };
    const perceptual = createGradientPixels(width, 1, NO_OFFSET, line, BLACK, WHITE, baseOptions({ blendSpace: 'perceptual' }), null);
    const linear = createGradientPixels(width, 1, NO_OFFSET, line, BLACK, WHITE, baseOptions({ blendSpace: 'linear' }), null);
    // x=0 (center 0.5) projects to a negative ratio -> clamped to black in both spaces.
    expect(pixelAt(perceptual, width, 0, 0)).toEqual({ r: 0, g: 0, b: 0, a: 255 });
    expect(pixelAt(linear, width, 0, 0)).toEqual({ r: 0, g: 0, b: 0, a: 255 });
    // x=width-1 projects past the end -> clamped to white in both spaces.
    expect(pixelAt(perceptual, width, width - 1, 0)).toEqual({ r: 255, g: 255, b: 255, a: 255 });
    expect(pixelAt(linear, width, width - 1, 0)).toEqual({ r: 255, g: 255, b: 255, a: 255 });
  });
});

describe('multi-stop gradients', () => {
  it('normalizes, clamps, and sorts custom stops without mutating the source', () => {
    const source = [
      { id: 'late', offset: 1.4, color: '#ffffff', opacity: 2 },
      { id: 'early', offset: -0.2, color: '#000000', opacity: -1 },
      { id: 'middle', offset: 0.4, color: '#ff0000', opacity: 0.5 },
    ];
    const normalized = normalizeGradientStops(source);

    expect(normalized.map((stop) => stop.id)).toEqual(['early', 'middle', 'late']);
    expect(normalized.map((stop) => stop.offset)).toEqual([0, 0.4, 1]);
    expect(normalized.map((stop) => stop.opacity)).toEqual([0, 0.5, 1]);
    expect(source[0]?.offset).toBe(1.4);
  });

  it('samples the segment surrounding the requested position', () => {
    const sampled = sampleGradientStops([
      { id: 'black', offset: 0, color: '#000000', opacity: 1 },
      { id: 'red', offset: 0.5, color: '#ff0000', opacity: 0.5 },
      { id: 'white', offset: 1, color: '#ffffff', opacity: 0 },
    ], 0.5, 'linear');

    expect(sampled).toEqual({ r: 1, g: 0, b: 0, a: 0.5 });
  });

  it('renders custom stop opacity into the pixel alpha', () => {
    const line: GradientLine = { start: { x: 0, y: 0 }, end: { x: 1, y: 0 } };
    const pixels = createGradientPixels(1, 1, NO_OFFSET, line, BLACK, WHITE, baseOptions({
      colorMode: 'custom',
      stops: [
        { id: 'start', offset: 0, color: '#ff0000', opacity: 1 },
        { id: 'middle', offset: 0.5, color: '#00ff00', opacity: 0.25 },
        { id: 'end', offset: 1, color: '#0000ff', opacity: 0 },
      ],
    }), null);

    expect(pixelAt(pixels, 1, 0, 0).a).toBe(Math.round(0.25 * 255));
  });

  it('instantiates built-in presets with stable independent stop objects', () => {
    const preset = GRADIENT_PRESETS[0];
    expect(preset).toBeDefined();

    const first = instantiateGradientPreset(preset!);
    const second = instantiateGradientPreset(preset!);
    first[0]!.color = '#000000';

    expect(first).toHaveLength(3);
    expect(second[0]?.color).not.toBe(first[0]?.color);
  });
});

describe('createGradientPixels — reverse', () => {
  it('mirrors the ramp (reverse of black->white at x equals non-reverse at width-1-x)', () => {
    const width = 6;
    const line: GradientLine = { start: { x: 0, y: 0 }, end: { x: width, y: 0 } };
    const normal = createGradientPixels(width, 1, NO_OFFSET, line, BLACK, WHITE, baseOptions(), null);
    const reversed = createGradientPixels(width, 1, NO_OFFSET, line, BLACK, WHITE, baseOptions({ reverse: true }), null);
    // ratio' = 1 - ratio, and the sample grid is symmetric about the center, so
    // reversed[x] should equal normal[width-1-x].
    for (let x = 0; x < width; x += 1) {
      expect(pixelAt(reversed, width, x, 0).r).toBe(pixelAt(normal, width, width - 1 - x, 0).r);
    }
  });

  it('reverse turns a low ratio into the end color', () => {
    // pixel near the start would be ~start; reversed it becomes ~end.
    const width = 4;
    const line: GradientLine = { start: { x: 0, y: 0 }, end: { x: width, y: 0 } };
    const reversed = createGradientPixels(width, 1, NO_OFFSET, line, BLACK, WHITE, baseOptions({ reverse: true }), null);
    const normal = createGradientPixels(width, 1, NO_OFFSET, line, BLACK, WHITE, baseOptions(), null);
    expect(pixelAt(reversed, width, 0, 0).r!).toBeGreaterThan(pixelAt(normal, width, 0, 0).r!);
  });
});

describe('createGradientPixels — color mode fg-transparent', () => {
  it('fades alpha to 0 toward the end (background becomes transparent foreground)', () => {
    const width = 5;
    const line: GradientLine = { start: { x: 0, y: 0 }, end: { x: width, y: 0 } };
    // fg opaque white, fg-transparent => bg = white with a=0.
    const pixels = createGradientPixels(width, 1, NO_OFFSET, line, WHITE, BLACK, baseOptions({ colorMode: 'fg-transparent' }), null);
    const first = pixelAt(pixels, width, 0, 0);
    const last = pixelAt(pixels, width, width - 1, 0);
    // Near the start: full alpha. Near the end: nearly transparent.
    expect(first.a!).toBeGreaterThan(last.a!);
    expect(last.a!).toBeLessThan(first.a!);
  });

  it('ignores the supplied background color in fg-transparent (uses fg rgb with a=0)', () => {
    const width = 2;
    const line: GradientLine = { start: { x: 0, y: 0 }, end: { x: width, y: 0 } };
    const withBlackBg = createGradientPixels(width, 1, NO_OFFSET, line, WHITE, '#000000', baseOptions({ colorMode: 'fg-transparent' }), null);
    const withRedBg = createGradientPixels(width, 1, NO_OFFSET, line, WHITE, '#ff0000', baseOptions({ colorMode: 'fg-transparent' }), null);
    // Background color is overridden, so the two buffers are byte-identical.
    expect(Array.from(withBlackBg)).toEqual(Array.from(withRedBg));
  });
});

describe('createGradientPixels — radial shape', () => {
  it('is the start color at the line origin and grows outward', () => {
    // start at center of a 5x5; radial ratio 0 at origin -> start color (black).
    const width = 5;
    const height = 5;
    const line: GradientLine = { start: { x: 2.5, y: 2.5 }, end: { x: 4.5, y: 2.5 } };
    const pixels = createGradientPixels(width, height, NO_OFFSET, line, BLACK, WHITE, baseOptions({ shape: 'radial' }), null);
    const center = pixelAt(pixels, width, 2, 2); // pixel center (2.5,2.5) == origin -> ratio 0
    const corner = pixelAt(pixels, width, 0, 0); // far from origin -> clamped toward end (white)
    expect(center).toEqual({ r: 0, g: 0, b: 0, a: 255 });
    expect(corner.r!).toBeGreaterThan(center.r!);
  });

  it('is rotationally symmetric (equal distance -> equal value)', () => {
    const width = 5;
    const height = 5;
    const line: GradientLine = { start: { x: 2.5, y: 2.5 }, end: { x: 4.5, y: 2.5 } };
    const pixels = createGradientPixels(width, height, NO_OFFSET, line, BLACK, WHITE, baseOptions({ shape: 'radial' }), null);
    // Four pixels equidistant from the (2.5,2.5) origin should match.
    const up = pixelAt(pixels, width, 2, 0).r;
    const down = pixelAt(pixels, width, 2, 4).r;
    const left = pixelAt(pixels, width, 0, 2).r;
    const right = pixelAt(pixels, width, 4, 2).r;
    expect(up).toBe(down);
    expect(left).toBe(right);
    expect(up).toBe(left);
  });
});

describe('createGradientPixels — reflected shape', () => {
  it('is symmetric about the start point (|projection|)', () => {
    // start in the middle; reflected uses abs(linear), so equal +/- offsets match.
    const width = 7;
    const line: GradientLine = { start: { x: 3.5, y: 0 }, end: { x: 6.5, y: 0 } };
    const pixels = createGradientPixels(width, 1, NO_OFFSET, line, BLACK, WHITE, baseOptions({ shape: 'reflected' }), null);
    // pixel x=3 center 3.5 == start -> ratio 0 -> black.
    expect(pixelAt(pixels, width, 3, 0)).toEqual({ r: 0, g: 0, b: 0, a: 255 });
    // mirror pixels around x=3 should match: x=2 vs x=4, x=1 vs x=5, x=0 vs x=6.
    expect(pixelAt(pixels, width, 2, 0).r).toBe(pixelAt(pixels, width, 4, 0).r);
    expect(pixelAt(pixels, width, 1, 0).r).toBe(pixelAt(pixels, width, 5, 0).r);
    expect(pixelAt(pixels, width, 0, 0).r).toBe(pixelAt(pixels, width, 6, 0).r);
  });
});

describe('createGradientPixels — conical shape', () => {
  it('produces a bounded ratio (angle / 2pi) yielding valid bytes everywhere', () => {
    const width = 6;
    const height = 6;
    const line: GradientLine = { start: { x: 3, y: 3 }, end: { x: 5, y: 3 } };
    const pixels = createGradientPixels(width, height, NO_OFFSET, line, BLACK, WHITE, baseOptions({ shape: 'conical' }), null);
    // every byte in range and alpha full (no selection)
    for (let i = 0; i < pixels.length; i += 4) {
      expect(pixels[i]!).toBeGreaterThanOrEqual(0);
      expect(pixels[i]!).toBeLessThanOrEqual(255);
      expect(pixels[i + 3]).toBe(255);
    }
  });

  it('wraps angle into [0, 2pi) so values straddling the axis stay in range', () => {
    // pixels on opposite sides of the axis direction should still map to valid bytes,
    // and the two halves above/below the axis differ (a real sweep, not flat).
    const width = 6;
    const height = 6;
    const line: GradientLine = { start: { x: 3, y: 3 }, end: { x: 5, y: 3 } };
    const pixels = createGradientPixels(width, height, NO_OFFSET, line, BLACK, WHITE, baseOptions({ shape: 'conical' }), null);
    const above = pixelAt(pixels, width, 4, 1).r; // up-right quadrant
    const below = pixelAt(pixels, width, 4, 5).r; // down-right quadrant
    expect(above).not.toBe(below);
  });
});

describe('createGradientPixels — selection masking', () => {
  it('zeroes alpha outside the selection and keeps it inside', () => {
    const width = 4;
    const height = 1;
    // selection: only x=1 and x=2 are selected (value 1), x=0 and x=3 are 0.
    const mask = new Float32Array([0, 1, 1, 0]);
    const selection = createSelectionFromMask(width, height, mask);
    const line: GradientLine = { start: { x: 0, y: 0 }, end: { x: width, y: 0 } };
    const pixels = createGradientPixels(width, height, NO_OFFSET, line, WHITE, BLACK, baseOptions(), selection);
    expect(pixelAt(pixels, width, 0, 0).a).toBe(0);
    expect(pixelAt(pixels, width, 1, 0).a).toBe(255);
    expect(pixelAt(pixels, width, 2, 0).a).toBe(255);
    expect(pixelAt(pixels, width, 3, 0).a).toBe(0);
  });

  it('scales alpha by a partial (feathered) selection value', () => {
    const width = 2;
    const height = 1;
    const mask = new Float32Array([0.5, 1]);
    const selection = createSelectionFromMask(width, height, mask);
    const line: GradientLine = { start: { x: 0, y: 0 }, end: { x: width, y: 0 } };
    // solid white fg-bg so base alpha is 1 everywhere; selection scales it.
    const pixels = createGradientPixels(width, height, NO_OFFSET, line, WHITE, WHITE, baseOptions(), selection);
    expect(pixelAt(pixels, width, 0, 0).a).toBe(Math.round(0.5 * 255));
    expect(pixelAt(pixels, width, 1, 0).a).toBe(255);
  });

  it('uses documentOffset to index into the selection mask', () => {
    // 4-wide selection; render a 2-wide tile starting at document x=2.
    const selWidth = 4;
    const mask = new Float32Array([0, 0, 1, 0]); // only doc x=2 selected
    const selection = createSelectionFromMask(selWidth, 1, mask);
    const line: GradientLine = { start: { x: 0, y: 0 }, end: { x: 2, y: 0 } };
    const pixels = createGradientPixels(2, 1, { x: 2, y: 0 }, line, WHITE, WHITE, baseOptions(), selection);
    // tile pixel 0 -> doc x=2 (selected), tile pixel 1 -> doc x=3 (not selected).
    expect(pixelAt(pixels, 2, 0, 0).a).toBe(255);
    expect(pixelAt(pixels, 2, 1, 0).a).toBe(0);
  });
});

describe('createGradientPixels — degenerate / edge inputs', () => {
  it('does not divide by zero when start equals end (zero-length line)', () => {
    const width = 3;
    const line: GradientLine = { start: { x: 1, y: 0 }, end: { x: 1, y: 0 } };
    const pixels = createGradientPixels(width, 1, NO_OFFSET, line, BLACK, WHITE, baseOptions(), null);
    // dist is floored at 0.0001 so no NaN; every byte is finite and in range.
    for (const v of pixels) {
      expect(Number.isFinite(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(255);
    }
  });

  it('treats malformed fg/bg hex as white (hexToRgba fallback)', () => {
    const width = 2;
    const line: GradientLine = { start: { x: 0, y: 0 }, end: { x: width, y: 0 } };
    const pixels = createGradientPixels(width, 1, NO_OFFSET, line, 'not-a-color', 'also-bad', baseOptions(), null);
    // both endpoints fall back to white -> solid opaque white linear bytes (255).
    for (let x = 0; x < width; x += 1) {
      expect(pixelAt(pixels, width, x, 0)).toEqual({ r: 255, g: 255, b: 255, a: 255 });
    }
  });

  it('keeps all bytes within [0,255] even with dithering enabled', () => {
    const width = 8;
    const line: GradientLine = { start: { x: 0, y: 0 }, end: { x: width, y: 0 } };
    const pixels = createGradientPixels(width, 4, NO_OFFSET, line, BLACK, WHITE, baseOptions({ dither: true }), null);
    for (const v of pixels) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(255);
    }
  });

  it('dithering does not perturb the alpha channel', () => {
    const width = 4;
    const line: GradientLine = { start: { x: 0, y: 0 }, end: { x: width, y: 0 } };
    const dithered = createGradientPixels(width, 1, NO_OFFSET, line, WHITE, BLACK, baseOptions({ dither: true }), null);
    // alpha (offset+3) is computed from color.a * selection only, no noise term.
    for (let x = 0; x < width; x += 1) {
      expect(pixelAt(dithered, width, x, 0).a).toBe(255);
    }
  });
});

describe('non-destructively scaled layer gradient geometry', () => {
  it('samples the document selection through a distinct source/display scale', () => {
    const selection = createSelectionFromMask(4, 1, new Float32Array([0, 0, 0, 1]));
    const pixels = createGradientPixels(
      2,
      1,
      NO_OFFSET,
      { start: { x: 0, y: 0 }, end: { x: 2, y: 0 } },
      WHITE,
      WHITE,
      baseOptions(),
      selection,
      {
        offset: NO_OFFSET,
        rotation: 0,
        size: { w: 4, h: 1 },
        sourceSize: { w: 2, h: 1 },
      },
    );

    expect(pixelAt(pixels, 2, 0, 0).a).toBe(0);
    expect(pixelAt(pixels, 2, 1, 0).a).toBe(255);
  });
});

describe('createGradientPixels — layer mask output', () => {
  const width = 64;
  const line: GradientLine = { start: { x: 0, y: 0 }, end: { x: width, y: 0 } };

  // A dithered fill is held to the undithered mirror: the two paths use different noise, each within half a step.
  function worstMirrorDiff(options: GradientOptions, foreground: string, background: string): number {
    const pixels = createGradientPixels(width, 1, NO_OFFSET, line, foreground, background, options, null, 0, 'mask');
    const spec = gradientFillSpec(line, foreground, background, { ...options, dither: false });
    if (!spec) throw new Error('expected a shader spec');
    const paint = new Float32Array(4);
    let worst = 0;
    for (let x = 0; x < width; x += 1) {
      gradientFillPaintAt(spec, x, 0, paint);
      const expected = gradientFillMaskValue(paint) * 255;
      const px = pixelAt(pixels, width, x, 0);
      expect(px.g).toBe(px.r);
      expect(px.b).toBe(px.r);
      worst = Math.max(worst, Math.abs((px.r ?? 0) - expected));
    }
    return worst;
  }

  it('gives the shader mask value at the midpoint (byte 128 for black to white)', () => {
    const pixels = createGradientPixels(2, 1, NO_OFFSET, { start: { x: 0, y: 0 }, end: { x: 2, y: 0 } }, BLACK, WHITE, baseOptions(), null, 0, 'mask');
    // Pixel 0 centre is at ratio 0.25, pixel 1 at 0.75: a straight coverage ramp gives 64 and 191.
    expect(pixelAt(pixels, 2, 0, 0).r).toBe(64);
    expect(pixelAt(pixels, 2, 1, 0).r).toBe(191);
  });

  it('matches gradientFillMaskValue within one byte for perceptual, linear and custom ramps', () => {
    expect(worstMirrorDiff(baseOptions(), BLACK, WHITE)).toBeLessThanOrEqual(1);
    expect(worstMirrorDiff(baseOptions({ blendSpace: 'linear' }), BLACK, WHITE)).toBeLessThanOrEqual(1);
    expect(worstMirrorDiff(baseOptions({ colorMode: 'custom', stops: instantiateGradientPreset(GRADIENT_PRESETS[2]!) }), BLACK, WHITE)).toBeLessThanOrEqual(1);
    expect(worstMirrorDiff(baseOptions({ dither: true }), '#203040', '#f0c080')).toBeLessThanOrEqual(1);
  });

  it('keeps the alpha and leaves colour-layer output unchanged', () => {
    const options = baseOptions({ colorMode: 'fg-transparent' });
    const layer = createGradientPixels(width, 1, NO_OFFSET, line, '#336699', WHITE, options, null);
    const explicit = createGradientPixels(width, 1, NO_OFFSET, line, '#336699', WHITE, options, null, 0, 'layer');
    const mask = createGradientPixels(width, 1, NO_OFFSET, line, '#336699', WHITE, options, null, 0, 'mask');
    expect(explicit).toEqual(layer);
    for (let x = 0; x < width; x += 1) expect(pixelAt(mask, width, x, 0).a).toBe(pixelAt(layer, width, x, 0).a);
  });
});

describe('gradientRamp', () => {
  const line = { start: { x: 9.3, y: 6.7 }, end: { x: 51.2, y: 33.4 } };
  const stops = [
    { id: 'a', offset: 0.1, color: '#101820', opacity: 1 },
    { id: 'b', offset: 0.45, color: '#f2aa4c', opacity: 0.4 },
    { id: 'c', offset: 0.8, color: '#2c5f2d', opacity: 1 },
  ];
  const options = (partial: Partial<GradientOptions>): GradientOptions => ({
    shape: 'linear', colorMode: 'fg-bg', blendSpace: 'perceptual', reverse: false, dither: false, ...partial,
  });

  describe('gradient shader mirror', () => {
    it.each([
      ['linear', {}], ['reflected', { shape: 'reflected' }], ['radial', { shape: 'radial' }], ['conical', { shape: 'conical' }],
      ['linear blend', { blendSpace: 'linear' }], ['reversed', { reverse: true }], ['to transparent', { colorMode: 'fg-transparent' }],
      ['custom stops', { colorMode: 'custom', stops }], ['custom stops, linear blend, radial', { colorMode: 'custom', stops, blendSpace: 'linear', shape: 'radial' }],
    ] as const)('is the 8-bit CPU fill before quantization: %s', (_label, partial) => {
      const width = 64;
      const height = 40;
      const cpu = createGradientPixels(width, height, { x: 0, y: 0 }, line, '#0b1d3a', '#f4e9d8', options(partial), null);
      const spec = gradientFillSpec(line, '#0b1d3a', '#f4e9d8', options(partial))!;
      const paint = [0, 0, 0, 0];
      let worst = 0;
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          gradientFillPaintAt(spec, x, y, paint);
          for (let channel = 0; channel < 4; channel += 1) {
            worst = Math.max(worst, Math.abs(paint[channel]! * 255 - cpu[(y * width + x) * 4 + channel]!));
          }
        }
      }
      // Half a byte is the rounding the 8-bit fill applies; the rest is float order of operations.
      expect(worst).toBeLessThanOrEqual(0.5 + 1e-6);
    });

    it('refuses a ramp longer than one draw carries and pads a short one', () => {
      const many = Array.from({ length: 17 }, (_, index) => ({ id: index.toString(), offset: index / 16, color: '#336699', opacity: 1 }));
      expect(gradientFillSpec(line, '#000000', '#ffffff', options({ colorMode: 'custom', stops: many }))).toBeNull();
      const spec = gradientFillSpec(line, '#000000', '#ffffff', options({ colorMode: 'custom', stops: many.slice(0, 16) }))!;
      expect([spec.stopCount, spec.stopColors.length, spec.stopOffsets.length]).toEqual([16, 64, 16]);
    });

    it('dithers by a fixed integer hash within half an 8-bit step of the encoded value', () => {
      let low = 1;
      let high = -1;
      let sum = 0;
      for (let y = 0; y < 64; y += 1) {
        for (let x = 0; x < 64; x += 1) {
          const value = gradientFillDither(x, y);
          low = Math.min(low, value);
          high = Math.max(high, value);
          sum += value;
        }
      }
      expect(low).toBeGreaterThanOrEqual(-0.5);
      expect(high).toBeLessThan(0.5);
      expect(high - low).toBeGreaterThan(0.95);
      expect(Math.abs(sum / 4096)).toBeLessThan(0.02);
      const plain = [0, 0, 0, 0];
      const dithered = [0, 0, 0, 0];
      gradientFillPaintAt(gradientFillSpec(line, '#0b1d3a', '#f4e9d8', options({}))!, 30, 20, plain);
      gradientFillPaintAt(gradientFillSpec(line, '#0b1d3a', '#f4e9d8', options({ dither: true }))!, 30, 20, dithered);
      expect(dithered).not.toEqual(plain);
      expect(dithered[3]).toBe(plain[3]);
    });
  });

  describe('gradient on a layer mask', () => {
    const horizontal = { start: { x: 0, y: 0 }, end: { x: 100, y: 0 } };
    const maskAt = (spec: NonNullable<ReturnType<typeof gradientFillSpec>>, x: number) => {
      const paint = [0, 0, 0, 0];
      gradientFillPaintAt(spec, x, 0, paint);
      return gradientFillMaskValue(paint);
    };

    it('writes 50 percent coverage at the midpoint of a white-to-black ramp', () => {
      const spec = gradientFillSpec(horizontal, '#ffffff', '#000000', options({}))!;
      // Pixel 49 samples ratio 0.495; the ramp is linear in coverage, so it is 1 - 0.495.
      expect(maskAt(spec, 49)).toBeCloseTo(0.505, 3);
      expect(maskAt(spec, 0)).toBeCloseTo(0.995, 3);
      expect(maskAt(spec, 99)).toBeCloseTo(0.005, 3);
    });

    it('writes the same coverage as a brush in the stop colour', () => {
      const spec = gradientFillSpec(horizontal, '#808080', '#808080', options({}))!;
      expect(maskAt(spec, 30)).toBeCloseTo(lumaSrgb(hexToRgba('#808080')), 5);
    });

    it('is a straight line in coverage across the whole perceptual ramp, and brighter at the middle in linear blend', () => {
      const spec = gradientFillSpec(horizontal, '#ffffff', '#000000', options({}))!;
      let worst = 0;
      for (let x = 0; x < 100; x += 1) worst = Math.max(worst, Math.abs(maskAt(spec, x) - (1 - (x + 0.5) / 100)));
      expect(worst).toBeLessThan(1e-6);
      const linear = gradientFillSpec(horizontal, '#ffffff', '#000000', options({ blendSpace: 'linear' }))!;
      expect(maskAt(linear, 49)).toBeGreaterThan(0.7);
    });

    it('dithers mask coverage by the same half step as the encoded colour', () => {
      const plain = gradientFillSpec(horizontal, '#ffffff', '#000000', options({}))!;
      const dithered = gradientFillSpec(horizontal, '#ffffff', '#000000', options({ dither: true }))!;
      let worst = 0;
      for (let x = 1; x < 99; x += 1) {
        const expected = maskAt(plain, x) + gradientFillDither(x, 0) / 255;
        worst = Math.max(worst, Math.abs(maskAt(dithered, x) - expected) * 255);
      }
      expect(worst).toBeLessThan(1e-3);
    });

    it('has the shader encode the paint to sRGB before taking mask luma, and only on masks', () => {
      const source = gradientFillFragmentShader(false);
      const maskBranch = source.slice(source.indexOf('if (uMode >= 2) {'), source.indexOf('} else {', source.indexOf('if (uMode >= 2) {')));
      expect(maskBranch).toMatch(/linear_to_srgb\(clamp\(paint\.rgb, 0\.0, 1\.0\)\)/);
      expect(source.slice(source.indexOf('} else {', source.indexOf('if (uMode >= 2) {')))).toContain('outColor = srcOver(dst, paint, opacity);');
    });
  });
});
