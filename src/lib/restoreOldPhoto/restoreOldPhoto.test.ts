import { expect, it } from 'vitest';

import { applyHomography, homographyFromUnitSquare } from '@/lib/homography';

import { bridgeLines } from './bridgeLines';
import { findDust } from './findDust';
import { findFading } from './findFading';
import { findFolds, mergeWithFolds, type FoundFold } from './findFolds';
import { findLines } from './findLines';
import { findStains } from './findStains';
import { findTorn } from './findTorn';
import { findWaterStains } from './findWaterStains';
import { holeAlong } from './lineHole';
import { liftStainsInPlace } from './measureStain';
import { mendFold } from './mendFold';
import { mendLines } from './mendLines';
import { mendStainRims } from './mendStainRims';
import { layPatches } from './patches';
import { readOldPhoto } from './readOldPhoto';
import { restoreLayers } from './restoreLayers';
import { isRepaired, usualSettings, type OldPhoto, type RestoreImage } from './restoreTypes';

const WIDTH = 320, HEIGHT = 240;

/** A picture with every tone, edges and some grain. */
function photo(color: (gray: number, x: number, y: number) => readonly [number, number, number]): RestoreImage {
  const data = new Uint8Array(WIDTH * HEIGHT * 4);
  for (let y = 0; y < HEIGHT; y += 1) for (let x = 0; x < WIDTH; x += 1) {
    const grain = ((x * 7919 + y * 104729) % 13) - 6, gray = Math.max(0, Math.min(255, (y / (HEIGHT - 1)) * 255 + (((x >> 4) + (y >> 4)) % 2 ? 22 : -22) + grain));
    data.set([...color(gray, x, y).map((value) => Math.max(0, Math.min(255, Math.round(value)))), 255], (y * WIDTH + x) * 4);
  }
  return { width: WIDTH, height: HEIGHT, data };
}
const read = (image: RestoreImage): OldPhoto => readOldPhoto(image, { native: null, mayStraighten: true });

it('finds nothing to repair in a photo without damage', () => {
  const { faults } = read(photo((gray, x) => [gray + (x / WIDTH - 0.5) * 60, gray, gray - (x / WIDTH - 0.5) * 60]));
  expect(faults.filter(({ isSure }) => isSure)).toEqual([]);
});

it('brings a yellowed black and white print back to gray, and warms it only when asked', () => {
  const old = read(photo((gray) => [(48 + gray * 0.62) * 1.06, (48 + gray * 0.62) * 0.99, (48 + gray * 0.62) * 0.78])), settings = usualSettings(old.faults);
  expect(old.yellowing?.monochrome).toBe(true);
  expect(old.faded).toBeNull();
  expect(isRepaired(settings, 'yellowing')).toBe(true);
  expect(old.faults.find(({ id }) => id === 'toning')?.isSure).toBe(false);
});

it('takes the tint out of a gray print that yellowed more on one side, and leaves a photo of beige things its colors', () => {
  const pale = (gray: number) => 52 + gray * 0.74;
  const uneven = photo((gray, x) => { const share = 0.5 + 0.5 * (x / WIDTH); return [pale(gray), pale(gray) * (1 - 0.03 * share), pale(gray) * (1 - 0.11 * share)]; });
  expect(findFading(uneven).isMonochrome).toBe(true);
  expect(findFading(uneven).yellowing?.monochrome).toBe(true);
  expect(findFading(uneven).contrast).not.toBeNull();
  const beige = photo((gray, x) => { const share = (x >> 5) % 3; return [pale(gray), pale(gray) * (1 - 0.03 * share), pale(gray) * (1 - 0.05 * share)]; });
  expect(findFading(beige).isMonochrome).toBe(false);
});

