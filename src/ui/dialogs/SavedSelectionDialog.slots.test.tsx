// @vitest-environment jsdom
import { readFileSync } from 'node:fs';

import { cleanup, render, screen, within } from '@testing-library/react';
import { fireEvent } from '@testing-library/dom';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { MAX_SAVED_SELECTIONS_PER_DOCUMENT, nextSavedSelectionName } from '@/model/SavedSelection';
import { createSelectionFromMask } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';

import {
  SAVED_SELECTION_REPLACE_WARNING,
  SAVED_SELECTION_STORED_HEADING,
  SAVED_SELECTION_STORED_LABEL,
  savedSelectionCapacityLabel,
  savedSelectionOptionLabel,
  savedSelectionSavesAsLine,
  savedSelectionSlotLine,
} from './savedSelectionDialogCopy';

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
  Checkbox: ({ label, ...props }: { label: ReactNode; checked?: boolean; disabled?: boolean; id?: string; onChange?: (event: React.ChangeEvent<HTMLInputElement>) => void }) => (
    <label><input {...props} type="checkbox" />{label}</label>
  ),
  Dialog: ({ children }: { children?: ReactNode }) => <div role="dialog">{children}</div>,
  // The action label is derived from the typed name — Save or Replace — so the
  // stub has to render it. It stayed `null` while the label was a constant.
  DialogButtons: ({ actionLabel, disabled }: { actionLabel: string; disabled?: boolean }) => (
    <button disabled={disabled} type="submit">{actionLabel}</button>
  ),
  Select: ({ disabled, label, onChange, options, value }: { disabled?: boolean; label: string; onChange?: (value: string) => void; options: ReadonlyArray<{ label: string; value: string }>; value: string }) => (
    <select aria-label={label} disabled={disabled} onChange={(event) => onChange?.(event.currentTarget.value)} value={value}>
      {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  ),
  ToggleGroup: () => null,
}));

const { SavedSelectionDialog } = await import('./SavedSelectionDialog');

const DOCUMENT_ID = 'slot-document';

function park(name: string, offset: number) {
  const store = useEditorStore.getState();
  const data = new Float32Array(4 * 3);
  data[offset] = 1;
  data[offset + 1] = 1;
  store.setSelectionDirect(createSelectionFromMask(4, 3, data));
  expect(useEditorStore.getState().saveActiveSelection(name)).toBe('saved');
}

function slotLabels(): string[] {
  return Array.from(screen.getByRole('combobox', { name: 'Stored selection' }).querySelectorAll('option'))
    .map((entry) => entry.textContent ?? '');
}

/** The executor's own lookup: `savedSelectionsForDocument(id)[slot - 1]`. */
function agentEntryAtSlot(slot: number) {
  return useEditorStore.getState().savedSelectionsForDocument(DOCUMENT_ID)[slot - 1] ?? null;
}

beforeEach(() => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (this: HTMLElement) {
    return (this.isConnected && !this.closest('[hidden], [inert]') ? [new DOMRect(0, 0, 800, 600)] : []) as unknown as DOMRectList;
  });
  const canvas = document.createElement('div');
  canvas.id = 'canvas-workspace';
  document.body.append(canvas);
  useEditorStore.setState({ hubOpen: false });
  useEditorStore.setState({ savedSelections: {} });
  useEditorStore.getState().setDocument(createDocument({ height: 3, id: DOCUMENT_ID, name: 'Photo', width: 4 }));
  park('Sky', 0);
  park('Face', 4);
  park('Shirt', 8);
  useEditorStore.getState().openSavedSelectionDialog('load');
});

afterEach(() => {
  cleanup();
  document.getElementById('canvas-workspace')?.remove();
  vi.restoreAllMocks();
  useEditorStore.getState().openSavedSelectionDialog(null);
  useEditorStore.setState({ savedSelections: {} });
  useEditorStore.getState().setDocument(null);
});

