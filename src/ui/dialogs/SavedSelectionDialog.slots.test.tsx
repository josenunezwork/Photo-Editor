// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createSelectionFromMask } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';

/**
 * IMP18-E review fix: `load-saved-selection` addresses a stored selection by
 * 1-based ordinal into `savedSelectionsForDocument`, and until now no surface in
 * the product ever showed that ordinal — a person writing “Load saved selection
 * 2” had to guess the number the goal proof then treats as authoritative.
 *
 * These cases pin the number to the same array the agent executor indexes, and
 * pin it to renumber after a delete, which is exactly when a remembered ordinal
 * goes stale.
 */

// Radix Select renders its options into a portal that only exists while the
// listbox is open. The slot label is a pure derivation from store order, so the
// primitives are stood in for as plain markup and the labels are read directly.
vi.mock('@/ui/primitives', () => ({
  Dialog: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  DialogButtons: () => null,
  Select: ({ options }: { options: ReadonlyArray<{ label: string; value: string }> }) => (
    <ul data-testid="stored-selection-options">
      {options.map((option) => <li key={option.value}>{option.label}</li>)}
    </ul>
  ),
  ToggleGroup: () => null,
}));

const { SavedSelectionDialog } = await import('./SavedSelectionDialog');

const DOCUMENT_ID = 'slot-document';

function park(name: string, offset: number) {
  const store = useEditorStore.getState();
  const document = store.document!;
  const data = new Float32Array(4 * 3);
  data[offset] = 1;
  data[offset + 1] = 1;
  store.setDocument({ ...document, selection: createSelectionFromMask(4, 3, data) });
  expect(useEditorStore.getState().saveActiveSelection(name)).toBe('saved');
}

function slotLabels(): string[] {
  return Array.from(screen.getByTestId('stored-selection-options').querySelectorAll('li'))
    .map((entry) => entry.textContent ?? '');
}

/** The executor's own lookup: `savedSelectionsForDocument(id)[slot - 1]`. */
function agentEntryAtSlot(slot: number) {
  return useEditorStore.getState().savedSelectionsForDocument(DOCUMENT_ID)[slot - 1] ?? null;
}

beforeEach(() => {
  useEditorStore.setState({ savedSelections: {} });
  useEditorStore.getState().setDocument(createDocument({ height: 3, id: DOCUMENT_ID, name: 'Photo', width: 4 }));
  park('Sky', 0);
  park('Face', 4);
  park('Shirt', 8);
  useEditorStore.getState().openSavedSelectionDialog('load');
});

afterEach(() => {
  cleanup();
  useEditorStore.getState().openSavedSelectionDialog(null);
  useEditorStore.setState({ savedSelections: {} });
  useEditorStore.getState().setDocument(null);
});

describe('SavedSelectionDialog slot ordinals', () => {
  it('labels every stored selection with the slot number the agent addresses', () => {
    render(<SavedSelectionDialog />);

    const labels = slotLabels();

    expect(labels).toHaveLength(3);

    for (const slot of [1, 2, 3]) {
      const entry = agentEntryAtSlot(slot);

      expect(entry).not.toBeNull();
      expect(labels[slot - 1]).toMatch(new RegExp('^Slot ' + slot.toString() + ' · ' + entry!.name + ' — '));
    }
  });

  it('renumbers after a delete, so the shown ordinal is never the stale one', () => {
    expect(agentEntryAtSlot(2)?.name).toBe('Face');

    const sky = agentEntryAtSlot(1)!;

    expect(useEditorStore.getState().deleteSavedSelection(sky.id)).toBe('deleted');
    render(<SavedSelectionDialog />);

    // The user who remembers Face as “the second one I saved” is now told, on
    // the surface they load from, that Face is slot 1 and Shirt is slot 2.
    expect(agentEntryAtSlot(2)?.name).toBe('Shirt');
    expect(slotLabels()[0]).toMatch(/^Slot 1 · Face — /u);
    expect(slotLabels()[1]).toMatch(/^Slot 2 · Shirt — /u);
  });

  it('names the addressable slot in the stored-selection readout', () => {
    render(<SavedSelectionDialog />);

    expect(screen.getByText(/^Slot 1 · “Sky” · /u)).toBeTruthy();
    expect(screen.getByText(/address this as slot 1\./u)).toBeTruthy();
  });
});