it('finds lifted blacks on bordered or damaged monochrome prints, tolerates one torn corner, and leaves clean high-key or borderless warm photos alone', () => {
  // Clean high-key neutral B&W photo (borderless, bright whites): must not auto-flag Low contrast.
  const highKeyBw = photo((gray) => { const v = 38 + gray * 0.82; return [v, v, v]; });
  expect(findFading(highKeyBw).isMonochrome).toBe(true);
  expect(findFading(highKeyBw).contrast).toBeNull();
  // When corroborated by damage on a borderless print, offer contrast as unsure; on a bordered print, mark sure.
  const damagedHighKey = findFading(highKeyBw, true);
  expect(damagedHighKey.contrast).not.toBeNull();
  expect(damagedHighKey.isSure).toBe(false);
  const borderedPaleBw = photo((gray, x, y) => {
    if (x < 14 || x >= WIDTH - 14 || y < 14 || y >= HEIGHT - 14) return [236, 236, 236];
    const v = 42 + gray * 0.78;
    return [v, v, v];
  });
  const borderedBwRes = findFading(borderedPaleBw);
  expect(borderedBwRes.isSure).toBe(true);
  expect(borderedBwRes.contrast).not.toBeNull();

  // Yellowed white-bordered print with a single torn corner.
  const borderedYellow = photo((gray, x, y) => {
    const inBorder = x < 14 || x >= WIDTH - 14 || y < 14 || y >= HEIGHT - 14;
    const inTear = x > WIDTH - 48 && y > HEIGHT - 42 && (x - (WIDTH - 48)) + (y - (HEIGHT - 42)) > 45;
    if (inTear) return [248, 246, 240];
    if (inBorder) return [236, 226, 200];
    const v = 30 + gray * 0.78;
    return [v * 1.06, v * 1.0, v * 0.78];
  });
  const res = findFading(borderedYellow);
  expect(res.isSure).toBe(true);
  expect(res.yellowing).not.toBeNull();

  // Borderless photo with a warm light background touching ~82% of all four edges must not be read as a yellowed border.
  const warmBg = photo((gray, x, y) => {
    const onEdge = x < 24 || x >= WIDTH - 24 || y < 24 || y >= HEIGHT - 24;
    const touches = (x > 130 && x < 188) || (y > 95 && y < 138);
    if (onEdge && !touches) return [234, 224, 200];
    const shift = (x / WIDTH - 0.5) * 80;
    return [gray + shift, gray, gray - shift];
  });
  expect(findFading(warmBg).yellowing).toBeNull();

  // Tiny and ultra-narrow bordered images do not read out of bounds or produce empty crops in border detection.
  expect(() => findFading({ width: 3, height: 3, data: new Uint8Array(3 * 3 * 4).fill(220) })).not.toThrow();
  const narrow = new Uint8Array(30 * 530 * 4).fill(255);
  for (let y = 0; y < 530; y += 1) for (let x = 0; x < 30; x += 1) {
    const v = x < 5 || x >= 25 || y < 20 || y >= 510 ? 236 : 90;
    narrow.set([v, v, v, 255], (y * 30 + x) * 4);
  }
  expect(() => findFading({ width: 30, height: 530, data: narrow })).not.toThrow();
});

it('mends a deep scratch with its dark rim, so that no scar stays beside it', () => {
  const width = 300, height = 240, data = new Uint8Array(width * height * 4), clean = (x: number, y: number) => 130 + ((x * 7919 + y * 104729) % 7) - 3;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const far = Math.abs(x - 150), wide = 3 + 0.7 * Math.sin(y / 9), value = far < wide ? 236 : clean(x, y) - (far < wide * 1.8 ? 34 : 0);
    data.set([value, value, value, 255], (y * width + x) * 4);
  }
  const image = { width, height, data };
  mendLines(image, [{ points: [{ x: 150, y: 20 }, { x: 150, y: 120 }, { x: 150, y: 220 }], halfWidth: 2, certainty: 1, among: 1, weighed: 1 }], null);
  let worst = 0;
  for (let x = 135; x < 166; x += 1) { let sum = 0; for (let y = 60; y < 180; y += 1) sum += image.data[(y * width + x) * 4]!; worst = Math.max(worst, Math.abs(sum / 120 - 130)); }
  expect(worst).toBeLessThan(4);
});

