import { expect, it } from 'vitest';

import { withWholeSides } from './cableSides';
import type { CableFind } from './findCables';

const width = 240, height = 90;
/** A wall of 210 with dark wires, 7 px wide, around the given heights. */
function wall(...wires: number[]) {
  const data = new Uint8Array(width * height * 4).fill(255);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) data.fill(wires.some((at) => Math.abs(y - at) <= 3) ? 40 : 210, (y * width + x) * 4, (y * width + x) * 4 + 3);
  return { width, height, data };
}
const line = (y: number, wide: number): CableFind => ({ id: 'a', points: Array.from({ length: 20 }, (_, i) => ({ x: 6 + 12 * i, y })), widths: Array.from({ length: 20 }, () => wide), width: wide, length: 228, score: 1 });
const middle = ({ points }: CableFind) => points.reduce((sum, { y }) => sum + y, 0) / points.length;

it('lays a line that runs beside its cable on the middle of it, and leaves a second wire close by alone', () => {
  const found = withWholeSides(wall(45, 56), line(42, 7));
  expect(middle(found)).toBeCloseTo(45, 0);
  expect(found.width).toBeLessThan(9);
});

it('takes both shaded sides of a pale cable whose middle is as light as the wall', () => {
  const photo = wall();
  for (let y = 37; y <= 53; y += 1) for (let x = 0; x < width; x += 1) photo.data.fill(Math.round(214 - 34 * (Math.abs(y - 45) / 8) ** 3), (y * width + x) * 4, (y * width + x) * 4 + 3);
  expect(withWholeSides(photo, line(45, 3)).width).toBeGreaterThan(14);
});

it('re-centers an 18 px glossy dark cable whose line was pulled to its darker rim', () => {
  const photo = wall();
  for (let y = 36; y <= 54; y += 1) {
    const o = (y - 45) / 9;
    const tone = Math.round(32 * (1 - 0.25 * o * o) + 28 * Math.max(0, 1 - Math.abs(o + 0.4) * 3));
    for (let x = 0; x < width; x += 1) photo.data.fill(tone, (y * width + x) * 4, (y * width + x) * 4 + 3);
  }
  const centered = withWholeSides(photo, line(51.5, 18));
  expect(Math.abs(middle(centered) - 45)).toBeLessThan(1.2);
  expect(Math.abs(centered.width - 18)).toBeLessThan(2);
});

it('takes both sides of a 17 px round pale cable from its lower shaded side, while keeping two 3 px wires 14 px apart separate', () => {
  const pale = wall();
  for (let y = 37; y <= 53; y += 1) {
    const tone = Math.round(214 - 34 * (Math.abs(y - 45) / 8) ** 3);
    for (let x = 0; x < width; x += 1) pale.data.fill(tone, (y * width + x) * 4, (y * width + x) * 4 + 3);
  }
  const fromLowerSide = withWholeSides(pale, line(53, 3.2));
  expect(fromLowerSide.width).toBeGreaterThan(14);
  expect(Math.abs(middle(fromLowerSide) - 45)).toBeLessThan(1);

  const twoWires = wall();
  for (let y = 0; y < height; y += 1) {
    const onWire = Math.abs(y - 40) <= 1 || Math.abs(y - 54) <= 1;
    if (!onWire) continue;
    for (let x = 0; x < width; x += 1) twoWires.data.fill(40, (y * width + x) * 4, (y * width + x) * 4 + 3);
  }
  const first = withWholeSides(twoWires, line(40, 3));
  const second = withWholeSides(twoWires, line(54, 3));
  expect(first.width).toBeLessThan(6);
  expect(Math.abs(middle(first) - 40)).toBeLessThan(1);
  expect(second.width).toBeLessThan(6);
  expect(Math.abs(middle(second) - 54)).toBeLessThan(1);

  // Softly blurred parallel wires (3 px wires 12 px apart, Gaussian sigma = 2 px) must not merge into one wide cable.
  const rawWires = new Float32Array(height).fill(210);
  for (let y = 0; y < height; y += 1) if (Math.abs(y - 40) <= 1 || Math.abs(y - 52) <= 1) rawWires[y] = 40;
  const softTwo = wall();
  for (let y = 0; y < height; y += 1) {
    let s = 0, w = 0;
    for (let d = -6; d <= 6; d += 1) { const k = Math.exp(-(d * d) / 8); s += rawWires[Math.max(0, Math.min(height - 1, y + d))]! * k; w += k; }
    const v = Math.round(s / w);
    for (let x = 0; x < width; x += 1) softTwo.data.fill(v, (y * width + x) * 4, (y * width + x) * 4 + 3);
  }
  const softFirst = withWholeSides(softTwo, line(40, 3));
  expect(softFirst.width).toBeLessThan(8);
  expect(Math.abs(middle(softFirst) - 40)).toBeLessThan(1);
});

