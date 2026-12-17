// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface SelectStubProps {
  readonly disabled?: boolean;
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
  Checkbox: ({ label, ...props }: { label: ReactNode; checked?: boolean; disabled?: boolean; id?: string; onChange?: (event: React.ChangeEvent<HTMLInputElement>) => void }) => (
    <label><input {...props} type="checkbox" />{label}</label>
  ),
  Dialog: ({ children }: { children?: ReactNode }) => <div role="dialog">{children}</div>,
  DialogButtons: ({ actionLabel }: { actionLabel: string }) => (
    <button type="submit">{actionLabel}</button>
  ),
  Select: ({ disabled, label, onChange, options, value }: SelectStubProps) => (
    <select
      aria-label={label}
      disabled={disabled}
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
import { SAVED_SELECTION_LOAD_REVIEW_COPY } from './saved-selection-reuse-lazy/savedSelectionLoadReviewCopy';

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
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (this: HTMLElement) {
    return (this.isConnected && !this.closest('[hidden], [inert]') ? [new DOMRect(0, 0, 800, 600)] : []) as unknown as DOMRectList;
  });
  const canvas = document.createElement('div');
  canvas.id = 'canvas-workspace';
  document.body.append(canvas);
  useEditorStore.setState({ hubOpen: false });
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
  document.getElementById('canvas-workspace')?.remove();
  vi.restoreAllMocks();
  useEditorStore.getState().openSavedSelectionDialog(null);
  useEditorStore.setState({ savedSelections: {} });
  useEditorStore.getState().setDocument(null);
});

describe('QR1a SavedSelectionDialog hook firing discipline', () => {
  it('preserves choices through unrelated updates and retires metadata drift until a new visit', async () => {
    const user = userEvent.setup();
    render(<SavedSelectionDialog />);

    const source = await screen.findByRole('combobox', {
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
    expect(source.disabled).toBe(true);
    expect(source.value).toBe(second.id);
    expect(screen.queryByRole('button', { name: SAVED_SELECTION_LOAD_REVIEW_COPY.apply })).toBeNull();
    expect(useEditorStore.getState().savedSelectionDialogRequest).toBeNull();
    // A fresh mode visit seeds choices from current metadata rather than the retired review.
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