it('keeps the photo that lies under the dark rim of a deep scratch', () => {
  const width = 300, height = 240, data = new Uint8Array(width * height * 4), clean = (x: number, y: number) => 120 + 25 * Math.sin((x * x + 3 * y) / 97) + 25 * Math.sin((y * y - 5 * x) / 211);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const far = Math.abs(x + 0.5 - 150), value = far < 5 ? 236 : clean(x, y) - (far < 12 ? 0.3 * (clean(x, y) - 34) : 0);
    data.set([value, value, value, 255], (y * width + x) * 4);
  }
  const image = { width, height, data };
  mendLines(image, [{ points: [{ x: 150, y: 10 }, { x: 150, y: 120 }, { x: 150, y: 230 }], halfWidth: 4, certainty: 1, among: 1, weighed: 1 }], null);
  let off = 0;
  for (let y = 40; y < 200; y += 1) for (const x of [139, 140, 141, 158, 159, 160]) off += Math.abs(image.data[(y * width + x) * 4]! - clean(x, y)) / (160 * 6);
  expect(off).toBeLessThan(6);
});

it('fills a scratch as wide as it is at each place, and nothing past its end', () => {
  const width = 120, height = 300, data = new Uint8Array(width * height * 4), halfAt = (y: number) => (y > 220 ? 0 : y > 110 ? 3 : 1);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const value = Math.abs(x - 62) < halfAt(y) ? 236 : 120 + ((x * 7919 + y * 104729) % 7) - 3;
    data.set([value, value, value, 255], (y * width + x) * 4);
  }
  const { cover } = holeAlong({ width, height, data }, [{ x: 60, y: 10 }, { x: 60, y: 150 }, { x: 60, y: 290 }], 2, 1600, { least: 0, most: 8, hasRim: false, isFold: false });
  const wideAt = (y: number) => cover.subarray(y * width, (y + 1) * width).reduce((sum, share) => sum + share, 0);
  for (const y of [40, 60, 80]) expect(wideAt(y)).toBeLessThan(6);
  for (const y of [140, 160, 180]) { expect(wideAt(y)).toBeGreaterThan(5); expect(wideAt(y)).toBeLessThan(10); }
  expect(wideAt(260)).toBe(0);
});

it('lays the repairs on a print where it lies, also when it is not laid straight', () => {
  const corners = [{ x: 60, y: 40 }, { x: 250, y: 20 }, { x: 280, y: 210 }, { x: 30, y: 200 }] as const;
  const empty = { width: 1, height: 1, data: new Uint8Array(4) };
  const old: OldPhoto = {
    photo: { width: WIDTH, height: HEIGHT }, page: { width: 200, height: 160 }, corners: [...corners], straight: null, faults: [{ id: 'dust', isSure: true }], isDoubtful: false, dust: [], lines: [], faintLines: [], torn: [], stains: [], stainRims: [],
    contrast: null, faded: null, yellowing: null, soft: null, small: { photo: empty, angle: null, dust: null, lines: null, faintLines: null, torn: null, stainRims: null },
  };
  const dust = { x: 50, y: 40, width: 100, height: 80, columns: 100, rows: 80 };
  const quad = restoreLayers(old, { dust }, { width: WIDTH, height: HEIGHT, parentId: null, isStraight: false })[0]!.layer.quad!;
  const onPrint = homographyFromUnitSquare([...corners])!;
  quad.corners.forEach((corner, index) => {
    const wanted = applyHomography(onPrint, { x: index === 1 || index === 2 ? 0.75 : 0.25, y: index > 1 ? 0.75 : 0.25 })!;
    expect(corner.x).toBeCloseTo(wanted.x, 3);
    expect(corner.y).toBeCloseTo(wanted.y, 3);
  });
});

