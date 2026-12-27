import { describe, expect, it } from 'vitest';

import {
  clamp01,
  combineSelections,
  createEmptySelection,
  createFullSelection,
  createSelectionFromMask,
  createSelectionFromNormalizedMask,
  featherSelection,
  invertSelection,
  isKnownFullSelection,
  rasterizeEllipse,
  rasterizeRectangle,
  type Selection,
} from './Selection';
import { captureSelectionArea } from './AdjustmentArea';
import { selectionCoversWholeCanvas } from '@/lib/shell/contextualCommands';
import { documentSelectionToSource } from '@/lib/layer/layerTransform';
import { askAreaMarkCoverage } from '@/ui/automation/agentRun/creative/partner/area/askAreaClickedPart';
import { translateSelectionMask } from '@/ui/canvas/hooks/gestureGeometry';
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

describe('selection fast paths match reference loops across 200 selections', () => {
  // Exact pre-optimization yardstick loops kept verbatim for equivalence testing.
  function oldAskAreaMarkCoverage(mask: Float32Array): number {
    let n = 0;
    for (let i = 0; i < mask.length; i += 1) if (mask[i]! >= 0.5) n += 1;
    return mask.length ? n / mask.length : 0;
  }

  function oldSelectionCoversWholeCanvas(selection: Selection): boolean {
    const bounds = selection.bounds;
    if (!bounds) return false;
    if (bounds.x > 0 || bounds.y > 0 || bounds.x + bounds.w < selection.width || bounds.y + bounds.h < selection.height) return false;
    const count = selection.width * selection.height;
    if (count === 0 || selection.data.length < count) return false;
    for (let i = 0; i < count; i += 1) if (!((selection.data[i] ?? 0) > 0.5)) return false;
    return true;
  }

  function oldEncodeSelectionCoverage(selection: Selection) {
    const bounds = selection.bounds;
    if (!bounds || bounds.w <= 0 || bounds.h <= 0) return null;
    const raw = new Uint8Array(bounds.w * bounds.h);
    for (let row = 0; row < bounds.h; row += 1) {
      const sr = (bounds.y + row) * selection.width + bounds.x;
      const tr = row * bounds.w;
      for (let col = 0; col < bounds.w; col += 1) raw[tr + col] = Math.round(clamp01(selection.data[sr + col] ?? 0) * 255);
    }
    let runs = raw.byteLength === 0 ? 0 : 1, run = 1, prev = raw[0] ?? 0;
    for (let i = 1; i < raw.byteLength; i += 1) {
      const v = raw[i] ?? 0;
      if (v === prev && run < 255) run += 1; else { runs += 1; run = 1; prev = v; }
    }
    if (runs * 2 >= raw.byteLength) return { bounds: { ...bounds }, data: raw, encoding: 'raw8' as const };
    const encoded = new Uint8Array(runs * 2);
    let cursor = 0; run = 1; prev = raw[0] ?? 0;
    for (let i = 1; i < raw.byteLength; i += 1) {
      const v = raw[i] ?? 0;
      if (v === prev && run < 255) run += 1; else { encoded[cursor] = prev; encoded[cursor + 1] = run; cursor += 2; run = 1; prev = v; }
    }
    encoded[cursor] = prev; encoded[cursor + 1] = run;
    return { bounds: { ...bounds }, data: encoded, encoding: 'rle8' as const };
  }

  function oldInvertSelection(selection: Selection, width: number, height: number) {
    const total = width * height;
    const result = new Float32Array(total);
    const src = selection.data;
    const sameSize = src.length === total;
    let minX = width, minY = height, maxX = -1, maxY = -1;
    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      for (let x = 0; x < width; x += 1) {
        const s = sameSize ? src[row + x]! : (src[row + x] ?? 0);
        const value = sameSize ? (s <= 0 ? 1 : s >= 1 ? 0 : 1 - s) : clamp01(1 - s);
        result[row + x] = value;
        if (value > 0) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    const bounds = maxX >= minX && maxY >= minY ? { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 } : null;
    return { data: result, bounds };
  }

  function oldCoversEverything(encoded: ReturnType<typeof oldEncodeSelectionCoverage>, selection: Selection): boolean {
    if (!encoded) return true;
    if (encoded.bounds.w !== selection.width || encoded.bounds.h !== selection.height) return false;
    const step = encoded.encoding === 'rle8' ? 2 : 1;
    for (let i = 0; i < encoded.data.length; i += step) if (encoded.data[i] !== 255) return false;
    return true;
  }

  function build200Selections(): Array<[string, Selection]> {
    const cases: Array<[string, Selection]> = [];
    let seed = 0x51a7f31;
    const nextInt = (max: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % max; };
    const dims: Array<[number, number]> = [
      [1, 1], [1, 7], [7, 1], [3, 5], [7, 9], [8, 8], [9, 13], [13, 7], [15, 17],
      [16, 16], [17, 19], [19, 11], [23, 15], [25, 29], [31, 23], [33, 19], [37, 25],
    ];

    // Empty and full (including 0x0 and non-8-divisible sizes).
    cases.push(['empty 0x0', createEmptySelection(0, 0)]);
    cases.push(['full 0x0', createFullSelection(0, 0)]);
    for (const [w, h] of dims) {
      cases.push([`empty ${w}x${h}`, createEmptySelection(w, h)]);
      cases.push([`full ${w}x${h}`, createFullSelection(w, h)]);
      const manualFull = createSelectionFromMask(w, h, new Float32Array(w * h).fill(1));
      ensureSelectionBlockSummary(manualFull);
      cases.push([`manual-full ${w}x${h}`, manualFull]);
    }

    // One-pixel selections with various values including exactly 0.5 and tiny weights.
    for (const value of [1, 0.5, 0.499, 0.501, 0.001, 1 / 255]) {
      for (const [w, h, px, py] of [[1, 1, 0, 0], [9, 7, 0, 0], [9, 7, 8, 6], [17, 13, 8, 7]] as const) {
        const data = new Float32Array(w * h);
        data[py * w + px] = value;
        const sel = createSelectionFromMask(w, h, data);
        ensureSelectionBlockSummary(sel);
        cases.push([`1px ${w}x${h}@(${px},${py})=${value}`, sel]);
      }
    }

    // Exact 0.5 patterns and odd values (NaN, -0, out-of-range, hairline, >255 runs).
    for (const [w, h] of [[7, 9], [16, 16], [19, 17]] as const) {
      const halfAll = createSelectionFromMask(w, h, new Float32Array(w * h).fill(0.5));
      ensureSelectionBlockSummary(halfAll);
      cases.push([`all-0.5 ${w}x${h}`, halfAll]);
      cases.push([`inv-all-0.5 ${w}x${h}`, invertSelection(halfAll, w, h)]);
      const checker = new Float32Array(w * h);
      for (let i = 0; i < checker.length; i += 1) checker[i] = i % 3 === 0 ? 0.5 : i % 3 === 1 ? 1 : 0;
      const checkerSel = createSelectionFromMask(w, h, checker);
      ensureSelectionBlockSummary(checkerSel);
      cases.push([`checker-0.5 ${w}x${h}`, checkerSel]);
      cases.push([`inv-checker-0.5 ${w}x${h}`, invertSelection(checkerSel, w, h)]);
    }
    const oddData = Float32Array.from([-0.5, -0, 0, 0.001, 0.5, 0.999, 1, 1.5, Number.NaN, 1, 1, 0, 0, 0.5, 1]);
    cases.push(['odd-unclamped 5x3', createSelectionFromNormalizedMask(5, 3, oddData, 0, { x: 0, y: 0, w: 5, h: 3 })]);
    const nanBlock = createSelectionFromNormalizedMask(8, 8, new Float32Array(64).fill(Number.NaN), 0, null);
    ensureSelectionBlockSummary(nanBlock);
    cases.push(['all-nan-with-summary 8x8', nanBlock]);
    const longRun = new Float32Array(29 * 23);
    longRun.fill(1, 0, 520);
    longRun[520] = 0.999; // quantizes to 255, must merge into the 1.0 run
    longRun.fill(1, 521, 600);
    cases.push(['long-run-merge 29x23', createSelectionFromMask(29, 23, longRun)]);

    // Rectangles, ellipses, feathered, inverted, and combined selections up to 200+.
    const modes = ['add', 'subtract', 'intersect', 'replace'] as const;
    while (cases.length < 210) {
      const idx = cases.length;
      const [w, h] = dims[idx % dims.length]!;
      const x = nextInt(w);
      const y = nextInt(h);
      const rw = Math.max(1, nextInt(w - x + 1));
      const rh = Math.max(1, nextInt(h - y + 1));
      const aa = (idx & 1) === 0;
      const shape = idx % 5 === 0
        ? rasterizeEllipse({ x, y, w: rw, h: rh }, { width: w, height: h, antialias: aa })
        : rasterizeRectangle({ x, y, w: rw, h: rh }, { width: w, height: h, antialias: aa });
      const kind = idx % 6;
      if (kind === 0) {
        cases.push([`shape-${idx} ${w}x${h}`, shape]);
      } else if (kind === 1) {
        const f = featherSelection(shape, 1 + (idx % 3), (idx & 2) === 0);
        if ((idx & 4) === 0) ensureSelectionBlockSummary(f);
        cases.push([`feathered-${idx} ${w}x${h}`, f]);
      } else if (kind === 2) {
        cases.push([`inverted-${idx} ${w}x${h}`, invertSelection(shape, w, h)]);
      } else if (kind === 3) {
        const f = featherSelection(shape, 2, true);
        cases.push([`inv-feathered-${idx} ${w}x${h}`, invertSelection(f, w, h)]);
      } else if (kind === 4) {
        const other = rasterizeEllipse(
          { x: nextInt(w), y: nextInt(h), w: Math.max(1, nextInt(w)), h: Math.max(1, nextInt(h)) },
          { width: w, height: h, antialias: !aa },
        );
        const mode = modes[idx % modes.length]!;
        const combined = combineSelections(shape, other, mode, w, h)!;
        cases.push([`combined-${mode}-${idx} ${w}x${h}`, combined]);
      } else {
        const noisy = new Float32Array(w * h);
        for (let i = 0; i < noisy.length; i += 1) noisy[i] = nextInt(101) / 100;
        const sel = createSelectionFromMask(w, h, noisy);
        if ((idx & 2) === 0) ensureSelectionBlockSummary(sel);
        cases.push([`noisy-${idx} ${w}x${h}`, sel]);
      }
    }
    return cases;
  }

  it('matches old coverage, whole-canvas, capture, encode, and invert loops on 200+ selections', () => {
    const selections = build200Selections();
    expect(selections.length).toBeGreaterThanOrEqual(200);

    for (const [label, sel] of selections) {
      // 1. Coverage (block-summary path when present, uncached first read).
      expect(askAreaMarkCoverage(sel.data, sel), `coverage ${label}`).toBe(oldAskAreaMarkCoverage(sel.data));
      expect(askAreaMarkCoverage(sel.data), `cached coverage ${label}`).toBe(oldAskAreaMarkCoverage(sel.data));

      // 2. Whole-canvas check (first call + WeakMap cached second call).
      const expectedWhole = oldSelectionCoversWholeCanvas(sel);
      expect(selectionCoversWholeCanvas(sel), `whole-1 ${label}`).toBe(expectedWhole);
      expect(selectionCoversWholeCanvas(sel), `whole-2 ${label}`).toBe(expectedWhole);

      // 3. Packed coverage bytes & encoding choice.
      const expectedEnc = oldEncodeSelectionCoverage(sel);
      const actualEnc = encodeSelectionCoverage(sel);
      if (expectedEnc === null) {
        expect(actualEnc, `encode null ${label}`).toBeNull();
      } else {
        expect(actualEnc, `encode non-null ${label}`).not.toBeNull();
        expect(actualEnc!.encoding, `encoding ${label}`).toBe(expectedEnc.encoding);
        expect(actualEnc!.bounds, `encode bounds ${label}`).toEqual(expectedEnc.bounds);
        expect(Array.from(actualEnc!.data), `encode bytes ${label}`).toEqual(Array.from(expectedEnc.data));
        expect(actualEnc!.data.buffer.byteLength, `owned buffer ${label}`).toBe(actualEnc!.data.byteLength);
      }

      // 4. captureSelectionArea matches old coversEverything verdict and record bytes.
      const captured = captureSelectionArea(sel);
      if (oldCoversEverything(expectedEnc, sel)) {
        expect(captured.kind, `capture whole ${label}`).toBe('whole');
      } else {
        expect(captured.kind, `capture area ${label}`).toBe('area');
        if (captured.kind === 'area') {
          expect(captured.record.encoding, `capture enc ${label}`).toBe(expectedEnc!.encoding);
          expect(Array.from(captured.record.data), `capture bytes ${label}`).toEqual(Array.from(expectedEnc!.data));
        }
      }

      // 5. Invert: bit-identical values (including NaN), bounds, and block summary.
      const expectedInv = oldInvertSelection(sel, sel.width, sel.height);
      const actualInv = invertSelection(sel, sel.width, sel.height);
      expect(actualInv.bounds, `invert bounds ${label}`).toEqual(expectedInv.bounds);
      expect(actualInv.data.length, `invert len ${label}`).toBe(expectedInv.data.length);
      for (let i = 0; i < expectedInv.data.length; i += 1) {
        const a = actualInv.data[i]!;
        const e = expectedInv.data[i]!;
        if (Number.isNaN(e)) expect(Number.isNaN(a), `invert NaN ${label}[${i}]`).toBe(true);
        else expect(a, `invert val ${label}[${i}]`).toBe(e);
      }
      const rebuilt = buildSelectionBlockSummary(sel.width, sel.height, actualInv.data, actualInv.bounds);
      expect(Array.from(getSelectionBlockSummary(actualInv)!.states), `invert summary ${label}`)
        .toEqual(Array.from(rebuilt.states));
    }
  });

  it('never shares the full-selection note onto a copy mutated in place by layer-mask creation', () => {
    const full = createFullSelection(11, 9);
    expect(isKnownFullSelection(full)).toBe(true);
    expect(isKnownFullSelection(createFullSelection(0, 0))).toBe(false);

    const layer = { offset: { x: 0, y: 0 }, size: { w: 11, h: 9 }, sourceSize: { w: 11, h: 9 }, rotation: 0 };
    const sourceCopy = documentSelectionToSource(full, layer);
    expect(sourceCopy).not.toBe(full);
    expect(sourceCopy.data).not.toBe(full.data);
    expect(isKnownFullSelection(sourceCopy)).toBe(false);

    // Mutate the copy in place exactly as layerMaskSlice does for selection-inverted.
    for (let i = 0; i < sourceCopy.data.length; i += 1) sourceCopy.data[i] = 1 - sourceCopy.data[i]!;
    expect(full.data[0]).toBe(1);
    expect(isKnownFullSelection(full)).toBe(true);
    expect(selectionCoversWholeCanvas(full)).toBe(true);
    expect(selectionCoversWholeCanvas(sourceCopy)).toBe(false);
  });

  it('preserves known-full mark across empty->full invert, invalidates on data swap, and attaches translated block summaries', () => {
    // Double-inverting a full selection (and inverting an empty selection) stays on the full fast path.
    const empty = createEmptySelection(17, 13);
    const fullFromEmpty = invertSelection(empty, 17, 13);
    expect(isKnownFullSelection(fullFromEmpty)).toBe(true);
    expect(selectionCoversWholeCanvas(fullFromEmpty)).toBe(true);
    const fullRoundTrip = invertSelection(invertSelection(createFullSelection(17, 13), 17, 13), 17, 13);
    expect(isKnownFullSelection(fullRoundTrip)).toBe(true);
    const featheredEmpty = createSelectionFromNormalizedMask(17, 13, new Float32Array(17 * 13), 2, null);
    expect(isKnownFullSelection(invertSelection(featheredEmpty, 17, 13))).toBe(false);

    // Replacing selection.data in place invalidates both knownFullSelections and wholeCanvasCache.
    const swapped = createFullSelection(9, 7);
    expect(isKnownFullSelection(swapped)).toBe(true);
    expect(selectionCoversWholeCanvas(swapped)).toBe(true);
    swapped.data = new Float32Array(9 * 7);
    expect(isKnownFullSelection(swapped)).toBe(false);
    expect(selectionCoversWholeCanvas(swapped)).toBe(false);

    // Translating a selection attaches an exact block summary across non-8-aligned deltas and edge sizes.
    const shape = rasterizeEllipse({ x: 3, y: 2, w: 19, h: 15 }, { width: 37, height: 29, antialias: true });
    for (const delta of [{ x: 1, y: 3 }, { x: 8, y: 8 }, { x: 13, y: 11 }, { x: -3, y: -2 }]) {
      const moved = translateSelectionMask(shape, delta);
      const attached = getSelectionBlockSummary(moved);
      expect(attached).not.toBeNull();
      const rebuilt = buildSelectionBlockSummary(moved.width, moved.height, moved.data, moved.bounds);
      expect(Array.from(attached!.states)).toEqual(Array.from(rebuilt.states));
      expect(askAreaMarkCoverage(moved.data, moved)).toBe(oldAskAreaMarkCoverage(moved.data));
    }
  });

  it('matches reference encoder across the optimistic RLE cap bailout for both raw8 and rle8 outputs', () => {
    const w = 1024;
    const h = 600;
    const total = w * h;
    for (const solidShare of [0, 0.45, 0.54]) {
      const data = new Float32Array(total);
      const split = Math.floor(total * solidShare);
      data.fill(1, 0, split);
      for (let i = split; i < total; i += 1) data[i] = ((i * 2654435761) >>> 24) / 255;
      const sel = createSelectionFromNormalizedMask(w, h, data, 0, { x: 0, y: 0, w, h });
      const expected = oldEncodeSelectionCoverage(sel)!;
      const actual = encodeSelectionCoverage(sel)!;
      expect(actual.encoding).toBe(expected.encoding);
      expect(actual.data.length).toBe(expected.data.length);
      expect(actual.data.buffer.byteLength).toBe(actual.data.byteLength);
      expect(Buffer.compare(actual.data, expected.data)).toBe(0);
    }
  });
});