it('keeps a paired pale cable centered across 50/50 and 75/25 rim crossovers without kinking', () => {
  const W = 520, H = 90;
  const data = new Uint8Array(W * H * 4).fill(255);
  for (let y = 0; y < H; y += 1) {
    const v = Math.abs(y - 45) <= 8 ? Math.round(214 - 34 * (Math.abs(y - 45) / 8) ** 3) : 210;
    for (let x = 0; x < W; x += 1) data.fill(v, (y * W + x) * 4, (y * W + x) * 4 + 3);
  }
  const photo = { width: W, height: H, data };

  const halfPts = Array.from({ length: 40 }, (_, i) => ({ x: 20 + 12 * i, y: i < 20 ? 53 : 37 }));
  const halfSplit = withWholeSides(photo, { id: 'h', points: halfPts, widths: halfPts.map(() => 3.2), width: 3.2, length: 468, score: 0.4 });
  expect(halfSplit.width).toBeGreaterThan(14);
  expect(Math.max(...halfSplit.points.map((p) => Math.abs(p.y - 45)))).toBeLessThan(2);

  const asymPts = Array.from({ length: 40 }, (_, i) => ({ x: 20 + 12 * i, y: i < 28 ? 53 : i < 34 ? 53 - ((i - 27) / 7) * 16 : 37 }));
  const asymSplit = withWholeSides(photo, { id: 'a', points: asymPts, widths: asymPts.map(() => 3.2), width: 3.2, length: 468, score: 0.4 });
  expect(asymSplit.width).toBeGreaterThan(14);
  expect(Math.max(...asymSplit.points.map((p) => Math.abs(p.y - 45)))).toBeLessThan(1.5);
});

it('ends a dark cable where it runs onto a wider rail, while keeping a gap where the cable returns', () => {
  const W = 520, H = 120;
  const makeStrip = (draw: (x: number, y: number) => number) => {
    const data = new Uint8Array(W * H * 4).fill(255);
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) data.fill(draw(x, y), (y * W + x) * 4, (y * W + x) * 4 + 3);
    return { width: W, height: H, data };
  };
  const longLine = (gaps?: readonly (readonly [number, number])[]): CableFind => {
    const pts = Array.from({ length: 42 }, (_, i) => ({ x: 40 + 10 * i, y: 60 }));
    return { id: 'b', points: pts, widths: pts.map(() => 10), width: 10, length: 410, score: 1, ...(gaps ? { gaps } : {}) };
  };

  // Dark 10 px cable ends at x = 260, wall gap 260..320, then a 22 px rail from x = 320..460.
  const withRail = makeStrip((x, y) => {
    if (x <= 260 && Math.abs(y - 60) <= 4.5) return 38;
    if (x >= 320 && Math.abs(y - 60) <= 10.5) return 38;
    return 205;
  });
  const trimmed = withWholeSides(withRail, longLine([[220, 280]]));
  expect(Math.abs(trimmed.points.at(-1)!.x - 260)).toBeLessThanOrEqual(20);
  expect(trimmed.gaps).toBeUndefined();

  // Dark 10 px cable with an occluding pale band at x = 220..280 where the same 10 px cable returns after x = 280.
  const withGap = makeStrip((x, y) => (x < 220 || x > 280) && Math.abs(y - 60) <= 4.5 ? 38 : 205);
  const kept = withWholeSides(withGap, longLine([[180, 240]]));
  expect(kept.points.at(-1)!.x).toBeGreaterThanOrEqual(440);
  expect(kept.gaps).toHaveLength(1);

  // Continuous 10 px dark cable crossing from bright sky (210) onto a darker background (55) must not be trimmed.
  const darkerBg = makeStrip((x, y) => Math.abs(y - 60) <= 4.5 ? 38 : x < 260 ? 210 : 55);
  const unbroken = withWholeSides(darkerBg, longLine());
  expect(unbroken.points).toHaveLength(42);
  expect(unbroken.points.at(-1)!.x).toBe(450);

  // Trimming an end inside an existing gap preserves the part of the gap still overlapping the kept cable.
  const trimInGap = makeStrip((x, y) => {
    if (x <= 160 && Math.abs(y - 60) <= 10.5) return 38; // wider rail at start
    if (x > 160 && Math.abs(y - 60) <= 4.5) return 38; // 10 px cable (gap [115, 220] covers an occluder up to x=260)
    return 205;
  });
  const keptGap = withWholeSides(trimInGap, longLine([[115, 220]]));
  expect(keptGap.points[0]!.x).toBeGreaterThanOrEqual(160);
  expect(keptGap.gaps).toHaveLength(1);
  expect(keptGap.gaps![0]![0]).toBe(0);
  expect(keptGap.gaps![0]![1]).toBeGreaterThanOrEqual(80);

  // Solid bright cable trims on a narrower rail or opposite-polarity dark rail; pale cable trims on blank wall.
  const brightToThin = makeStrip((x, y) => (x <= 260 ? Math.abs(y - 60) <= 4.5 : Math.abs(y - 60) <= 1.5) ? 235 : 60);
  expect(withWholeSides(brightToThin, longLine()).points.at(-1)!.x).toBeLessThanOrEqual(280);
  const brightToDark = makeStrip((x, y) => Math.abs(y - 60) <= 4.5 ? (x <= 260 ? 235 : 30) : 120);
  expect(withWholeSides(brightToDark, longLine()).points.at(-1)!.x).toBeLessThanOrEqual(270);
  const paleToWall = makeStrip((x, y) => x <= 260 && Math.abs(y - 60) <= 8 ? Math.round(214 - 34 * (Math.abs(y - 60) / 8) ** 3) : 210);
  const paleLine: CableFind = { ...longLine(), points: longLine().points.map((p) => ({ x: p.x, y: 68 })), width: 3.2, widths: Array(42).fill(3.2) };
  expect(withWholeSides(paleToWall, paleLine).points.at(-1)!.x).toBeLessThanOrEqual(270);
});
