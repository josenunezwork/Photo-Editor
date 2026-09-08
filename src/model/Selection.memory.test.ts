import { describe, expect, it } from 'vitest';

import { createDocument, setDocumentSelection } from '@/model/Document';
import { createFullSelection, documentPairSelectionBuffers, selectionRetainedBytes } from '@/model/Selection';
import type { Selection } from '@/model/Selection';

function doc(selection: Selection | null) {
  const base = createDocument({ height: 40, name: 'Mem', width: 50 });

  return selection ? setDocumentSelection(base, selection) : base;
}

describe('selectionRetainedBytes', () => {
  it('reports the Float32Array length, not one byte per pixel', () => {
    const selection = createFullSelection(50, 40);

    expect(selectionRetainedBytes(selection)).toBe(50 * 40 * 4);
    expect(selectionRetainedBytes(selection)).toBe(selection.data.byteLength);
  });

  it('is zero for no selection', () => {
    expect(selectionRetainedBytes(null)).toBe(0);
    expect(selectionRetainedBytes(undefined)).toBe(0);
  });

  it('charges the retained backing allocation for an offset view', () => {
    const buffer = new ArrayBuffer(128);
    const selection = { ...createFullSelection(1, 1), width: 4, height: 4, data: new Float32Array(buffer, 32, 16), bounds: null };

    expect(selection.data.byteLength).toBe(64);
    expect(selectionRetainedBytes(selection)).toBe(128);
  });

  it('charges resizable backing capacity even after it grows', () => {
    const resize = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'resize')?.value;
    if (typeof resize !== 'function') return;
    const buffer = Reflect.construct(ArrayBuffer, [64, { maxByteLength: 128 }]) as ArrayBuffer;
    const selection = { ...createFullSelection(1, 1), width: 4, height: 4, data: new Float32Array(buffer, 0, 16), bounds: null };
    const retained = documentPairSelectionBuffers(doc(selection), doc(null));

    expect(selectionRetainedBytes(selection)).toBe(128);
    resize.call(buffer, 128);
    expect(selectionRetainedBytes(selection)).toBe(128);
    expect(retained[0]?.byteLength).toBe(128);
  });

  it('charges growable SharedArrayBuffer capacity when the runtime supports it', () => {
    if (typeof SharedArrayBuffer === 'undefined') return;
    const grow = Object.getOwnPropertyDescriptor(SharedArrayBuffer.prototype, 'grow')?.value;
    if (typeof grow !== 'function') return;
    const buffer = Reflect.construct(SharedArrayBuffer, [64, { maxByteLength: 128 }]) as SharedArrayBuffer;
    const selection = { ...createFullSelection(1, 1), width: 4, height: 4, data: new Float32Array(buffer, 0, 16), bounds: null };
    const retained = documentPairSelectionBuffers(doc(selection), doc(null));

    expect(selectionRetainedBytes(selection)).toBe(128);
    grow.call(buffer, 128);
    expect(selectionRetainedBytes(selection)).toBe(128);
    expect(retained[0]?.byteLength).toBe(128);
  });
});

describe('documentPairSelectionBuffers', () => {
  it('retains Clear\'s before selection and preserves shared backing identity', () => {
    const buffer = new ArrayBuffer(128);
    const selection = { ...createFullSelection(1, 1), width: 4, height: 4, data: new Float32Array(buffer, 32, 16), bounds: null };
    const retained = documentPairSelectionBuffers(doc(selection), doc(null));

    expect(retained).toEqual([{ buffer, byteLength: 128 }]);
  });

  it('describes two endpoint views of one backing allocation without splitting it', () => {
    const buffer = new ArrayBuffer(128);
    const before = { ...createFullSelection(1, 1), width: 4, height: 4, data: new Float32Array(buffer, 0, 16), bounds: null };
    const after = { ...createFullSelection(1, 1), width: 4, height: 4, data: new Float32Array(buffer, 64, 16), bounds: null };
    const retained = documentPairSelectionBuffers(doc(before), doc(after));

    expect(retained).toEqual([{ buffer, byteLength: 128 }, { buffer, byteLength: 128 }]);
  });
});
