// @vitest-environment jsdom
//
// Controls in the Recover Autosaves dialog that stop applying (Select All once
// every row is checked, Clear Selection once none is, Restore / Delete… and the
// row checkboxes while a restore or deletion runs) stay focusable and say so
// with aria-disabled. A native disable would drop focus to <body>, outside the
// dialog's focus scope. A click on a guarded control does nothing: no second
// restore, no deletion review opened mid-run, no row flipped.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TooltipProvider } from '@/ui/primitives/Tooltip';
import type { RecoveryReviewRow } from '@/ui/canvas/hooks/useRecoveryReview';
import { RECOVERY_REVIEW_COPY as copy, RECOVERY_SELECTED_DELETE_COPY as deleteCopy } from '@/ui/canvas/recoverySessionCopy';
import type { SelectedRecoveryDeletionReview } from '@/ui/canvas/selectedRecoveryDeletion';
import { RecoveryReviewDialog } from './RecoveryReviewDialog';

afterEach(cleanup);

type Props = Parameters<typeof RecoveryReviewDialog>[0];

function row(key: string, selected = false): RecoveryReviewRow {
  return { key, summary: key + ' · 10 × 10 · 1 layer', age: 'just now', mayMissLatestEdits: false, newerThanSave: false, selected, refreshIdentity: null };
}

function setup(rows: RecoveryReviewRow[]) {
  const handlers = {
    onClose: vi.fn(), onRefresh: vi.fn(), onRestore: vi.fn(), onRestoreSelected: vi.fn(), onStopRestore: vi.fn(),
    onSelectionChange: vi.fn(), onReviewAllDeletion: vi.fn(), onReviewDeletion: vi.fn(), onLeaveDeletion: vi.fn(), onConfirmDeletion: vi.fn(),
  };
  const element = (overrides: Partial<Props>): ReactElement => <TooltipProvider><RecoveryReviewDialog inventory="read" notice={copy.inventoryRead} open phase="ready" rows={rows} {...handlers} {...overrides} /></TooltipProvider>;
  const view = render(element({}));
  const dialog = () => screen.getByRole('dialog');
  const rerender = (overrides: Partial<Props>) => view.rerender(element(overrides));
  return { handlers, dialog, rerender };
}

function expectGuarded(control: HTMLElement) {
  expect(document.activeElement).toBe(control);
  expect(control.getAttribute('aria-disabled')).toBe('true');
  expect((control as HTMLButtonElement | HTMLInputElement).disabled).toBe(false);
}

