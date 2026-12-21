import { expect, it, vi } from 'vitest';
import { createSelectionFromMask, growSelection, shrinkSelection, type Selection } from '@/model/Selection';
import { getSelectionBlockSummary } from '@/model/selectionBlockSummary';

// Pass-through spies so the Smooth pass count is observable; every call still runs the real morphology.
vi.mock('@/model/Selection', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/model/Selection')>();
  return { ...actual, growSelection: vi.fn(actual.growSelection), shrinkSelection: vi.fn(actual.shrinkSelection) };
});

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

it('matches exact closing-then-opening scalar morphology for multi-tile smooth refinement', () => {
  const width = 160;
  const height = 90;
  const data = new Float32Array(width * height);
  for (let y = 12; y < 78; y += 1) {
    for (let x = 14; x < 146; x += 1) {
      const d = Math.hypot((x - 80) / 56, (y - 45) / 28);
      if (d <= 0.78) data[y * width + x] = 1;
      else if (d < 1) data[y * width + x] = (1 - d) / 0.22;
    }
  }
  // Add a small interior gap and a small exterior protrusion for closing/opening to resolve.
  for (let y = 43; y <= 46; y += 1) data.fill(0, y * width + 78, y * width + 82);
  data[10 * width + 80] = 0.9;

  const source = createSelectionFromMask(width, height, data);
  for (const radius of [3, 9]) {
    const smooth = refinementMask(source, 'smooth', radius);
    const chained = growSelection(
      shrinkSelection(shrinkSelection(growSelection(source, radius), radius, true), radius, true),
      radius,
    );
    expect(smooth.data).toEqual(chained.data);
    expect(smooth.bounds).toEqual(chained.bounds);
    expect(getSelectionBlockSummary(smooth)).not.toBeNull();
  }
});

function fourPassSmooth(source: Selection, radius: number): Selection {
  return growSelection(shrinkSelection(shrinkSelection(growSelection(source, radius), radius, true), radius, true), radius);
}

it('runs Smooth as grow, one doubled shrink, grow: three full-size passes instead of four', () => {
  const data = new Float32Array(40 * 30);
  for (let y = 5; y < 25; y += 1) data.fill(1, y * 40 + 6, y * 40 + 34);
  const source = createSelectionFromMask(40, 30, data);
  vi.mocked(growSelection).mockClear();
  vi.mocked(shrinkSelection).mockClear();
  refinementMask(source, 'smooth', 3);
  expect(vi.mocked(growSelection).mock.calls.length + vi.mocked(shrinkSelection).mock.calls.length).toBe(3);
  expect(vi.mocked(shrinkSelection).mock.calls.map(call => [call[1], call[2]])).toEqual([[6, true]]);
});

it('keeps Smooth bit for bit equal to the four-pass chain on border, antialiased and random masks', () => {
  let seed = 12345;
  const random = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
  const width = 97;
  const height = 61;
  const shapes: Float32Array[] = [];
  // Touches the left and top canvas edges (edge lock), with an antialiased rim.
  const border = new Float32Array(width * height);
  for (let y = 0; y < 40; y += 1) for (let x = 0; x < 55; x += 1) border[y * width + x] = x === 54 || y === 39 ? 0.5 : 1;
  shapes.push(border);
  // Touches all four sides with holes and stray pixels.
  const full = new Float32Array(width * height).fill(1);
  for (let i = 0; i < 300; i += 1) full[Math.floor(random() * full.length)] = 0;
  shapes.push(full);
  // Random fractional coverage blobs inside the canvas.
  const blobs = new Float32Array(width * height);
  for (let y = 8; y < 52; y += 1) for (let x = 9; x < 88; x += 1) blobs[y * width + x] = random() < 0.7 ? random() : 0;
  shapes.push(blobs);
  for (const shape of shapes) {
    const source = createSelectionFromMask(width, height, shape, 1.5);
    for (const radius of [0, 1, 2.6, 3, 9, 20, 40, 150, -2]) {
      const smooth = refinementMask(source, 'smooth', radius);
      const chained = fourPassSmooth(source, radius);
      expect(smooth.data).toEqual(chained.data);
      expect(smooth.bounds).toEqual(chained.bounds);
      expect([smooth.width, smooth.height, smooth.feather]).toEqual([chained.width, chained.height, chained.feather]);
    }
  }
});
