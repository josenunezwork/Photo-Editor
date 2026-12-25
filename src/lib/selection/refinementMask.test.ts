import { describe, expect, it } from 'vitest';
import { createSelectionFromMask, createSelectionFromNormalizedMask } from '@/model/Selection';
import { getSelectionBlockSummary } from '@/model/selectionBlockSummary';
import { refineSubjectCutout } from '@/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement';
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import { refineHair } from './hairBand';
import { refinementMask } from './refinementMask';
import { edgeRefinementGrid, edgeRefinementMask, edgeRefinementSeed, limitEdgeRefinement, screenRefinementSource } from './edgeRefinementMask';

it('keeps coverage bit for bit outside a marked edge area and fades at its boundary', () => {
  const source = createSelectionFromMask(12, 10, new Float32Array(120).fill(0.13));
  const result = edgeRefinementMask(source, new Uint8Array(120).fill(255), { x: 3, y: 2, w: 6, h: 6 });
  expect(result.data[0]).toBe(source.data[0]);
  expect(result.data[2 * 12 + 3]).toBeGreaterThan(source.data[0]);
  expect(result.data[2 * 12 + 3]).toBeLessThan(1);
  expect(result.data[4 * 12 + 5]).toBe(1);
  expect(result.data[7 * 12 + 9]).toBe(source.data[0]);
});

it('bounds the display grid, preserves aspect ratio and samples original coverage without changing the source', () => {
  const data = Float32Array.from({ length: 80 }, (_, i) => i / 80);
  const source = createSelectionFromMask(10, 8, data, 6);
  const screen = screenRefinementSource(source, 5);
  expect([screen.width, screen.height, screen.feather]).toEqual([5, 4, 3]);
  expect(screen.data[0]).toBe(source.data[11]);
  expect(screen.data.at(-1)).toBe(source.data[79]);
  expect(source.data).toEqual(data);
  expect(screenRefinementSource(source, 20)).toBe(source);
});

it('attaches a SelectionBlockSummary to refined masks for immediate Apply boundary extraction', () => {
  const mask = new Float32Array(32 * 32);
  for (let y = 8; y < 24; y += 1) {
    mask.fill(1, y * 32 + 8, y * 32 + 24);
  }
  const source = createSelectionFromMask(32, 32, mask);
  for (const kind of ['feather', 'grow', 'shrink', 'border', 'smooth'] as const) {
    const refined = refinementMask(source, kind, 3);
    expect(getSelectionBlockSummary(refined)).not.toBeNull();
  }
});

it('rounds coverage to a byte seed and maps a whole-photo byte matte back to exact Float32 coverage', () => {
  const coverage = Float32Array.from({ length: 256 }, (_, i) => i / 255);
  const source = createSelectionFromMask(16, 16, coverage);
  const seed = edgeRefinementSeed(source);
  expect(seed).toEqual(Uint8Array.from({ length: 256 }, (_, i) => i));
  const refined = edgeRefinementMask(source, seed);
  expect(refined.data).toEqual(coverage);
  expect(refined.bounds).toEqual({ x: 0, y: 0, w: 16, h: 16 });
  expect(refined.feather).toBe(0);
});

it('applies full edge refinement up to canvas borders while still fading interior area edges', () => {
  const source = createSelectionFromMask(20, 20, new Float32Array(400).fill(1));

  const fullCanvas = limitEdgeRefinement(source, () => 0, { x: 0, y: 0, w: 20, h: 20 });
  expect(fullCanvas.data[0]).toBe(0);
  expect(fullCanvas.data[10 * 20]).toBe(0);
  expect(fullCanvas.data[10]).toBe(0);
  expect(fullCanvas.data[10 * 20 + 19]).toBe(0);
  expect(fullCanvas.data[19 * 20 + 10]).toBe(0);
  expect(fullCanvas.data[19 * 20 + 19]).toBe(0);

  const interior = limitEdgeRefinement(source, () => 0, { x: 5, y: 5, w: 10, h: 10 });
  expect(interior.data[10 * 20 + 5]).toBeGreaterThan(0);
  expect(interior.data[10 * 20 + 5]).toBeLessThan(1);
  expect(interior.data[0]).toBe(1);

  const partialBorder = limitEdgeRefinement(source, () => 0, { x: 0, y: 5, w: 10, h: 15 });
  expect(partialBorder.data[12 * 20]).toBe(0);
  expect(partialBorder.data[19 * 20]).toBe(0);
  expect(partialBorder.data[19 * 20 + 4]).toBe(0);
  expect(partialBorder.data[5 * 20]).toBeGreaterThan(0);
  expect(partialBorder.data[5 * 20]).toBeLessThan(1);
  expect(partialBorder.data[19 * 20 + 9]).toBeGreaterThan(0);
  expect(partialBorder.data[19 * 20 + 9]).toBeLessThan(1);
  expect(partialBorder.data[4 * 20]).toBe(1);
  expect(partialBorder.data[19 * 20 + 10]).toBe(1);
});