describe('RecoveryReviewDialog focus while controls stop applying', () => {
  it('turns the one selection button into Clear Selection once every row is checked, keeping focus', () => {
    const { handlers, dialog, rerender } = setup([row('a'), row('b')]);
    const toggle = within(dialog()).getByRole('button', { name: copy.selectAll });
    toggle.focus();
    fireEvent.click(toggle);
    expect(handlers.onSelectionChange).toHaveBeenCalledTimes(1);
    expect(handlers.onSelectionChange).toHaveBeenLastCalledWith(['a', 'b']);
    rerender({ rows: [row('a', true), row('b', true)] });
    expect(within(dialog()).queryByRole('button', { name: copy.selectAll })).toBeNull();
    expect(within(dialog()).getByRole('button', { name: copy.clearSelection })).toBe(toggle);
    expect(document.activeElement).toBe(toggle);
    fireEvent.click(toggle);
    expect(handlers.onSelectionChange).toHaveBeenCalledTimes(2);
    expect(handlers.onSelectionChange).toHaveBeenLastCalledWith([]);
  });

  it('keeps focus on the selection button when the dialog stops accepting changes, and ignores a click', () => {
    const { handlers, dialog, rerender } = setup([row('a', true), row('b', true)]);
    const clear = within(dialog()).getByRole('button', { name: copy.clearSelection });
    clear.focus();
    rerender({ phase: 'restoring' });
    expectGuarded(clear);
    fireEvent.click(clear);
    expect(handlers.onSelectionChange).not.toHaveBeenCalled();
  });

  it('keeps focus on Restore while restoring and never starts a second restore', () => {
    const { handlers, dialog, rerender } = setup([row('a', true), row('b')]);
    const restore = within(dialog()).getByRole('button', { name: 'Restore 1 Recovery Copy' });
    restore.focus();
    fireEvent.click(restore);
    expect(handlers.onRestoreSelected).toHaveBeenCalledTimes(1);
    rerender({ phase: 'restoring', rows: [row('a', true), row('b')] });
    expectGuarded(restore);
    fireEvent.click(restore);
    expect(handlers.onRestoreSelected).toHaveBeenCalledTimes(1);
    expect(handlers.onRestore).not.toHaveBeenCalled();
  });

  it('keeps focus on Delete… while busy and never opens a deletion review mid-run', () => {
    const { handlers, dialog, rerender } = setup([row('a', true), row('b')]);
    const del = within(dialog()).getByRole('button', { name: deleteCopy.openAll });
    del.focus();
    for (const phase of ['restoring', 'deleting', 'loading'] as const) {
      rerender({ phase, rows: [row('a', true), row('b')] });
      expectGuarded(del);
      fireEvent.click(del);
    }
    expect(handlers.onReviewDeletion).not.toHaveBeenCalled();
    expect(handlers.onReviewAllDeletion).not.toHaveBeenCalled();
    // Back to ready: one click opens the review for the checked row only, once.
    rerender({ phase: 'ready', rows: [row('a', true), row('b')] });
    expect(del.getAttribute('aria-disabled')).toBe('false');
    fireEvent.click(del);
    expect(handlers.onReviewDeletion).toHaveBeenCalledTimes(1);
    expect(handlers.onReviewAllDeletion).not.toHaveBeenCalled();
  });

  it('guards Restore and Delete… while the inventory is unconfirmed but rows are still shown', () => {
    const { handlers, dialog, rerender } = setup([row('a'), row('b')]);
    const restore = within(dialog()).getByRole('button', { name: 'Restore All 2' });
    restore.focus();
    rerender({ inventory: 'unconfirmed', rows: [row('a'), row('b')] });
    expectGuarded(restore);
    fireEvent.click(restore);
    fireEvent.click(within(dialog()).getByRole('button', { name: deleteCopy.openAll }));
    expect(handlers.onRestore).not.toHaveBeenCalled();
    expect(handlers.onReviewAllDeletion).not.toHaveBeenCalled();
  });

  it('keeps focus on a row checkbox while restoring and does not flip it', () => {
    const { handlers, dialog, rerender } = setup([row('a'), row('b')]);
    const [first] = within(dialog()).getAllByRole('checkbox') as HTMLInputElement[];
    first.focus();
    rerender({ phase: 'restoring', rows: [row('a'), row('b')] });
    expectGuarded(first);
    fireEvent.click(first);
    expect(first.checked).toBe(false);
    expect(handlers.onSelectionChange).not.toHaveBeenCalled();
  });

  it('ignores Delete in the deletion review while the deletion runs', () => {
    const deletion = { identity: {}, rows: [{ key: 'a', summary: 'a', age: 'just now', witness: null, outcome: 'ready' }] } as unknown as SelectedRecoveryDeletionReview;
    const { handlers, dialog, rerender } = setup([row('a', true), row('b')]);
    rerender({ deletion, phase: 'deleting', rows: [row('a', true), row('b')] });
    const confirm = within(dialog()).getByRole('button', { name: deleteCopy.confirm(0) });
    const cancel = within(dialog()).getByRole('button', { name: deleteCopy.cancel });
    for (const button of [confirm, cancel]) {
      expect(button.getAttribute('aria-disabled')).toBe('true');
      fireEvent.click(button);
      fireEvent.click(button);
    }
    expect(handlers.onConfirmDeletion).not.toHaveBeenCalled();
    expect(handlers.onLeaveDeletion).not.toHaveBeenCalled();
  });

  it('keeps Restore and Delete… natively disabled when there is nothing to act on', () => {
    const { dialog } = setup([]);
    expect(within(dialog()).getByRole('button', { name: 'Restore' })).toHaveProperty('disabled', true);
    expect(within(dialog()).getByRole('button', { name: deleteCopy.openAll })).toHaveProperty('disabled', true);
  });
});
