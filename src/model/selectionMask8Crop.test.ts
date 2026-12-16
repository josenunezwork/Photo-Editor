import { describe, expect, it } from 'vitest';

import { createDocument } from './Document';
import type { Selection } from './Selection';
import { decodeSelectionMask8, encodeSelectionMask8, selectionHistoryEndpoint, selectionMask8ExpectedLength } from './selectionMask8';
import { parkDocumentSelection } from '@/lib/document/documentTabs';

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
