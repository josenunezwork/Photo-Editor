import { describe, expect, it } from 'vitest';
import { answerLiftedLettering, buildRemovalZone, completePaidMarkFootprint } from './paidMarkFootprint';

it('recovers pinholes and the collar with exact protection on a touching neighbour', () => {
  const width = 48;
  const height = 48;
  const fittedMark = new Uint8Array(width * height);
  const permission = new Uint8Array(fittedMark.length);
  const protectedPixels = new Uint8Array(fittedMark.length);
  for (let y = 4; y < 44; y++) {
    permission.fill(255, y * width + 4, y * width + 33);
    if (y >= 12 && y < 28) fittedMark.fill(255, y * width + 12, y * width + 30);
  }
  fittedMark[15 * width + 15] = 0;
  fittedMark[16 * width + 16] = 0;
  protectedPixels[16 * width + 16] = 255;
  protectedPixels[17 * width + 30] = 255;
  fittedMark[29 * width + 30] = 111;
  const source = new Uint8Array(fittedMark.length * 4);
  for (let i = 0; i < fittedMark.length; i++) {
    const pigment = fittedMark[i] || i === 15 * width + 15 || i === 16 * width + 16;
    source.set(pigment ? [190, 20, 20, 255] : [140, 140, 140, 255], i * 4);
  }
  source.set([165, 80, 80, 255], (30 * width + 30) * 4);
  const { alpha, filledHolePixels, collarPixels, clippedMarkPixels } = completePaidMarkFootprint({
    width, height, fittedMark, source, permission, protectedPixels,
  });
  expect(filledHolePixels).toBe(1);
  expect(collarPixels).toBeGreaterThan(0);
  expect(clippedMarkPixels).toBe(0);
  expect(alpha[15 * width + 15]).toBe(255);
  expect(alpha[30 * width + 30]).toBe(255);
  expect(alpha[16 * width + 16]).toBe(0);
  expect(alpha[17 * width + 30]).toBe(0);
  expect(alpha[29 * width + 33]).toBe(0);
  expect(alpha.every((value, i) => !value || (value <= permission[i]! && !protectedPixels[i]))).toBe(true);
});

it('keeps a clean letter counter and same-ink product trim outside the grounded mark', () => {
  const width = 48, height = 48;
  const fittedMark = new Uint8Array(width * height);
  const source = new Uint8Array(fittedMark.length * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    const counter = x >= 17 && x < 27 && y >= 17 && y < 27;
    const mark = x >= 14 && x < 30 && y >= 14 && y < 30 && !counter;
    if (mark) fittedMark[i] = 255;
    source.set(mark || x === 32 ? [220, 30, 30, 255] : [140, 140, 140, 255], i * 4);
  }
  const permission = new Uint8Array(fittedMark.length).fill(255);
  const input = { width, height, source, fittedMark, permission };
  const { alpha } = completePaidMarkFootprint(input);
  for (let y = 17; y < 27; y++) for (let x = 17; x < 27; x++) expect(alpha[y * width + x]).toBe(0);
  for (let y = 14; y < 30; y++) expect(alpha[y * width + 32]).toBe(0);
});


it('separates reliable detail clipping with hard exclusions taking precedence', () => {
  const width = 20, height = 20;
  const fittedMark = new Uint8Array(width * height).fill(255);
  const source = new Uint8Array(width * height * 4).fill(255);
  const permission = new Uint8Array(width * height).fill(255);
  const protectedClipAllowed = new Uint8Array(width * height);
  protectedClipAllowed.fill(255, 0, 15);
  permission.fill(0, 10, 15);
  const result = completePaidMarkFootprint({ width, height, fittedMark, source, permission, protectedClipAllowed });
  expect(result.protectedClippedPixels).toBe(10);
  expect(result.clippedMarkPixels).toBe(5);
  expect(result.alpha.slice(0, 15)).toEqual(new Uint8Array(15));
});

