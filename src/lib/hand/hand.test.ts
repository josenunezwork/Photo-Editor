import { describe, expect, it } from 'vitest';
import { readHandPlan } from './contract';
import { lookAt } from './look';
import { playHand, type HandPorts } from './play';
import { coverInside } from './shape';
import { snapToLine } from './snapLine';
import { snapToEdge, snapToSpot, type HandPhoto } from './snapPath';

const W = 320, H = 200;
/** A gray slope with some grain; `paint` puts something on it. */
function picture(paint: (x: number, y: number, under: number) => readonly number[] | null): HandPhoto {
  const data = new Uint8ClampedArray(W * H * 4);
  let seed = 7;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    seed = (seed * 48_271) % 2_147_483_647;
    const under = 120 + x * 0.12 + (seed / 2_147_483_647 - 0.5) * 6, c = paint(x + 0.5, y + 0.5, under) ?? [under, under, under * 0.94];
    data.set([c[0]!, c[1]!, c[2]!, 255], (y * W + x) * 4);
  }
  return { width: W, height: H, data };
}
const wave = (x: number): number => 100 + 22 * Math.sin(x / 38);
/** Copies the nearest untouched pixel of the row: enough to see where the hand works. */
const ports: HandPorts = { fill: async (pixels, state, width) => {
  const out = pixels.slice();
  for (let i = 0; i < state.length; i++) if (state[i] === 1) {
    let d = 1; const row = Math.floor(i / width);
    while (d < width && !([i - d, i + d].some((q) => Math.floor(q / width) === row && state[q] === 0))) d++;
    const from = Math.floor((i - d) / width) === row && state[i - d] === 0 ? i - d : i + d;
    if (state[from] === 0) out.set(pixels.subarray(from * 4, from * 4 + 4), i * 4);
  }
  return out;
} };
const plan = (strokes: unknown, photo = { width: W, height: H }) => { const read = readHandPlan({ strokes }, photo); if ('wrong' in read) throw new Error(read.wrong); return read.plan; };

