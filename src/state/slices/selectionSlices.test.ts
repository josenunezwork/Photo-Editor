import { describe, expect, it, vi } from 'vitest';

import type { RawTextureTileSnapshot } from '@/engine/gl/rawTextureTileSnapshot';
import { createBlankDocument, setDocumentSelection, type Document } from '@/model/Document';
import { createSelectionFromMask, type Selection, type SelectionCombineMode } from '@/model/Selection';
import {
  createSavedSelection,
  MAX_SAVED_SELECTION_DOCUMENTS,
  MAX_SAVED_SELECTIONS_PER_DOCUMENT,
  type SavedSelection,
} from '@/model/SavedSelection';

import {
  createAlphaSelectionSlice,
  writeTileAlphaCoverage,
} from './selectionSlices';
import { useEditorStore } from '@/state/editorStore';

function blockSelection(width = 16, height = 16): Selection {
  const data = new Float32Array(width * height);

  for (let y = 4; y < 6; y += 1) {
    for (let x = 4; x < 6; x += 1) {
      data[y * width + x] = 1;
    }
  }

  return createSelectionFromMask(width, height, data);
}

function harness(document: Document | null) {
  vi.restoreAllMocks();
  useEditorStore.setState({ savedSelections: {} });
  useEditorStore.getState().setDocument(document);
  const applySelection = vi.spyOn(useEditorStore.getState(), 'applySelection');
  const native = useEditorStore.getState();
  const slice = {
    ...native,
    hydrateSavedSelections: (documentId: string, records: readonly SavedSelection[]) => {
      const current = useEditorStore.getState().document;
      if (!current) throw new Error('Expected an archive target.');
      const transitionToken = native.acquireDocumentTransition();
      try {
        native.setDocument({ ...current, id: documentId }, { initialSavedSelections: records, transitionToken });
      } finally { native.releaseDocumentTransition(transitionToken); }
    },
  };
  return {
    applySelection,
    entries: () => native.savedSelectionsForDocument(),
    slice,
    state: () => useEditorStore.getState(),
  };
}