it('takes a coffee ring out down to a small rest, and leaves the same photo without one alone', () => {
  const width = 480, height = 360, clean = new Uint8ClampedArray(width * height * 4), stained = new Uint8ClampedArray(width * height * 4), inside: number[] = [];
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const at = (y * width + x) * 4, r = Math.hypot(x - 230, y - 170) / 70, grain = 5 * Math.sin(x * 1.7) * Math.cos(y * 2.3);
    const film = (r < 1 ? 0.12 : 0) + 0.5 * Math.exp(-(((r - 0.95) / 0.07) ** 2));
    [170, 178, 186].forEach((value, c) => {
      clean[at + c] = value + y / 12 + grain;
      stained[at + c] = clean[at + c]! * Math.exp(-film * [0.2, 0.55, 1.2][c]!);
    });
    clean[at + 3] = stained[at + 3] = 255;
    if (film > 0.02) inside.push(at, at + 1, at + 2);
  }
  expect(findStains({ width, height, data: clean })).toEqual([]);
  const off = (data: Uint8ClampedArray) => inside.reduce((sum, at) => sum + Math.abs(data[at]! - clean[at]!), 0) / inside.length;
  const before = off(stained), photo = { width, height, data: stained }, stains = findStains(photo);
  expect(stains).toHaveLength(1);
  liftStainsInPlace(photo, stains);
  expect(off(stained)).toBeLessThan(before / 5);
});

it('lifts dried water with its rim, also where it runs off the print, and finds none on the same photo without it', () => {
  const width = 800, height = 600, clean = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const value = 150 + 40 * Math.sin(x / 130) + (y > 380 ? -45 : 0) + ((x * 7919 + y * 104729) % 7) - 3;
    clean.set([value + 12, value, value - 14, 255], (y * width + x) * 4);
  }
  expect(findWaterStains({ width, height, data: clean })).toEqual([]);
  const data = clean.slice(), covered: number[] = [];
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const inside = 150 + 9 * Math.sin(5 * Math.atan2(y - 250, x - 40)) - Math.hypot(x - 40, y - 250), at = (y * width + x) * 4;
    if (inside <= 0) continue;
    const rim = Math.min(1, inside / 2) * Math.exp(-inside / 6);
    if (inside > 1) covered.push(at);
    [[0.95, 0.8], [0.88, 0.66], [0.74, 0.46]].forEach(([film, dark], c) => { data[at + c] = data[at + c]! * film! * (1 - rim * (1 - dark!)); });
  }
  const off = (now: Uint8Array): number => covered.reduce((sum, at) => sum + Math.abs(now[at + 2]! - clean[at + 2]!), 0) / covered.length, before = off(data);
  const image = { width, height, data }, stains = findWaterStains(image);
  expect(stains).toHaveLength(1);
  layPatches(image, mendStainRims(image, stains, null));
  liftStainsInPlace(image, stains);
  expect(off(data)).toBeLessThan(before * 0.15);
});

it('takes an uneven white line for a scratch, and the even rail of a ship for a part of the photo', () => {
  const width = 900, height = 600, noise = (x: number, y: number) => ((x * 7919 + y * 104729) % 17) - 8;
  const withLine = (lightAt: (y: number) => number, wideAt: (y: number) => number): RestoreImage => {
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      const on = y > 90 && y < 510 ? Math.max(0, Math.min(1, wideAt(y) + 0.5 - Math.abs(x - 450 - y * 0.12))) : 0, light = (100 + noise(x, y)) * (1 - on) + lightAt(y) * on;
      data.set([light, light, light, 255], (y * width + x) * 4);
    }
    return { width, height, data };
  };
  const surest = (image: RestoreImage) => Math.max(0, ...findLines(image, 0).map(({ certainty }) => certainty));
  expect(surest(withLine((y) => 215 + 25 * Math.sin(y / 9), (y) => 1.2 + 0.7 * Math.sin(y / 23)))).toBeGreaterThan(0.5);
  expect(surest(withLine(() => 165, () => 2.5))).toBeLessThan(0.5);
});

