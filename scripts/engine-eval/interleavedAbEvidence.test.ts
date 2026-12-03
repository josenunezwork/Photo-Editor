import { expect, test } from 'vitest';
import { alpha8ToRgba, cropRgba, type RgbaImage } from './imageIo';
import { registerOverlayCrop } from './interleavedAbEvidence';

function texture(width: number, height: number, period = width): RgbaImage {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const id = y * period + x % period;
      data.set([id & 255, id >> 8, (id * 31) & 255, 255], (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

function eraseColumns(image: RgbaImage, start: number, end: number) {
  for (let y = 0; y < image.height; y++) {
    image.data.fill(255, (y * image.width + start) * 4, (y * image.width + end) * 4);
  }
  return image;
}

test.each(['alpha', 'grayscale'] as const)('registers a subsequent layer with an edited margin and a %s mask', encoding => {
  const source = texture(160, 120);
  const box = { x: 40, y: 24, width: 64, height: 48 };
  const crop = eraseColumns(cropRgba(source, box), 0, 12);
  const alpha = new Uint8Array(box.width * box.height);
  for (let y = 14; y < 34; y++) alpha.fill(255, y * box.width + 20, y * box.width + 44);
  const mask = alpha8ToRgba(box.width, box.height, alpha);
  if (encoding === 'alpha') {
    alpha.forEach((value, i) => mask.data.set([0, 0, 0, value], 4 * i));
  }
  expect(registerOverlayCrop(source, crop, mask)).toEqual(box);
});

test('finds the textured origin amid large white margins', () => {
  const source = texture(480, 280);
  eraseColumns(source, 0, 190);
  eraseColumns(source, 280, source.width);
  const box = { x: 140, y: 24, width: 180, height: 80 };
  const crop = eraseColumns(cropRgba(source, box), 50, 72);
  expect(registerOverlayCrop(source, crop)).toEqual(box);
});

test('keeps the exact unique box and rejects both exact and approximate periodic door ties', () => {
  const unique = texture(96, 80);
  const uniqueBox = { x: 17, y: 19, width: 32, height: 24 };
  expect(registerOverlayCrop(unique, cropRgba(unique, uniqueBox))).toEqual(uniqueBox);

  const doors = texture(256, 96, 64);
  const crop = cropRgba(doors, { x: 68, y: 14, width: 48, height: 64 });
  expect(registerOverlayCrop(doors, crop)).toBeNull();
  expect(registerOverlayCrop(doors, eraseColumns(crop, 0, 12))).toBeNull();
});

test('rejects an anchor when too little of the full crop or mask core matches', () => {
  const source = texture(160, 120);
  const box = { x: 40, y: 24, width: 64, height: 48 };
  const crop = cropRgba(source, box);
  const alpha = new Uint8Array(box.width * box.height);
  for (let y = 0; y < box.height; y++) alpha.fill(255, y * box.width + 22, y * box.width + 42);
  const mask = alpha8ToRgba(box.width, box.height, alpha);
  eraseColumns(crop, 22, 42);
  expect(registerOverlayCrop(source, crop)).toEqual(box);
  expect(registerOverlayCrop(source, crop, mask)).toBeNull();
  alpha.fill(0);
  for (let y = 0; y < box.height; y++) alpha.fill(255, y * box.width, y * box.width + 16);
  const preservedCore = alpha8ToRgba(box.width, box.height, alpha);
  expect(registerOverlayCrop(source, eraseColumns(crop, 22, 64), preservedCore)).toBeNull();
});
