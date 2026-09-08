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
});

describe('documentPairSelectionBuffers', () => {
  it('retains Clear\'s before selection and preserves shared backing identity', () => {
    const buffer = new ArrayBuffer(128);
    const selection = { ...createFullSelection(1, 1), width: 4, height: 4, data: new Float32Array(buffer, 32, 16), bounds: null };
    const retained = documentPairSelectionBuffers(doc(selection), doc(null));

    expect(retained).toEqual([{ buffer, byteLength: 128 }]);
  });
});
