import { expect, it } from 'vitest';
import { createSelectionFromMask } from '@/model/Selection';
import { getSelectionBlockSummary } from '@/model/selectionBlockSummary';
import { edgeRefinementMask, edgeRefinementSeed, limitEdgeRefinement, refinementMask, screenRefinementSource } from './refinementMask';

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

it('rounds coverage to a byte seed and maps a whole-photo byte matte back to exact Float32 coverage', () => {
  const coverage = Float32Array.from({ length: 256 }, (_, i) => i / 255);
  const source = createSelectionFromMask(16, 16, coverage);
  const seed = edgeRefinementSeed(source);
  expect(seed).toEqual(Uint8Array.from({ length: 256 }, (_, i) => i));
  const refined = edgeRefinementMask(source, seed);
  expect(refined.data).toEqual(coverage);
  expect(refined.bounds).toEqual({ x: 0, y: 0, w: 16, h: 16 });
  expect(refined.feather).toBe(0);
});

it('applies full edge refinement up to canvas borders while still fading interior area edges', () => {
  const source = createSelectionFromMask(20, 20, new Float32Array(400).fill(1));

  const fullCanvas = limitEdgeRefinement(source, () => 0, { x: 0, y: 0, w: 20, h: 20 });
  expect(fullCanvas.data[0]).toBe(0);
  expect(fullCanvas.data[10 * 20]).toBe(0);
  expect(fullCanvas.data[10]).toBe(0);
  expect(fullCanvas.data[10 * 20 + 19]).toBe(0);
  expect(fullCanvas.data[19 * 20 + 10]).toBe(0);
  expect(fullCanvas.data[19 * 20 + 19]).toBe(0);

  const interior = limitEdgeRefinement(source, () => 0, { x: 5, y: 5, w: 10, h: 10 });
  expect(interior.data[10 * 20 + 5]).toBeGreaterThan(0);
  expect(interior.data[10 * 20 + 5]).toBeLessThan(1);
  expect(interior.data[0]).toBe(1);

  const partialBorder = limitEdgeRefinement(source, () => 0, { x: 0, y: 5, w: 10, h: 15 });
  expect(partialBorder.data[12 * 20]).toBe(0);
  expect(partialBorder.data[19 * 20]).toBe(0);
  expect(partialBorder.data[19 * 20 + 4]).toBe(0);
  expect(partialBorder.data[5 * 20]).toBeGreaterThan(0);
  expect(partialBorder.data[5 * 20]).toBeLessThan(1);
  expect(partialBorder.data[19 * 20 + 9]).toBeGreaterThan(0);
  expect(partialBorder.data[19 * 20 + 9]).toBeLessThan(1);
  expect(partialBorder.data[4 * 20]).toBe(1);
  expect(partialBorder.data[19 * 20 + 10]).toBe(1);
});