describe('saved selection slice', () => {
  it('refuses to save without a document or without a selection', () => {
    expect(harness(null).slice.saveActiveSelection('Sky')).toBe('no-document');
    expect(harness(createBlankDocument(16, 16)).slice.saveActiveSelection('Sky')).toBe('no-selection');
  });

  it('stores a named selection scoped to its document', () => {
    const document = setDocumentSelection(createBlankDocument(16, 16), blockSelection());
    const test = harness(document);

    expect(test.slice.saveActiveSelection('Sky line')).toBe('saved');
    expect(test.entries().map((entry) => entry.name)).toEqual(['Sky line']);
    expect(test.state().savedSelections[document.id]).toHaveLength(1);
  });

  it('auto-names an unnamed save', () => {
    const test = harness(setDocumentSelection(createBlankDocument(16, 16), blockSelection()));

    test.slice.saveActiveSelection();
    test.slice.saveActiveSelection('   ');
    expect(test.entries().map((entry) => entry.name)).toEqual(['Selection 1', 'Selection 2']);
  });

  it('replaces an entry saved under the same name rather than duplicating it', () => {
    const test = harness(setDocumentSelection(createBlankDocument(16, 16), blockSelection()));

    test.slice.saveActiveSelection('Sky');
    test.slice.saveActiveSelection('Sky');
    expect(test.entries()).toHaveLength(1);
  });

  it('enforces the per-document count cap', () => {
    const test = harness(setDocumentSelection(createBlankDocument(16, 16), blockSelection()));

    for (let index = 0; index < MAX_SAVED_SELECTIONS_PER_DOCUMENT; index += 1) {
      expect(test.slice.saveActiveSelection('Selection ' + index.toString())).toBe('saved');
    }

    expect(test.slice.saveActiveSelection('One too many')).toBe('full');
    expect(test.entries()).toHaveLength(MAX_SAVED_SELECTIONS_PER_DOCUMENT);
  });

  it('loads a stored selection through the applySelection port, replacing by default', () => {
    const test = harness(setDocumentSelection(createBlankDocument(16, 16), blockSelection()));
    test.slice.saveActiveSelection('Sky');
    const id = test.entries()[0]!.id;

    expect(test.slice.loadSavedSelection(id)).toBe('loaded');
    expect(test.applySelection).toHaveBeenCalledTimes(1);

    const [selection, mode, label] = test.applySelection.mock.calls[0]!;
    expect(mode).toBe('replace');
    expect(label).toBe('Load saved selection');
    expect(selection.bounds).toEqual({ x: 4, y: 4, w: 2, h: 2 });
  });

  it('composes against the live selection in every combine mode', () => {
    const test = harness(setDocumentSelection(createBlankDocument(16, 16), blockSelection()));
    test.slice.saveActiveSelection('Sky');
    const id = test.entries()[0]!.id;

    for (const mode of ['add', 'subtract', 'intersect'] as const) {
      expect(test.slice.loadSavedSelection(id, { mode })).toBe('loaded');
    }

    expect(test.applySelection.mock.calls.map((call) => call[1])).toEqual(['add', 'subtract', 'intersect']);
    expect(test.applySelection.mock.calls.map((call) => call[2])).toEqual([
      'Add saved selection',
      'Subtract saved selection',
      'Intersect saved selection',
    ]);
  });

  it('applies a stored selection inverted when asked', () => {
    const test = harness(setDocumentSelection(createBlankDocument(16, 16), blockSelection()));
    test.slice.saveActiveSelection('Sky');
    const id = test.entries()[0]!.id;

    expect(test.slice.loadSavedSelection(id, { invert: true })).toBe('loaded');

    const [selection, , label] = test.applySelection.mock.calls[0]!;
    expect(label).toBe('Load saved selection (inverted)');
    // The 2x2 block is now the only *unselected* region.
    expect(selection.data[4 * 16 + 4]).toBe(0);
    expect(selection.data[0]).toBe(1);
  });

  it('reports a missing entry instead of silently doing nothing', () => {
    const test = harness(setDocumentSelection(createBlankDocument(16, 16), blockSelection()));

    expect(test.slice.loadSavedSelection('nope')).toBe('not-found');
    expect(test.slice.deleteSavedSelection('nope')).toBe('not-found');
    expect(test.applySelection).not.toHaveBeenCalled();
  });

  it('deletes an entry and drops the document key once it is empty', () => {
    const document = setDocumentSelection(createBlankDocument(16, 16), blockSelection());
    const test = harness(document);
    test.slice.saveActiveSelection('Sky');

    expect(test.slice.deleteSavedSelection(test.entries()[0]!.id)).toBe('deleted');
    expect(test.state().savedSelections[document.id]).toBeUndefined();
  });

  it('refuses an archive over the per-document count without installing a partial set', () => {
    const document = createBlankDocument(16, 16);
    const test = harness(document);
    const records: SavedSelection[] = [];

    for (let index = 0; index < MAX_SAVED_SELECTIONS_PER_DOCUMENT + 4; index += 1) {
      records.push(createSavedSelection({
        id: 'saved-' + index.toString(),
        name: 'Selection ' + index.toString(),
        selection: blockSelection(),
      })!);
    }

    const before = test.state().document;
    expect(() => test.slice.hydrateSavedSelections(document.id, records)).toThrow();
    expect(test.entries()).toHaveLength(0);
    expect(test.state().document).toBe(before);
    test.slice.hydrateSavedSelections(document.id, records.slice(0, MAX_SAVED_SELECTIONS_PER_DOCUMENT));
    expect(test.entries()).toHaveLength(MAX_SAVED_SELECTIONS_PER_DOCUMENT);
  });

  it('evicts the oldest document once the map exceeds its document cap', () => {
    const test = harness(createBlankDocument(16, 16));
    const record = createSavedSelection({ id: 'saved-1', name: 'Sky', selection: blockSelection() })!;

    for (let index = 0; index < MAX_SAVED_SELECTION_DOCUMENTS + 2; index += 1) {
      test.slice.hydrateSavedSelections('doc-' + index.toString(), [record]);
    }

    const keys = Object.keys(test.state().savedSelections);
    expect(keys).toHaveLength(MAX_SAVED_SELECTION_DOCUMENTS);
    expect(keys).not.toContain('doc-0');
    expect(keys).toContain('doc-' + (MAX_SAVED_SELECTION_DOCUMENTS + 1).toString());
  });

  it('tracks the dialog surface without touching the document', () => {
    const test = harness(createBlankDocument(16, 16));

    test.slice.openSavedSelectionDialog('load');
    expect(test.state().savedSelectionDialog).toBe('load');
    test.slice.openSavedSelectionDialog(null);
    expect(test.state().savedSelectionDialog).toBeNull();
  });
});