// Smooth was a closing then an opening, which left a rectangle square at every radius. It is now the majority within
// the radius, as in Photoshop, so the pixels pinned to the old passes are gone.
it('Smooth rounds corners, drops bumps and holes, and leaves straight edges, soft ramps and the photo border alone', () => {
  const width = 90, height = 60, at = (x: number, y: number) => y * width + x;
  const data = Float32Array.from({ length: width * height }, (_, i) => Number(i % width >= 20 && i % width < 70 && i >= at(0, 10) && i < at(0, 50)));
  data[at(45, 9)] = 1;
  data[at(45, 30)] = 0;
  const { data: smooth, bounds } = refinementMask(createSelectionFromMask(width, height, data), 'smooth', 8);
  expect(bounds).toEqual({ x: 20, y: 10, w: 50, h: 40 });
  expect([smooth[at(20, 10)], smooth[at(69, 49)], smooth[at(45, 9)], smooth[at(45, 30)]]).toEqual([0, 0, 0, 1]);
  for (let x = 31; x < 59; x += 1) expect([smooth[at(x, 9)], smooth[at(x, 10)]]).toEqual([0, 1]);

  // A soft edge that runs into the top and bottom of the photo, and a strip along its right side thinner than the radius.
  const ramp = Float32Array.from({ length: width * height }, (_, i) => (i % width >= 86 ? 1 : Math.max(0, Math.min(1, (40.3 - (i % width)) / 12))));
  expect(refinementMask(createSelectionFromMask(width, height, ramp), 'smooth', 8).data).toEqual(ramp);
});

// Grow and Shrink cut corners into an octagon, as Photoshop's Expand does; checked pixel by pixel, the photo border included.
it('Grow and Shrink give the largest and smallest coverage within an octagon of the radius', () => {
  const width = 41, height = 33, radius = 7;
  const data = Float32Array.from({ length: width * height }, (_, i) => (i % width > 25 && i < 20 * width ? 1 : i % 197 === 3 ? 0.6 : 0));
  const source = createSelectionFromMask(width, height, data);
  const grow = refinementMask(source, 'grow', radius).data, shrink = refinementMask(source, 'shrink', radius).data;
  // Radius 7 is a 3 px square and 2 steps along each diagonal.
  const steps: Array<[number, number]> = [];
  for (let y = -radius; y <= radius; y += 1) for (let x = -radius; x <= radius; x += 1) if (Math.abs(x) + Math.abs(y) <= 10) steps.push([x, y]);
  const expected = [new Float32Array(data.length), new Float32Array(data.length)];
  for (let i = 0; i < data.length; i += 1) {
    const near = steps.flatMap(([dx, dy]) => {
      const x = i % width + dx, y = Math.floor(i / width) + dy;
      return x < 0 || y < 0 || x >= width || y >= height ? [] : [source.data[y * width + x]!];
    });
    expected[0]![i] = Math.max(...near);
    expected[1]![i] = Math.min(...near);
  }
  expect(grow).toEqual(expected[0]);
  expect(shrink).toEqual(expected[1]);
});

