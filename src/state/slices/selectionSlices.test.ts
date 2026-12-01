import { describe, expect, it, vi } from 'vitest';

import { createBlankDocument, setDocumentSelection, type Document } from '@/model/Document';
import { createSelectionFromMask, type Selection } from '@/model/Selection';
import {
  createSavedSelection,
  MAX_SAVED_SELECTION_DOCUMENTS,
  MAX_SAVED_SELECTIONS_PER_DOCUMENT,
  type SavedSelection,
} from '@/model/SavedSelection';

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
