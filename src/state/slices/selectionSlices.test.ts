import { describe, expect, it, vi, beforeEach } from 'vitest';

import { createBlankDocument, setDocumentSelection, type Document } from '@/model/Document';
import { createSelectionFromMask, createSelectionFromNormalizedMask, type Selection } from '@/model/Selection';
import {
  createSavedSelection,
  MAX_SAVED_SELECTION_DOCUMENTS,
  MAX_SAVED_SELECTIONS_PER_DOCUMENT,
  type SavedSelection,
  MAX_SAVED_SELECTION_BYTES,
  MAX_SAVED_SELECTION_DOCUMENT_BYTES,
  MAX_SAVED_SELECTION_SESSION_BYTES,
} from '@/model/SavedSelection';

import { useEditorStore, editorDocumentSessionsEqual } from '@/state/editorStore';
import { paintBackgroundColor, paintForegroundColor } from './workspaceSlice';
import { createQuickMaskSlice, type QuickMaskSliceState } from './quickMaskSlice';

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

describe('selectionSlices.sessionBudget', () => {
/**
 * The two seams that can grow the saved-selection map — `saveActiveSelection`
 * and `hydrateSavedSelections` — now check the session aggregate as well as the
 * per-document total. Without the aggregate check, 24 documents could each fill
 * their 64 MiB allowance for 1.5 GiB of retained coverage beside a 1 GiB
 * live-session gate that could not see any of it.
 *
 * Records are stubbed rather than encoded from real selections: building 64 MiB
 * of coverage through `createSavedSelection` would allocate it for real, and the
 * arithmetic under test reads allocations, not pixels.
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

/**
 * A record that *claims* `bytes` of allocation without allocating it, by
 * pointing at a resizable buffer whose maximum capacity is the charge. The
 * retained-byte rule bills what a buffer may grow to, so this is an honest
 * stand-in for a real payload of that size and costs 16 bytes to make.
 */
function heavyRecord(id: string, bytes: number): SavedSelection {
  // `Reflect.construct` because the ES2022 lib has no resizable-buffer
  // constructor signature; the runtime does.
  const buffer = Reflect.construct(ArrayBuffer, [16, { maxByteLength: bytes }]) as ArrayBuffer;

  return {
    id,
    name: id,
    width: 64,
    height: 64,
    bounds: { x: 0, y: 0, w: 4, h: 4 },
    feather: 0,
    encoding: 'raw8',
    data: new Uint8Array(buffer, 0, 16),
  };
}

function harness(document: Document | null, savedSelections: Record<string, SavedSelection[]> = {}) {
  useEditorStore.setState({ savedSelections: {} });
  useEditorStore.getState().setDocument(document);
  useEditorStore.setState({ savedSelections });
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
  return { slice, state: () => useEditorStore.getState(), entries: () => native.savedSelectionsForDocument() };
}

describe('saved selection session budget', () => {
  it('refuses a save that would push the map past the session aggregate', () => {
    const document = setDocumentSelection(createBlankDocument(16, 16), blockSelection());
    // Four other documents already hold the whole session allowance between
    // them. This document is empty and well inside its own per-document cap, so
    // only the aggregate can refuse it.
    const occupied: Record<string, SavedSelection[]> = {};

    for (let index = 0; index < 4; index += 1) {
      occupied['doc-' + index.toString()] = [heavyRecord('heavy-a-' + index.toString(), MAX_SAVED_SELECTION_DOCUMENT_BYTES / 2), heavyRecord('heavy-b-' + index.toString(), MAX_SAVED_SELECTION_DOCUMENT_BYTES / 2)];
    }

    const test = harness(document, occupied);

    expect(MAX_SAVED_SELECTION_DOCUMENT_BYTES * 4).toBe(MAX_SAVED_SELECTION_SESSION_BYTES);
    expect(test.slice.saveActiveSelection('Sky')).toBe('too-large');
    expect(test.state().savedSelections[document.id]).toBeUndefined();
  });

  it('names the selection itself, not a lack of room, when it alone is over the size of one entry', () => {
    const side = Math.ceil(Math.sqrt(MAX_SAVED_SELECTION_BYTES + 1));
    const data = new Float32Array(side * side);
    for (let index = 0; index < data.length; index += 1) data[index] = index % 2 === 0 ? 0.25 : 0.75;
    const soft = createSelectionFromNormalizedMask(side, side, data, 0, { x: 0, y: 0, w: side, h: side });
    const test = harness(setDocumentSelection(createBlankDocument(side, side), soft));
    expect(test.slice.saveActiveSelection('Soft')).toBe('too-detailed');
    expect(test.entries()).toHaveLength(0);
  });

  it('admits the same save once the aggregate has room', () => {
    const document = setDocumentSelection(createBlankDocument(16, 16), blockSelection());
    const occupied: Record<string, SavedSelection[]> = {};

    for (let index = 0; index < 3; index += 1) {
      occupied['doc-' + index.toString()] = [heavyRecord('heavy-a-' + index.toString(), MAX_SAVED_SELECTION_DOCUMENT_BYTES / 2), heavyRecord('heavy-b-' + index.toString(), MAX_SAVED_SELECTION_DOCUMENT_BYTES / 2)];
    }

    const test = harness(document, occupied);

    expect(test.slice.saveActiveSelection('Sky')).toBe('saved');
    expect(test.entries()).toHaveLength(1);
  });

  it('refuses a complete archive beyond the session aggregate without installing a partial set', () => {
    // Deliberately sized so the *session* cap is the only one that can bind:
    // 4 x 63 MiB is already stored, and each incoming record is 2 MiB, so the
    // incoming document stays two orders of magnitude inside its own 64 MiB
    // per-document allowance whichever records are admitted.
    const occupied: Record<string, SavedSelection[]> = {};

    for (let index = 0; index < 4; index += 1) {
      occupied['doc-' + index.toString()] = [heavyRecord('heavy-a-' + index.toString(), 32 * 1024 * 1024), heavyRecord('heavy-b-' + index.toString(), 31 * 1024 * 1024)];
    }

    const test = harness(createBlankDocument(16, 16), occupied);

    const before = test.state().document;
    const incoming = [heavyRecord('a', 2 * 1024 * 1024), heavyRecord('b', 2 * 1024 * 1024), heavyRecord('c', 2 * 1024 * 1024)];
    expect(() => test.slice.hydrateSavedSelections('incoming', incoming)).toThrow();
    expect(test.state().document).toBe(before);
    expect(test.state().savedSelections.incoming).toBeUndefined();
    test.slice.hydrateSavedSelections('incoming', incoming.slice(0, 2));

    expect(252 * 1024 * 1024 + 3 * 2 * 1024 * 1024).toBeGreaterThan(MAX_SAVED_SELECTION_SESSION_BYTES);
    expect(test.state().savedSelections.incoming?.map((entry) => entry.id)).toEqual(['a', 'b']);
  });

  it('charges a buffer shared across documents once, so a shared record is not refused twice', () => {
    // Two shared 32 MiB allocations already appear under five other documents. Summing
    // per view would bill it six times over — 384 MiB against a 256 MiB
    // aggregate — and refuse a record that costs the heap nothing new.
    const shared = heavyRecord('shared', MAX_SAVED_SELECTION_DOCUMENT_BYTES / 2);
    const sharedOther = heavyRecord('shared-other', MAX_SAVED_SELECTION_DOCUMENT_BYTES / 2);
    const occupied: Record<string, SavedSelection[]> = {};

    for (let index = 0; index < 5; index += 1) {
      occupied['doc-' + index.toString()] = [shared, sharedOther];
    }

    const test = harness(createBlankDocument(16, 16), occupied);

    expect(MAX_SAVED_SELECTION_DOCUMENT_BYTES * 6).toBeGreaterThan(MAX_SAVED_SELECTION_SESSION_BYTES);

    test.slice.hydrateSavedSelections('incoming', [shared, sharedOther]);

    expect(test.state().savedSelections.incoming?.map((entry) => entry.id)).toEqual(['shared', 'shared-other']);
  });

  it('still refuses a single document that exceeds its own cap', () => {
    const document = setDocumentSelection(createBlankDocument(16, 16), blockSelection());
    const test = harness(document, {
      [document.id]: [heavyRecord('heavy-a', MAX_SAVED_SELECTION_DOCUMENT_BYTES / 2), heavyRecord('heavy-b', MAX_SAVED_SELECTION_DOCUMENT_BYTES / 2)],
    });

    expect(test.slice.saveActiveSelection('Sky')).toBe('too-large');
  });
});
});

