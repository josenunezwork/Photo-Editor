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
