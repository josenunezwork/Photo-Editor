import { describe, expect, it } from 'vitest';

import { createSelectionFromMask, type Selection, rasterizeEllipse } from './Selection';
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
  MAX_SAVED_SELECTION_DOCUMENT_BYTES,
  MAX_SAVED_SELECTION_SESSION_BYTES,
  MAX_SAVED_SELECTIONS_PER_DOCUMENT,
  savedSelectionRetainedBytes,
  savedSelectionsSessionRetainedBytes,
} from './SavedSelection';
import { featherSelectionFast } from '@/lib/selection/featherSelectionFast';
import { createDocument } from './Document';
import {
  buildSelectionBlockSummary,
  ensureSelectionBlockSummary,
  getSelectionBlockSummary,
} from './selectionBlockSummary';
import {
  decodeSelectionMask8,
  encodeSelectionMask8,
  existingSelectionHistoryEndpoint,
  selectionHistoryEndpoint,
  selectionMask8ExpectedLength,
} from './selectionMask8';
import { parkDocumentSelection } from '@/lib/document/documentTabs';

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

describe('SavedSelection.retainedBytes', () => {
/**
 * Saved selections were capped three ways — per entry, per document, per
 * document count — and every one of those caps was independent, so the
 * permitted total was 64 MiB x 24 = 1.5 GiB of stored coverage that the 1 GiB
 * live-session gate never saw. `MAX_SAVED_SELECTION_SESSION_BYTES` bounds the
 * map as a whole.
 *
 * The arithmetic that enforces it has to be right in both directions. A
 * `Uint8Array`'s `byteLength` is not its allocation: two records can be views
 * over one buffer (charge it once) and one record can be a window onto a much
 * larger buffer (charge the buffer). Summing view lengths gets both wrong.
 */


function blockSelection(width = 16, height = 16): Selection {
  const data = new Float32Array(width * height);

  for (let y = 4; y < 6; y += 1) {
    for (let x = 4; x < 6; x += 1) {
      data[y * width + x] = 1;
    }
  }

  return createSelectionFromMask(width, height, data);
}

/** A raw8 record whose coverage is `data`; bounds are chosen to match its length. */
function recordOver(id: string, data: Uint8Array, w: number, h: number): SavedSelection {
  return {
    id,
    name: id,
    width: 64,
    height: 64,
    bounds: { x: 0, y: 0, w, h },
    feather: 0,
    encoding: 'raw8',
    data,
  };
}

describe('saved selection retained bytes', () => {
  it('charges one shared backing buffer once, not once per view', () => {
    // Two disjoint 100-byte windows onto the same 1000-byte allocation. The
    // heap gives back 1000 bytes when both records are dropped, not 200 and not
    // 2000: a per-view sum would report a number that is wrong in both
    // directions at once.
    const backing = new ArrayBuffer(1000);
    const first = recordOver('a', new Uint8Array(backing, 0, 100), 10, 10);
    const second = recordOver('b', new Uint8Array(backing, 100, 100), 10, 10);

    expect(first.data.byteLength + second.data.byteLength).toBe(200);
    expect(savedSelectionRetainedBytes([first, second])).toBe(1000);
    expect(savedSelectionRetainedBytes([first])).toBe(1000);
  });

  it('charges the allocation a window is cut from, not the window', () => {
    const backing = new ArrayBuffer(4096);
    const record = recordOver('a', new Uint8Array(backing, 0, 16), 4, 4);

    expect(savedSelectionRetainedBytes([record])).toBe(4096);
  });

  it('sums distinct allocations', () => {
    const first = recordOver('a', new Uint8Array(100), 10, 10);
    const second = recordOver('b', new Uint8Array(400), 20, 20);

    expect(savedSelectionRetainedBytes([first, second])).toBe(500);
  });

  it('charges a resizable buffer at its maximum capacity', () => {
    // `Reflect.construct` because the ES2022 lib has no resizable-buffer
    // constructor signature; the runtime does.
    const growable = Reflect.construct(ArrayBuffer, [16, { maxByteLength: 8192 }]) as ArrayBuffer;
    const record = recordOver('a', new Uint8Array(growable, 0, 16), 4, 4);

    expect(savedSelectionRetainedBytes([record])).toBe(8192);
  });

  it('reports nothing for an empty set', () => {
    expect(savedSelectionRetainedBytes([])).toBe(0);
    expect(savedSelectionsSessionRetainedBytes({})).toBe(0);
  });
});

describe('saved selection session retained bytes', () => {
  it('deduplicates across documents, not only within one', () => {
    // The store permits the same record object in several documents — the
    // eviction test in `selectionSlices.test.ts` does exactly this. One
    // allocation, one charge, however many documents point at it.
    const shared = recordOver('shared', new Uint8Array(1024), 32, 32);

    expect(savedSelectionsSessionRetainedBytes({
      'doc-1': [shared],
      'doc-2': [shared],
      'doc-3': [shared],
    })).toBe(1024);
  });

  it('sums documents that hold distinct allocations', () => {
    expect(savedSelectionsSessionRetainedBytes({
      'doc-1': [recordOver('a', new Uint8Array(1024), 32, 32)],
      'doc-2': [recordOver('b', new Uint8Array(2048), 64, 32)],
    })).toBe(3072);
  });
});

describe('saved selection coverage ownership', () => {
  it('copies a validated view that does not own its whole buffer', () => {
    // Without this the record pins whatever it was cut out of — a `.gimpshop`
    // archive, an automation payload — for its entire life, and every byte
    // figure downstream becomes a fiction.
    const backing = new ArrayBuffer(4096);
    const view = new Uint8Array(backing, 128, 16);
    view.fill(9);

    const record = validateSavedSelection({
      bounds: { x: 0, y: 0, w: 4, h: 4 },
      data: view,
      encoding: 'raw8',
      feather: 0,
      height: 64,
      id: 'saved-1',
      name: 'Windowed',
      width: 64,
    });

    expect(record).not.toBeNull();
    expect(Array.from(record!.data)).toEqual(Array.from(view));
    expect(record!.data.buffer).not.toBe(backing);
    expect(savedSelectionRetainedBytes([record!])).toBe(16);
  });

  it('passes an exactly-owned view through without copying', () => {
    const owned = new Uint8Array(16);
    const record = validateSavedSelection({
      bounds: { x: 0, y: 0, w: 4, h: 4 },
      data: owned,
      encoding: 'raw8',
      feather: 0,
      height: 64,
      id: 'saved-1',
      name: 'Owned',
      width: 64,
    });

    expect(record!.data).toBe(owned);
  });

  it('gives a freshly encoded record an allocation it owns outright', () => {
    const record = createSavedSelection({ id: 'saved-1', name: 'Block', selection: blockSelection() })!;

    expect(savedSelectionRetainedBytes([record])).toBe(record.data.byteLength);
  });
});

describe('saved selection budget coupling', () => {
  it('keeps the single-document allowance reachable in full', () => {
    // A session cap below the per-document cap would make the documented
    // per-document allowance unreachable and turn one constant into dead copy.
    expect(MAX_SAVED_SELECTION_SESSION_BYTES).toBeGreaterThanOrEqual(MAX_SAVED_SELECTION_DOCUMENT_BYTES);
  });

  it('bounds the map below the live-session memory gate', () => {
    // The whole point: the previously permitted 24 x 64 MiB was larger than the
    // gate it was invisible to.
    expect(MAX_SAVED_SELECTION_SESSION_BYTES).toBeLessThan(1024 * 1024 * 1024);
  });

  it('leaves the per-document count cap untouched', () => {
    expect(MAX_SAVED_SELECTIONS_PER_DOCUMENT).toBe(8);
  });
});
});