function floatTile(
  x: number,
  y: number,
  width: number,
  height: number,
  alpha: (column: number, row: number) => number,
): RawTextureTileSnapshot {
  const data = new Float32Array(width * height * 4);

  for (let row = 0; row < height; row += 1) {
    for (let column = 0; column < width; column += 1) {
      data[(row * width + column) * 4 + 3] = alpha(column, row);
    }
  }

  return { role: 'resource-color', storage: 'rgba16f-float32', x, y, width, height, glY: 0, data };
}

describe('alpha coverage from raster tiles', () => {
  it('flips WebGL readback rows back into editor order', () => {
    const coverage = new Float32Array(2 * 2);
    // readPixels row 0 is the tile's BOTTOM editor row, so alpha=1 on the first
    // returned row must land on editor row 1.
    writeTileAlphaCoverage(coverage, 2, 2, [floatTile(0, 0, 2, 2, (_column, row) => (row === 0 ? 1 : 0))]);

    expect(Array.from(coverage)).toEqual([0, 0, 1, 1]);
  });

  it('scales 8-bit tiles and ignores single-channel mask tiles', () => {
    const coverage = new Float32Array(1);
    writeTileAlphaCoverage(coverage, 1, 1, [{
      role: 'resource-color',
      storage: 'rgba8',
      x: 0,
      y: 0,
      width: 1,
      height: 1,
      glY: 0,
      data: new Uint8Array([0, 0, 0, 255]),
    }]);
    expect(coverage[0]).toBe(1);

    const untouched = new Float32Array(1);
    writeTileAlphaCoverage(untouched, 1, 1, [{
      role: 'resource-mask',
      storage: 'r8',
      x: 0,
      y: 0,
      width: 1,
      height: 1,
      glY: 0,
      data: new Uint8Array([255]),
    }]);
    expect(untouched[0]).toBe(0);
  });
});

describe('alpha selection slice', () => {
  function alphaHarness(document: Document | null, captureLayerTiles: () => RawTextureTileSnapshot[] | null) {
    const applySelection = vi.fn<(selection: Selection, mode: SelectionCombineMode, label: string) => void>();
    const slice = createAlphaSelectionSlice({
      get: () => ({ document }),
      applySelection,
      captureLayerTiles,
    });

    return { applySelection, slice };
  }

  it('reports the precondition it failed rather than silently no-opping', () => {
    expect(alphaHarness(null, () => []).slice.alphaToSelection()).toBe('no-document');

    const document = createBlankDocument(8, 8);
    expect(alphaHarness(document, () => []).slice.alphaToSelection('missing-layer')).toBe('no-layer');
    expect(alphaHarness(document, () => null).slice.alphaToSelection()).toBe('unavailable');
  });

  it('reports an empty result for a fully transparent layer', () => {
    const document = createBlankDocument(8, 8);
    const test = alphaHarness(document, () => [floatTile(0, 0, 8, 8, () => 0)]);

    expect(test.slice.alphaToSelection()).toBe('empty');
    expect(test.applySelection).not.toHaveBeenCalled();
  });

  it('turns the active layer’s alpha into a document-space selection', () => {
    const document = createBlankDocument(8, 8);
    const test = alphaHarness(
      document,
      () => [floatTile(0, 0, 8, 8, (column, row) => (column < 4 && row >= 4 ? 1 : 0))],
    );

    expect(test.slice.alphaToSelection()).toBe('applied');

    const [selection, mode, label] = test.applySelection.mock.calls[0]!;
    expect(mode).toBe('replace');
    expect(label).toBe('Alpha to selection');
    // Rows 4..7 of the readback are editor rows 3..0, columns 0..3.
    expect(selection.bounds).toEqual({ x: 0, y: 0, w: 4, h: 4 });
  });

  it('honors an explicit combine mode', () => {
    const document = createBlankDocument(8, 8);
    const test = alphaHarness(document, () => [floatTile(0, 0, 8, 8, () => 1)]);

    expect(test.slice.alphaToSelection(null, 'subtract')).toBe('applied');
    expect(test.applySelection.mock.calls[0]![1]).toBe('subtract');
    expect(test.applySelection.mock.calls[0]![2]).toBe('Subtract alpha from selection');
  });
});
