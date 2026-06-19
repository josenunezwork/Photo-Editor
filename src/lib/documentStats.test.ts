import { describe, expect, it } from 'vitest';
import { estimateDocumentMemoryBytes, formatBytes } from './documentStats';
import { createDocument, type Document } from '@/model/Document';
import { createGroupLayer, createRasterLayer, type Layer } from '@/model/Layer';
import type { Selection } from '@/model/Selection';
import type { HistoryState } from '@/state/history';

const RGBA16F_BYTES_PER_PIXEL = 8;
const MASK_BYTES_PER_PIXEL = 1;

function makeDoc(layers: Layer[]): Document {
  return createDocument({ name: 'Test', width: 100, height: 100, layers });
}

/** A Selection is normally backed by a Float32Array, but the estimator only reads width/height. */
function fakeSelection(width: number, height: number): Selection {
  return {
    id: 'sel-test',
    width,
    height,
    data: new Float32Array(Math.max(0, width * height)),
    bounds: null,
    feather: 0,
  };
}

function fakeHistory(estimatedMemoryBytes: number): HistoryState {
  return {
    undoStack: [],
    redoStack: [],
    maxDepth: 120,
    maxMemoryBytes: 512 * 1024 * 1024,
    estimatedMemoryBytes,
  };
}

describe('estimateDocumentMemoryBytes', () => {
  it('returns 0 for a null document', () => {
    expect(estimateDocumentMemoryBytes(null)).toBe(0);
  });

  it('returns 0 for a null document even when history has memory', () => {
    // History is only added on top of an existing document; a null doc short-circuits to 0.
    expect(estimateDocumentMemoryBytes(null, fakeHistory(1_000_000))).toBe(0);
  });

  it('returns 0 for a document with no layers and no selection', () => {
    expect(estimateDocumentMemoryBytes(makeDoc([]))).toBe(0);
  });

  it('counts a single raster layer as w * h * 8 (RGBA16F)', () => {
    const layer = createRasterLayer({ name: 'L', width: 10, height: 20 });
    expect(estimateDocumentMemoryBytes(makeDoc([layer]))).toBe(10 * 20 * RGBA16F_BYTES_PER_PIXEL);
  });

  it('sums multiple raster layers of differing sizes', () => {
    const a = createRasterLayer({ name: 'A', width: 4, height: 4 });
    const b = createRasterLayer({ name: 'B', width: 8, height: 2 });
    const expected = (4 * 4 + 8 * 2) * RGBA16F_BYTES_PER_PIXEL;
    expect(estimateDocumentMemoryBytes(makeDoc([a, b]))).toBe(expected);
  });

  it('does NOT count group layer pixels (only raster type contributes pixel bytes)', () => {
    const group = createGroupLayer({ name: 'G', width: 50, height: 50 });
    expect(estimateDocumentMemoryBytes(makeDoc([group]))).toBe(0);
  });

  it('counts a group mask but not group pixels', () => {
    const group = createGroupLayer({ name: 'G', width: 10, height: 10, hasMask: true });
    expect(estimateDocumentMemoryBytes(makeDoc([group]))).toBe(10 * 10 * MASK_BYTES_PER_PIXEL);
  });

  it('adds a 1-byte-per-pixel mask on top of raster pixel bytes', () => {
    const layer = createRasterLayer({ name: 'L', width: 10, height: 10, hasMask: true });
    const expected = 10 * 10 * RGBA16F_BYTES_PER_PIXEL + 10 * 10 * MASK_BYTES_PER_PIXEL;
    expect(estimateDocumentMemoryBytes(makeDoc([layer]))).toBe(expected);
  });

  it('counts the mask regardless of whether the mask is enabled', () => {
    // The estimator keys off hasMask, not maskEnabled — disabled masks still occupy memory.
    const layer = createRasterLayer({ name: 'L', width: 6, height: 6, hasMask: true, maskEnabled: false });
    const expected = 6 * 6 * RGBA16F_BYTES_PER_PIXEL + 6 * 6 * MASK_BYTES_PER_PIXEL;
    expect(estimateDocumentMemoryBytes(makeDoc([layer]))).toBe(expected);
  });

  it('adds selection mask bytes (width * height * 1)', () => {
    const layer = createRasterLayer({ name: 'L', width: 10, height: 10 });
    const doc = { ...makeDoc([layer]), selection: fakeSelection(5, 4) };
    const expected = 10 * 10 * RGBA16F_BYTES_PER_PIXEL + 5 * 4 * MASK_BYTES_PER_PIXEL;
    expect(estimateDocumentMemoryBytes(doc)).toBe(expected);
  });

  it('counts only the selection when there are no layers', () => {
    const doc = { ...makeDoc([]), selection: fakeSelection(7, 7) };
    expect(estimateDocumentMemoryBytes(doc)).toBe(7 * 7 * MASK_BYTES_PER_PIXEL);
  });

  it('adds history.estimatedMemoryBytes on top of document bytes', () => {
    const layer = createRasterLayer({ name: 'L', width: 10, height: 10 });
    const docBytes = 10 * 10 * RGBA16F_BYTES_PER_PIXEL;
    expect(estimateDocumentMemoryBytes(makeDoc([layer]), fakeHistory(1234))).toBe(docBytes + 1234);
  });

  it('treats an omitted history as zero extra bytes', () => {
    const layer = createRasterLayer({ name: 'L', width: 3, height: 3 });
    const withHistory = estimateDocumentMemoryBytes(makeDoc([layer]), fakeHistory(0));
    const withoutHistory = estimateDocumentMemoryBytes(makeDoc([layer]));
    expect(withoutHistory).toBe(withHistory);
  });

  it('combines layers, masks, selection, and history into one total', () => {
    const raster = createRasterLayer({ name: 'R', width: 10, height: 10, hasMask: true });
    const group = createGroupLayer({ name: 'G', width: 20, height: 20 }); // contributes nothing
    const doc = { ...makeDoc([raster, group]), selection: fakeSelection(2, 2) };
    const expected =
      10 * 10 * RGBA16F_BYTES_PER_PIXEL + // raster pixels
      10 * 10 * MASK_BYTES_PER_PIXEL + // raster mask
      2 * 2 * MASK_BYTES_PER_PIXEL + // selection
      999; // history
    expect(estimateDocumentMemoryBytes(doc, fakeHistory(999))).toBe(expected);
  });

  it('handles a zero-area raster layer as 0 bytes (no NaN)', () => {
    const layer = createRasterLayer({ name: 'L', width: 0, height: 0 });
    const result = estimateDocumentMemoryBytes(makeDoc([layer]));
    expect(result).toBe(0);
    expect(Number.isNaN(result)).toBe(false);
  });

  it('never returns NaN for a normal document', () => {
    const layer = createRasterLayer({ name: 'L', width: 12, height: 8, hasMask: true });
    const doc = { ...makeDoc([layer]), selection: fakeSelection(3, 3) };
    const result = estimateDocumentMemoryBytes(doc, fakeHistory(50));
    expect(Number.isNaN(result)).toBe(false);
    expect(result).toBeGreaterThan(0);
  });

  it('is always non-negative for valid (non-negative) sizes', () => {
    const layer = createRasterLayer({ name: 'L', width: 1, height: 1 });
    expect(estimateDocumentMemoryBytes(makeDoc([layer]))).toBeGreaterThanOrEqual(0);
  });
});

