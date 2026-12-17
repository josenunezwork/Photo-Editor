import { describe, expect, it } from 'vitest';
import { encodePointToken, encodeSparsePrompt, parseSam2PromptConstants, sampleStrokePrompts } from './sam2PromptEncode';

/** A constants file with known values: posmat x-row 0.25 in column 0, y-row 0.5 in column 1, embeds 10+j and -j. */
function constantsBytes(): ArrayBuffer {
  const view = new DataView(new ArrayBuffer(768 * 4));
  view.setFloat32(0 * 4, 0.25, true);
  view.setFloat32((128 + 1) * 4, 0.5, true);
  for (let j = 0; j < 256; j++) { view.setFloat32((256 + j) * 4, 10 + j, true); view.setFloat32((512 + j) * 4, -j, true); }
  return view.buffer;
}

describe('prompt constants', () => {
  it('reads 768 little-endian floats as posmat, point embedding and padding', () => {
    const c = parseSam2PromptConstants(new Uint8Array(constantsBytes()));
    expect(c.posmat).toHaveLength(256);
    expect(c.posmat[0]).toBe(0.25);
    expect(c.posmat[129]).toBe(0.5);
    expect(c.pointEmbed[0]).toBe(10);
    expect(c.notAPoint[255]).toBe(-255);
  });

  it('refuses a file of another size or with non-finite values (the plan expected a 2.55 MB file with box tokens)', () => {
    expect(() => parseSam2PromptConstants(new ArrayBuffer(2_673_664))).toThrow(/size/);
    const bad = new DataView(constantsBytes());
    bad.setFloat32(40, Number.NaN, true);
    expect(() => parseSam2PromptConstants(bad.buffer)).toThrow();
  });
});

describe('point encoding', () => {
  const c = parseSam2PromptConstants(constantsBytes());

  it('is the Fourier feature of the normalised point plus the positive embedding', () => {
    // Right edge: cx = 2 * (1023.5 + 0.5) / 1024 - 1 = 1, so column 0 has v = 2π * 0.25 = π/2.
    const t = encodePointToken(c, 1023.5, 511.5);
    expect(t[0]).toBeCloseTo(1 + 10, 5);
    expect(t[128]).toBeCloseTo(0 + 10 + 128, 5);
    // Column 1 depends only on y; cy = 0 here.
    expect(t[1]).toBeCloseTo(0 + 11, 5);
    expect(t[129]).toBeCloseTo(1 + 10 + 129, 5);
    // Bottom edge: cy = 1, v = 2π * 0.5 = π.
    const b = encodePointToken(c, 511.5, 1023.5);
    expect(b[1]).toBeCloseTo(0 + 11, 5);
    expect(b[129]).toBeCloseTo(-1 + 10 + 129, 5);
  });

  it('builds one point plus padding, or two points with no padding, through the encoder stretch', () => {
    const one = encodeSparsePrompt(c, [{ x: 1535.5, y: 512 }], 1536, 1024);
    expect(one).toHaveLength(512);
    // x 1535.5 of 1536 maps to 1023.5 of 1024 (stretch, not letterbox).
    expect(one[0]).toBeCloseTo(11, 4);
    expect(Array.from(one.subarray(256))).toEqual(Array.from(c.notAPoint));
    const two = encodeSparsePrompt(c, [{ x: 0, y: 0 }, { x: 1535.5, y: 512 }], 1536, 1024);
    expect(two[256]).toBeCloseTo(11, 4);
    expect(two[256 + 255]).not.toBe(-255);
  });

  it('refuses zero or three points: the decoder has two slots and no box or negative token', () => {
    expect(() => encodeSparsePrompt(c, [], 10, 10)).toThrow();
    expect(() => encodeSparsePrompt(c, [{ x: 1, y: 1 }, { x: 2, y: 2 }, { x: 3, y: 3 }], 10, 10)).toThrow();
    expect(() => encodeSparsePrompt(c, [{ x: Number.NaN, y: 1 }], 10, 10)).toThrow();
  });
});

describe('stroke sampling', () => {
  it('spaces samples evenly by arc length, ends included, capped', () => {
    const path = [{ x: 0, y: 0 }, { x: 600, y: 0 }, { x: 600, y: 600 }];
    const pts = sampleStrokePrompts(path, 1000, 1000, { maxPoints: 4, spacingFraction: 0.05 });
    expect(pts).toHaveLength(4);
    expect(pts[0]).toEqual({ x: 0, y: 0 });
    expect(pts[1]!.x).toBeCloseTo(400); expect(pts[1]!.y).toBeCloseTo(0);
    expect(pts[2]!.x).toBeCloseTo(600); expect(pts[2]!.y).toBeCloseTo(200);
    expect(pts[3]).toEqual({ x: 600, y: 600 });
  });

  it('turns a dab or a short stroke into one point at its middle, and an empty path into none', () => {
    expect(sampleStrokePrompts([{ x: 5, y: 5 }], 1000, 1000)).toEqual([{ x: 5, y: 5 }]);
    expect(sampleStrokePrompts([{ x: 0, y: 0 }, { x: 20, y: 0 }], 1000, 1000)).toEqual([{ x: 10, y: 0 }]);
    expect(sampleStrokePrompts([], 1000, 1000)).toEqual([]);
  });

  it('uses about one sample per 5 % of the diagonal by default, at most eight', () => {
    const d = Math.hypot(1536, 1024);
    expect(sampleStrokePrompts([{ x: 0, y: 0 }, { x: 0.16 * d, y: 0 }], 1536, 1024)).toHaveLength(4);
    expect(sampleStrokePrompts([{ x: 0, y: 0 }, { x: 1536, y: 1024 }], 1536, 1024)).toHaveLength(8);
  });
});
