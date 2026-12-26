import { describe, expect, it } from 'vitest';
import { readHandPlan } from './contract';
import { feelFor } from './feel';
import { lookAt } from './look';
import { applyLight, matchLight } from './matchLight';
import { playHand, type HandPorts } from './play';
import { planPlaces } from './readPlaces';
import { shadowRim } from './shadowRim';
import { coverAlong, coverInside, thinEnds } from './shape';
import { snapToLine } from './snapLine';
import { bandOf, snapToEdge, snapToSpot, type HandPhoto } from './snapPath';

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

  it('blurs the part of a large photo that is read as widely as the tool does on the whole of it', async () => {
    const step = picture((x) => (x > 160 ? [200, 200, 200] : [60, 60, 60])), blur = [{ tool: 'blur', size: 80, soft: 0, path: [[100, 100], [220, 100]] }];
    const changed = async (photo: { width: number; height: number }) => (await playHand(step, plan(blur, photo), ports)).works[0]!.patch!.data.filter((_, i) => i % 4 === 3).reduce((n, a) => n + Number(a > 0), 0);
    expect(await changed({ width: 6000, height: 4000 })).toBeGreaterThan(2 * await changed({ width: W, height: H }));
  });

  it('refuses area smudge and sizeless blur or sharpen, and never throws on border smudge', async () => {
    expect(readHandPlan({ strokes: [{ tool: 'smudge', area: true, path: [[10, 10], [50, 10], [50, 50]] }] }, { width: 100, height: 100 })).toHaveProperty('wrong');
    expect(readHandPlan({ strokes: [{ tool: 'blur', path: [[10, 50], [50, 50]] }] }, { width: 100, height: 100 })).toHaveProperty('wrong');
    expect(readHandPlan({ strokes: [{ tool: 'sharpen', path: [[10, 50], [50, 50]] }] }, { width: 100, height: 100 })).toHaveProperty('wrong');
    const border = readHandPlan({ strokes: [{ tool: 'smudge', size: 4, soft: 40, path: [[-8, 50], [-8, 60]] }] }, { width: 100, height: 100 });
    expect('plan' in border).toBe(true);
    if ('plan' in border) {
      const { works } = await playHand({ width: 100, height: 100, data: new Uint8ClampedArray(100 * 100 * 4).fill(180) }, border.plan, ports);
      expect(works[0]!.report.done).toBe(false);
    }
  });

  it('leaves transparent pixels untouched except for paint, takes no fill or clone color there, and gives half-transparent rim pixels their share', async () => {
    const S = 100, data = new Uint8ClampedArray(S * S * 4);
    for (let y = 0; y < S; y++) for (let x = 50; x < S; x++) {
      const v = (x + y) % 8 < 4 ? 190 : 90, i = (y * S + x) * 4;
      data.set([v, v, v, x === 50 ? 128 : 255], i);
    }
    const cutout: HandPhoto = { width: S, height: S, data };
    const run = async (s: unknown) => (await playHand(cutout, plan([s], { width: S, height: S }), ports)).works[0]!;
    for (const s of [
      { tool: 'lighten', amount: 0.8, size: 30, path: [[40, 50], [60, 50]] },
      { tool: 'darken', amount: 0.8, size: 30, path: [[40, 50], [60, 50]] },
      { tool: 'tint', color: '#ff0000', size: 30, path: [[40, 50], [60, 50]] },
      { tool: 'smudge', size: 20, amount: 0.9, path: [[70, 50], [35, 50]] },
      { tool: 'blur', size: 20, amount: 0.9, path: [[40, 50], [60, 50]] },
      { tool: 'sharpen', size: 20, amount: 0.9, path: [[40, 50], [60, 50]] },
      { tool: 'heal', area: true, path: [[35, 35], [65, 35], [65, 65], [35, 65]] },
    ]) {
      const { patch } = await run(s);
      expect(patch).not.toBeNull();
      let onClear = 0, rimMaxA = 0;
      for (let y = 0; y < patch!.rect.h; y++) for (let x = 0; x < patch!.rect.w; x++) {
        const a = patch!.data[(y * patch!.rect.w + x) * 4 + 3]!, px = patch!.rect.x + x;
        if (a > 0 && px < 50) onClear++;
        if (px === 50) rimMaxA = Math.max(rimMaxA, a);
      }
      expect(onClear).toBe(0);
      expect(rimMaxA).toBeGreaterThan(0);
      expect(rimMaxA).toBeLessThanOrEqual(128);
    }
    expect((await run({ tool: 'clone', size: 20, from: [20, 50], path: [[70, 50], [80, 50]] })).patch).toBeNull();
    expect((await run({ tool: 'paint', color: '#ff0000', size: 20, path: [[20, 50], [30, 50]] })).patch).not.toBeNull();
  });

  it('refuses an outside stroke with its number while playing the rest, and never produces NaN on 1-pixel photos', async () => {
    const dim = { width: 1000, height: 1000 };
    const p = plan([{ tool: 'paint', color: '#ff0000', size: 10, path: [[1400, 500], [1410, 500]] }, { tool: 'paint', color: '#00ff00', size: 10, path: [[200, 200], [220, 200]] }], dim);
    expect(planPlaces(p, dim)).toHaveLength(1);
    expect(planPlaces(plan([{ tool: 'paint', color: '#ff0000', size: 10, path: [[-400, 500], [-390, 500]] }], dim), dim)).toHaveLength(0);
    const small = { width: 100, height: 100, data: new Uint8ClampedArray(100 * 100 * 4).fill(180) };
    const { works } = await playHand(small, plan([{ tool: 'paint', color: '#ff0000', size: 10, path: [[140, 50], [145, 50]] }, { tool: 'paint', color: '#00ff00', size: 10, path: [[20, 20], [40, 20]] }], small), ports);
    expect(works[0]!.report).toMatchObject({ done: false, say: 'Stroke 1 lies outside the photo.' });
    expect(works[1]!.report.done).toBe(true);
    const band = bandOf({ width: 1, height: 40, data: new Uint8ClampedArray(40 * 4).fill(140) }, [{ x: 0.5, y: 35 }, { x: 0.5, y: 39.5 }], false, 4, 1);
    expect(Array.from(band.colors).some(Number.isNaN)).toBe(false);
  });

  it('lifts a soft shadow evenly all the way to the photo border without treating the border as a rim', () => {
    const erfc = (z: number) => {
      const t = 1 / (1 + 0.3275911 * Math.abs(z)), e = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z);
      return 0.5 + (z < 0 ? -e : e) / 2;
    };
    const w = 240, h = 120, sigma = 30, bg = Math.round((1.055 * 0.4 ** (1 / 2.4) - 0.055) * 255), data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const lin = 0.4 * (1 - 0.5 * erfc((100 - (x + 0.5)) / (sigma * Math.SQRT2)));
      const byte = Math.round((1.055 * lin ** (1 / 2.4) - 0.055) * 255);
      data.set([byte, byte, byte, 255], (y * w + x) * 4);
    }
    const photo = { width: w, height: h, data };
    const found = matchLight(photo, [{ points: [{ x: -10, y: -10 }, { x: 100, y: -10 }, { x: 100, y: h + 10 }, { x: -10, y: h + 10 }], width: sigma * 2, area: true }]);
    expect(found).not.toBeNull();
    expect(found!.step[1]).toBeGreaterThan(0.84);
    applyLight(photo, found!, 1);
    expect(Math.abs(photo.data[(60 * w + 0) * 4]! - bg)).toBeLessThanOrEqual(8);
    const gw = 120, gh = 60, plane = new Float32Array(gw * gh), mask = new Uint8Array(gw * gh);
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
      plane[y * gw + x] = Math.log2(1 - 0.5 * erfc((45 - (x + 0.5)) / (8 * Math.SQRT2)));
      if (x < 45) mask[y * gw + x] = 1;
    }
    const rim = shadowRim({ w: gw, h: gh, planes: [plane, plane, plane] }, mask, 12, { left: 20, top: 20, right: 20, bottom: 20 })!;
    expect(rim.shape[(30 + rim.room.top) * (gw + rim.room.left + rim.room.right) + rim.room.left]).toBeGreaterThan(0.99);
  });

  it('splits far-apart strokes into separate read regions and caps oversized area heals', async () => {
    const big = { width: 6000, height: 4000 };
    const groups = planPlaces(plan([{ tool: 'heal', path: [[50, 50]] }, { tool: 'heal', path: [[5950, 3950]] }], big), big);
    expect(groups).toHaveLength(2);
    expect(groups.reduce((sum, g) => sum + g.rect.w * g.rect.h, 0)).toBeLessThan(500_000);
    const large: HandPhoto = { width: 1600, height: 1600, data: new Uint8ClampedArray(1600 * 1600 * 4).fill(255) };
    const { works } = await playHand(large, plan([{ tool: 'heal', area: true, corners: true, path: [[0, 0], [1600, 0], [1600, 1600], [0, 1600]] }], large), ports);
    expect(works[0]!.report.done).toBe(false);
    expect(works[0]!.report.say).toMatch(/too large/i);
  });

  it('handles edges on small photos, preserves press, keeps equal-point tapers and drops empty clone patches', async () => {
    const S = 40, data = new Uint8ClampedArray(S * S * 4);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const c = x >= 10 && x < 30 && y >= 10 && y < 30 ? 40 : 220;
      data.set([c, c, c, 255], (y * S + x) * 4);
    }
    const felt = feelFor({ width: S, height: S, data }, { hold: 'edge', area: true, corners: true, path: [{ x: 13, y: 13, press: 0.4 }, { x: 27, y: 13, press: 0.8 }, { x: 27, y: 27, press: 0.4 }, { x: 13, y: 27, press: 0.8 }] }, 0.25);
    expect(felt.sure).toBeGreaterThan(0.9);
    expect(Math.min(...felt.line.map((p) => p.press))).toBeLessThan(0.5);
    expect(thinEnds([{ x: 50, y: 50, press: 1 }, { x: 50, y: 50, press: 1 }], [0.3, 0.3]).map((p) => p.press)).toEqual([1, 1]);
    const cov = coverAlong(thinEnds([{ x: 10, y: 42, press: 1 }, { x: 90, y: 42, press: 1 }, { x: 10, y: 42, press: 1 }], [0.25, 0.25]), 12, 2, { width: 120, height: 80 })!;
    expect(cov.data[(42 - cov.rect.y) * cov.rect.w + (25 - cov.rect.x)]).toBeGreaterThan(0.8);
    const { works } = await playHand({ width: S, height: S, data }, plan([{ tool: 'clone', size: 10, from: [-15, -15], path: [[20, 20]] }], { width: S, height: S }), ports);
    expect(works[0]!.patch).toBeNull();
  });
});