describe('formatBytes', () => {
  it('returns "0 B" for exactly zero', () => {
    expect(formatBytes(0)).toBe('0 B');
  });

  it('returns "0 B" for negative input (treated as <= 0)', () => {
    expect(formatBytes(-1)).toBe('0 B');
    expect(formatBytes(-1_000_000)).toBe('0 B');
  });

  it('formats small byte counts with the B unit and no decimals', () => {
    expect(formatBytes(1)).toBe('1 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1023)).toBe('1023 B');
  });

  it('rolls 1024 bytes over to "1.0 KB"', () => {
    // 1024 / 1024 = 1, which is < 10, so one decimal place is shown.
    expect(formatBytes(1024)).toBe('1.0 KB');
  });

  it('shows one decimal place for values below 10 in a non-byte unit', () => {
    expect(formatBytes(1536)).toBe('1.5 KB'); // 1.5 KB
    expect(formatBytes(Math.round(9.4 * 1024))).toBe('9.4 KB');
  });

  it('rounds to a whole number once the value reaches 10 in its unit', () => {
    expect(formatBytes(10 * 1024)).toBe('10 KB');
    expect(formatBytes(Math.round(10.6 * 1024))).toBe('11 KB');
  });

  it('selects MB for values in the megabyte range', () => {
    expect(formatBytes(1024 * 1024)).toBe('1.0 MB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
    expect(formatBytes(25 * 1024 * 1024)).toBe('25 MB');
  });

  it('selects GB for values in the gigabyte range', () => {
    expect(formatBytes(1024 * 1024 * 1024)).toBe('1.0 GB');
    expect(formatBytes(3 * 1024 * 1024 * 1024)).toBe('3.0 GB');
  });

  it('caps at GB and does not roll over to a larger unit', () => {
    // GB is the largest unit; huge values stay in GB and round to whole numbers.
    expect(formatBytes(2048 * 1024 * 1024 * 1024)).toBe('2048 GB');
  });

  it('stays just below the rollover threshold (1023 B is still B)', () => {
    expect(formatBytes(1000)).toBe('1000 B');
  });

  it('never produces NaN or the literal string "NaN"', () => {
    for (const v of [0, 1, 1023, 1024, 1_048_576, 1_073_741_824, 12_345_678]) {
      expect(formatBytes(v)).not.toContain('NaN');
    }
  });

  it('rounds NaN-like / fractional byte inputs without crashing', () => {
    // Fractional bytes below 1024 round to an integer in the B unit.
    expect(formatBytes(512.7)).toBe('513 B');
  });
});
