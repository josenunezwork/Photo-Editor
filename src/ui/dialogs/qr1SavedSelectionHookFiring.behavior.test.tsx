// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface SelectStubProps {
  readonly label: string;
  readonly onChange?: (value: string) => void;
  readonly options: ReadonlyArray<{ label: string; value: string }>;
  readonly value: string;
}

interface ToggleGroupStubProps {
  readonly items: ReadonlyArray<{ label: string; value: string }>;
  readonly label: string;
  readonly onValueChange?: (value: string) => void;
  readonly value: string;
}

vi.mock('@/ui/primitives', () => ({
  Dialog: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  DialogButtons: ({ actionLabel }: { actionLabel: string }) => (
    <button type="submit">{actionLabel}</button>
  ),
  Select: ({ label, onChange, options, value }: SelectStubProps) => (
    <select
      aria-label={label}
      onChange={(event) => onChange?.(event.currentTarget.value)}
      value={value}
    >
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  ),
  ToggleGroup: ({
    items,
    label,
    onValueChange,
    value,
  }: ToggleGroupStubProps) => (
    <div aria-label={label} role="group">
      {items.map((item) => (
        <button
          aria-pressed={item.value === value}
          key={item.value}
          onClick={() => onValueChange?.(item.value)}
          type="button"
        >
          {item.label}
        </button>
      ))}
    </div>
  ),
}));

import { createDocument } from '@/model/Document';
import type { SavedSelection } from '@/model/SavedSelection';
import { useEditorStore } from '@/state/editorStore';

import { SavedSelectionDialog } from './SavedSelectionDialog';

const DOCUMENT_ID = 'qr1-saved-selection-hook-pin';

function savedSelection(id: string, name: string): SavedSelection {
  return {
    bounds: { h: 1, w: 1, x: 0, y: 0 },
    data: new Uint8Array([255]),
    encoding: 'raw8',
    feather: 0,
    height: 2,
    id,
    name,
    width: 2,
  };
}

const first = savedSelection('selection-first', 'First');
const second = savedSelection('selection-second', 'Second');

beforeEach(() => {
  useEditorStore.getState().setDocument(
    createDocument({
      height: 2,
      id: DOCUMENT_ID,
      name: 'Saved selection hook pin',
      width: 2,
    }),
  );
  useEditorStore.setState({
    savedSelections: { [DOCUMENT_ID]: [first, second] },
  });
  useEditorStore.getState().openSavedSelectionDialog('load');
});

afterEach(() => {
  cleanup();
  useEditorStore.getState().openSavedSelectionDialog(null);
  useEditorStore.setState({ savedSelections: {} });
  useEditorStore.getState().setDocument(null);
});

describe('QR1a SavedSelectionDialog hook firing discipline', () => {
  it('preserves choices through unrelated updates and retires metadata drift until a new visit', async () => {
    const user = userEvent.setup();
    render(<SavedSelectionDialog />);

    const source = screen.getByRole('combobox', {
      name: 'Stored selection',
    }) as HTMLSelectElement;
    const invert = screen.getByRole('checkbox', {
      name: 'Invert the stored selection before combining',
    }) as HTMLInputElement;

    await user.selectOptions(source, second.id);
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await user.click(invert);
    expect(source.value).toBe(second.id);
    expect(screen.getByRole('button', { name: 'Add' }).getAttribute('aria-pressed')).toBe('true');
    expect(invert.checked).toBe(true);

    act(() => { useEditorStore.setState({ savedProjectName: 'updated.gimpshop' }); });
    expect(source.value).toBe(second.id);
    expect(screen.getByRole('button', { name: 'Add' }).getAttribute('aria-pressed')).toBe('true');
    expect(invert.checked).toBe(true);

    act(() => {
      useEditorStore.setState({ savedSelections: { [DOCUMENT_ID]: [first, second, savedSelection('selection-third', 'Third')] } });
    });
    expect(screen.queryByRole('combobox', { name: 'Stored selection' })).toBeNull();
    expect(useEditorStore.getState().savedSelectionDialogRequest).toBeNull();
    // A direct truthy-mode transition keeps the component mounted; mode itself
    // must therefore be the reset trigger rather than an incidental remount.
    act(() => useEditorStore.getState().openSavedSelectionDialog('delete'));
    await waitFor(() => {
      expect(
        (screen.getByRole('combobox', {
          name: 'Stored selection',
        }) as HTMLSelectElement).value,
      ).toBe(first.id);
    });
    act(() => useEditorStore.getState().openSavedSelectionDialog('load'));

    await waitFor(() => {
      expect(
        (screen.getByRole('combobox', {
          name: 'Stored selection',
        }) as HTMLSelectElement).value,
      ).toBe(first.id);
    });
    expect(screen.getByRole('button', { name: 'Replace' }).getAttribute('aria-pressed')).toBe('true');
    expect(
      (screen.getByRole('checkbox', {
        name: 'Invert the stored selection before combining',
      }) as HTMLInputElement).checked,
    ).toBe(false);
  });
});