// Refine Edge end to end on synthetic shapes, with the CPU twin of the GPU edge refiner
// (`subjectCutoutGpuRefine.browser.test.ts` holds the two together).
const SIDE = 400;
type Rgb = readonly [number, number, number];
type Paint = (x: number, y: number) => Rgb;
const WHITE: Paint = () => [255, 255, 255], BLACK: Paint = () => [0, 0, 0];
const TWO_TONE: Paint = (x, y) => ((x + y) % 90 < 45 ? [215, 60, 50] : [240, 225, 200]);
const BANDED: Paint = (_x, y) => (y % 70 < 35 ? [40, 80, 60] : [120, 140, 170]);
const fromCentre = (x: number, y: number) => Math.hypot(x + 0.5 - SIDE / 2, y + 0.5 - SIDE / 2);
const field = (at: (x: number, y: number) => number) => Float32Array.from({ length: SIDE * SIDE }, (_, i) => at(i % SIDE, Math.floor(i / SIDE)));
const disc = (radius: number, soft = 0) => field((x, y) => (soft
  ? Math.max(0, Math.min(1, (radius + soft / 2 - fromCentre(x, y)) / soft)) : Number(fromCentre(x, y) < radius)));

function refineEdge(truth: Float32Array, selected: Float32Array, radius: number, subject = WHITE, background = BLACK): Float32Array {
  const rgba = new Uint8Array(SIDE * SIDE * 4).fill(255);
  for (let i = 0; i < truth.length; i += 1) {
    const front = subject(i % SIDE, Math.floor(i / SIDE)), back = background(i % SIDE, Math.floor(i / SIDE));
    for (let c = 0; c < 3; c += 1) {
      const light = truth[i]! * srgbToLinearChannel(front[c]! / 255) + (1 - truth[i]!) * srgbToLinearChannel(back[c]! / 255);
      rgba[i * 4 + c] = Math.round(linearToSrgbChannel(light) * 255);
    }
  }
  const source = createSelectionFromMask(SIDE, SIDE, selected);
  const seed = edgeRefinementSeed(refinementMask(source, 'feather', radius));
  const grid = { ...edgeRefinementGrid(SIDE, SIDE, radius), hardCoverage: edgeRefinementSeed(source) };
  return edgeRefinementMask(source, refineSubjectCutout({ width: SIDE, height: SIDE, rgba }, seed, grid), null).data;
}
/** Lowest coverage left on the solid subject, `inset` px or more inside its edge. */
function solidFloor(result: Float32Array, solidRadius: number, inset: number): number {
  let floor = 1;
  for (let i = 0; i < result.length; i += 1) if (fromCentre(i % SIDE, Math.floor(i / SIDE)) < solidRadius - inset) floor = Math.min(floor, result[i]!);
  return floor;
}

it.each([1, 4, 8, 9, 12, 20, 35, 50])('Refine Edge at %i px keeps the whole inside of a solid subject', (radius) => {
  expect(solidFloor(refineEdge(disc(120), disc(120), radius), 120, 3)).toBeGreaterThan(0.99);
  const soft = disc(120, 20);
  expect(solidFloor(refineEdge(soft, soft.map(v => Number(v >= 0.5)), radius), 110, 2)).toBeGreaterThan(0.95);
});

it.each([20, 50])('Refine Edge at %i px keeps a two-tone subject on a banded background', (radius) => {
  const truth = disc(120, 4);
  expect(solidFloor(refineEdge(truth, truth.map(v => Number(v >= 0.5)), radius, TWO_TONE, BANDED), 118, 3)).toBeGreaterThan(0.85);
});

it('draws an even ring round a soft disc at 50 px instead of blocks', () => {
  const soft = disc(120, 20);
  const result = refineEdge(soft, soft.map(v => Number(v >= 0.5)), 50);
  let error = 0;
  for (let i = 0; i < result.length; i += 1) error += Math.abs(result[i]! - soft[i]!);
  // 7671 px of wrong coverage before the refiner knew which side its cells were on.
  expect(error).toBeLessThan(2000);
});