describe('selectionMask8', () => {
  const WIDTH = 300;
  const HEIGHT = 200;
  const RECT = { x: 30, y: 20, w: 240, h: 160 };

  /** The canvas's R8 selection upload (ResourceManager `maskToR8`), copied verbatim: the snapshot must match it. */
  function maskToR8(data: Float32Array): Uint8Array {
    const pixels = new Uint8Array(data.length);
    for (let index = 0; index < data.length; index += 1) {
      pixels[index] = Math.round(Math.min(1, Math.max(0, data[index] ?? 0)) * 255);
    }
    return pixels;
  }

  function roundTripError(original: Selection, decoded: Selection): { max: number; mean: number } {
    let max = 0;
    let sum = 0;
    for (let index = 0; index < original.data.length; index += 1) {
      const error = Math.abs(original.data[index]! - decoded.data[index]!) * 255;
      sum += error;
      if (error > max) max = error;
    }
    return { max, mean: sum / original.data.length };
  }

  const aa = rasterizeEllipse(RECT, { width: WIDTH, height: HEIGHT, antialias: true });
  const cases: Array<[string, Selection, number]> = [
    ['hard ellipse', rasterizeEllipse(RECT, { width: WIDTH, height: HEIGHT, antialias: false }), 0],
    ['antialiased ellipse', aa, 0.5],
    ['feather r1', featherSelectionFast(aa, 1, true), 0.5],
    ['feather r10', featherSelectionFast(aa, 10, true), 0.5],
    ['feather r100', featherSelectionFast(aa, 100, true), 0.5],
  ];

  describe('8-bit selection snapshots', () => {
    it.each(cases)('round-trips a %s within tolerance and keeps its metadata', (_name, selection, maxError) => {
      ensureSelectionBlockSummary(selection);
      const snapshot = encodeSelectionMask8(selection);
      const decoded = decodeSelectionMask8(snapshot);

      expect(snapshot.bytes).toBeInstanceOf(Uint8Array);
      expect(snapshot.bytes.length).toBe(selectionMask8ExpectedLength(snapshot));
      expect(decoded.id).not.toBe(selection.id);
      expect(decoded.data).not.toBe(selection.data);
      expect([decoded.width, decoded.height, decoded.feather]).toEqual([selection.width, selection.height, selection.feather]);
      expect(decoded.bounds).toEqual(selection.bounds);
      const error = roundTripError(selection, decoded);
      expect(error.max).toBeLessThanOrEqual(maxError + 1e-4);
      // The bench budget: max 1/255 and mean 0.5/255 (a mask soft everywhere averages ~0.25/255).
      expect(error.mean).toBeLessThanOrEqual(0.5);
      if (maxError === 0) expect(Array.from(decoded.data)).toEqual(Array.from(selection.data));
      // The block summary is carried, and still equals one rebuilt from the decoded floats.
      expect(getSelectionBlockSummary(decoded)).toBe(getSelectionBlockSummary(selection));
      expect(Array.from(buildSelectionBlockSummary(WIDTH, HEIGHT, decoded.data, decoded.bounds).states))
        .toEqual(Array.from(getSelectionBlockSummary(selection)!.states));
      // The canvas draws the same bytes from the original and from the decoded mask.
      expect(Array.from(maskToR8(decoded.data))).toEqual(Array.from(maskToR8(selection.data)));
      expect(Array.from(maskToR8(decoded.data))).toEqual(Array.from(maskToR8(selection.data)));
    });

    it('is byte-stable over 10 encode/decode cycles', () => {
      const selection = featherSelectionFast(aa, 10, true);
      const first = decodeSelectionMask8(encodeSelectionMask8(selection));
      let cycled = first;
      for (let cycle = 0; cycle < 10; cycle += 1) cycled = decodeSelectionMask8(encodeSelectionMask8(cycled));
      expect(Buffer.from(cycled.data.buffer).equals(Buffer.from(first.data.buffer))).toBe(true);
      expect(Array.from(encodeSelectionMask8(cycled).bytes)).toEqual(Array.from(encodeSelectionMask8(selection).bytes));
    });

    it('clamps out-of-range and NaN values the way maskToR8 does', () => {
      const data = new Float32Array([-1, 0, 0.001, 0.4990, 0.5, 0.998, 1, 2, Number.NaN]);
      const selection: Selection = { id: 's', width: data.length, height: 1, data, bounds: null, feather: 0 };
      expect(Array.from(encodeSelectionMask8(selection).bytes)).toEqual(Array.from(maskToR8(data)));
    });
  });

  describe('selection history endpoints', () => {
    it('resolves to the original while it is held elsewhere, and to a decoded copy after compaction otherwise', () => {
      const document = { ...createDocument({ name: 'Endpoint', width: WIDTH, height: HEIGHT }), selection: aa };
      const endpoint = selectionHistoryEndpoint(document);
      expect(selectionHistoryEndpoint(document)).toBe(endpoint);
      expect(endpoint.retainedBuffer()).toEqual({ buffer: aa.data.buffer, byteLength: WIDTH * HEIGHT * 4 });

      const billed = { retainedSelectionBuffers: [endpoint.retainedBuffer()!] };
      endpoint.trackBilledCommand(billed);
      expect(endpoint.compact()).toBe(true);
      expect(endpoint.compacted).toBe(true);
      expect(endpoint.retainedBuffer()!.byteLength).toBe(
        selectionMask8ExpectedLength({ width: WIDTH, height: HEIGHT, storage: endpoint.snapshotStorage }));
      // The command billed before compaction now bills the snapshot instead of the Float32 mask.
      expect(billed.retainedSelectionBuffers[0]).toEqual(endpoint.retainedBuffer());
      // Still strongly held by this test, so identity is preserved and nothing is decoded.
      expect(endpoint.resolve()).toBe(document);
      expect(endpoint.decodes).toBe(0);
    });

    it('registers a decoded document with its endpoint so a later command reuses the snapshot', () => {
      const endpoint = (() => {
        const document = { ...createDocument({ name: 'Decoded', width: WIDTH, height: HEIGHT }), selection: aa };
        const created = selectionHistoryEndpoint(document);
        created.compact();
        return created;
      })();
      // Force the decode path without relying on garbage collection.
      (endpoint as unknown as { weak: WeakRef<object> | null }).weak = null;
      const decoded = endpoint.resolve();
      expect(endpoint.decodes).toBe(1);
      expect(decoded.selection!.id).not.toBe(aa.id);
      expect(endpoint.resolve()).toBe(decoded);
      expect(endpoint.decodes).toBe(1);
      expect(existingSelectionHistoryEndpoint(decoded)).toBe(endpoint);
    });

    it('refuses to compact a document without a selection', () => {
      const endpoint = selectionHistoryEndpoint(createDocument({ name: 'Empty', width: 4, height: 4 }));
      expect(endpoint.compact()).toBe(false);
      expect(endpoint.retainedBuffer()).toBeNull();
    });
  });
});

