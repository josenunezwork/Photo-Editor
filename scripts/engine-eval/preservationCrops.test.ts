import { expect, it } from 'vitest';
import type { RgbaImage } from './imageIo';
import { selectPreservationCrops } from './preservationCrops';
import manifest from './tasks.json';
import { parseEvalTaskFile } from './tasks';

const task = {
  ...parseEvalTaskFile(manifest).tasks[0]!,
  preservationCrops: [
    { label: 'Pane edge', x: 1, y: 1, width: 2, height: 1 },
    { label: 'Keypad', x: 3, y: 2, width: 1, height: 1 },
  ],
};

function pixelGrid(width: number, height: number, start: number): RgbaImage {
  return {
    width,
    height,
    data: Uint8Array.from({ length: width * height * 4 }, (_, index) => start + index),
  };
}

it('keeps the labelled regions in manifest order and copies exact pixels on both native grids', () => {
  const source = pixelGrid(4, 3, 0);
  const result = pixelGrid(7, 4, 100);
  const crops = selectPreservationCrops(task, source, result);
  expect(crops.map(crop => crop.location)).toEqual([
    { label: 'Pane edge', source: { x: 1, y: 1, width: 2, height: 1 }, result: { x: 1, y: 1, width: 5, height: 2 } },
    { label: 'Keypad', source: { x: 3, y: 2, width: 1, height: 1 }, result: { x: 5, y: 2, width: 2, height: 2 } },
  ]);
  expect(crops[0]!.source).toEqual({ width: 2, height: 1, data: source.data.slice(20, 28) });
  expect(crops[0]!.result).toEqual({
    width: 5,
    height: 2,
    data: Uint8Array.of(...result.data.subarray(32, 52), ...result.data.subarray(60, 80)),
  });
  expect(crops[1]!.result).toEqual({
    width: 2,
    height: 2,
    data: Uint8Array.of(...result.data.subarray(76, 84), ...result.data.subarray(104, 112)),
  });
});

it('rejects a crop past the source boundary instead of snapping it to a different feature', () => {
  const source = pixelGrid(3, 3, 0);
  expect(() => selectPreservationCrops(task, source, source)).toThrow(/"Keypad" is outside/);
});

it('parses dedicated regions for all committed tasks and allows older manifests to omit them', () => {
  const parsed = parseEvalTaskFile(manifest);
  expect(parsed.tasks).toHaveLength(13);
  for (const entry of parsed.tasks) {
    expect(entry.preservationCrops?.length).toBeGreaterThan(0);
  }
  expect(parsed.tasks[12]!.preservationCrops).toEqual(parsed.tasks[0]!.preservationCrops);

  const legacy = parseEvalTaskFile({ ...manifest, tasks: [{ ...task, preservationCrops: undefined }] }).tasks[0]!;
  const source = pixelGrid(4, 3, 0);
  expect(selectPreservationCrops(legacy, source, source)).toEqual([]);
});

it('rejects malformed, ambiguous and excessive crop selections', () => {
  const parse = (preservationCrops: unknown) => parseEvalTaskFile({ ...manifest, tasks: [{ ...task, preservationCrops }] });
  const crop = task.preservationCrops[0]!;
  expect(() => parse(null)).toThrow(/preservationCrops must be an array/);
  expect(() => parse([{ ...crop, label: '' }])).toThrow(/label must be a non-empty string/);
  expect(() => parse([{ ...crop, y: -1 }])).toThrow(/non-negative integer/);
  expect(() => parse([crop, { ...crop, label: ' Pane edge ' }])).toThrow(/duplicate label/);
  expect(() => parse(Array.from({ length: 6 }, (_, index) => ({ ...crop, label: `Crop ${index}` })))).toThrow(/at most 5/);
});
