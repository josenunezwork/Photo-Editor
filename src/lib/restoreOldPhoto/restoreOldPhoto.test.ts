import { expect, it } from 'vitest';

import { applyHomography, homographyFromUnitSquare } from '@/lib/homography';

import { findStains } from './findStains';
import { liftStainsInPlace } from './measureStain';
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