describe('selectionMask8Crop', () => {
  /** The canvas's R8 upload (ResourceManager `maskToR8`), copied verbatim: the reference the crop must equal. */
  function maskToR8(data: Float32Array): Uint8Array {
    const pixels = new Uint8Array(data.length);
    for (let index = 0; index < data.length; index += 1) {
      pixels[index] = Math.round(Math.min(1, Math.max(0, data[index] ?? 0)) * 255);
    }
    return pixels;
  }

  function makeSelection(width: number, height: number, bounds: { x: number; y: number; w: number; h: number } | null): Selection {
    const data = new Float32Array(width * height);
    let seed = 12345;
    const area = bounds ?? { x: 0, y: 0, w: width, h: height };
    for (let y = area.y; y < area.y + area.h; y += 1) {
      for (let x = area.x; x < area.x + area.w; x += 1) {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        data[y * width + x] = (seed % 1000) / 999;
      }
    }
    return { id: 's', width, height, data, bounds, feather: 0 };
  }

  describe('cropped 8-bit selection snapshots', () => {
    const bounds = { x: 17, y: 9, w: 40, h: 31 };
    const selection = makeSelection(200, 120, bounds);

    it('stores only the bounds window, bit-identical to maskToR8 inside and zero outside', () => {
      const snapshot = encodeSelectionMask8(selection);
      expect(snapshot.storage).toEqual(bounds);
      expect(snapshot.bytes.length).toBe(bounds.w * bounds.h);
      expect(selectionMask8ExpectedLength(snapshot)).toBe(bounds.w * bounds.h);
      const full = maskToR8(selection.data);
      for (let row = 0; row < bounds.h; row += 1) {
        for (let col = 0; col < bounds.w; col += 1) {
          expect(snapshot.bytes[row * bounds.w + col]).toBe(full[(bounds.y + row) * 200 + bounds.x + col]);
        }
      }
      const decoded = decodeSelectionMask8(snapshot);
      expect(Array.from(maskToR8(decoded.data))).toEqual(Array.from(full));
      expect(decoded.bounds).toEqual(bounds);
    });

    it('keeps the full mask when bounds is null or covers 3/4 or more of the raster', () => {
      const none = encodeSelectionMask8(makeSelection(50, 40, null));
      expect(none.storage).toBeUndefined();
      expect(none.bytes.length).toBe(2000);
      const big = encodeSelectionMask8(makeSelection(50, 40, { x: 0, y: 0, w: 50, h: 32 }));
      expect(big.storage).toBeUndefined();
      expect(big.bytes.length).toBe(2000);
    });

    it('falls back to the full mask for bounds outside the raster', () => {
      const bad = { ...makeSelection(50, 40, { x: 1, y: 1, w: 5, h: 5 }), bounds: { x: 48, y: 1, w: 5, h: 5 } };
      expect(encodeSelectionMask8(bad).bytes.length).toBe(2000);
    });

    it('reads an old full-length snapshot (no storage field) unchanged', () => {
      const old = {
        width: 4, height: 2, bounds: { x: 0, y: 0, w: 1, h: 1 }, feather: 0, blockSummary: null,
        bytes: new Uint8Array([255, 0, 0, 0, 0, 0, 0, 128]),
      };
      const decoded = decodeSelectionMask8(old);
      expect(Array.from(decoded.data)).toEqual([1, 0, 0, 0, 0, 0, 0, 128 / 255].map((v) => Math.fround(v)));
    });

    it('parks a cropped snapshot on a document and the endpoint compacts to the cropped length', () => {
      const document = { ...createDocument({ name: 'Crop', width: 200, height: 120 }), selection };
      const endpoint = selectionHistoryEndpoint(document);
      expect(endpoint.compact()).toBe(true);
      expect(endpoint.retainedBuffer()!.byteLength).toBe(bounds.w * bounds.h);
      expect(endpoint.snapshotStorage).toEqual(bounds);
      const parked = { ...createDocument({ name: 'Park', width: 200, height: 120 }), selection };
      expect(parkDocumentSelection(parked, encodeSelectionMask8(selection))).toBe(true);
      const wrong = { ...encodeSelectionMask8(selection), bytes: new Uint8Array(selection.data.length) };
      expect(parkDocumentSelection({ ...createDocument({ name: 'P2', width: 200, height: 120 }), selection }, wrong)).toBe(false);
    });
  });

  describe('round-1 review fixes', () => {
    const base = { width: 10, height: 10, feather: 0, blockSummary: null } as const;
    const selection10 = (): Selection => makeSelection(10, 10, { x: 1, y: 1, w: 3, h: 3 });
    const doc10 = () => ({ ...createDocument({ name: 'Bad', width: 10, height: 10 }), selection: selection10() });

    it('refuses invalid storage windows when parking, and reports a -1 expected length', () => {
      const windows = [
        { x: 8, y: 0, w: 4, h: 2 },
        { x: 0, y: 0, w: 0, h: 5 },
        { x: 0, y: 0, w: -2, h: -2 },
        { x: 0.5, y: 0, w: 2, h: 2 },
      ];
      const bytesFor = [8, 0, 4, 4];
      windows.forEach((storage, index) => {
        const snapshot = { ...base, bounds: storage, storage, bytes: new Uint8Array(bytesFor[index]!).fill(255) };
        expect(selectionMask8ExpectedLength(snapshot)).toBe(-1);
        expect(parkDocumentSelection(doc10(), snapshot)).toBe(false);
      });
    });

    it('decodes truncated storage bytes without NaN and ignores an out-of-raster window', () => {
      const truncated = { ...base, bounds: { x: 0, y: 0, w: 4, h: 2 }, storage: { x: 0, y: 0, w: 4, h: 2 }, bytes: new Uint8Array([255, 255]) };
      const decoded = decodeSelectionMask8(truncated).data;
      expect(decoded.some(Number.isNaN)).toBe(false);
      const oob = { ...base, bounds: null, storage: { x: 8, y: 0, w: 4, h: 2 }, bytes: new Uint8Array(8).fill(255) };
      expect(decodeSelectionMask8(oob).data[10]).toBe(0);
    });

    it('does not crop a selection whose data is not width * height long', () => {
      const short: Selection = { id: 'short', width: 100, height: 100, data: new Float32Array(0), bounds: { x: 1, y: 1, w: 2, h: 2 }, feather: 0 };
      const snapshot = encodeSelectionMask8(short);
      expect(snapshot.bytes.length).toBe(0);
      expect('storage' in snapshot).toBe(false);
    });

    it('hands out a copy of the compacted storage window', async () => {
      let doc: ReturnType<typeof doc10> | null = { ...doc10(), selection: makeSelection(20, 20, { x: 2, y: 2, w: 4, h: 4 }) };
      const endpoint = selectionHistoryEndpoint(doc);
      expect(endpoint.compact()).toBe(true);
      endpoint.snapshotStorage!.w = 0;
      expect(endpoint.snapshotStorage).toEqual({ x: 2, y: 2, w: 4, h: 4 });
      doc = null;
    });
  });
});