describe('the hand feels for the exact place', () => {
  it('moves a rough outline onto the edge', () => {
    const photo = picture((x, y) => (Math.hypot(x - 160, y - 100) < 60 ? [60, 90, 150] : null));
    const rough = Array.from({ length: 14 }, (_, i) => { const a = i / 14 * Math.PI * 2, r = 60 + (i % 2 ? 5 : -4); return { x: 160 + Math.cos(a) * r, y: 100 + Math.sin(a) * r }; });
    const { points, sure } = snapToEdge(photo, rough, { closed: true, reach: 10 });
    expect(points.reduce((sum, p) => sum + Math.abs(Math.hypot(p.x - 160, p.y - 100) - 60), 0) / points.length).toBeLessThan(0.7);
    expect(sure).toBeGreaterThan(0.35);
  });
  it('finds the border of a knitted thing from far inside it, and does not take the threads for one', () => {
    const photo = picture((x, y) => (x > 60 && x < 260 && y > 40 && y < 160 ? ((x + (Math.floor(y / 8) % 2) * 6) % 12 < 5 || y % 8 < 3 ? [70, 16, 14] : [250, 120, 110]) : null));
    const rough = [[84, 62], [160, 40], [236, 40], [258, 100], [240, 142], [160, 160], [80, 138], [60, 100]].map(([x, y]) => ({ x: x!, y: y! }));
    const { points, sure } = snapToEdge(photo, rough, { closed: true, reach: 32 });
    const off = points.filter((p) => Math.abs(p.x - 160) < 80).map((p) => Math.min(Math.abs(p.y - 40), Math.abs(p.y - 160))).sort((a, b) => a - b);
    expect(off[Math.floor(off.length * 0.9)]).toBeLessThan(1.5);
    expect(sure).toBeGreaterThan(0.35);
  });
  it('follows a thin line and says how wide it is', () => {
    const photo = picture((x, y) => (Math.abs(y - wave(x)) < 2.5 ? [240, 240, 238] : null));
    const { points, widths } = snapToLine(photo, [10, 60, 110, 160, 210, 260, 310].map((x, i) => ({ x, y: wave(x) + (i % 2 ? 4 : -4) })), { reach: 12 });
    expect(Math.max(...points.map((p) => Math.abs(p.y - wave(p.x))))).toBeLessThan(1);
    expect(Math.abs(widths.reduce((a, b) => a + b, 0) / widths.length - 5)).toBeLessThan(1);
  });
  it('holds a line that a program aimed well beside, and stays on the faint one next to a strong one', () => {
    const off = [10, 60, 110, 160, 210, 260, 310].map((x, i) => ({ x, y: wave(x) + [17, 12, -3, 9, 16, 5, 14][i]! }));
    const farthest = (points: readonly { x: number; y: number }[]) => Math.max(...points.slice(4, -4).map((p) => Math.abs(p.y - wave(p.x))));
    expect(farthest(snapToLine(picture((x, y) => (Math.abs(y - wave(x)) < 2.5 ? [240, 240, 238] : null)), off, { reach: 28 }).points)).toBeLessThan(1.5);
    const two = picture((x, y, under) => (Math.abs(y - wave(x) - 18) < 3 ? [30, 30, 32] : Math.abs(y - wave(x)) < 2 ? [under + 34, under + 34, under + 30] : null));
    expect(farthest(snapToLine(two, [10, 60, 110, 160, 210, 260, 310].map((x, i) => ({ x, y: wave(x) + (i % 2 ? 4 : -3) })), { reach: 28 }).points)).toBeLessThan(1.5);
  });
  it('says so where no line lies', () => {
    expect(snapToLine(picture(() => null), [10, 110, 210, 310].map((x) => ({ x, y: wave(x) })), { reach: 28 }).sure).toBeLessThan(0.35);
  });
  it('finds the speck beside the point', () => {
    const found = snapToSpot(picture((x, y) => (Math.hypot(x - 90, y - 70) < 4 ? [60, 55, 50] : null)), { x: 96, y: 65 });
    expect(Math.hypot((found?.x ?? 0) - 90, (found?.y ?? 0) - 70)).toBeLessThan(1.5);
  });

  it('finds a faint speck beside a strong edge, and takes the edge alone for none', () => {
    const beside = (speck: number) => picture((x, y, under) => (x > 180 ? [230, 120, 40] : [under - speck * Math.exp(-((x - 162) ** 2 + (y - 100) ** 2) / 18), under, under * 0.94]));
    expect(snapToSpot(beside(0), { x: 168, y: 100 })).toBeNull();
    const found = snapToSpot(beside(45), { x: 168, y: 100 })!;
    expect(Math.hypot(found.x - 162, found.y - 100)).toBeLessThan(2.5);
  });
});