it('finds a ragged torn corner with a fiber rim, leaves it off by default, and fills only inside the tear', () => {
  const width = 320, height = 240, data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const grain = ((x * 7919 + y * 104729) % 13) - 6;
    const base = 110 + ((x >> 3) + (y >> 3)) % 2 * 18 + grain;
    const u = width - 1 - x, v = y;
    const wiggle = 4.5 * Math.sin((u - v) * 0.24) + 2.5 * Math.cos((u - v) * 0.58);
    const gone = (1 - u / 88 - v / 78) * 56 + wiggle;
    const rgb = gone > 0 ? [250, 250, 250] : gone > -3.5 ? [238, 233, 222] : [base - 15, base, base + 12];
    data.set([Math.max(0, Math.min(255, rgb[0]!)), Math.max(0, Math.min(255, rgb[1]!)), Math.max(0, Math.min(255, rgb[2]!)), 255], (y * width + x) * 4);
  }
  const image = { width, height, data };
  expect(findTorn(image)).toHaveLength(1);
  const old = read(image);
  const fault = old.faults.find(({ id }) => id === 'torn');
  expect(fault?.isSure).toBe(true);
  expect(isRepaired(usualSettings(old.faults), 'torn')).toBe(false);
  expect(old.torn.length).toBeGreaterThan(0);
  // Corner pixels inside the tear are no longer bright scanner bed.
  expect(image.data[(4 * width + (width - 5)) * 4]!).toBeLessThan(200);
  // Pixels well outside the torn corner stay untouched.
  const outside = ((height - 20) * width + 20) * 4;
  expect(old.torn.some((p) => 20 >= p.x && 20 < p.x + p.width && height - 20 >= p.y && height - 20 < p.y + p.height && p.data[((height - 20 - p.y) * p.width + (20 - p.x)) * 4 + 3] === 255)).toBe(false);
  expect(image.data[outside]).toBeLessThan(200);
});

it('leaves a plain white sky running to a corner unoffered', () => {
  const width = 320, height = 240, data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const grain = ((x * 7919 + y * 104729) % 7) - 3;
    // Plain white sky in the top-left fading smoothly into pale blue sky, with ground below.
    const t = Math.max(0, Math.min(1, (x / 180 + y / 110 - 0.55) / 0.45));
    const isGround = y > 135;
    const rgb = isGround ? [85 + grain, 98 + grain, 74 + grain]
      : [252 - 58 * t, 252 - 36 * t, 252 - 12 * t];
    data.set([Math.round(rgb[0]!), Math.round(rgb[1]!), Math.round(rgb[2]!), 255], (y * width + x) * 4);
  }
  const image = { width, height, data };
  expect(findTorn(image)).toEqual([]);
  const old = read(image);
  expect(old.faults.some(({ id }) => id === 'torn')).toBe(false);
});

it('detects grayscale, warm, dark-bed and wide-bevel tears while rejecting a straight window edge', () => {
  const makeCorner = (bed: readonly [number, number, number], rim: readonly [number, number, number], photoRgb: readonly [number, number, number], rimW = 3.5, ragged = true): RestoreImage => {
    const width = 320, height = 240, data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      const grain = ((x * 7919 + y * 104729) % 13) - 6 + (((x >> 3) + (y >> 3)) % 2 ? 10 : -10);
      const u = width - 1 - x, v = y;
      const wiggle = ragged ? 4.5 * Math.sin((u - v) * 0.24) + 2.5 * Math.cos((u - v) * 0.58) : 0;
      const gone = ragged ? (1 - u / 88 - v / 78) * 56 + wiggle : (x < 90 && y < 120 ? 10 : x < 93 && y < 123 ? -1 : -20);
      const rgb = gone > 0 ? bed : gone > -rimW ? rim : [photoRgb[0] + grain, photoRgb[1] + grain, photoRgb[2] + grain];
      data.set([Math.max(0, Math.min(255, Math.round(rgb[0]!))), Math.max(0, Math.min(255, Math.round(rgb[1]!))), Math.max(0, Math.min(255, Math.round(rgb[2]!))), 255], (y * width + x) * 4);
    }
    return { width, height, data };
  };
  expect(findTorn(makeCorner([250, 250, 250], [232, 232, 232], [100, 100, 100]))).toHaveLength(1);
  expect(findTorn(makeCorner([250, 250, 250], [238, 233, 222], [185, 170, 140]))).toHaveLength(1);
  expect(findTorn(makeCorner([242, 238, 230], [235, 230, 220], [110, 100, 90]))).toHaveLength(1);
  expect(findTorn(makeCorner([25, 25, 25], [238, 233, 222], [225, 220, 210]))).toHaveLength(1);
  expect(findTorn(makeCorner([250, 250, 250], [238, 233, 222], [100, 105, 110], 5.5))).toHaveLength(1);
  expect(findTorn(makeCorner([250, 250, 250], [235, 230, 220], [90, 95, 100], 3.5, false))).toEqual([]);
});