describe('SavedSelectionDialog slot ordinals', () => {
  it('lists stored selections cleanly in store order and keeps each addressable slot in Details for support', async () => {
    render(<SavedSelectionDialog />);

    const source = await screen.findByRole('combobox', { name: 'Stored selection' });
    const labels = slotLabels();

    expect(labels).toHaveLength(3);

    for (const slot of [1, 2, 3]) {
      const entry = agentEntryAtSlot(slot);

      expect(entry).not.toBeNull();
      expect(labels[slot - 1]).toBe(`${entry!.name} · ${entry!.bounds.w.toString()} × ${entry!.bounds.h.toString()}`);
      expect(labels[slot - 1]).not.toMatch(/Slot |RLE|raw|KB/u);

      fireEvent.change(source, { target: { value: entry!.id } });
      const details = screen.getByText('Details for support').closest('details')!;
      expect(details.open).toBe(false);
      expect(within(details).getByText(`Slot ${slot.toString()}`)).toBeTruthy();
      expect(within(details).getByText(new RegExp(`address this as slot ${slot.toString()}\\.`, 'u'))).toBeTruthy();
    }
  });

  it('renumbers after a delete, so the shown ordinal is never the stale one', async () => {
    expect(agentEntryAtSlot(2)?.name).toBe('Face');

    const sky = agentEntryAtSlot(1)!;

    expect(useEditorStore.getState().deleteSavedSelection(sky.id)).toBe('deleted');
    useEditorStore.getState().openSavedSelectionDialog('load');
    render(<SavedSelectionDialog />);

    // The user who remembers Face as “the second one I saved” is now told, in
    // Details for support, that Face is slot 1 and Shirt is slot 2.
    const source = await screen.findByRole('combobox', { name: 'Stored selection' });
    expect(agentEntryAtSlot(2)?.name).toBe('Shirt');
    expect(slotLabels()[0]).toBe('Face · 2 × 1');
    expect(slotLabels()[1]).toBe('Shirt · 2 × 1');

    const details = screen.getByText('Details for support').closest('details')!;
    expect(within(details).getByText('Slot 1')).toBeTruthy();
    expect(within(details).getByText(/address this as slot 1\./u)).toBeTruthy();

    fireEvent.change(source, { target: { value: agentEntryAtSlot(2)!.id } });
    expect(within(details).getByText('Slot 2')).toBeTruthy();
    expect(within(details).getByText(/address this as slot 2\./u)).toBeTruthy();
  });

  it('keeps the source picker clean and moves the slot address and technical mask summary into Details for support', async () => {
    render(<SavedSelectionDialog />);

    const source = await screen.findByRole('combobox', { name: 'Stored selection' });
    const entry = agentEntryAtSlot(1)!;
    const legacyLabel = savedSelectionOptionLabel(entry, 1);

    expect(within(source).getByRole('option', { name: 'Sky · 2 × 1' })).toBeTruthy();
    expect(screen.queryByText(legacyLabel, { selector: 'p' })).toBeNull();
    const details = screen.getByText('Details for support').closest('details')!;
    expect(details.open).toBe(false);
    expect(within(details).getByText(/address this as slot 1\./u)).toBeTruthy();
    expect(within(details).getByText(/2 × 1 · raw · 1 KB/u)).toBeTruthy();
  });
});

/*
 * Save mode used to be a bare Name field. The stored list was gated OUT of it,
 * so the taken names were invisible on the only surface that can take them; a
 * same-name save replaced that entry permanently, beside History and beyond
 * Undo, and said nothing; and the eight-entry cap announced itself at submit.
 */
