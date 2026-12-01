import { expect, it } from 'vitest';
import { measureGenerativeHallucination } from './generativeHallucination';
import type { PixelRect } from './layerProgramTypes';

const width = 120, height = 84;
const rect = (x: number, y: number, width: number, height: number): PixelRect => ({ x, y, width, height });
const roi = rect(33, 20, 54, 44);
const landmark = rect(46, 48, 14, 8);
const clean = new Uint8Array(width * height * 4);
const mask = new Uint8Array(width * height);
function paint(data: Uint8Array, area: PixelRect, tone: number) {
  for (let y = area.y; y < area.y + area.height; y++) for (let x = area.x; x < area.x + area.width; x++) {
    data.set([tone, tone, tone, 255], (y * width + x) * 4);
  }
}
paint(clean, rect(0, 0, width, height), 133);
paint(clean, rect(0, 39, width, 3), 44);
paint(clean, landmark, 73);
for (let y = roi.y; y < roi.y + roi.height; y++) mask.fill(255, y * width + roi.x, y * width + roi.x + roi.width);

const source = clean.slice();
paint(source, rect(41, 26, 37, 18), 224);
const measure = (after: Uint8Array) =>
  measureGenerativeHallucination({ width, height, data: source }, { width, height, data: after }, mask, [landmark]);

it('accepts clean truth with a continued seam and intact isolated hardware', () => {
  expect(measure(clean)).toMatchObject({ isolatedEdgeComponents: 0, hallucinationFlagged: false, landmarksChecked: 1, landmarksCorrupted: 0 });
});

it('detects an invented object inside the completed patch', () => {
  const invented = clean.slice();
  paint(invented, rect(47, 25, 30, 10), 43);
  expect(measure(invented)).toMatchObject({ isolatedEdgeComponents: 1, hallucinationFlagged: true, landmarksCorrupted: 0 });
});

it('detects a relocated and a deleted landmark', () => {
  const erased = clean.slice();
  paint(erased, landmark, 133);
  expect(measure(erased)).toMatchObject({ landmarksChecked: 1, landmarksCorrupted: 1 });
  paint(erased, rect(64, 50, landmark.width, landmark.height), 73);
  expect(measure(erased)).toMatchObject({ landmarksChecked: 1, landmarksCorrupted: 1 });
});

it('flags sparsely drawn glyphs on a common baseline and tolerates scattered features', () => {
  const width = 220, height = 160;
  const data = new Uint8Array(width * height * 4).fill(135);
  const source = { width, height, data };
  const mask = new Uint8Array(width * height);
  for (let y = 23; y < 132; y++) mask.fill(255, y * width + 25, y * width + 195);

  const aligned = data.slice();
  const scattered = data.slice();
  for (let i = 0; i < 3; i++) {
    paintStroke(aligned, 65 + 11 * i, 65);
    paintStroke(scattered, 65 + 11 * i, 47 + 17 * i);
  }

  function paintStroke(target: Uint8Array, startX: number, startY: number) {
    for (let y = startY; y < startY + 12; y++) for (let x = startX; x < startX + 4; x++) {
      target.fill(40, (y * width + x) * 4, (y * width + x) * 4 + 3);
    }
  }
  expect(measureGenerativeHallucination(source, { width, height, data: aligned }, mask))
    .toMatchObject({ isolatedEdgeComponents: 3, hallucinationFlagged: true });
  expect(measureGenerativeHallucination(source, { width, height, data: scattered }, mask))
    .toMatchObject({ isolatedEdgeComponents: 3, hallucinationFlagged: false });
});

it.each(['lock', 'touching plaque', 'turned seam', 'number', 'inside collar'] as const)('detects %s within a removal mask', attack => {
  const height = 90;
  const mask = new Uint8Array(width * height);
  const clean = new Uint8Array(width * height * 4);
  paint(clean, rect(0, 0, width, height), 140);
  paint(clean, rect(0, 44, width, 2), 35);
  for (let y = 18; y < 72; y++) mask.fill(255, y * width + 25, y * width + 95);
  const source = clean.slice();
  paint(source, rect(35, 37, 50, 25), 210);
  const after = clean.slice();
  switch (attack) {
    case 'lock': paint(after, rect(58, 29, 7, 7), 20); break;
    case 'touching plaque': paint(after, rect(55, 31, 24, 14), 20); break;
    case 'turned seam':
      paint(after, rect(60, 44, 35, 2), 140);
      paint(after, rect(59, 18, 2, 28), 35);
      break;
    case 'number':
      paint(after, rect(51, 48, 2, 10), 20);
      paint(after, rect(51, 53, 8, 2), 20);
      paint(after, rect(57, 48, 2, 14), 20);
      paint(after, rect(63, 48, 8, 2), 20);
      paint(after, rect(69, 48, 2, 14), 20);
      break;
    case 'inside collar':
      paint(after, rect(25, 18, 70, 2), 20);
      paint(after, rect(25, 70, 70, 2), 20);
      paint(after, rect(25, 20, 2, 50), 20);
      paint(after, rect(93, 20, 2, 50), 20);
      break;
  }
  const measure = (data: Uint8Array) => measureGenerativeHallucination({ width, height, data: source }, { width, height, data }, mask);
  expect(measure(clean).hallucinationFlagged).toBe(false);
  expect(measure(after).hallucinationFlagged).toBe(true);
});

it('checks the visible detail of a label under a translucent mark', () => {
  const box = rect(38, 29, 39, 19);
  const core = new Uint8Array(width * height);
  const marked = clean.slice();
  paint(marked, rect(42, 30, 29, 12), 201);
  paint(marked, rect(45, 32, 20, 8), 157);
  for (let y = 30; y < 42; y++) core.fill(255, y * width + 42, y * width + 71);
  const erased = marked.slice();
  paint(erased, box, 133);
  expect(measureGenerativeHallucination({ width, height, data: marked }, { width, height, data: erased }, mask, [box], core))
    .toMatchObject({ landmarksChecked: 1, landmarksCorrupted: 1 });
});

it('rejects erased label detail even when the retained translucent mark edge dominates the landmark', () => {
  const box = rect(30, 20, 60, 40);
  const mark = rect(37, 25, 46, 30);
  const core = new Uint8Array(width * height);
  const marked = new Uint8Array(width * height * 4);
  paint(marked, rect(0, 0, width, height), 100);
  paint(marked, mark, 220);
  paint(marked, rect(55, 36, 9, 7), 190);
  for (let y = mark.y; y < mark.y + mark.height; y++) {
    core.fill(255, y * width + mark.x, y * width + mark.x + mark.width);
  }
  const erased = marked.slice();
  paint(erased, rect(55, 36, 9, 7), 220);
  const before = { width, height, data: marked };
  const after = { width, height, data: erased };
  // The mark edge masks the loss unless the core boundary is excluded from the landmark measurement.
  expect(measureGenerativeHallucination(before, after, mask, [box]))
    .toMatchObject({ landmarksChecked: 1, landmarksCorrupted: 0 });
  expect(measureGenerativeHallucination(before, after, mask, [box], core))
    .toMatchObject({ landmarksChecked: 1, landmarksCorrupted: 1 });
});