it('lifts a water stain whose rim strength varies round the ring without lifting the inside past the ground', () => {
  const width = 480, height = 360, clean = new Uint8ClampedArray(width * height * 4), stained = new Uint8ClampedArray(width * height * 4);
  const strongRim: number[] = [], weakRim: number[] = [], body: number[] = [];
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const at = (y * width + x) * 4, dx = x - 240, dy = y - 180, r = Math.hypot(dx, dy), ang = Math.atan2(dy, dx);
    const grain = 4 * Math.sin(x * 1.9) * Math.cos(y * 2.1), deep = 84 - r;
    const share = deep <= -2 ? 0 : deep >= 2 ? 1 : ((deep + 2) / 4) ** 2 * (3 - 2 * ((deep + 2) / 4));
    const rimStrength = 0.25 + 1.45 * (0.5 + 0.5 * Math.cos(ang));
    const edge = share * Math.exp(-Math.max(0, deep) / 4.5) * rimStrength;
    [192, 194, 196].forEach((value, c) => {
      const base = value + grain;
      clean[at + c] = base;
      const innerGain = 1 - share * (1 - [0.95, 0.88, 0.74][c]!);
      const rimGain = Math.exp(-edge * [0.22, 0.42, 0.78][c]!);
      stained[at + c] = base * innerGain * rimGain;
    });
    clean[at + 3] = stained[at + 3] = 255;
    if (deep > 10) body.push(at);
    else if (deep >= 0 && deep <= 6) (Math.cos(ang) > 0.35 ? strongRim : Math.cos(ang) < -0.35 ? weakRim : []).push(at);
  }
  const err = (data: Uint8ClampedArray, pts: readonly number[]) =>
    pts.reduce((sum, at) => sum + (Math.abs(data[at]! - clean[at]!) + Math.abs(data[at + 1]! - clean[at + 1]!) + Math.abs(data[at + 2]! - clean[at + 2]!)) / 3, 0) / pts.length;
  const beforeStrong = err(stained, strongRim), beforeWeak = err(stained, weakRim);
  const photo = { width, height, data: stained }, stains = findStains(photo);
  expect(stains).toHaveLength(1);
  liftStainsInPlace(photo, stains);
  expect(err(stained, strongRim)).toBeLessThan(beforeStrong * 0.35);
  expect(err(stained, weakRim)).toBeLessThan(beforeWeak * 0.45);
  const meanLiftOver = body.reduce((sum, at) => sum + ((stained[at]! + stained[at + 1]! + stained[at + 2]!) - (clean[at]! + clean[at + 1]! + clean[at + 2]!)) / 3, 0) / body.length;
  expect(meanLiftOver).toBeLessThan(6);
});

it('sees a speck that touches a scratch once the scratch is bridged, and takes no bit of a dark rim for a speck', () => {
  const width = 300, height = 200, data = new Uint8Array(width * height * 4), rim = new Set([130, 131, 132, 210, 211]);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const isSpeck = (x - 105) ** 2 + (y - 60) ** 2 <= 8, off = Math.abs(y - 150), color = isSpeck || x === 100 || off <= 2 ? [236, 231, 220] : off <= 5 && rim.has(x) ? [52, 44, 36] : [120, 122, 124].map((value) => value + ((x * 7 + y * 13) % 5));
    data.set([...color, 255], (y * width + x) * 4);
  }
  const line = { certainty: 1, among: 1, weighed: 1 }, thin = { ...line, halfWidth: 0.5, points: [{ x: 100, y: 0 }, { x: 100, y: 199 }] }, deep = { ...line, halfWidth: 2, isDeep: true, points: [{ x: 0, y: 150 }, { x: 299, y: 150 }] };
  const found = findDust(bridgeLines({ width, height, data }, [thin, deep]), 1);
  expect(found).toHaveLength(1);
  expect(Math.hypot(found[0]!.x - 105.5, found[0]!.y - 60.5)).toBeLessThan(1.5);
});