it.each([[20, 0.2], [50, 0.65]])('Refine Edge at %i px still brings in thin strands outside the selection', (radius, share) => {
  const strands = field((x, y) => {
    const degrees = (Math.atan2(y + 0.5 - SIDE / 2, x + 0.5 - SIDE / 2) * 180) / Math.PI + 360;
    const across = (Math.abs((degrees % 12) - 6) * Math.PI) / 180 * fromCentre(x, y);
    return Math.max(Math.min(1, Math.max(0, (82 - fromCentre(x, y)) / 4)), Number(across < 1.2 && fromCentre(x, y) < 115));
  });
  const result = refineEdge(strands, disc(82), radius);
  let found = 0, total = 0;
  for (let i = 0; i < result.length; i += 1) if (strands[i] === 1 && fromCentre(i % SIDE, Math.floor(i / SIDE)) >= 82) { total += 1; found += result[i]!; }
  expect(found / total).toBeGreaterThan(share);
  // The solid part stays selected even where hairs leave it.
  let kept = 0, solid = 0;
  for (let i = 0; i < result.length; i += 1) if (fromCentre(i % SIDE, Math.floor(i / SIDE)) < 76) { solid += 1; kept += result[i]!; }
  expect(kept / solid).toBeGreaterThan(0.99);
});

it('snaps a loose selection onto the subject at 50 px', () => {
  const result = refineEdge(disc(108), disc(120), 50);
  for (let i = 0; i < result.length; i += 1) if (fromCentre(i % SIDE, Math.floor(i / SIDE)) > 110) expect(result[i]!).toBeLessThan(0.05);
});

describe('refineHair', () => {
  it('brings out a painted strand, keeps the unpainted edge, and gives the edge back when the paint is taken away', () => {
    const width = 80, height = 60, data = new Uint8Array(width * height * 4), mask = new Float32Array(width * height);
    for (let at = 0; at < mask.length; at += 1) {
      const x = at % width, y = Math.floor(at / width);
      const hair = x < 30 || (x < 50 && (y === 20 || y === 21 || y === 50 || y === 51));
      data.set(hair ? [90, 50, 30, 255] : [150, 180, 200, 255], at * 4);
      mask[at] = x < 30 ? 1 : 0;
    }
    const source = createSelectionFromNormalizedMask(width, height, mask, 0), photo = { width, height, data };
    const over = { points: [40, 14, 40, 28], size: 28, take: false };
    const refined = refineHair(source, photo, [over]);
    const at = (x: number, y: number) => refined.data[y * width + x]!;
    expect([at(40, 20), at(40, 21), at(29, 14)].every((share) => share > 0.9)).toBe(true);
    expect([at(40, 16), at(40, 25), at(52, 20)].every((share) => share < 0.1)).toBe(true);
    expect(refined.data.slice(45 * width)).toEqual(source.data.slice(45 * width));
    expect(refineHair(source, photo, [over, { ...over, size: 60, take: true }]).data).toEqual(source.data);
  });

  it('keeps dark hair whole where light streaks run through it, and still opens a true gap', () => {
    const width = 160, height = 120, data = new Uint8Array(width * height * 4), mask = new Float32Array(width * height);
    const gap = (x: number, y: number) => x >= 74 && x < 84 && y >= 76 && y < 92, streak = (x: number, y: number) => x < 90 && (x + y) % 14 < 3;
    for (let at = 0; at < mask.length; at += 1) {
      const x = at % width, y = Math.floor(at / width);
      data.set(x >= 90 || gap(x, y) ? [190, 125, 98, 255] : streak(x, y) ? [104, 66, 48, 255] : [34, 22, 18, 255], at * 4);
      mask[at] = x < 90 ? 1 : 0;
    }
    const refined = refineHair(createSelectionFromNormalizedMask(width, height, mask, 0), { width, height, data }, [{ points: [80, 10, 80, 110], size: 50, take: false }]);
    let torn = 0;
    for (let y = 20; y < 66; y += 1) for (let x = 58; x < 86; x += 1) if (refined.data[y * width + x]! < 0.8) torn += 1;
    expect(torn).toBeLessThan(20);
    expect(refined.data[84 * width + 79]!).toBeLessThan(0.1);
    expect(refined.data[60 * width + 98]!).toBeLessThan(0.05);
  });
});
