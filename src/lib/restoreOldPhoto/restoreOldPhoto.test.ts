import { expect, it } from 'vitest';

import { applyHomography, homographyFromUnitSquare } from '@/lib/homography';

import { findFading } from './findFading';
import { findStains } from './findStains';
import { liftStainsInPlace } from './measureStain';
import { mendLines } from './mendLines';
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

it('mends a deep scratch with its dark rim, so that no scar stays beside it', () => {
  const width = 300, height = 240, data = new Uint8Array(width * height * 4), clean = (x: number, y: number) => 130 + ((x * 7919 + y * 104729) % 7) - 3;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const far = Math.abs(x - 150), wide = 3 + 0.7 * Math.sin(y / 9), value = far < wide ? 236 : clean(x, y) - (far < wide * 1.8 ? 34 : 0);
    data.set([value, value, value, 255], (y * width + x) * 4);
  }
  const image = { width, height, data };
  mendLines(image, [{ points: [{ x: 150, y: 20 }, { x: 150, y: 120 }, { x: 150, y: 220 }], halfWidth: 2, certainty: 1 }], null);
  let worst = 0;
  for (let x = 135; x < 166; x += 1) { let sum = 0; for (let y = 60; y < 180; y += 1) sum += image.data[(y * width + x) * 4]!; worst = Math.max(worst, Math.abs(sum / 120 - 130)); }
  expect(worst).toBeLessThan(4);
});

it('lays the repairs on a print where it lies, also when it is not laid straight', () => {
  const corners = [{ x: 60, y: 40 }, { x: 250, y: 20 }, { x: 280, y: 210 }, { x: 30, y: 200 }] as const;
  const empty = { width: 1, height: 1, data: new Uint8Array(4) };
  const old: OldPhoto = {
    photo: { width: WIDTH, height: HEIGHT }, page: { width: 200, height: 160 }, corners: [...corners], straight: null, faults: [{ id: 'dust', isSure: true }], dust: [], lines: [], stains: [],
    contrast: null, faded: null, yellowing: null, soft: null, small: { photo: empty, angle: null, dust: null, lines: null },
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
