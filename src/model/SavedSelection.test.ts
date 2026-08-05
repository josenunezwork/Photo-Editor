import { describe, expect, it } from 'vitest';

import { createSelectionFromMask, type Selection } from './Selection';
import {
  createSavedSelection,
  decodeSavedSelectionCoverage,
  encodeSelectionCoverage,
  nextSavedSelectionName,
  normalizeSavedSelectionName,
  savedSelectionSummary,
  savedSelectionToSelection,
  validateSavedSelection,
  MAX_SAVED_SELECTION_NAME_LENGTH,
  type SavedSelection,
} from './SavedSelection';

function selectionWith(width: number, height: number, fill: (x: number, y: number) => number): Selection {
  const data = new Float32Array(width * height);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      data[y * width + x] = fill(x, y);
    }
  }

  return createSelectionFromMask(width, height, data);
}

/** A hard-edged 2x2 block at (4,4) inside a 16x16 document. */
function blockSelection(): Selection {
  return selectionWith(16, 16, (x, y) => (x >= 4 && x < 6 && y >= 4 && y < 6 ? 1 : 0));
}

describe('saved selection storage', () => {
  it('crops to bounds instead of retaining the whole document', () => {
    const encoded = encodeSelectionCoverage(blockSelection());

    expect(encoded).not.toBeNull();
    expect(encoded!.bounds).toEqual({ x: 4, y: 4, w: 2, h: 2 });
    // The mandate: never a full-document Float32 buffer. 16x16 float32 would be
    // 1024 bytes; the stored form is a handful.
    expect(encoded!.data.byteLength).toBeLessThan(16);
  });

  it('run-length encodes a hard-edged selection and keeps raw bytes for a noisy one', () => {
    const hard = encodeSelectionCoverage(selectionWith(64, 64, (_x, y) => (y < 32 ? 1 : 0)));
    expect(hard?.encoding).toBe('rle8');
    expect(hard!.data.byteLength).toBeLessThan(64 * 32);

    // Alternating coverage is RLE's worst case (every run is length 1), so the
    // encoder must fall back to raw rather than doubling the payload.
    const noisy = encodeSelectionCoverage(selectionWith(64, 64, (x) => (x % 2 === 0 ? 1 : 0.25)));
    expect(noisy?.encoding).toBe('raw8');
    expect(noisy!.data.byteLength).toBe(64 * 64);
  });

  it('round-trips coverage through both encodings within 8-bit quantization', () => {
    for (const source of [blockSelection(), selectionWith(9, 7, (x, y) => ((x + y) % 5) / 4)]) {
      const record = createSavedSelection({ id: 'saved-1', name: 'Round trip', selection: source });
      expect(record).not.toBeNull();

      const restored = savedSelectionToSelection(record!, source.width, source.height);
      expect(restored).not.toBeNull();
      expect(restored!.bounds).toEqual(source.bounds);

      for (let index = 0; index < source.data.length; index += 1) {
        expect(restored!.data[index]).toBeCloseTo(source.data[index] ?? 0, 2);
      }
    }
  });

  it('carries the feather radius across the round trip', () => {
    const source = createSelectionFromMask(
      8,
      8,
      selectionWith(8, 8, (x, y) => (x < 4 && y < 4 ? 1 : 0)).data,
      12,
    );
    const record = createSavedSelection({ id: 'saved-1', name: 'Feathered', selection: source })!;

    expect(record.feather).toBe(12);
    expect(savedSelectionToSelection(record, 8, 8)?.feather).toBe(12);
  });

  it('refuses to store an empty selection', () => {
    const empty = selectionWith(8, 8, () => 0);

    expect(empty.bounds).toBeNull();
    expect(encodeSelectionCoverage(empty)).toBeNull();
    expect(createSavedSelection({ id: 'saved-1', name: 'Empty', selection: empty })).toBeNull();
  });

  it('clips a stored selection into a document that has since been cropped', () => {
    const record = createSavedSelection({ id: 'saved-1', name: 'Block', selection: blockSelection() })!;

    // Still inside a 6x6 canvas by one pixel column/row.
    expect(savedSelectionToSelection(record, 5, 5)?.bounds).toEqual({ x: 4, y: 4, w: 1, h: 1 });
    // Entirely outside a 4x4 canvas.
    expect(savedSelectionToSelection(record, 4, 4)).toBeNull();
  });

  it('normalizes and auto-numbers names', () => {
    expect(normalizeSavedSelectionName('  Sky   line  ')).toBe('Sky line');
    expect(normalizeSavedSelectionName('   ')).toBe('Selection');
    expect(normalizeSavedSelectionName('x'.repeat(200))).toHaveLength(MAX_SAVED_SELECTION_NAME_LENGTH);
    expect(nextSavedSelectionName([])).toBe('Selection 1');
    expect(nextSavedSelectionName([{ name: 'Selection 1' }, { name: 'Sky' }])).toBe('Selection 2');
  });

  it('summarizes an entry for the picker', () => {
    const record = createSavedSelection({ id: 'saved-1', name: 'Block', selection: blockSelection() })!;
    expect(savedSelectionSummary(record)).toContain('2 × 2');
    expect(savedSelectionSummary(record)).toContain('RLE');
  });
});

