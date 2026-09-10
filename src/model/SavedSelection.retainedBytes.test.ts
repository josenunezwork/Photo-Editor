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
import { describe, expect, it } from 'vitest';

import {
  MAX_SAVED_SELECTION_DOCUMENT_BYTES,
  MAX_SAVED_SELECTION_SESSION_BYTES,
  MAX_SAVED_SELECTIONS_PER_DOCUMENT,
  createSavedSelection,
  savedSelectionRetainedBytes,
  savedSelectionsSessionRetainedBytes,
  validateSavedSelection,
  type SavedSelection,
} from './SavedSelection';
import { createSelectionFromMask, type Selection } from './Selection';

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
    // constructor signature; the runtime does. Matches `Selection.memory.test.ts`.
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