describe('SavedSelectionDialog save mode states what it will do', () => {
  function openSave(): void {
    useEditorStore.getState().openSavedSelectionDialog('save');
  }

  function typeName(value: string): void {
    fireEvent.change(screen.getByLabelText('Name'), { target: { value } });
  }

  function storedEntries() {
    return useEditorStore.getState().savedSelectionsForDocument(DOCUMENT_ID);
  }

  it('shows the stored list read-only, against the cap, above the field that can overwrite it', () => {
    openSave();
    render(<SavedSelectionDialog />);

    expect(screen.getByText(SAVED_SELECTION_STORED_HEADING)).toBeTruthy();
    expect(screen.getByText(savedSelectionCapacityLabel(3))).toBeTruthy();

    const entries = storedEntries();

    for (const [index, entry] of entries.entries()) {
      // The same line Load mode offers, so a name is never a guess.
      expect(screen.getByText(savedSelectionOptionLabel(entry, index + 1))).toBeTruthy();
    }

    // Read-only: the list is not a second control that can change the store.
    expect(screen.queryByRole('button', { name: /^Slot /u })).toBeNull();
    // And no stray "Stored selection" readout naming a row the user never
    // picked: save mode has no Source control to pick one with.
    expect(screen.queryByText(SAVED_SELECTION_STORED_LABEL)).toBeNull();
  });

  it('names the slot a colliding name would replace, and calls the action Replace', () => {
    openSave();
    render(<SavedSelectionDialog />);

    typeName('Face');

    expect(screen.getByText(savedSelectionSlotLine(storedEntries()[1], 2))).toBeTruthy();
    expect(screen.getByText(SAVED_SELECTION_REPLACE_WARNING)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Replace Selection' })).toBeTruthy();

    // The store NORMALIZES before it compares — it trims AND collapses inner
    // whitespace — so a form that compared the raw trimmed string would promise
    // a new slot while the store replaced an old one.
    typeName('  Face  ');
    expect(screen.getByRole('button', { name: 'Replace Selection' })).toBeTruthy();

    park('Left eye', 0);
    cleanup();
    openSave();
    render(<SavedSelectionDialog />);
    typeName('Left  eye');
    expect(screen.getByText(savedSelectionSlotLine(storedEntries()[3], 4))).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Replace Selection' })).toBeTruthy();
  });

  it('names the auto-number an empty field will take, and keeps the action Save', () => {
    openSave();
    render(<SavedSelectionDialog />);

    expect(screen.getByText(savedSelectionSavesAsLine(nextSavedSelectionName(storedEntries())))).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save Selection' })).toBeTruthy();

    typeName('Hair');
    expect(screen.getByText(savedSelectionSavesAsLine('Hair'))).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save Selection' })).toBeTruthy();
  });

  it('states the cap before the submit that would hit it', () => {
    for (let index = storedEntries().length; index < MAX_SAVED_SELECTIONS_PER_DOCUMENT; index += 1) {
      park('Filler ' + index.toString(), 0);
    }

    expect(storedEntries()).toHaveLength(MAX_SAVED_SELECTIONS_PER_DOCUMENT);
    openSave();
    render(<SavedSelectionDialog />);

    typeName('Something new');
    expect(screen.getByText(savedSelectionCapacityLabel(MAX_SAVED_SELECTIONS_PER_DOCUMENT))).toBeTruthy();
    // The reason the store would return, shown before it is returned.
    expect(screen.getByText(/Only 8 selections can be stored per document\./u)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Save Selection' }) as HTMLButtonElement).disabled).toBe(true);

    // Replacing a stored name still fits, and the form says so.
    typeName('Sky');
    expect(screen.queryByText(/Only 8 selections can be stored per document\./u)).toBeNull();
    expect((screen.getByRole('button', { name: 'Replace Selection' }) as HTMLButtonElement).disabled).toBe(false);
  });
});

// UX9 G9. Every ToggleGroup in SavedSelectionDialog was 28 px tall on a touch screen, half
// the 44 px this dialog's own buttons honour. The primitive's default stays put
// for the 40 px tool options bar, so each dialog call site opts in explicitly —
// and a new group added later has to opt in too.
describe('SavedSelectionDialog coarse-pointer targets', () => {
  it('opts every one of its toggle groups into the 44px floor', () => {
    const source = readFileSync('src/ui/dialogs/SavedSelectionDialog.tsx', 'utf8');
    const groups = source.split('<ToggleGroup').slice(1);

    expect(groups.length).toBe(1);
    for (const group of groups) {
      expect(group.slice(0, group.indexOf('/>'))).toContain('coarse="floor"');
    }
  });
});