describe('answerLiftedLettering ties a lifted piece to the caption (review 6)', () => {
  // A half-opacity red caption of thin vertical strokes (4 px wide, 20 tall, one every 12 px) on a light surface; the
  // found strokes are `letters`. A dark opening on the caption's rows holds whatever the case puts there; the answer
  // shows the surfaces without the caption.
  const width = 200, height = 60, ink = [183, 25, 3];
  const over = (surface: number) => ink.map(value => Math.round(0.5 * value + 0.5 * surface));
  const bar = (x0: number) => (x: number, y: number) => y >= 20 && y < 40 && x >= x0 && x < x0 + 4;
  const run = (options: {
    found: readonly number[]; surfaceAt?: (x: number) => number; opening: { x0: number; x1: number; level: number };
    part: (x: number, y: number) => boolean; partColour?: readonly number[];
  }) => {
    const { found, opening, part } = options;
    const surfaceAt = options.surfaceAt ?? (() => 235);
    const inOpening = (x: number, y: number) => x >= opening.x0 && x < opening.x1 && y >= 12 && y < 48;
    const surface = (x: number, y: number) => inOpening(x, y) ? opening.level : surfaceAt(x);
    const photo = new Uint8Array(width * height * 4), answer = new Uint8Array(width * height * 4);
    const letters = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const at = y * width + x, s = surface(x, y);
      const letter = found.some(x0 => bar(x0)(x, y));
      if (letter) letters[at] = 1;
      photo.set([...letter ? over(s) : part(x, y) ? options.partColour ?? over(s) : [s, s, s], 255], at * 4);
      answer.set([s, s, s, 255], at * 4);
    }
    const lifted = answerLiftedLettering({ width, height, data: photo }, { data: answer }, letters, new Uint8Array(width * height).fill(255));
    let inPart = 0, total = 0;
    lifted.forEach((value, at) => { if (!value) return; total++; if (part(at % width, Math.floor(at / width))) inPart++; });
    return { inPart, total };
  };
  const found = [10, 22, 34, 62, 74, 86, 98, 110];

  it('lifts a letter between found letters over a dark opening, touching none of them', () => {
    expect(run({ found, opening: { x0: 44, x1: 60, level: 40 }, part: bar(48) })).toEqual({ inPart: 80, total: 80 });
  });

  it('does not lift a thick caption-coloured part inside the opening (stroke depth)', () => {
    const block = (x: number, y: number) => x >= 40 && x < 56 && y >= 22 && y < 38;
    expect(run({ found, opening: { x0: 38, x1: 58, level: 40 }, part: block }).inPart).toBe(0);
  });

  it('does not lift a caption-coloured stroke more than a glyph from every found letter (line tie)', () => {
    expect(run({ found, opening: { x0: 150, x1: 170, level: 40 }, part: bar(158) }).inPart).toBe(0);
  });

  it('lifts nothing when the pieces add up to more than a quarter of the found letters', () => {
    const two = (x: number, y: number) => bar(46)(x, y) || bar(74)(x, y);
    expect(run({ found: [10, 22, 34, 62], opening: { x0: 44, x1: 80, level: 40 }, part: two }).total).toBe(0);
  });

  it('does not widen the colour fit when the found letters lie over two surfaces: a neutral grey stroke stays', () => {
    const surfaceAt = (x: number) => x < 50 ? 235 : 120;
    expect(run({ found, surfaceAt, opening: { x0: 118, x1: 134, level: 30 }, part: bar(124), partColour: [80, 80, 80] }).inPart).toBe(0);
  });

  it('does not lift a thin caption-coloured line that starts beside the letters and runs along their rows (review 7)', () => {
    const opening = { x0: 116, x1: 200, level: 40 };
    const thin = (x: number, y: number) => x >= 123 && x < 197 && y >= 29 && y < 31;
    const thick = (x: number, y: number) => x >= 123 && x < 183 && y >= 28 && y < 31;
    expect(run({ found, opening, part: thin }).total).toBe(0);
    expect(run({ found, opening, part: thick }).total).toBe(0);
  });

  it('lifts no pixel farther than one glyph along the row from a found letter (review 7)', () => {
    // A 28 px line from 4 px past the last found letter (x 113): narrower than 1.5 glyphs, so only x <= 133 is lifted.
    const line = (x: number, y: number) => x >= 117 && x < 145 && y >= 29 && y < 32;
    expect(run({ found, opening: { x0: 114, x1: 200, level: 40 }, part: line })).toEqual({ inPart: 17 * 3, total: 17 * 3 });
  });
});

it('names the measured cast shadow in the zone, and nothing when none was measured', () => {
  const width = 300, height = 300, plane = (x0: number, y0: number, x1: number, y1: number) =>
    Uint8Array.from({ length: width * height }, (_, i) => i % width >= x0 && i % width < x1 && Math.floor(i / width) >= y0 && Math.floor(i / width) < y1 ? 255 : 0);
  const core = plane(120, 120, 180, 160), castShadow = plane(125, 150, 185, 175), plaques = plane(125, 168, 185, 175);
  const zone = buildRemovalZone({ width, height, core, castShadow, plaques, relightPer1024Px: 100 })!;
  const count = (mask: Uint8Array) => mask.reduce((sum, value) => sum + (value ? 1 : 0), 0);
  // Past the target and off the protected part: 5 px beside rows 150-159, then the full 60 px down to row 167.
  expect(count(zone.shadow!)).toBe(5 * 10 + 60 * 8);
  const bare = { width, height, core, plaques, relightPer1024Px: 100 };
  for (const none of [null, new Uint8Array(width * height), plane(130, 130, 150, 150)]) expect(buildRemovalZone({ ...bare, castShadow: none })!.shadow).toBeUndefined();
});