describe('the hand plays strokes', () => {
  it('takes a line away, leaves the photo it was given alone and touches nothing far off', async () => {
    const photo = picture((x, y) => (Math.abs(y - wave(x)) < 2.5 ? [240, 240, 238] : null)), before = photo.data.slice();
    const { works, photo: after } = await playHand(photo, plan([{ tool: 'heal', path: [[4, wave(4) + 3], [80, wave(80) - 3], [160, wave(160) + 3], [240, wave(240) - 3], [316, wave(316)]] }]), ports);
    expect(works[0]!.report.done).toBe(true);
    let left = 0; for (let x = 8; x < 312; x++) if (after.data[(Math.floor(wave(x)) * W + x) * 4]! > 200) left++;
    expect(left).toBe(0);
    expect(after.data.slice(0, W * 40 * 4)).toEqual(before.slice(0, W * 40 * 4));
    expect(photo.data).toEqual(before);
  });
  it('heals a soft spot with its whole rim, also where the photo is four times the close-up', async () => {
    const photo = picture((x, y, under) => { const v = under - 70 * Math.exp(-((x - 160) ** 2 + (y - 100) ** 2) / 128); return [v, v, v * 0.94]; });
    const read = readHandPlan({ seen: { box: [0, 0, W, H], size: [W / 4, H / 4] }, strokes: [{ tool: 'heal', path: [[41, 24]] }] }, photo);
    if ('wrong' in read) throw new Error(read.wrong);
    const { photo: now } = await playHand(photo, read.plan, ports);
    const left = Array.from({ length: 80 }, (_, i) => { let sum = 0; for (let y = 97; y < 104; y++) sum += now.data[(y * W + 120 + i) * 4]!; return Math.abs(sum / 7 - 120 - (120.5 + i) * 0.12); });
    // The slope under it alone makes 4.
    expect(Math.max(...left)).toBeLessThan(7);
  });

  it('marks no pixel that it would not change: a fill takes every marked one for unknown', () => {
    const { data } = coverInside([{ x: 20, y: 20 }, { x: 150, y: 24 }, { x: 24, y: 150 }], 9, { width: 200, height: 200 })!;
    expect(data.filter((share) => share > 0 && Math.round(share * 2 * 255) === 0)).toHaveLength(0);
  });
  it('does not let a soft area fade out where the photo ends', async () => {
    const { photo: after } = await playHand(picture(() => null), plan([{ tool: 'darken', amount: 0.5, area: true, corners: true, soft: 60, path: [[0, 0], [W, 0], [W, 60], [0, 60]] }]), ports);
    const row = (y: number) => { let s = 0; for (let x = 0; x < W; x++) s += after.data[(y * W + x) * 4]!; return s / W; };
    expect(Math.abs(row(1) - row(20))).toBeLessThan(3);
    expect(row(150) - row(1)).toBeGreaterThan(15);
  });
  it('gives a copy of the same wall the light of its new place, and leaves a copy of something else as it is', async () => {
    // The wall is a third darker on the left; a piece of orange cloth hangs on the right.
    const photo = picture((x, y, under) => (x > 270 ? [230, 120, 40] : [under, under, under * 0.94].map((v) => v * (0.7 + 0.3 * Math.min(1, x / 200)))));
    const middle = (of: HandPhoto, x: number, y: number, c: number) => { let sum = 0; for (let v = -4; v <= 4; v++) for (let u = -4; u <= 4; u++) sum += of.data[((y + v) * W + x + u) * 4 + c]!; return sum / 81; };
    const copy = async (from: number[]) => (await playHand(photo, plan([{ tool: 'clone', path: [[60, 100], [80, 100]], from, size: 30, soft: 6 }]), ports)).photo;
    expect(Math.abs(middle(await copy([200, 60]), 70, 100, 0) - middle(photo, 70, 100, 0))).toBeLessThan(3);
    const cloth = await copy([290, 60]);
    expect([0, 1, 2].map((c) => Math.round(middle(cloth, 70, 100, c)))).toEqual([230, 120, 40]);
  });

  it('lightens a shadow until it matches what lies beside it', async () => {
    const inside = (x: number, y: number) => Math.min(1, Math.max(0, (44 - Math.hypot(x - 160, y - 100)) / 12 + 0.5));
    const photo = picture((x, y, under) => { const k = 0.6 ** inside(x, y); return [under * k, under * k, under * 0.94 * k]; });
    const { photo: after } = await playHand(photo, plan([{ tool: 'lighten', area: true, even: true, soft: 14, path: Array.from({ length: 12 }, (_, i) => [160 + Math.cos(i * Math.PI / 6) * 46, 100 + Math.sin(i * Math.PI / 6) * 46]) }]), ports);
    const mean = (d: ArrayLike<number>, x0: number) => { let s = 0; for (let y = 90; y < 110; y++) for (let x = x0; x < x0 + 20; x++) s += d[(y * W + x) * 4]!; return s / 400; };
    expect(mean(photo.data, 150)).toBeLessThan(100);
    expect(Math.abs(mean(after.data, 150) - 139)).toBeLessThan(7);
  });
  it('takes a very soft shadow away without a line where its measuring ends', async () => {
    const share = (x: number, y: number) => 1 / (1 + Math.exp((Math.hypot(x - 160, y - 100) - 46) / 9));
    const photo = picture((x, y, under) => { const k = 0.7 ** share(x, y); return [under * k, under * k, under * 0.94 * k]; });
    const { photo: after } = await playHand(photo, plan([{ tool: 'lighten', area: true, even: true, soft: 40, path: Array.from({ length: 12 }, (_, i) => [160 + Math.cos(i * Math.PI / 6) * 48, 100 + Math.sin(i * Math.PI / 6) * 44]) }]), ports);
    // Rows of 40 pixels each: neither a shadow is left in any of them, nor does one differ from the next.
    const row = (y: number) => { let s = 0; for (let x = 140; x < 180; x++) s += after.data[(y * W + x) * 4]! + after.data[((y + 1) * W + x) * 4]!; return s / 80; };
    const rows = Array.from({ length: H / 2 }, (_, i) => row(i * 2));
    expect(Math.min(...rows)).toBeGreaterThan(133);
    expect(Math.max(...rows.slice(1).map((v, i) => Math.abs(v - rows[i]!)))).toBeLessThan(2.4);
  });

  it('grows a rough outline over a clipped rim and cast shadow while leaving a nearby button and a staying shadow alone', async () => {
    const groundAt = (x: number) => 120 + x * 0.12;
    const photo = picture((x, y, under) => {
      if (Math.hypot(x - 196, y - 92) < 10) return [45, 95, 215];
      if (Math.hypot(x - 122, y - 92) < 13) return [185, 65, 55];
      const cast = Math.exp(-((x - 138) ** 2 + (y - 98) ** 2) / 140), stay = 1 / (1 + Math.exp((144 - y) / 4));
      const dark = (1 - 0.45 * cast) * (1 - 0.38 * stay);
      return [under * dark, under * dark, under * 0.94 * dark];
    }), before = photo.data.slice();
    const rough = Array.from({ length: 10 }, (_, i) => { const a = (i / 10) * Math.PI * 2; return [121 + Math.cos(a) * 11, 92 + Math.sin(a) * 11]; });
    const stayMark = Array.from({ length: 10 }, (_, i) => { const a = (i / 10) * Math.PI * 2; return [60 + Math.cos(a) * 12, 132 + Math.sin(a) * 12]; });
    const { photo: after } = await playHand(photo, plan([{ tool: 'heal', area: true, path: rough }, { tool: 'heal', area: true, path: stayMark }]), ports);
    let shadowGap = 0, shadowN = 0, rimRed = 0, buttonDiff = 0, stayDiff = 0;
    for (let y = 92; y <= 104; y += 1) for (let x = 135; x <= 148; x += 1) { shadowGap += groundAt(x) - after.data[(y * W + x) * 4]!; shadowN += 1; }
    for (let y = 86; y <= 98; y += 1) for (let x = 109; x <= 112; x += 1) rimRed = Math.max(rimRed, after.data[(y * W + x) * 4]! - after.data[(y * W + x) * 4 + 2]!);
    for (let y = 82; y <= 102; y += 1) for (let x = 186; x <= 206; x += 1) { const p = (y * W + x) * 4; if (Math.hypot(x - 196, y - 92) < 9 && after.data[p] !== before[p]) buttonDiff += 1; }
    for (let y = 152; y < H; y += 1) for (let x = 35; x <= 85; x += 1) { const p = (y * W + x) * 4; if (after.data[p] !== before[p]) stayDiff += 1; }
    expect(shadowGap / shadowN).toBeLessThan(8);
    expect(rimRed).toBeLessThan(20);
    expect(buttonDiff).toBe(0);
    expect(stayDiff).toBe(0);
  });

  it('finds a small spot up to twenty pixels away while refusing a repeating pattern and a hollow letter', async () => {
    const far = picture((x, y) => (Math.hypot(x - 140, y - 100) < 5 ? [40, 35, 30] : null));
    const healed = await playHand(far, plan([{ tool: 'heal', path: [[158, 100]] }]), ports);
    expect(healed.works[0]!.report.done).toBe(true);
    expect(healed.photo.data[(100 * W + 140) * 4]!).toBeGreaterThan(115);
    const grid = picture((x, y) => (Math.hypot(((x % 16) + 16) % 16 - 8, ((y % 16) + 16) % 16 - 8) < 3 ? [45, 42, 40] : null));
    expect((await playHand(grid, plan([{ tool: 'heal', path: [[152, 104]] }]), ports)).works[0]!.report.done).toBe(false);
    const letter = picture((x, y) => {
      const inBox = x >= 146 && x <= 174 && y >= 84 && y <= 116, hole = x >= 152 && x <= 168 && y >= 90 && y <= 110;
      return inBox && !hole ? [30, 30, 32] : null;
    });
    expect((await playHand(letter, plan([{ tool: 'heal', path: [[160, 100]] }]), ports)).works[0]!.report.done).toBe(false);
  });

  it('heals only the scattered crumbs inside a large outline and keeps the clean ground between them', async () => {
    const crumbs: readonly [number, number][] = [[105, 78], [200, 82], [152, 134]];
    const photo = picture((x, y) => (crumbs.some(([cx, cy]) => Math.hypot(x - cx, y - cy) < 5) ? [38, 30, 24] : null)), before = photo.data.slice();
    const box = [[78, 52], [228, 52], [228, 158], [78, 158]];
    const { photo: after } = await playHand(photo, plan([{ tool: 'heal', area: true, corners: true, path: box }]), ports);
    for (const [cx, cy] of crumbs) expect(after.data[(cy * W + cx) * 4]!).toBeGreaterThan(110);
    let midChanged = 0;
    for (let y = 84; y <= 114; y += 1) for (let x = 132; x <= 172; x += 1) { const p = (y * W + x) * 4; if (after.data[p] !== before[p]) midChanged += 1; }
    expect(midChanged).toBe(0);
  });
});