describe('quickMaskSlice', () => {
  function harness(document: QuickMaskSliceState['document'], assertImpl?: () => void) {
    let state: QuickMaskSliceState = { document, quickMaskActive: false };
    const assertDocumentMutationAllowed = vi.fn(assertImpl ?? (() => undefined));
    const slice = createQuickMaskSlice({
      set: (partial) => {
        state = { ...state, ...(typeof partial === 'function' ? partial(state) : partial) };
      },
      get: () => state,
      assertDocumentMutationAllowed,
    });
    state = { ...state, ...slice };

    return { assertDocumentMutationAllowed, slice, state: () => state };
  }

  describe('quick mask slice', () => {
    it('starts inactive', () => {
      expect(harness(null).state().quickMaskActive).toBe(false);
    });

    it('fails closed without a document', () => {
      const test = harness(null);

      expect(test.slice.toggleQuickMask()).toBe('no-document');
      expect(test.state().quickMaskActive).toBe(false);
    });

    it('reports entered and exited as it toggles', () => {
      const test = harness(createBlankDocument(8, 8));

      expect(test.slice.toggleQuickMask()).toBe('entered');
      expect(test.state().quickMaskActive).toBe(true);
      expect(test.slice.toggleQuickMask()).toBe('exited');
      expect(test.state().quickMaskActive).toBe(false);
    });

    it('calls the document-mutation isolation assert on every toggle', () => {
      const test = harness(createBlankDocument(8, 8));

      test.slice.toggleQuickMask();
      test.slice.toggleQuickMask();
      expect(test.assertDocumentMutationAllowed).toHaveBeenCalledTimes(2);
    });

    it('propagates an isolation refusal without flipping the flag', () => {
      const test = harness(createBlankDocument(8, 8), () => {
        throw new Error('Automation owns the active document until the variant is restored.');
      });

      expect(() => test.slice.toggleQuickMask()).toThrowError(/Automation owns the active document/);
      expect(test.state().quickMaskActive).toBe(false);
    });
  });

  describe('quick mask palette', () => {
    it('paints in pure white first, swaps to black, and gives the painting colors back on leaving', () => {
      const store = () => useEditorStore.getState();
      store().setDocument(createBlankDocument(8, 8));
      const painting = [store().foregroundColor, store().backgroundColor];
      store().toggleQuickMask();
      expect([paintForegroundColor(store()), paintBackgroundColor(store())]).toEqual(['#ffffff', '#000000']);
      store().swapColors();
      expect(paintForegroundColor(store())).toBe('#000000');
      store().resetColors();
      expect(paintForegroundColor(store())).toBe('#ffffff');
      store().toggleQuickMask();
      expect([paintForegroundColor(store()), paintBackgroundColor(store())]).toEqual(painting);
      expect(store().maskForegroundWhite).toBe(false);
    });
  });

  describe('quick mask store wiring', () => {
    beforeEach(() => {
      useEditorStore.getState().setDocument(null);
    });

    function installSelection(width: number, height: number) {
      const data = new Float32Array(width * height);

      for (let index = 0; index < data.length; index += 1) {
        data[index] = index % 3 === 0 ? 0.25 : 0;
      }

      const selection = createSelectionFromMask(width, height, data);
      useEditorStore.getState().setSelectionDirect(selection, 'Quick mask wiring selection');
      return selection;
    }

    it('pushes no history entry for the toggle itself', () => {
      useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Quick mask history probe'));
      const depthBefore = useEditorStore.getState().history.undoStack.length;

      expect(useEditorStore.getState().toggleQuickMask()).toBe('entered');
      expect(useEditorStore.getState().toggleQuickMask()).toBe('exited');
      expect(useEditorStore.getState().history.undoStack.length).toBe(depthBefore);
    });

    it('leaves the committed selection reference-identical across an enter/exit round trip', () => {
      useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Quick mask identity probe'));
      const selection = installSelection(8, 8);

      expect(useEditorStore.getState().document?.selection).toBe(selection);
      useEditorStore.getState().toggleQuickMask();
      useEditorStore.getState().toggleQuickMask();
      expect(useEditorStore.getState().document?.selection).toBe(selection);
    });

    it('resets when the user switches to a different document', () => {
      useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Quick mask first document'));
      useEditorStore.getState().toggleQuickMask();
      expect(useEditorStore.getState().quickMaskActive).toBe(true);

      useEditorStore.getState().setDocument(createBlankDocument(4, 4, 'Quick mask second document'));
      expect(useEditorStore.getState().quickMaskActive).toBe(false);
    });

    it('resets when the user creates a new document', () => {
      useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Quick mask before new'));
      useEditorStore.getState().toggleQuickMask();
      expect(useEditorStore.getState().quickMaskActive).toBe(true);

      useEditorStore.getState().newDocument(4, 4, 'transparent');
      expect(useEditorStore.getState().quickMaskActive).toBe(false);
    });

    it('is not flipped by undo or redo of a selection command', () => {
      useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Quick mask undo probe'));
      useEditorStore.getState().toggleQuickMask();
      expect(useEditorStore.getState().quickMaskActive).toBe(true);

      const selection = installSelection(8, 8);
      expect(useEditorStore.getState().document?.selection).toBe(selection);

      useEditorStore.getState().undo();
      expect(useEditorStore.getState().document?.selection).toBeNull();
      expect(useEditorStore.getState().quickMaskActive).toBe(true);

      useEditorStore.getState().redo();
      expect(useEditorStore.getState().document?.selection?.id).toBe(selection.id);
      expect(useEditorStore.getState().quickMaskActive).toBe(true);
    });

    it.each([false, true])('captures and atomically restores a tab with Quick Mask %s', (active) => {
      useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Retained Quick Mask tab'));
      installSelection(8, 8);
      if (active) useEditorStore.getState().toggleQuickMask();
      const retained = useEditorStore.getState().captureDocumentSession();
      expect(retained.quickMaskActive).toBe(active);

      useEditorStore.getState().setDocument(createBlankDocument(4, 4, 'Current Quick Mask tab'));
      if (!active) useEditorStore.getState().toggleQuickMask();
      const current = useEditorStore.getState().captureDocumentSession();
      expect(current.quickMaskActive).toBe(!active);

      const publications: ReturnType<typeof useEditorStore.getState>[] = [];
      const unsubscribe = useEditorStore.subscribe((state) => publications.push(state));
      try {
        useEditorStore.getState().restoreDocumentSession(retained);
      } finally {
        unsubscribe();
      }

      // No observer may see the restored tab with the previous tab's paint route,
      // history, dirty flag, layer selection, or pending thumbnail capture intent.
      expect(publications).toHaveLength(1);
      const published = publications[0]!;
      expect(published.quickMaskActive).toBe(active);
      expect(published.document).toBe(retained.document);
      expect(published.document?.selection).toBe(retained.document?.selection);
      expect(published.activeEditTarget).toEqual(retained.activeEditTarget);
      expect(published.selectedLayerIds).toEqual(retained.selectedLayerIds);
      expect(published.history).toBe(retained.history);
      expect(published.dirty).toBe(retained.dirty);
      expect(published.historyThumbnailCaptureTarget).toBeNull();
      expect(editorDocumentSessionsEqual(published.captureDocumentSession(), retained)).toBe(true);

      useEditorStore.getState().restoreDocumentSession(current);
      expect(useEditorStore.getState().quickMaskActive).toBe(!active);
      expect(editorDocumentSessionsEqual(useEditorStore.getState().captureDocumentSession(), current)).toBe(true);
    });

    it('rejects exact-session equality when only the Quick Mask route differs', () => {
      useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Quick Mask equality'));
      const inactive = useEditorStore.getState().captureDocumentSession();
      const active = { ...inactive, quickMaskActive: true };

      expect(editorDocumentSessionsEqual(inactive, { ...inactive })).toBe(true);
      expect(editorDocumentSessionsEqual(active, { ...active })).toBe(true);
      expect(editorDocumentSessionsEqual(inactive, active)).toBe(false);
      expect(editorDocumentSessionsEqual(active, inactive)).toBe(false);
    });

    it('restores the Quick Mask route with the exact source session after a reverted variant', async () => {
      useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Quick Mask variant source'));
      useEditorStore.getState().toggleQuickMask();
      const source = useEditorStore.getState().captureDocumentSession();

      await useEditorStore.getState().withRevertedDocumentState(() => {
        useEditorStore.getState().toggleQuickMask();
        installSelection(8, 8);
        expect(useEditorStore.getState().quickMaskActive).toBe(false);
      });

      expect(useEditorStore.getState().quickMaskActive).toBe(true);
      expect(editorDocumentSessionsEqual(useEditorStore.getState().captureDocumentSession(), source)).toBe(true);
      expect(useEditorStore.getState().automationDocumentIsolationActive).toBe(false);
      expect(useEditorStore.getState().automationIsolationQuarantine).toBeNull();
    });
  });
});