it('lifts pale bands around a rim-to-rim fold while keeping grain, carries an edge across a jump, and ignores a horizon', () => {
  const width = 600, height = 450;
  const clean = new Uint8Array(width * height * 4);
  const grainAt = (x: number, y: number): number => (((x * 7919 + y * 104729) % 15) - 7);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const isTop = y < 225;
    const g = grainAt(x, y);
    const rgb = isTop ? [170 + g, 180 + g, 190 + g] : [72 + g, 64 + g, 56 + g];
    clean.set([rgb[0]!, rgb[1]!, rgb[2]!, 255], (y * width + x) * 4);
  }
  // A sharp straight horizon alone must never be mistaken for a fold.
  expect(findFolds({ width, height, data: clean })).toEqual([]);

  // Apply a vertical fold at x = 300 with a 1px jump, pale gray bands on both sides, and a frayed white core.
  const damaged = new Uint8Array(clean);
  const bandPts: number[] = [];
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const side = x - 300;
    const far = Math.abs(side);
    const at = (y * width + x) * 4;
    if (side > 0) {
      const sy = Math.max(0, Math.min(height - 1, y - 1));
      const src = (sy * width + x) * 4;
      damaged[at] = clean[src]!; damaged[at + 1] = clean[src + 1]!; damaged[at + 2] = clean[src + 2]!;
    }
    if (far <= 10) {
      const veil = 0.42 * Math.exp(-((far / 5.5) ** 2));
      for (let c = 0; c < 3; c += 1) damaged[at + c] = Math.round(damaged[at + c]! * (1 - veil) + 212 * veil);
      if (far >= 3 && far <= 7 && (y < 200 || y > 250)) bandPts.push(at);
    }
    const coreHalf = 0.9 + 0.45 * Math.sin(y / 5);
    const coreShare = Math.max(0, Math.min(1, coreHalf + 0.4 - far)) * 0.96;
    if (coreShare > 0) {
      for (let c = 0; c < 3; c += 1) damaged[at + c] = Math.round(damaged[at + c]! + (236 - damaged[at + c]!) * coreShare);
    }
  }
  const folds = findFolds({ width, height, data: damaged });
  expect(folds).toHaveLength(1);
  const { image: mended } = mendFold({ width, height, data: damaged }, folds[0]!, width);
  const errOf = (buf: ArrayLike<number>): number => bandPts.reduce((sum, at) => sum + Math.abs(buf[at]! - clean[at]!), 0) / bandPts.length;
  expect(errOf(mended.data)).toBeLessThan(errOf(damaged) * 0.4);
  // Crossing edge at y = 225 stays sharp right through the middle of the core (x = 300).
  const aboveCore = mended.data[(217 * width + 300) * 4]!;
  const belowCore = mended.data[(233 * width + 300) * 4]!;
  expect(aboveCore - belowCore).toBeGreaterThan(70);
});