describe('what a program may ask', () => {
  it('reads points of a close-up as places in the photo', () => {
    const read = readHandPlan({ seen: { box: [100, 50, 80, 40], size: [800, 400] }, strokes: [{ tool: 'paint', path: [[400, 200]], size: 20, color: '#ffffff' }] }, { width: W, height: H });
    expect('plan' in read && [read.plan.strokes[0]!.path[0]!.x, read.plan.strokes[0]!.path[0]!.y, read.plan.strokes[0]!.size]).toEqual([140, 70, 2]);
  });
  it('takes all of the old color along at the edge of a thing, though the outline is a pixel or two off', async () => {
    const photo = picture((x, y, under) => { const part = Math.min(1, Math.max(0, 60.5 - Math.hypot(x - 160, y - 100))); return [236, 150, 150].map((v) => under + (v - under) * part); });
    const rough = Array.from({ length: 20 }, (_, i) => { const a = i / 20 * Math.PI * 2, r = 60 + (i % 2 ? 2 : -2); return [160 + Math.cos(a) * r, 100 + Math.sin(a) * r]; });
    const { photo: after } = await playHand(photo, plan([{ tool: 'tint', color: '#3060b0', area: true, hold: 'edge', path: rough }]), ports);
    const redder = (data: ArrayLike<number>) => { let most = -255; for (let i = 0; i < data.length; i += 4) most = Math.max(most, data[i]! - data[i + 2]!); return most; };
    expect(redder(photo.data)).toBeGreaterThan(80);
    expect(redder(after.data)).toBeLessThan(26);
  });
  it('takes strokes from different close-ups in one plan', () => {
    const read = readHandPlan({ strokes: [{ tool: 'heal', path: [[10, 10]] }, { tool: 'heal', path: [[10, 10]], seen: { box: [200, 100, 50, 50], size: [500, 500] } }] }, { width: W, height: H });
    expect('plan' in read && read.plan.strokes.map((s) => [s.path[0]!.x, s.path[0]!.y, s.scale])).toEqual([[10, 10, 1], [201, 101, 0.1]]);
  });
  it.each([
    [{ tool: 'erase', path: [[1, 1]] }, /"tool" is one of/], [{ tool: 'heal', path: [[1, 900]] }, /point 1 is not/], [{ tool: 'lighten', path: [[1, 1]], size: 9 }, /"amount" in stops/],
    [{ tool: 'heal', path: [[1, 1]], run: 'code' }, /nothing else/], [{ tool: 'clone', path: [[1, 1]], size: 9 }, /"from"/],
  ])('refuses %j in words a program can act on', (stroke, words) => {
    const read = readHandPlan({ strokes: [stroke] }, { width: W, height: H });
    expect('wrong' in read && read.wrong).toMatch(words);
  });
  it('shows a close-up with the numbers that go back with the strokes', () => {
    const { seen, pixels } = lookAt(picture(() => null), { x: 40, y: 20, w: 100, h: 50 });
    expect(seen).toEqual({ box: [40, 20, 100, 50], size: [400, 200] });
    expect(pixels.length).toBe(400 * 200 * 4);
  });
});
