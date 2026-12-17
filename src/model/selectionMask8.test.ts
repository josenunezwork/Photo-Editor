import { describe, expect, it } from 'vitest';

import { featherSelectionFast } from '@/lib/selection/featherSelectionFast';
import { createDocument } from './Document';
import { rasterizeEllipse, type Selection } from './Selection';
import { buildSelectionBlockSummary, ensureSelectionBlockSummary, getSelectionBlockSummary } from './selectionBlockSummary';
import {
  decodeSelectionMask8,
  encodeSelectionMask8,
  existingSelectionHistoryEndpoint,
  selectionHistoryEndpoint,
  selectionMask8ExpectedLength,
} from './selectionMask8';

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