it('leaves no white streak of a fold on bright sky, and no tint in the dark gaps of a weave', () => {
  const width = 600, height = 450, clean = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const grain = ((x * 7919 + y * 104729) % 7) - 3, weave = (x + (y >> 1)) & 1 ? 150 : 24;
    clean.set(y < 220 ? [236 + grain, 235 + grain, 232 + grain, 255] : [weave * 1.1 + grain, weave * 0.85 + grain, weave * 0.6 + grain, 255], (y * width + x) * 4);
  }
  // Only light on one side and shade on the other: the light is cut off at white on the sky.
  const damaged = new Uint8Array(clean);
  for (let y = 0; y < height; y += 1) for (let x = 280; x <= 320; x += 1) {
    const side = x - 300, far = Math.abs(side), light = side < 0 ? 1 + 0.16 * Math.exp(-((far / 7) ** 2)) : 1 - 0.38 * Math.exp(-((far / 8) ** 2)), core = Math.max(0, Math.min(1, 1.6 - far));
    for (let c = 0; c < 3; c += 1) { const at = (y * width + x) * 4 + c; damaged[at] = Math.min(255, Math.round(clean[at]! * light * (1 - core) + [238, 233, 222][c]! * core)); }
  }
  const fold = { points: [{ x: 300.5, y: 0 }, { x: 300.5, y: 449 }], halfWidth: 1.5, isFold: true, bandLeft: 14, bandRight: 14, bandKind: 'shade' } as unknown as Parameters<typeof mendFold>[1];
  const { data } = mendFold({ width, height, data: damaged }, fold, 1000).image;
  const meanOf = (of: ArrayLike<number>, c: number, y0: number, y1: number, isIn: (at: number) => boolean): number => {
    let sum = 0, n = 0;
    for (let y = y0; y < y1; y += 1) for (let x = 292; x < 297; x += 1) { const at = (y * width + x) * 4; if (isIn(at)) { sum += of[at + c]!; n += 1; } }
    return sum / n;
  };
  expect(meanOf(data, 0, 20, 200, () => true) - meanOf(clean, 0, 20, 200, () => true)).toBeLessThan(4);
  const isGap = (at: number): boolean => clean[at]! < 40;
  for (const c of [0, 1, 2]) expect(Math.abs(meanOf(data, c, 240, 430, isGap) - meanOf(clean, c, 240, 430, isGap))).toBeLessThan(5);
});

it('carries a pattern on over the crack of a fold instead of smearing it', () => {
  const size = 480, clean = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) {
    const value = (Math.floor(x / 5) + Math.floor(y / 5)) & 1 ? 190 : 90;
    clean.set([value, value - 10, value - 30, 255], (y * size + x) * 4);
  }
  const damaged = new Uint8Array(clean);
  for (let y = 0; y < size; y += 1) for (let x = 236; x <= 244; x += 1) damaged.set([238, 233, 222], (y * size + x) * 4);
  const fold = { points: [{ x: 240.5, y: 0 }, { x: 240.5, y: 479 }], halfWidth: 4.5, isFold: true, bandLeft: 14, bandRight: 14, bandKind: 'shade' } as unknown as Parameters<typeof mendFold>[1];
  const { data } = mendFold({ width: size, height: size, data: damaged }, fold, 1000).image;
  const spreadOf = (of: ArrayLike<number>): number => {
    let n = 0, sum = 0, squares = 0;
    for (let y = 40; y < 440; y += 1) for (let x = 238; x < 243; x += 1) { const value = of[(y * size + x) * 4]!; n += 1; sum += value; squares += value * value; }
    return Math.sqrt(squares / n - (sum / n) ** 2);
  };
  expect(spreadOf(data)).toBeGreaterThan(spreadOf(clean) * 0.65);
});

it('takes a scratch that goes over a fold for a scratch, and a piece of the fold for the fold', () => {
  const line = { halfWidth: 2, certainty: 0.3, among: 0.8, weighed: 0.9 };
  const fold = { ...line, isFold: true, bandLeft: 12, bandRight: 17, bandKind: 'shade', points: [{ x: 0, y: 300 }, { x: 450, y: 316 }, { x: 900, y: 320 }] } as unknown as FoundFold;
  const over = { ...line, points: [{ x: 200, y: 270 }, { x: 260, y: 290 }, { x: 320, y: 312 }, { x: 380, y: 330 }, { x: 440, y: 350 }] } as unknown as FoundFold;
  const piece = { ...line, points: [{ x: 100, y: 305 }, { x: 450, y: 317 }, { x: 901, y: 321 }] } as unknown as FoundFold;
  expect(mergeWithFolds([fold], [over, piece])).toEqual([fold, over]);
});