describe('saved selection validation', () => {
  const base = (): SavedSelection => (
    createSavedSelection({ id: 'saved-1', name: 'Block', selection: blockSelection() })!
  );

  it('accepts a well-formed record', () => {
    const record = base();
    expect(validateSavedSelection({ ...record })).not.toBeNull();
  });

  it('rejects raw data whose length disagrees with its bounds', () => {
    const record = base();

    expect(validateSavedSelection({
      ...record,
      encoding: 'raw8',
      data: new Uint8Array(3),
    })).toBeNull();
  });

  it('rejects runs that do not decode to exactly the cropped area', () => {
    const record = base();

    // 2x2 = 4 coverage values; this decodes to 3.
    expect(validateSavedSelection({ ...record, encoding: 'rle8', data: new Uint8Array([255, 3]) })).toBeNull();
    // A zero-length run would loop forever in a naive decoder.
    expect(validateSavedSelection({ ...record, encoding: 'rle8', data: new Uint8Array([255, 0, 255, 4]) })).toBeNull();
    // An odd byte count is not a sequence of pairs at all.
    expect(validateSavedSelection({ ...record, encoding: 'rle8', data: new Uint8Array([255, 2, 0]) })).toBeNull();
  });

  it('rejects bounds that escape the recorded document', () => {
    const record = base();

    expect(validateSavedSelection({ ...record, bounds: { x: 15, y: 4, w: 2, h: 2 } })).toBeNull();
    expect(validateSavedSelection({ ...record, bounds: { x: -1, y: 4, w: 2, h: 2 } })).toBeNull();
    expect(validateSavedSelection({ ...record, bounds: { x: 4, y: 4, w: 0, h: 2 } })).toBeNull();
    expect(validateSavedSelection({ ...record, bounds: { x: 4.5, y: 4, w: 2, h: 2 } })).toBeNull();
    expect(validateSavedSelection({ ...record, bounds: null })).toBeNull();
  });

  it('rejects an unknown encoding or a non-positive document size', () => {
    const record = base();

    expect(validateSavedSelection({ ...record, encoding: 'rle16' })).toBeNull();
    expect(validateSavedSelection({ ...record, width: 0 })).toBeNull();
    expect(validateSavedSelection({ ...record, height: -16 })).toBeNull();
    expect(validateSavedSelection({ ...record, id: '' })).toBeNull();
  });

  it('decodes back to the cropped coverage it was built from', () => {
    const record = base();
    const coverage = decodeSavedSelectionCoverage(record);

    expect(coverage).not.toBeNull();
    expect(Array.from(coverage!)).toEqual([1, 1, 1, 1]);
  });
});
