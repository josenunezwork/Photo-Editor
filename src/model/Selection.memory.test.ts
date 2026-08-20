import { describe, expect, it } from 'vitest';

import { createDocument, setDocumentSelection } from '@/model/Document';
import { createFullSelection, documentPairSelectionBytes, selectionRetainedBytes } from '@/model/Selection';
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
});

describe('documentPairSelectionBytes', () => {
  it('bills a command that introduces a mask', () => {
    const before = doc(null);
    const after = doc(createFullSelection(50, 40));

    expect(documentPairSelectionBytes(before, after)).toBe(50 * 40 * 4);
  });

  it('bills nothing when the command leaves the selection alone', () => {
    // The chaining case: a paint command's before and after share one mask, and
    // billing it here would charge the same bytes the selection command already paid.
    const shared = createFullSelection(50, 40);
    const before = doc(shared);
    const after = setDocumentSelection(before, shared);

    expect(documentPairSelectionBytes(before, after)).toBe(0);
  });

  it('bills a replacement mask once, not the pair', () => {
    const before = doc(createFullSelection(50, 40));
    const after = doc(createFullSelection(20, 10));

    // The `before` mask belongs to whichever command introduced it.
    expect(documentPairSelectionBytes(before, after)).toBe(20 * 10 * 4);
  });

  it('bills nothing for a command that clears the selection', () => {
    // The mask being dropped is still owned by the command that introduced it,
    // which is exactly where its bytes are already charged.
    expect(documentPairSelectionBytes(doc(createFullSelection(50, 40)), doc(null))).toBe(0);
  });

  it('sums to one mask per selection command across a chain', () => {
    const first = doc(null);
    const second = doc(createFullSelection(50, 40));
    const third = setDocumentSelection(second, second.selection);
    const fourth = doc(createFullSelection(50, 40));

    const total = documentPairSelectionBytes(first, second)
      + documentPairSelectionBytes(second, third)
      + documentPairSelectionBytes(third, fourth);

    // Four documents, three commands, two distinct masks introduced.
    expect(total).toBe(2 * 50 * 40 * 4);
  });

  it('treats a missing document as nothing to bill', () => {
    expect(documentPairSelectionBytes(null, null)).toBe(0);
    expect(documentPairSelectionBytes(doc(createFullSelection(4, 4)), null)).toBe(0);
  });
});
