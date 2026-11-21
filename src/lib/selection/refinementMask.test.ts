import { expect, it } from 'vitest';
import { createSelectionFromMask } from '@/model/Selection';
import { getSelectionBlockSummary } from '@/model/selectionBlockSummary';
import { edgeRefinementMask, refinementMask, screenRefinementSource } from './refinementMask';

it('keeps coverage bit for bit outside a marked edge area and fades at its boundary', () => {
  const source = createSelectionFromMask(12, 10, new Float32Array(120).fill(0.13));
  const result = edgeRefinementMask(source, new Uint8Array(120).fill(255), { x: 3, y: 2, w: 6, h: 6 });
  expect(result.data[0]).toBe(source.data[0]);
  expect(result.data[2 * 12 + 3]).toBeGreaterThan(source.data[0]);
  expect(result.data[2 * 12 + 3]).toBeLessThan(1);
  expect(result.data[4 * 12 + 5]).toBe(1);
  expect(result.data[7 * 12 + 9]).toBe(source.data[0]);
});

it('bounds the display grid, preserves aspect ratio and samples original coverage without changing the source', () => {
  const data = Float32Array.from({ length: 80 }, (_, i) => i / 80);
  const source = createSelectionFromMask(10, 8, data, 6);
  const screen = screenRefinementSource(source, 5);
  expect([screen.width, screen.height, screen.feather]).toEqual([5, 4, 3]);
  expect(screen.data[0]).toBe(source.data[11]);
  expect(screen.data.at(-1)).toBe(source.data[79]);
  expect(source.data).toEqual(data);
  expect(screenRefinementSource(source, 20)).toBe(source);
});

it('attaches a SelectionBlockSummary to refined masks for immediate Apply boundary extraction', () => {
  const mask = new Float32Array(32 * 32);
  for (let y = 8; y < 24; y += 1) {
    mask.fill(1, y * 32 + 8, y * 32 + 24);
  }
  const source = createSelectionFromMask(32, 32, mask);
  for (const kind of ['feather', 'grow', 'shrink', 'border', 'smooth'] as const) {
    const refined = refinementMask(source, kind, 3);
    expect(getSelectionBlockSummary(refined)).not.toBeNull();
  }
});
