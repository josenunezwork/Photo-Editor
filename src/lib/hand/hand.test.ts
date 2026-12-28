import { describe, expect, it } from 'vitest';
import { coverOfCable, coversOfCable } from './cableCover';
import { readHandPlan } from './contract';
import { readFootShadow } from './existingShadow';
import { feelFor } from './feel';
import { lookAt } from './look';
import { applyLight } from './applyLight';
import { strokeLike } from './likePlace';
import { healSoftRest } from './softRestHeal';
import { lookAgain } from './lookAgain';
import { matchLight } from './matchLight';
import { playHand, type HandPorts } from './play';
import { playPush } from './playPush';
import { planPlaces, strokeReadRect } from './readPlaces';
import { shadowRim } from './shadowRim';
import { coverAlong, coverInside, rectAround, steadied, thinEnds } from './shape';
import { snapToLine } from './snapLine';
import { bandOf, snapToEdge, type HandPhoto } from './snapPath';
import { spotNear, withWhatIsLeft } from './leftBeside';
import { piecesOf } from './strokePieces';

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
const ports: HandPorts = { natural: async () => null, push: async (photo, stroke, scale) => playPush({ photo, stroke, scale }), match: async (...asked) => matchLight(asked[0], asked[1], asked[2]), fill: async (pixels, state, width) => {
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
  it('skips a faint ridge inside a smooth thing for its real outer border (including at photo borders and vivid hues), while leaving open lines alone', () => {
    const photo = picture((x, y) => {
      if (x > 40 && x < 280 && y > 60 && y < 150) return y > 68 && y < 71 ? [102, 138, 174] : [120, 156, 192];
      return (Math.floor(x) + (Math.floor(y / 4) % 2) * 3) % 6 < 3 ? [115, 112, 108] : [245, 244, 240];
    });
    const top = Array.from({ length: 13 }, (_, i) => ({ x: 50 + i * 18, y: 69 }));
    const rough = [...top, { x: 280, y: 105 }, { x: 276, y: 150 }, { x: 160, y: 150 }, { x: 44, y: 150 }, { x: 40, y: 105 }];
    const closed = snapToEdge(photo, rough, { closed: true, reach: 16 });
    const topSnapped = closed.points.filter((p) => p.x > 80 && p.x < 240 && p.y < 100);
    expect(topSnapped.reduce((s, p) => s + Math.abs(p.y - 60), 0) / topSnapped.length).toBeLessThan(1.5);
    expect(closed.sure).toBeGreaterThan(0.35);
    const open = snapToEdge(photo, top, { closed: false, reach: 16 });
    const openMid = open.points.filter((p) => p.x > 80 && p.x < 240);
    expect(openMid.reduce((s, p) => s + Math.abs(p.y - 60), 0) / openMid.length).toBeGreaterThan(7);
    // Cropped at the bottom photo border: clamped border pixels must not pollute the outside histogram.
    const cropped = picture((x, y) => {
      if (x > 40 && x < 280 && y > 110) return x > 48 && x < 51 ? [102, 138, 174] : [120, 156, 192];
      return (Math.floor(x) + (Math.floor(y / 4) % 2) * 3) % 6 < 3 ? [115, 112, 108] : [245, 244, 240];
    });
    const croppedRough = [{ x: 49, y: 110 }, { x: 160, y: 110 }, { x: 280, y: 110 }, { x: 280, y: H - 1 }, { x: 160, y: H - 1 }, { x: 49, y: H - 1 }, ...Array.from({ length: 10 }, (_, i) => ({ x: 49, y: 199 - i * 9 }))];
    const leftEdge = snapToEdge(cropped, croppedRough, { closed: true, reach: 16 }).points.filter((p) => p.x < 100 && p.y > 125 && p.y < 190);
    expect(leftEdge.reduce((s, p) => s + Math.abs(p.x - 40), 0) / leftEdge.length).toBeLessThan(1.5);
    // Vivid green against vivid lime: chroma compression keeps saturated hues past ±0.3 distinct.
    const vivid = picture((x, y) => {
      if (x > 40 && x < 280 && y > 60 && y < 150) return y > 68 && y < 71 ? [0, 212, 15] : [0, 238, 15];
      return (Math.floor(x) + (Math.floor(y / 4) % 2) * 3) % 6 < 3 ? [165, 255, 0] : [40, 145, 0];
    });
    const vividTop = snapToEdge(vivid, rough, { closed: true, reach: 16 }).points.filter((p) => p.x > 80 && p.x < 240 && p.y < 100);
    expect(vividTop.reduce((s, p) => s + Math.abs(p.y - 60), 0) / vividTop.length).toBeLessThan(1.5);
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
    const found = spotNear(picture((x, y) => (Math.hypot(x - 90, y - 70) < 4 ? [60, 55, 50] : null)), { x: 96, y: 65 }, 1);
    expect(Math.hypot((found?.x ?? 0) - 90, (found?.y ?? 0) - 70)).toBeLessThan(1.5);
  });

  it('finds a faint speck beside a strong edge, and takes the edge alone for none', () => {
    const beside = (speck: number) => picture((x, y, under) => (x > 180 ? [230, 120, 40] : [under - speck * Math.exp(-((x - 162) ** 2 + (y - 100) ** 2) / 18), under, under * 0.94]));
    expect(spotNear(beside(0), { x: 168, y: 100 }, 1)).toBeNull();
    const found = spotNear(beside(45), { x: 168, y: 100 }, 1)!;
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
  it('heals a line once more, wider, only where it shows, and keeps that only where far less does', async () => {
    const photo = picture((x, y) => (Math.abs(y - wave(x)) < 2.5 ? [240, 240, 238] : null)), line = plan([{ tool: 'heal', path: [40, 100, 160, 220, 280].map((x) => [x, wave(x)]) }]);
    const healed = async (...shows: number[]) => { const { works } = await playHand(photo, line, { ...ports, traces: async () => shows.shift()! }); return { left: shows.length, size: works[0]!.patch!.data.filter((v, i) => i % 4 === 3 && v > 0).length }; };
    const clean = await healed(1, 0), wider = await healed(5, 0), noBetter = await healed(5, 4);
    expect([clean.left, wider.left, noBetter.left]).toEqual([1, 0, 0]);
    expect(wider.size).toBeGreaterThan(clean.size * 1.3);
    expect(noBetter.size).toBe(clean.size);
  });
  it('covers a cable and the thin shade it throws, but not the pole that runs along it', () => {
    const photo = picture((x, y, under) => (Math.abs(y - 100) < 3 ? [240, 240, 238] : y > 100 && y < 107 ? [under * 0.8, under * 0.8, under * 0.75] : x > 110 && x < 230 && y > 84 && y < 97 ? [20, 20, 22] : null));
    const { rect, data } = coverOfCable(photo, Array.from({ length: 151 }, (_, i) => ({ x: 10 + i * 2, y: 100 })), 6, 1)!, share = (x: number, y: number) => data[(y - rect.y) * rect.w + x - rect.x] ?? 0;
    for (const x of [60, 170, 280]) { expect(share(x, 100)).toBe(1); expect(share(x, 105)).toBeGreaterThan(0.9); expect(share(x, 112)).toBe(0); expect(share(x, 93)).toBe(0); }
  });
  it('covers a gray cable on tan ground of the same lightness beside its darker shadow, widens its thin lifted shadow, and skips colored objects and 24 MP clipping', async () => {
    const photo = picture((x, y) => {
      if (x > 110 && x < 210 && y >= 78 && y <= 88) return [20, 20, 22];
      if (y >= 96 && y <= 104) return [156, 156, 156];
      if (x >= 115 && x <= 205 && y > 104 && y <= 111) return [105, 88, 70];
      if (x >= 210 && y >= 115 && y <= 119) return [149, 128, 102];
      return [178, 152, 122];
    });
    const line = Array.from({ length: 151 }, (_, i) => { const x = 10 + i * 2; return { x, y: x >= 115 && x <= 205 ? 106 : 100 }; });
    const mk = coversOfCable(photo, line, 8, 1)!, base = mk(0)!, wideCov = mk(5)!;
    const share = (c: typeof base, x: number, y: number) => (x >= c.rect.x && y >= c.rect.y && x < c.rect.x + c.rect.w && y < c.rect.y + c.rect.h ? c.data[(y - c.rect.y) * c.rect.w + x - c.rect.x]! : 0);
    expect(share(base, 160, 98)).toBeGreaterThan(0.9);
    expect(share(base, 260, 117)).toBeGreaterThan(0.8);
    expect(share(base, 160, 83)).toBe(0);
    expect(share(base, 260, 132)).toBe(0);
    expect(share(wideCov, 260, 123)).toBeGreaterThan(share(base, 260, 123) + 0.5);
    // A matching-lightness saturated red object directly touching the shadow must not be painted over by shadow padding.
    const nearRed = picture((x, y) => (y >= 96 && y <= 104 ? [156, 156, 156] : x >= 120 && y >= 115 && y <= 120 ? [148, 126, 100] : x >= 120 && y >= 121 && y <= 128 ? [245, 95, 95] : [178, 152, 122]));
    const redCov = coverOfCable(nearRed, Array.from({ length: 151 }, (_, i) => ({ x: 10 + i * 2, y: 100 })), 8, 1)!;
    expect(share(redCov, 200, 122)).toBe(0);
    // End-to-end playHand at 24 MP scale (scale = 4, wide ~ 36) heals a detached shadow 2.6 widths away without crop clipping.
    const bw = 760, bh = 460, bdata = new Uint8ClampedArray(bw * bh * 4);
    for (let y = 0; y < bh; y += 1) for (let x = 0; x < bw; x += 1) {
      const c = y >= 152 && y <= 186 ? [65, 65, 68] : y >= 256 && y <= 274 ? [148, 126, 100] : [178, 152, 122];
      bdata.set([c[0]!, c[1]!, c[2]!, 255], (y * bw + x) * 4);
    }
    const fill2D: HandPorts = { ...ports, fill: async (pixels, state, w, h) => {
      const out = pixels.slice();
      for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) if (state[y * w + x] === 1) {
        for (let d = 1; d < h; d += 1) {
          const hit = (y - d >= 0 && state[(y - d) * w + x] === 0) ? (y - d) * w + x : (y + d < h && state[(y + d) * w + x] === 0) ? (y + d) * w + x : -1;
          if (hit >= 0) { out.set(pixels.subarray(hit * 4, hit * 4 + 4), (y * w + x) * 4); break; }
        }
      }
      return out;
    } };
    const bigPhoto: HandPhoto = { width: bw, height: bh, data: bdata };
    const read = readHandPlan({ seen: { box: [0, 0, bw, bh], size: [bw / 4, bh / 4] }, strokes: [{ tool: 'heal', path: [[8, 42.25], [95, 42.25], [182, 42.25]] }] }, bigPhoto);
    if ('wrong' in read) throw new Error(read.wrong);
    const { photo: healed24, works } = await playHand(bigPhoto, read.plan, fill2D);
    expect(works[0]!.report.done).toBe(true);
    expect(healed24.data[(265 * bw + 380) * 4]!).toBeGreaterThan(170);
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

  it('takes a long drop away whole, and leaves the dark thing beside it as it is', async () => {
    const drop = (x: number, y: number) => Math.hypot((x - 160) / 13, (y - 100) / 8) < 1, thing = (x: number) => x > 186;
    const photo = picture((x, y) => (drop(x, y) ? [50, 45, 42] : thing(x) ? [40, 40, 60] : null));
    const { photo: after } = await playHand(photo, plan([{ tool: 'heal', path: [[158, 101]] }]), ports);
    let left = 0, touched = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4; if (drop(x + 0.5, y + 0.5) && after.data[i]! < 100) left += 1; if (x > 187 && after.data[i] !== photo.data[i]) touched += 1; }
    expect(left).toBe(0);
    expect(touched).toBe(0);
  });
  it('lightens bright wool without losing its threads in white', async () => {
    const photo = picture((x) => (x % 8 < 4 ? [242, 240, 234] : [222, 219, 210]));
    const { photo: after } = await playHand(photo, plan([{ tool: 'lighten', area: true, amount: 0.5, path: [[60, 40], [260, 40], [260, 160], [60, 160]] }]), ports);
    const at = (x: number) => after.data[(100 * W + x) * 4]!;
    expect(at(161)).toBeLessThan(255);
    expect(at(161)).toBeGreaterThan(243);
    expect(at(161) - at(165)).toBeGreaterThan(3);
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
  it('takes out a coffee stain that dried darker along its rim, bay and all, though the outline cuts across the bay', async () => {
    const inside = (x: number, y: number) => Math.min(62 - Math.hypot(x - 160, y - 100), Math.hypot(x - 226, y - 100) - 26);
    const photo = picture((x, y, under) => { const deep = inside(x, y), share = Math.min(1, Math.max(0, deep / 2 + 0.5)) * (deep < 7 ? 1 : 0.78); return share > 0 ? [0.42, 0.56, 0.68].map((dark, c) => (under * (c === 2 ? 0.94 : 1)) * (1 - share * dark) ** (1 / 2.2)) : null; });
    const { photo: after } = await playHand(photo, plan([{ tool: 'lighten', even: true, area: true, soft: 4, path: Array.from({ length: 16 }, (_, i) => [160 + 60 * Math.cos(i / 8 * Math.PI), 100 + 60 * Math.sin(i / 8 * Math.PI)]) }]), ports);
    let off = 0, count = 0;
    for (let y = 30; y < 170; y += 1) for (let x = 90; x < 230; x += 1) if (Math.abs(inside(x, y)) > 2) { off += Math.abs(after.data[(y * W + x) * 4 + 2]! - (120 + x * 0.12) * 0.94); count += 1; }
    expect(off / count).toBeLessThan(4);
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
  it('levels a red blotch on a round forehead and leaves the forehead round, but not a shining spot in its middle', async () => {
    const round = (x: number, y: number) => Math.max(0, 1 - ((x - 160) / 100) ** 2) * Math.max(0, 1 - ((y - 100) / 64) ** 2);
    const skin = (more: (x: number, y: number) => readonly [number, number, number]) => picture((x, y) => {
      const k = 1 + 0.22 * round(x, y), own = more(x, y);
      return [176 * k * own[0], 128 * k * own[1], 104 * k * own[2]];
    });
    const oval = Array.from({ length: 20 }, (_, i) => [160 + 100 * Math.cos(i * Math.PI / 10), 100 + 64 * Math.sin(i * Math.PI / 10)]);
    const mean = (p: HandPhoto, cx: number, cy: number, c: number) => { let sum = 0; for (let y = cy - 4; y <= cy + 4; y++) for (let x = cx - 4; x <= cx + 4; x++) sum += p.data[(y * W + x) * 4 + c]!; return sum / 81; };
    const level = async (p: HandPhoto) => (await playHand(p, plan([{ tool: 'level', area: true, soft: 12, amount: 1, path: oval }]), ports)).photo;
    const clean = skin(() => [1, 1, 1]), blotch = (x: number, y: number) => Math.exp(-(((x - 190) / 16) ** 2) - ((y - 96) / 14) ** 2);
    const same = await level(clean), healed = await level(skin((x, y) => [1, 1 - 0.2 * blotch(x, y), 1 - 0.2 * blotch(x, y)]));
    const shining = skin((x, y) => { const s = 1 + 0.3 * Math.exp(-(((x - 160) / 14) ** 2) - ((y - 100) / 12) ** 2); return [s, s, s]; }), dull = await level(shining);
    expect(Math.abs(mean(same, 160, 100, 1) - mean(clean, 160, 100, 1))).toBeLessThan(6);
    expect(Math.abs(mean(healed, 190, 96, 1) - mean(clean, 190, 96, 1))).toBeLessThan(8);
    expect(mean(shining, 160, 100, 1) - mean(dull, 160, 100, 1)).toBeGreaterThan(24);
  });
  it('levels blotches on a grainy wall down to a third while keeping its grain, ignores a dark thing on the rim, and refuses mixed materials', async () => {
    const box = [[60, 36], [260, 36], [260, 164], [60, 164]];
    const blotch = (x: number, y: number) => {
      const fade = Math.max(0, Math.min(1, (x - 70) / 24, (250 - x) / 24, (y - 46) / 24, (154 - y) / 24));
      return 1 + 0.34 * fade * Math.sin((x - 60) / 26) * Math.cos((y - 36) / 22);
    };
    const wall = picture((x, y, under) => {
      const grain = ((Math.floor(x) + Math.floor(y)) & 1 ? 14 : -14), k = blotch(x, y);
      return [under * k + grain, under * k + grain, under * 0.94 * k + grain];
    });
    const measure = (p: HandPhoto) => {
      let s0 = 0, s2 = 0, g2 = 0, n = 0;
      for (let y = 62; y < 138; y++) for (let x = 86; x < 234; x++) {
        let avg = 0; for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) avg += p.data[((y + dy) * W + x + dx) * 4]!;
        avg /= 25; const v = p.data[(y * W + x) * 4]!, ref = 120 + (x + 0.5) * 0.12;
        s0 += (avg - ref) ** 2; g2 += (v - avg) ** 2; s2 += 1; n += 1;
      }
      return { slow: Math.sqrt(s0 / Math.max(1, s2)), grain: Math.sqrt(g2 / Math.max(1, n)) };
    };
    const beforeStats = measure(wall);
    const { works: w1, photo: leveled } = await playHand(wall, plan([{ tool: 'level', area: true, corners: true, soft: 16, amount: 1, path: box }]), ports);
    const afterStats = measure(leveled);
    expect(w1[0]!.report.done).toBe(true);
    expect(w1[0]!.report.numbers.unevenAfter).toBeLessThan(w1[0]!.report.numbers.unevenBefore! / 3);
    expect(afterStats.slow).toBeLessThan(beforeStats.slow / 3);
    expect(afterStats.grain).toBeGreaterThan(beforeStats.grain * 0.85);
    expect(leveled.data.subarray(0, 30 * W * 4)).toEqual(wall.data.subarray(0, 30 * W * 4));
    // A dark object touching part of the rim is rejected as a source and does not bleed inside.
    const withDark = picture((x, y, under) => (x < 59 && y > 68 && y < 132 ? [16, 16, 20] : [under * blotch(x, y), under * blotch(x, y), under * 0.94 * blotch(x, y)]));
    const { works: w2, photo: nearDark } = await playHand(withDark, plan([{ tool: 'level', area: true, corners: true, soft: 18, amount: 0.9, path: box }]), ports);
    expect(w2[0]!.report.done).toBe(true);
    let nearSum = 0, nearN = 0;
    for (let y = 80; y < 120; y++) for (let x = 78; x < 104; x++) { nearSum += nearDark.data[(y * W + x) * 4]!; nearN += 1; }
    expect(Math.abs(nearSum / nearN - (120 + 91 * 0.12))).toBeLessThan(12);
    expect(nearDark.data[(100 * W + 40) * 4]).toBe(16);
    // Outlines over two materials (strong color split and subtle ~0.9-stop vertical/diagonal splits) are refused without changing pixels.
    for (const mixed of [
      picture((x) => (x >= 160 ? [185, 70, 50] : [145, 145, 140])),
      picture((x) => (x < 160 ? [120, 120, 120] : [160, 160, 160])),
      picture((x, y) => (x - 160 + (y - 100) < 0 ? [115, 115, 115] : [155, 155, 155])),
    ]) {
      const { works: w3, photo: kept } = await playHand(mixed, plan([{ tool: 'level', area: true, corners: true, soft: 18, path: box }]), ports);
      expect(w3[0]!.patch).toBeNull();
      expect(w3[0]!.report).toMatchObject({ done: false, say: expect.stringMatching(/different things/i) });
      expect(kept.data).toEqual(mixed.data);
    }
    // "not" objects inside leave zero halo and "not" objects covering >1/3 of the rim do not trigger refusal.
    const btnOff = Float32Array.from({ length: W * H }, (_, i) => (Math.hypot(i % W + 0.5 - 160, Math.floor(i / W) + 0.5 - 100) <= 16 ? 1 : 0));
    const shirt = picture((x, y) => (Math.hypot(x - 160, y - 100) <= 16 ? [18, 18, 22] : [160, 155, 145]));
    const { works: wBtn, photo: noHalo } = await playHand(shirt, plan([{ tool: 'level', area: true, corners: true, soft: 18, amount: 1, not: [[160, 100]], path: box }]), ports, { things: [{ on: [], off: [{ rect: { x: 0, y: 0, w: W, h: H }, data: btnOff }] }] });
    expect(wBtn[0]!.report.done).toBe(false);
    expect(noHalo.data).toEqual(shirt.data);
    const cabOff = Float32Array.from({ length: W * H }, (_, i) => (i % W < 59 || Math.floor(i / W) < 35 ? 1 : 0));
    const wallCab = picture((x, y, under) => (x < 59 || y < 35 ? [18, 18, 22] : [under * blotch(x, y), under * blotch(x, y), under * 0.94 * blotch(x, y)]));
    const { works: wCab } = await playHand(wallCab, plan([{ tool: 'level', area: true, corners: true, soft: 18, not: [[20, 100]], path: box }]), ports, { things: [{ on: [], off: [{ rect: { x: 0, y: 0, w: W, h: H }, data: cabOff }] }] });
    expect(wCab[0]!.report.done).toBe(true);
    // Patterned single materials (plaid with size: 24) are accepted instead of falsely refused, smooth curves stay smooth when corners is false, and unevenAfter measures actual pixels.
    const plaid = picture((x, y) => { const v = (((Math.floor(x / 12) + Math.floor(y / 12)) & 1) ? 180 : 110) * blotch(x, y); return [v, v, v * 0.96]; });
    const { works: wPlaid } = await playHand(plaid, plan([{ tool: 'level', area: true, corners: true, soft: 24, size: 24, path: box }]), ports);
    expect(wPlaid[0]!.report.done).toBe(true);
    const curved = (await playHand(wall, plan([{ tool: 'level', area: true, corners: false, soft: 16, path: [[100, 50], [220, 50], [260, 100], [220, 150], [100, 150], [60, 100]] }]), ports)).works[0]!.report;
    expect(curved.path.length).toBeGreaterThan(20);
    const blackSpot = picture((x, y) => (Math.hypot(x - 160, y - 100) < 20 ? [0, 0, 0] : [140, 140, 140]));
    const { works: wBlk } = await playHand(blackSpot, plan([{ tool: 'level', area: true, corners: true, soft: 16, amount: 1, path: box }]), ports);
    expect(wBlk[0]!.report.numbers.unevenAfter).toBeGreaterThan(0.5);
    // High-res strokeReadRect includes the hold margin so canvas slicing does not clip snapped edges, and small soft on a diagonal outline leaks zero outside pixels.
    const bigDim = { width: 4000, height: 3000 };
    const heldRead = readHandPlan({ seen: { box: [0, 0, 4000, 3000], size: [500, 375] }, strokes: [{ tool: 'level', area: true, hold: 'edge', soft: 4, path: [[130, 105], [370, 105], [370, 270], [130, 270]] }] }, bigDim);
    expect('plan' in heldRead && strokeReadRect(heldRead.plan.strokes[0]!, bigDim)!.x).toBeLessThan(500);
    const diamond = [[160, 20], [290, 100], [160, 180], [30, 100]];
    const { photo: diagOut } = await playHand(wall, plan([{ tool: 'level', area: true, corners: true, soft: 8, amount: 1, path: diamond }]), ports);
    let outsideChanged = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (Math.abs(x + 0.5 - 160) / 130 + Math.abs(y + 0.5 - 100) / 80 > 1 && diagOut.data[(y * W + x) * 4] !== wall.data[(y * W + x) * 4]) outsideChanged += 1;
    expect(outsideChanged).toBe(0);
    // A tall narrow outline across a smooth side-lit 1-stop gradient is accepted instead of falsely refused as two materials.
    const tallGrad = { width: 120, height: 600, data: new Uint8ClampedArray(120 * 600 * 4) };
    for (let y = 0; y < 600; y++) for (let x = 0; x < 120; x++) {
      const v = Math.round((100 + (x / 120) * 65) * (1 - 0.22 * Math.exp(-((x - 60) ** 2 + (y - 300) ** 2) / 1200)));
      tallGrad.data.set([v, v, v, 255], (y * 120 + x) * 4);
    }
    const { works: wTall } = await playHand(tallGrad, plan([{ tool: 'level', area: true, corners: true, soft: 14, amount: 0.7, path: [[25, 80], [95, 80], [95, 520], [25, 520]] }], tallGrad), ports);
    expect(wTall[0]!.report.done).toBe(true);
    expect(wTall[0]!.report.numbers.unevenAfter).toBeLessThan(wTall[0]!.report.numbers.unevenBefore!);
    // High-contrast dark hair/shadow covering over a third of the rim is refused rather than inflating the inlier threshold.
    const darkHairRim = picture((x, y) => (x < 92 || y < 52 ? [16, 12, 10] : [185, 148, 128]));
    const { works: wHair, photo: hairKept } = await playHand(darkHairRim, plan([{ tool: 'level', area: true, corners: true, soft: 18, path: box }]), ports);
    expect(wHair[0]!.report.done).toBe(false);
    expect(hairKept.data).toEqual(darkHairRim.data);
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

  it('takes a number of the photo\'s map in place of an outline, and says so when there is no such number', async () => {
    const photo = picture((x, y) => (Math.hypot(x - 150, y - 100) < 14 ? [40, 38, 36] : null)), strokes = [{ tool: 'heal', part: 7 }];
    const on = [{ rect: { x: 0, y: 0, w: W, h: H }, data: Float32Array.from({ length: W * H }, (_, i) => (Math.hypot(i % W + 0.5 - 150, Math.floor(i / W) + 0.5 - 100) < 16 ? 1 : 0)) }];
    const { photo: after } = await playHand(photo, plan(strokes), ports, { things: [{ on, off: [] }] });
    expect(after.data[(100 * W + 150) * 4]).toBeGreaterThan(110);
    const { works } = await playHand(photo, plan(strokes), ports, { things: [null] });
    expect(works[0]!.report).toMatchObject({ done: false, say: expect.stringContaining('photo-map') });
    for (const wrong of [{ part: 61 }, { part: 0 }, { part: 2.5 }, { part: 7, path: [[1, 1], [9, 9]] }, { part: 7, thing: [[5, 5]] }]) expect(readHandPlan({ strokes: [{ tool: 'heal', ...wrong }] }, { width: W, height: H })).toHaveProperty('wrong');
  });

  it('takes the soft shadow of a named thing along', async () => {
    const photo = picture((x, y, under) => { const dark = 1 - 0.4 * Math.exp(-((x - 172) ** 2 + (y - 108) ** 2) / 260); return Math.hypot(x - 150, y - 100) < 16 ? [180, 50, 60] : [under * dark, under * dark, under * 0.94 * dark]; });
    const clean = picture(() => null), rect = { x: 134, y: 84, w: 33, h: 33 }, on = [{ rect, data: Float32Array.from({ length: 33 * 33 }, (_, i) => (Math.hypot(i % 33 - 16, Math.floor(i / 33) - 16) < 16 ? 1 : 0)) }];
    const { photo: after } = await playHand(photo, plan([{ tool: 'heal', thing: [[150, 100]] }]), ports, { things: [{ on, off: [] }] });
    let left = 0;
    for (let y = 98; y < 118; y += 1) for (let x = 168; x < 184; x += 1) left = Math.max(left, clean.data[(y * W + x) * 4]! - after.data[(y * W + x) * 4]!);
    expect(left).toBeLessThan(20);
  });

  it('keeps the cover at least 0.9 all along the seam where a thing meets its cast shadow', () => {
    const photo = picture((x, y, under) => {
      const dark = 1 - 0.45 * Math.exp(-((x - 166) ** 2 + (y - 100) ** 2) / 260);
      return Math.hypot(x - 146, y - 100) < 18 ? [180, 50, 60] : [under * dark, under * dark, under * 0.94 * dark];
    });
    const circle = Array.from({ length: 24 }, (_, i) => { const a = (i / 24) * Math.PI * 2; return { x: 146 + Math.cos(a) * 18, y: 100 + Math.sin(a) * 18 }; });
    const orig = coverInside(circle, 0, photo)!, [grown] = withWhatIsLeft(photo, orig, 1, 'thing');
    const at = (x: number, y: number) => grown!.data[(y - grown!.rect.y) * grown!.rect.w + x - grown!.rect.x] ?? 0;
    let lowest = 1;
    for (let y = 96; y <= 104; y += 1) {
      const edgeX = Math.round(146 + Math.sqrt(18 * 18 - (y - 100) ** 2));
      for (let x = edgeX - 2; x <= edgeX + 2; x += 1) lowest = Math.min(lowest, at(x, y));
    }
    expect(lowest).toBeGreaterThanOrEqual(0.9);
  });

  it('heals a large snapped outline with a deep running-on shadow while protecting a nearby object and preserving hair masks', async () => {
    const bw = 360, bh = 380, data = new Uint8ClampedArray(bw * bh * 4);
    for (let y = 0; y < bh; y += 1) for (let x = 0; x < bw; x += 1) {
      const dx = x + 0.5 - 180, dy = y + 0.5 - 120, inObj = Math.hypot(dx, dy) < 60;
      const inNeighbor = Math.hypot(x + 0.5 - 92, y + 0.5 - 120) < 20;
      // Deep (> 3 stops) shadow running downward past shFar, tapering softly away from the thing.
      const runSh = !inObj && y > 120 && Math.abs(dx) < 46 ? Math.exp(-((dx / 28) ** 2)) * Math.exp(-Math.max(0, y - 180) / 140) : 0;
      const k = 1 - 0.88 * runSh, bg = 180;
      const c = inObj ? [120, 48, 28] : inNeighbor ? [35, 95, 225] : [bg * k, bg * k, bg * 0.96 * k];
      data.set([Math.round(c[0]!), Math.round(c[1]!), Math.round(c[2]!), 255], (y * bw + x) * 4);
    }
    const largePhoto: HandPhoto = { width: bw, height: bh, data }, before = data.slice();
    const rough = Array.from({ length: 20 }, (_, i) => { const a = (i / 20) * Math.PI * 2, r = 60 + (i % 2 ? 4 : -3); return [180 + Math.cos(a) * r, 120 + Math.sin(a) * r]; });
    const { photo: after } = await playHand(largePhoto, plan([{ tool: 'heal', area: true, hold: 'edge', soft: 4, path: rough }], largePhoto), ports);
    let shadowGap = 0, shadowN = 0, neighborTouched = 0;
    for (let y = 190; y <= 220; y += 1) for (let x = 168; x <= 192; x += 1) { shadowGap += 180 - after.data[(y * bw + x) * 4]!; shadowN += 1; }
    for (let y = 100; y <= 140; y += 1) for (let x = 72; x <= 112; x += 1) {
      const p = (y * bw + x) * 4;
      if (Math.hypot(x + 0.5 - 92, y + 0.5 - 120) < 18 && after.data[p] !== before[p]) neighborTouched += 1;
    }
    expect(shadowGap / shadowN).toBeLessThan(20);
    expect(neighborTouched).toBe(0);
    // Hair refinement on a soft snapped outline must survive into the final healed patch.
    const hairyData = data.slice();
    for (let y = 50; y <= 75; y += 1) for (let x = 150; x <= 210; x += 1) {
      const r = Math.hypot(x + 0.5 - 180, y + 0.5 - 120);
      if (r >= 54 && r <= 68) hairyData.set((x + y) % 2 === 0 ? [120, 48, 28, 255] : [180, 180, 173, 255], (y * bw + x) * 4);
    }
    let tuftX = 0;
    const { works } = await playHand({ width: bw, height: bh, data: hairyData }, plan([{ tool: 'heal', area: true, hold: 'edge', soft: 6, hair: 12, path: rough }], largePhoto), {
      ...ports,
      hair: async (mask, w, h) => {
        const out = mask.slice();
        tuftX = w >> 1;
        for (let y = 2; y < 12; y += 1) for (let x = tuftX - 5; x <= tuftX + 5; x += 1) if (y < h && x >= 0 && x < w) out[y * w + x] = 1;
        return out;
      },
    });
    expect(tuftX).toBeGreaterThan(0);
    const hp = works[0]!.patch!;
    // The hair tuft lies well above the snapped circle (y ≈ 16 in photo coords), proving `found` from `withHair` was kept.
    expect(hp.rect.y).toBeLessThan(32);
    expect(hp.data[((hp.rect.y + 8 - hp.rect.y) * hp.rect.w + 180 - hp.rect.x) * 4 + 3]).toBeGreaterThan(200);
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

describe('the hand draws', () => {
  it('writes words on their line and in their room, and the same words the same way every time', () => {
    const line = [[20, 120], [160, 100], [300, 120]], word = () => plan([{ tool: 'paint', write: 'mine & yours', path: line, color: '#1d1c1a' }]).strokes[0]!;
    const { path, size } = word(), rect = rectAround(path, size / 2, { width: W, height: H })!, above = (x: number) => 120 - 20 * Math.sin((x - 20) / 280 * Math.PI);
    expect(rect.x).toBeGreaterThan(8);
    expect(rect.x + rect.w).toBeLessThan(312);
    // Most of it stands on the line; nothing hangs far below it.
    expect(path.filter((p) => p.y < above(p.x) + 4).length / path.length).toBeGreaterThan(0.85);
    expect(word().path).toEqual(path);
    expect(new Set(path.map((p) => p.press)).size).toBeGreaterThan(20);
  });
  it('lays on no more where a stroke crosses itself, and marks printed words without covering them', async () => {
    const photo = picture((x) => (x > 150 && x < 170 ? [22, 22, 22] : [235, 235, 232]));
    const at = (of: HandPhoto, x: number, y: number) => of.data[(y * W + x) * 4 + 2]!;
    const { photo: crossed } = await playHand(photo, plan([{ tool: 'paint', path: [[60, 60], [120, 120], [90, 150], [60, 120], [120, 60]], corners: true, size: 12, color: '#202020', amount: 0.5 }]), ports);
    expect(Math.abs(at(crossed, 90, 90) - at(crossed, 72, 72))).toBeLessThan(3);
    const { photo: marked } = await playHand(photo, plan([{ tool: 'paint', pen: 'marker', path: [[90, 100], [160, 100], [240, 100]], size: 30, color: '#ffe14a' }]), ports);
    expect(at(marked, 110, 100)).toBeLessThan(140);
    expect(at(marked, 160, 100)).toBeLessThan(26);
  });
  it('closes circles and boxes cleanly, keeps marker diagonals balanced, keeps brush loops intact, separates rn, and closes outline loops', async () => {
    const circle = plan([{ tool: 'paint', sign: 'circle', color: '#ffffff', size: 6, path: [[60, 30], [240, 170]] }]).strokes[0]!;
    const cx = 150, cy = 100, sectors = new Set(circle.path.map((p) => Math.floor(((Math.atan2(p.y - cy, p.x - cx) + Math.PI * 2) % (Math.PI * 2)) / (Math.PI / 6))));
    expect(sectors.size).toBe(12);
    const box = plan([{ tool: 'paint', sign: 'box', color: '#ffffff', size: 4, path: [[20, 20], [300, 180]] }]).strokes[0]!;
    expect(Math.hypot(box.path[0]!.x - box.path.at(-1)!.x, box.path[0]!.y - box.path.at(-1)!.y)).toBeLessThan(8);
    // Marker cross: rising "/" stroke stays at least 45% as thick as falling "\" stroke.
    const blank = picture(() => [240, 240, 240]);
    const { works: crossWorks } = await playHand(blank, plan([{ tool: 'paint', sign: 'cross', pen: 'marker', color: '#202020', size: 14, path: [[100, 40], [220, 160]] }]), ports);
    const cp = crossWorks[0]!.patch!, inkedAt = (x: number, y: number) => (cp.data[((y - cp.rect.y) * cp.rect.w + x - cp.rect.x) * 4 + 3] ?? 0) > 100;
    const countDisk = (mx: number, my: number) => { let n = 0; for (let dy = -12; dy <= 12; dy++) for (let dx = -12; dx <= 12; dx++) if (inkedAt(mx + dx, my + dy)) n++; return n; };
    expect(countDisk(190, 70) / Math.max(1, countDisk(130, 70))).toBeGreaterThan(0.45);
    // Closed brush loop keeps solid ink through its closing quarter instead of fading out.
    const loopPts = Array.from({ length: 13 }, (_, i) => { const a = i / 12 * Math.PI * 2; return [160 + Math.cos(a) * 60, 100 + Math.sin(a) * 60]; });
    const { works: loopWorks } = await playHand(blank, plan([{ tool: 'paint', pen: 'brush', color: '#202020', size: 10, path: loopPts }]), ports);
    const lp = loopWorks[0]!.patch!, alphaAt = (x: number, y: number) => lp.data[((Math.round(y) - lp.rect.y) * lp.rect.w + Math.round(x) - lp.rect.x) * 4 + 3] ?? 0;
    expect(alphaAt(160 + Math.cos(-Math.PI / 4) * 60, 100 + Math.sin(-Math.PI / 4) * 60)).toBeGreaterThan(200);
    // "rn" in "morning" lifts the pen between r and n instead of bridging them into an "m".
    const rn = plan([{ tool: 'paint', write: 'rn', hand: 'friendly', color: '#111111', size: 60, path: [[40, 140], [220, 140]] }]).strokes[0]!;
    expect(rn.path.filter((p) => p.lifted).length).toBeGreaterThanOrEqual(2);
    // Non-area closed outline with hold:"edge" closes cleanly with zero seam gap.
    const disk = picture((x, y) => (Math.hypot(x - 160, y - 100) < 50 ? [50, 90, 160] : null));
    const ring = Array.from({ length: 13 }, (_, i) => { const a = (i % 12) / 12 * Math.PI * 2, r = 50 + (i % 2 ? 4 : -3); return { x: 160 + Math.cos(a) * r, y: 100 + Math.sin(a) * r, press: 1 }; });
    const felt = feelFor(disk, { hold: 'edge', area: false, corners: false, path: ring }, 1);
    expect(Math.hypot(felt.line[0]!.x - felt.line.at(-1)!.x, felt.line[0]!.y - felt.line.at(-1)!.y)).toBeLessThan(0.01);
  });
  it('draws an outline calmly where the edge jumps, and keeps it closed', () => {
    const jumpy = Array.from({ length: 121 }, (_, i) => { const a = (i % 120) / 60 * Math.PI, r = 80 + (i % 20 < 3 ? 8 : 0); return { x: 160 + Math.cos(a) * r, y: 100 + Math.sin(a) * r }; });
    const calm = steadied(jumpy, 12), off = calm.map((p) => Math.hypot(p.x - 160, p.y - 100)), hop = (r: number[]) => Math.max(...r.slice(1).map((v, i) => Math.abs(v - r[i]!)));
    expect(hop(off)).toBeLessThan(1.5);
    expect(Math.min(...off)).toBeGreaterThan(76);
    expect(Math.hypot(calm[0]!.x - calm.at(-1)!.x, calm[0]!.y - calm.at(-1)!.y)).toBeLessThan(0.01);
  });
});

describe('the hand moves an edge', () => {
  const dark = [50, 48, 45], at = (photo: HandPhoto, x: number, y: number) => photo.data[(y * W + x) * 4]!;
  /** How far down each tenth column of a picture turns dark. */
  const edge = (photo: HandPhoto, from: number) => Array.from({ length: 27 }, (_, i) => { let y = from; while (at(photo, 30 + i * 10, y) > 90) y += 1; return y; });
  it('makes a bent edge straight, keeps a line beside it straight and touches nothing far off', async () => {
    const photo = picture((x, y) => (y > 130 + 7 * Math.sin((x - 20) / 280 * Math.PI) || Math.abs(y - 110) < 1.5 ? dark : null));
    const { works, photo: after } = await playHand(photo, plan([{ tool: 'push', path: [[20, 132], [90, 133], [160, 139], [230, 134], [300, 128]], to: [[20, 130], [300, 130]] }]), ports);
    expect(works[0]!.report.say).toBe('Made it straight.');
    for (const from of [60, 118]) expect(Math.max(...edge(after, from)) - Math.min(...edge(after, from))).toBeLessThanOrEqual(1);
    expect(after.data.subarray(0, 40 * W * 4)).toEqual(photo.data.subarray(0, 40 * W * 4));
  });
  it('makes a thing wider around its middle and leaves its foot where it stands', async () => {
    const photo = picture((x, y) => (x > 120 && x < 200 && y > 60 && y < 150 ? dark : null));
    const { photo: after } = await playHand(photo, plan([{ tool: 'push', area: true, corners: true, path: [[122, 58], [198, 61], [201, 148], [118, 151]], grow: [1.25, 1] }]), ports);
    const across = Array.from({ length: W }, (_, x) => x).filter((x) => at(after, x, 100) < 90), down = Array.from({ length: H }, (_, y) => y).filter((y) => at(after, 160, y) < 90);
    for (const [is, should] of [[across[0]!, 110], [across.at(-1)! + 1, 210], [down[0]!, 60], [down.at(-1)! + 1, 150]] as const) expect(Math.abs(is - should)).toBeLessThanOrEqual(1.5);
    const outsidePush = await playHand(photo, plan([{ tool: 'push', path: [[400, 50], [440, 50]], to: [[400, 60], [440, 60]] }]), ports);
    expect(outsidePush.works[0]!.report).toMatchObject({ done: false, say: 'Stroke 1 lies outside the photo.' });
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
  it('colors all of a thing that was touched, but not its hole and not the part that was left out', async () => {
    // A cup: a disk with a hole in it, on a foot of another color. The finder's outlines are off by a pixel or two.
    const cup = (x: number, y: number) => Math.hypot(x - 160, y - 90), photo = picture((x, y) => (cup(x, y) < 60 && cup(x, y) > 20 ? [210, 70, 60] : x > 130 && x < 190 && y > 90 && y < 175 && cup(x, y) >= 60 ? [60, 58, 56] : null));
    const found = (inside: (x: number, y: number) => boolean) => ({ rect: { x: 0, y: 0, w: W, h: H }, data: Float32Array.from({ length: W * H }, (_, i) => (inside(i % W + 0.5, Math.floor(i / W) + 0.5) ? 1 : 0)) });
    const foot = (x: number, y: number, more: number) => x > 130 - more && x < 190 + more && y > 90 && y < 175 + more && cup(x, y) >= 61;
    const things = [{ on: [found((x, y) => (cup(x, y) < 61 && cup(x, y) > 19) || foot(x, y, 0))], off: [found((x, y) => foot(x, y, -2))] }];
    const { works, photo: after } = await playHand(photo, plan([{ tool: 'tint', color: '#3060b0', thing: [[120, 90]], not: [[160, 165]] }]), ports, { things });
    const bluer = (x: number, y: number) => after.data[(y * W + x) * 4 + 2]! - after.data[(y * W + x) * 4]!;
    expect(works[0]!.report.done).toBe(true);
    for (const [x, y] of [[104, 90], [160, 34], [138, 90], [215, 90]]) expect(bluer(x!, y!)).toBeGreaterThan(60);
    for (const [x, y] of [[160, 90], [177, 90], [160, 165], [131, 165], [160, 173], [160, 26]]) expect(Math.abs(bluer(x!, y!))).toBeLessThan(16);
    const { works: lost } = await playHand(photo, plan([{ tool: 'tint', color: '#3060b0', thing: [[120, 90]] }]), ports);
    expect(lost[0]!.report).toMatchObject({ done: false, say: expect.stringContaining('draw the outline') });
    // A line right across it stays on the cup, or goes on behind it.
    const line = { tool: 'paint', color: '#1010ff', size: 14, path: [[60, 60], [260, 60]] }, blue = (data: ArrayLike<number>, x: number, y: number) => data[(y * W + x) * 4 + 2]! > 240;
    const { photo: on } = await playHand(photo, plan([{ ...line, thing: [[120, 90]] }]), ports, { things }), { photo: behind } = await playHand(photo, plan([{ ...line, not: [[120, 90]] }]), ports, { things: [{ on: [], off: things[0]!.on }] });
    for (const [x, cupThere] of [[80, false], [98, false], [112, true], [150, true], [208, true], [222, false], [240, false]] as const) expect([x, blue(on.data, x, 60), blue(behind.data, x, 60)]).toEqual([x, cupThere, !cupThere]);
  });
  it('selects a place by shares and leaves the photo as it is', async () => {
    const photo = picture((x) => (x < 160 ? [200, 90, 60] : null)), box = [[161, 40], [161, 140], [60, 140], [60, 40]];
    const { works, photo: after } = await playHand(photo, plan([{ tool: 'select', area: true, hold: 'edge', corners: true, path: box }]), ports), { rect, data } = works[0]!.patch!;
    const share = (x: number, y: number) => (x < rect.x + rect.w ? data[((y - rect.y) * rect.w + x - rect.x) * 4 + 3]! / 255 : 0);
    expect(after.data).toEqual(photo.data);
    expect([share(155, 90), share(165, 90)]).toEqual([1, 0]);
  });
  it('cuts a line into pieces that are the whole line, from its first point to its last', () => {
    const w = 120, h = 40, data = Uint8ClampedArray.from({ length: w * h * 4 }, (_, i) => (Math.abs(Math.floor(i / 4 / w) - 20) < 8 ? 1 + i % 120 : 0));
    const pieces = [...piecesOf({ rect: { x: 10, y: 10, w, h }, data }, [{ x: 130, y: 30 }, { x: 10, y: 30 }], 5)], sum = new Uint8ClampedArray(data.length);
    for (const piece of pieces) piece!.data.forEach((v, i) => { const p = i >> 2, { rect } = piece!; sum[(((p - p % rect.w) / rect.w + rect.y - 10) * w + p % rect.w + rect.x - 10) * 4 + i % 4]! += v; });
    expect(sum).toEqual(data);
    expect(pieces.map((piece) => piece!.rect.x)).toEqual([106, 82, 58, 34, 10]);
  });
  it('fills a glare that has burnt out, soft rim and all, where darkening would leave a flat patch', async () => {
    const glare = (x: number, y: number) => Math.min(1, Math.max(0, (34 - Math.hypot(x - 160, y - 100)) / 10));
    const photo = picture((x, y, under) => { const g = glare(x, y); return g > 0 ? [under + (300 - under) * g, under + (300 - under) * g, under * 0.94 + (300 - under * 0.94) * g] : null; });
    const { works, photo: after } = await playHand(photo, plan([{ tool: 'darken', even: true, area: true, soft: 10, path: Array.from({ length: 12 }, (_, i) => [160 + 29 * Math.cos(i / 6 * Math.PI), 100 + 29 * Math.sin(i / 6 * Math.PI)]) }]), ports);
    expect(works[0]!.report.say).toMatch(/burnt out/);
    for (const x of [130, 140, 160, 180, 190]) expect(Math.abs(after.data[(100 * W + x) * 4]! - (120 + x * 0.12))).toBeLessThan(10);
  });
  it('darkens a washed-out place without turning its white gray, asked or not, and darkens a white wall when that is what lies there', async () => {
    const photo = picture((x) => (x < 160 ? [255, 255, 255] : [230, 230, 230])), wall = picture(() => [255, 255, 255]), dark = { tool: 'darken', area: true, corners: true, amount: 1, soft: 1, path: [[-9, -9], [330, -9], [330, 210], [-9, 210]] };
    const red = async (stroke: object) => { const { data } = (await playHand(photo, plan([stroke]), ports)).photo; return [80, 240].map((x) => data[(100 * W + x) * 4]!); };
    const [white, under] = await red({ ...dark, keep: 'white' }), plain = await red(dark);
    expect(plain).toEqual([white, under]);
    expect((await playHand(wall, plan([dark]), ports)).photo.data[(100 * W + 80) * 4]).toBe(188);
    expect(white).toBe(255);
    expect(under).toBeLessThan(215);
    expect('wrong' in readHandPlan({ strokes: [{ ...dark, tool: 'lighten', keep: 'white' }] }, photo)).toBe(true);
  });
  it('gives a thing the shadow it lacks: darkest at its foot, away from the light, and no pixel of the thing itself', async () => {
    const thing = (x: number, y: number) => x > 110 && x < 190 && y < 120 && y > 40, photo = picture((x, y, under) => (thing(x, y) ? [150, 60, 40] : [under + 70, under + 66, under + 60]));
    const { photo: after, works } = await playHand(photo, plan([{ tool: 'darken', lightFrom: 'left', path: [[112, 122], [150, 117], [188, 122]] }]), ports), change = (x: number, y: number) => photo.data[(y * W + x) * 4]! - after.data[(y * W + x) * 4]!;
    expect(works[0]!.report.done).toBe(true);
    let hurt = 0, lighter = 0;
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) { if (thing(x + 0.5, y + 0.5) && change(x, y)) hurt += 1; if (change(x, y) < 0) lighter += 1; }
    expect([hurt, lighter]).toEqual([0, 0]);
    expect(change(150, 121)).toBeGreaterThan(3 * Math.max(2, change(150, 133)));
    expect(change(206, 114)).toBeGreaterThan(change(94, 114) + 10);
    expect('wrong' in readHandPlan({ strokes: [{ tool: 'darken', lightFrom: 'left', area: true, path: [[1, 1], [9, 1], [9, 9]] }] }, photo)).toBe(true);
  });
  it('follows the foot to its round corners when the line stops short of them, and climbs no side', async () => {
    const bottom = (x: number) => 120 - (Math.abs(x - 150) > 24 ? (Math.abs(x - 150) - 24) * 0.7 : 0), thing = (x: number, y: number) => x > 118 && x < 182 && y > 40 && y < bottom(x);
    const photo = picture((x, y, under) => (thing(x, y) ? [150, 60, 40] : [under + 70, under + 66, under + 60]));
    const { photo: after } = await playHand(photo, plan([{ tool: 'darken', lightFrom: 'left', path: [[128, 121], [150, 121], [172, 121]] }]), ports), change = (x: number, y: number) => photo.data[(y * W + x) * 4]! - after.data[(y * W + x) * 4]!;
    expect(change(178, 118)).toBeGreaterThan(50);
    expect(change(188, 60)).toBeLessThan(3);
  });
  it('reads an existing shadow side and strengthens only that shadow without adding a second light', async () => {
    const thing = (x: number, y: number) => x > 110 && x < 170 && y > 45 && y < 120;
    const foot = [{ x: 112, y: 120 }, { x: 140, y: 120 }, { x: 168, y: 120 }];
    // Plain ground with a soft shadow cast to the right only (light from left).
    const shaded = picture((x, y) => {
      if (thing(x, y)) return [45, 70, 120];
      const dx = (x - 178) / 36, dy = (y - 122) / 14;
      const shade = x > 135 && y > 106 ? Math.exp(-0.5 * (dx * dx + dy * dy)) * 0.42 : 0;
      const g = Math.round(220 * (1 - shade));
      return [g, g, g];
    });
    const bare = picture((x, y) => (thing(x, y) ? [45, 70, 120] : [220, 220, 220]));
    const seen = readFootShadow(shaded, foot);
    expect(seen.hasShadow).toBe(true);
    expect(seen.lightFrom).toBe('left');
    expect(readFootShadow(bare, foot).hasShadow).toBe(false);
    // Strengthen mode deepens the existing right shadow without darkening the lit left ground or the thing itself,
    // carries cleanly across the rim right next to the foot without a pale moat, and scales monotonically across amounts.
    const mild = await playHand(shaded, plan([{ tool: 'darken', lightFrom: 'left', keep: 'shadow', hold: 'none', amount: 1.5, path: [[112, 120], [140, 120], [168, 120]] }]), ports);
    const strong = await playHand(shaded, plan([{ tool: 'darken', lightFrom: 'left', keep: 'shadow', hold: 'none', amount: 3, path: [[112, 120], [140, 120], [168, 120]] }]), ports);
    expect(mild.works[0]!.report.done).toBe(true);
    expect(strong.works[0]!.report.done).toBe(true);
    const delta = (after: HandPhoto, x: number, y: number) => shaded.data[(y * W + x) * 4]! - after.data[(y * W + x) * 4]!;
    expect(delta(mild.photo, 180, 122)).toBeGreaterThan(10);
    expect(delta(mild.photo, 172, 121)).toBeGreaterThan(8);
    expect(delta(strong.photo, 180, 122)).toBeGreaterThan(delta(mild.photo, 180, 122) + 4);
    expect(delta(mild.photo, 92, 120)).toBe(0);
    expect(delta(mild.photo, 140, 80)).toBe(0);
  });
  it('takes strokes from different close-ups in one plan', () => {
    const read = readHandPlan({ strokes: [{ tool: 'heal', path: [[10, 10]] }, { tool: 'heal', path: [[10, 10]], seen: { box: [200, 100, 50, 50], size: [500, 500] } }] }, { width: W, height: H });
    expect('plan' in read && read.plan.strokes.map((s) => [s.path[0]!.x, s.path[0]!.y, s.scale])).toEqual([[10, 10, 1], [201, 101, 0.1]]);
  });
  it.each([
    [{ tool: 'erase', path: [[1, 1]] }, /"tool" is one of/], [{ tool: 'heal', path: [[1, 900]] }, /point 1 is not/], [{ tool: 'lighten', path: [[1, 1]], size: 9 }, /"amount" in stops/],
    [{ tool: 'heal', path: [[1, 1]], run: 'code' }, /nothing else/], [{ tool: 'paint', path: [[1, 9], [90, 9]], write: '你好', color: '#000000' }, /only Latin letters/], [{ tool: 'clone', path: [[1, 1]], size: 9 }, /"from"/],
    [{ tool: 'exact', use: 'export' }, /"use" is one of/], [{ tool: 'exact', use: 'specks', color: '#000000' }, /is not for exact/], [{ tool: 'heal', path: [[1, 1]], box: [0, 0, 9, 9] }, /are for exact/],
    [{ tool: 'level', path: [[1, 1], [40, 1], [40, 40]] }, /"area": true/],
  ])('refuses %j in words a program can act on', (stroke, words) => {
    const read = readHandPlan({ strokes: [stroke] }, { width: W, height: H });
    expect('wrong' in read && read.wrong).toMatch(words);
  });
  it('lets an exact tool work only in its box, leaves the photo alone where it finds nothing, and goes on with strokes from what it left', async () => {
    const speck = (x: number, y: number) => Math.min(Math.hypot(x - 80, y - 60), Math.hypot(x - 240, y - 140)) < 4, photo = picture((x, y) => (speck(x, y) ? [30, 30, 30] : null));
    const boxed = (box: number[]) => plan([{ tool: 'exact', use: 'specks', box }, { tool: 'heal', path: [[240, 140]] }]), withExact: HandPorts = { ...ports, exact: async ({ photo: { data }, box }) => {
      const at = [80, 240].filter((x) => x >= box.x && x < box.x + box.w), rect = { x: 74, y: 54, w: 12, h: 12 }, clean = Uint8ClampedArray.from({ length: rect.w * rect.h * 4 }, (_, i) => (i % 4 === 3 ? 255 : 128));
      expect(data.length).toBe(W * H * 4);
      return at.includes(80) ? { say: 'One.', patch: { rect, data: clean }, path: [] } : { say: 'None.', patch: null, path: [] };
    } };
    const { works, photo: after } = await playHand(photo, boxed([40, 20, 90, 90]), withExact);
    expect(works.map(({ report }) => report.done)).toEqual([true, true]);
    expect(after.data[(60 * W + 80) * 4]).toBe(128);
    expect(after.data[(140 * W + 240) * 4]).toBeGreaterThan(60);
    const nothing = await playHand(photo, { strokes: boxed([130, 20, 40, 40]).strokes.slice(0, 1) }, withExact);
    expect(nothing.works[0]).toMatchObject({ patch: null, report: { done: false, say: 'None.' } });
    expect(nothing.photo.data).toBe(photo.data);
    expect((await playHand(photo, { strokes: boxed([40, 20, 90, 90]).strokes.slice(0, 1) }, ports)).works[0]).toMatchObject({ patch: null, report: { done: false } });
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

  it('feels as far around a point given in the pixels of a huge photo as around one read from a small picture of it', () => {
    const huge = { width: 6144, height: 4096 }, [own] = plan([{ tool: 'heal', path: [[600, 600]] }], huge).strokes, small = readHandPlan({ seen: { box: [0, 0, 6144, 4096], size: [1024, 683] }, strokes: [{ tool: 'heal', path: [[100, 100]] }] }, huge);
    expect(own).toMatchObject({ unit: 1, scale: 6 });
    expect('plan' in small && small.plan.strokes[0]).toMatchObject({ unit: 6, scale: 6 });
  });

  it('splits far-apart strokes into separate read regions and caps oversized area heals', async () => {
    const big = { width: 6000, height: 4000 };
    const groups = planPlaces(plan([{ tool: 'heal', path: [[50, 50]] }, { tool: 'heal', path: [[5950, 3950]] }], big), big);
    expect(groups).toHaveLength(2);
    // A fortieth of the photo: points in its own pixels are read from a picture four or five times smaller, so a little more around them is read.
    expect(groups.reduce((sum, g) => sum + g.rect.w * g.rect.h, 0)).toBeLessThan(600_000);
    const large: HandPhoto = { width: 3000, height: 3000, data: new Uint8ClampedArray(3000 * 3000 * 4).fill(255) };
    const { works } = await playHand(large, plan([{ tool: 'heal', area: true, corners: true, path: [[0, 0], [3000, 0], [3000, 3000], [0, 3000]] }], large), ports);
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

  it('says of a thing, and of nothing smaller, that a whole thing stood there', async () => {
    const seen: (boolean | undefined)[] = [], spy: HandPorts = { ...ports, fill:(pixels, state, width, height, signal, isThing) => { seen.push(isThing); return ports.fill(pixels, state, width, height, signal, isThing); } };
    const speck = picture((x, y) => (Math.hypot(x - 160, y - 100) <= 5 ? [20, 20, 20] : null)), thing = picture((x, y) => (Math.hypot(x - 160, y - 100) <= 45 ? [190, 40, 40] : null));
    await playHand(speck, plan([{ tool: 'heal', path: [[160, 100]] }], speck), spy);
    await playHand(thing, plan([{ tool: 'heal', area: true, corners: true, path: [[110, 50], [210, 50], [210, 150], [110, 150]] }], thing), spy);
    expect(seen).toEqual([false, true]);
  });

  it('keeps the folds of a sunlit thing under a light tint, the light of a photo under gray, and dyes an overlap once', async () => {
    // A sunlit patch whose brightness rises smoothly from midtone (130) to bright highlight (235), beside a saturated strip.
    const lit = picture((x, y) => (y < 100 ? [130 + (x / W) * 105, 130 + (x / W) * 105, 125 + (x / W) * 105] : [220, 140, 80]));
    const box = [[20, 10], [300, 10], [300, 90], [20, 90]];
    const { photo: yellow } = await playHand(lit, plan([{ tool: 'tint', color: '#f2ece1', area: true, corners: true, path: box }]), ports);
    const luma = (p: HandPhoto, x: number, y: number) => { const i = (y * W + x) * 4; return p.data[i]! * 0.2126 + p.data[i + 1]! * 0.7152 + p.data[i + 2]! * 0.0722; };
    // Mid-highlight (x=220) and peak highlight (x=290) stay distinct rather than both clipping flat to 255.
    expect(luma(yellow, 290, 50) - luma(yellow, 220, 50)).toBeGreaterThan(4);
    expect(luma(yellow, 220, 50)).toBeLessThan(252);
    // Neutral #808080 removes chroma while keeping the original brightness of both bright and colored pixels.
    const { photo: bw } = await playHand(lit, plan([{ tool: 'tint', color: '#808080', area: true, corners: true, path: [[20, 10], [300, 10], [300, 190], [20, 190]] }]), ports);
    const px = (p: HandPhoto, x: number, y: number) => Array.from(p.data.subarray((y * W + x) * 4, (y * W + x) * 4 + 3));
    expect(Math.max(...px(bw, 160, 150)) - Math.min(...px(bw, 160, 150))).toBeLessThanOrEqual(2);
    expect(Math.abs(luma(bw, 260, 50) - luma(lit, 260, 50))).toBeLessThan(6);
    // Two overlapping tint strokes of the same color produce the same pixel as a single stroke where they overlap.
    const { photo: once } = await playHand(lit, plan([{ tool: 'tint', color: '#1c1c1e', size: 28, path: [[80, 150], [200, 150]] }]), ports);
    const { photo: twice } = await playHand(lit, plan([
      { tool: 'tint', color: '#1c1c1e', size: 28, path: [[80, 150], [160, 150]] },
      { tool: 'tint', color: '#1c1c1e', size: 28, path: [[120, 150], [200, 150]] },
    ]), ports);
    expect(Math.abs(luma(twice, 140, 150) - luma(once, 140, 150))).toBeLessThan(3);
    // Gray words are gray, not the paper without its color.
    const { works } = await playHand(picture(() => [250, 250, 250]), plan([{ tool: 'tint', color: '#808080', write: 'Mine', size: 40, path: [[60, 100], [240, 100]] }]), ports);
    expect(Math.min(...works[0]!.patch!.data.filter((_, i, all) => i % 4 === 0 && all[i + 3]! > 200))).toBeLessThan(150);
  });

  it('leaves an outline that runs beyond the photo where it is, and still finds the edge inside', () => {
    // Top half (y < 120) is sky, with a faint interior seam at y=16; border polygon extends to y=-10.
    const photo = picture((_x, y) => (y < 120 ? (y < 16 ? [180, 200, 230] : [165, 190, 225]) : [70, 65, 60]));
    const rough = [[-10, -10], [W + 10, -10], [W + 10, 114], [-10, 114]].map(([x, y]) => ({ x: x!, y: y! }));
    const { points, sure } = snapToEdge(photo, rough, { closed: true, reach: 20 });
    expect(sure).toBeGreaterThan(0.5);
    const topPts = points.filter((p) => p.x > 20 && p.x < W - 20 && p.y < 40), horizonPts = points.filter((p) => p.x > 20 && p.x < W - 20 && p.y > 80);
    expect(Math.max(...topPts.map((p) => p.y))).toBeLessThan(0);
    expect(horizonPts.reduce((s, p) => s + Math.abs(p.y - 120), 0) / horizonPts.length).toBeLessThan(1.5);
  });

  it('gives a gray place back the color around it without touching its light', async () => {
    const cloth = (x: number, y: number) => 1 + 0.25 * Math.sin((x + y) / 30), gray = (x: number, y: number) => Math.hypot(x - 160, y - 100) < 30;
    const photo = picture((x, y) => { const k = cloth(x, y); return gray(x, y) ? [118 * k, 118 * k, 118 * k] : [60 * k, 126 * k, 150 * k]; }), at = (100 * W + 160) * 4, light = (p: HandPhoto, i: number) => 0.2126 * p.data[i]! + 0.7152 * p.data[i + 1]! + 0.0722 * p.data[i + 2]!;
    const { photo: after } = await playHand(photo, plan([{ tool: 'tint', area: true, even: true, corners: true, path: Array.from({ length: 16 }, (_, i) => [160 + 33 * Math.cos(i / 8 * Math.PI), 100 + 33 * Math.sin(i / 8 * Math.PI)]) }]), ports);
    expect(after.data[at + 2]! / after.data[at]!).toBeGreaterThan(2);
    expect(Math.abs(light(after, at) - light(photo, at))).toBeLessThan(6);
  });

  it('heals the line beside the path when the path missed it', async () => {
    const line = (x: number) => 120 + x * 0.1, photo = picture((x, y) => (Math.abs(y - line(x)) < 2 ? [40, 40, 42] : [200, 198, 190]));
    const { photo: after } = await playHand(photo, plan([{ tool: 'heal', path: [[10, 100], [160, 116], [310, 130]] }]), ports);
    expect(after.data[(Math.round(line(160)) * W + 160) * 4]).toBeGreaterThan(170);
  });

  it('takes burned-in light back up to where it ends, not to a rough outline', async () => {
    const share = (x: number) => 1 / (1 + Math.exp((x - 120) / 4)), odds = 2 ** 1.8, wall = (x: number, y: number) => 0.18 + 0.05 * Math.sin(x / 40 + y / 30), byte = (v: number) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
    const burnt = picture((x, y) => { const v = wall(x, y), k = 1 + (odds - 1) * share(x), lit = byte(v * k / (1 - v + v * k)); return [lit, lit, lit]; });
    const { photo: after } = await playHand(burnt, plan([{ tool: 'darken', area: true, corners: true, keep: 'white', amount: 1.8, soft: 20, path: [[-40, -40], [96, -40], [96, 240], [-40, 240]] }]), ports), off = (x: number) => Math.abs(after.data[(100 * W + x) * 4]! - byte(wall(x, 100)));
    expect(Math.max(off(60), off(108), off(135), off(200))).toBeLessThan(14);
  });

  it('takes light back that burns a place out, and gives half of it', async () => {
    const wall = picture(() => [150, 146, 120]), given = async (amount: number) => { const { photo, works } = await playHand(wall, plan([{ tool: 'lighten', area: true, soft: 8, amount, path: [[60, 60], [150, 60], [150, 150], [60, 150]] }]), ports); return { light: photo.data[(100 * W + 100) * 4]!, done: works[0]!.report.done, say: works[0]!.report.say }; };
    const strong = await given(2.4), mild = await given(0.6), wild = await given(3);
    expect(strong.say).toContain('taken back'); expect(strong.light).toBeLessThan(238); expect(strong.light).toBeGreaterThan(150);
    expect(mild.say).not.toContain('taken back');
    expect(wild.done ? wild.light < 238 : wild.light === 150).toBe(true);
  });

  it('gives light back where it is missing, not all over a rough outline', () => {
    const shade = (x: number, y: number) => 1.4 * Math.min(1, Math.max(0, (1.17 - Math.hypot((x - 160) / 40, (y - 110) / 45)) / 0.35)), cloth = (x: number, y: number) => 0.3 * 2 ** (0.2 * Math.sin(x / 9) * Math.sin(y / 11)), byte = (v: number) => 255 * (1.055 * v ** (1 / 2.4) - 0.055);
    const photo = picture((x, y) => { const v = byte(cloth(x, y) * 2 ** -shade(x, y)); return [v, v * 0.97, v * 0.9]; });
    const answer = strokeLike(photo, { tool: 'lighten', area: true, like: [40, 100], path: [[115, 40], [200, 45], [205, 150], [120, 155]] }, undefined);
    if ('wrong' in answer) throw new Error(answer.wrong);
    const { amount, path } = answer.stroke as { readonly amount: number; readonly path: readonly (readonly [number, number])[] };
    expect(Math.abs(amount - 1.4)).toBeLessThan(0.35);
    expect(Math.min(...path.map(([, y]) => y))).toBeGreaterThan(55);
  });

  it('takes back what spoils its place, and leaves the photo as it was', async () => {
    // A pale wall that no light burned out, and a stain that a wrong outline would leave darker on one side.
    const wall = picture((x, y) => { const v = 214 + ((x * 7 + y * 13) % 5); return [v, v, v - 4]; }), before = wall.data.slice();
    const spoiled = async (stroke: object) => { const { works, photo } = await playHand(wall, plan([stroke]), ports); return { done: works[0]!.report.done, say: works[0]!.report.say, same: photo.data.every((v, i) => v === before[i]) }; };
    const glare = await spoiled({ tool: 'darken', keep: 'white', area: true, corners: true, amount: 1.8, soft: 12, path: [[60, 40], [240, 40], [240, 160], [60, 160]] });
    expect(glare).toMatchObject({ done: false, same: true });
    expect(glare.say).toContain('as it was');
    // A fill that comes back flat and darker than the wall.
    const flat = await playHand(wall, plan([{ tool: 'heal', area: true, corners: true, path: [[100, 60], [200, 60], [200, 140], [100, 140]] }]), { ...ports, fill: async (pixels, state) => { const out = pixels.slice(); state.forEach((v, i) => { if (v === 1) out.set([150, 150, 150], i * 4); }); return out; } });
    expect(flat.works[0]!.patch).toBeNull();
    expect(flat.photo.data.every((v, i) => v === before[i])).toBe(true);
    // Darker because somebody asked for darker is nobody's fault.
    expect((await spoiled({ tool: 'darken', area: true, corners: true, amount: 0.8, soft: 12, path: [[60, 40], [240, 40], [240, 160], [60, 160]] })).done).toBe(true);
  });

  it('says what still stands out after a stroke, and nothing after a good one', async () => {
    const stain = (x: number, y: number) => 180 - 90 * Math.min(1, Math.max(0, (33 - Math.hypot(x - 160, y - 100)) / 8)), photo = picture((x, y) => [stain(x, y), stain(x, y), stain(x, y)]);
    const ring = (r: number, x = 160) => Array.from({ length: 20 }, (_, i) => [x + r * Math.cos(i / 10 * Math.PI), 100 + r * Math.sin(i / 10 * Math.PI)]);
    const facts = async (stroke: object) => { const read = plan([stroke]), { works, photo: after } = await playHand(photo, read, ports); return lookAgain(photo, after, read.strokes[0]!, works[0]!); };
    expect(await facts({ tool: 'lighten', area: true, even: true, corners: true, hold: 'none', soft: 8, path: ring(33) })).toEqual([]);
    expect((await facts({ tool: 'lighten', area: true, even: true, corners: true, hold: 'none', soft: 4, path: ring(33, 185) })).length).toBeGreaterThan(0);
    expect((await facts({ tool: 'darken', area: true, corners: true, hold: 'none', soft: 1, amount: 1.5, path: ring(60) })).join(' ')).toContain('edge of its own');
  });

  it('reports a soft dark line left beside a healed path, ignores a seam continuing past its ends, and heals a drifting shadow in one step', async () => {
    // 1) Soft shadow left below a cable-only heal is reported with side, share and coordinates; a seam continuing past both ends is not.
    const base = picture((x, y) => { const v = 186 - Math.round((y - 100) * 0.15); return [v, v - 8, v - 18]; });
    const withShadow = { width: W, height: H, data: base.data.slice() };
    const withSeam = { width: W, height: H, data: base.data.slice() };
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
      const i = (y * W + x) * 4;
      const g = Math.exp(-0.5 * ((y - 114) / 3.2) ** 2);
      if (x >= 50 && x <= 270 && g > 0.02) for (let c = 0; c < 3; c += 1) withShadow.data[i + c] = Math.round(base.data[i + c]! * (1 - 0.16 * g));
      if (g > 0.02) for (let c = 0; c < 3; c += 1) withSeam.data[i + c] = Math.round(base.data[i + c]! * (1 - 0.16 * g));
    }
    const beforeCable = { width: W, height: H, data: withShadow.data.slice() };
    for (let y = 96; y <= 104; y += 1) for (let x = 50; x <= 270; x += 1) beforeCable.data.set([40, 40, 42, 255], (y * W + x) * 4);
    const read = plan([{ tool: 'heal', path: [[50, 100], [160, 100], [270, 100]] }]);
    const fakeWork = { patch: { rect: { x: 50, y: 95, w: 221, h: 11 }, data: new Uint8ClampedArray(221 * 11 * 4) }, report: { tool: 'heal' as const, done: true, say: '', path: [{ x: 50, y: 100 }, { x: 160, y: 100 }, { x: 270, y: 100 }], numbers: { width: 8 } } };
    const restCheck = lookAgain(beforeCable, withShadow, read.strokes[0]!, fakeWork);
    expect(restCheck.join(' ')).toMatch(/soft dark line is left below the path/i);
    expect(lookAgain(beforeCable, withSeam, read.strokes[0]!, fakeWork).some((m) => /soft dark line/i.test(m))).toBe(false);

    // 2) Healing the cable + detached shadow removes the shadow in one patch (one Undo step) and leaves a clean check.
    const fillVert: HandPorts = { ...ports, fill: async (pixels, state, w, h) => {
      const out = pixels.slice();
      for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) if (state[y * w + x] === 1) {
        for (let d = 1; d < h; d += 1) {
          const hit = y - d >= 0 && state[(y - d) * w + x] === 0 ? (y - d) * w + x : y + d < h && state[(y + d) * w + x] === 0 ? (y + d) * w + x : -1;
          if (hit >= 0) { out.set(pixels.subarray(hit * 4, hit * 4 + 4), (y * w + x) * 4); break; }
        }
      }
      return out;
    } };
    const { photo: healed, works } = await playHand(beforeCable, read, fillVert);
    expect(works).toHaveLength(1);
    expect(works[0]!.report.done).toBe(true);
    expect(healed.data[(114 * W + 160) * 4]!).toBeGreaterThan(base.data[(114 * W + 160) * 4]! - 10);
    expect(lookAgain(beforeCable, healed, read.strokes[0]!, works[0]!)).toEqual([]);

    // 3) Transparent cutout borders do not hide a soft shadow, and an abort during healSoftRest returns null.
    const withCutout = { width: W, height: H, data: withShadow.data.slice() };
    for (let y = 132; y < H; y += 1) for (let x = 0; x < W; x += 1) withCutout.data.set([0, 0, 0, 0], (y * W + x) * 4);
    expect(lookAgain(beforeCable, withCutout, read.strokes[0]!, fakeWork).join(' ')).toMatch(/soft dark line is left below the path/i);
    const ac = new AbortController();
    const aborted = await healSoftRest(withShadow, fakeWork.patch, fakeWork.report.path, 8, 1, async (pixels, state, w, h) => {
      ac.abort();
      return fillVert.fill(pixels, state, w, h, ac.signal);
    }, { signal: ac.signal });
    expect(aborted).toBeNull();
  });
});
