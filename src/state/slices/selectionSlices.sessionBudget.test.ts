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
import { describe, expect, it } from 'vitest';

import { createBlankDocument, setDocumentSelection, type Document } from '@/model/Document';
import { createSelectionFromMask, type Selection } from '@/model/Selection';
import {
  MAX_SAVED_SELECTION_DOCUMENT_BYTES,
  MAX_SAVED_SELECTION_SESSION_BYTES,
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

/**
 * A record that *claims* `bytes` of allocation without allocating it, by
 * pointing at a resizable buffer whose maximum capacity is the charge. The
 * retained-byte rule bills what a buffer may grow to, so this is an honest
 * stand-in for a real payload of that size and costs 16 bytes to make.
 */
function heavyRecord(id: string, bytes: number): SavedSelection {
  // `Reflect.construct` because the ES2022 lib has no resizable-buffer
  // constructor signature; the runtime does. Matches `Selection.memory.test.ts`.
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
