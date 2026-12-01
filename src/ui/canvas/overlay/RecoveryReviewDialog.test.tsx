// @vitest-environment jsdom
//
// The review's footer is Not Now · Delete… · Restore. With nothing checked,
// Delete… and Restore act on every offered checkpoint (the former Delete All
// Offered… and Restore All); with rows checked they act on those rows (the
// former Delete Selected… and Restore Selected). One offered checkpoint needs
// no choosing, so the selection controls appear only for two or more.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { dialogCloseMeta } from '@/lib/shell/dialogMeta';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import type { RecoveryReviewRow } from '@/ui/canvas/hooks/useRecoveryReview';
import { RECOVERY_REVIEW_COPY as copy, RECOVERY_SELECTED_DELETE_COPY as deleteCopy, recoveryDismissalNote } from '@/ui/canvas/recoverySessionCopy';
import { RecoveryReviewDialog } from './RecoveryReviewDialog';

afterEach(cleanup);

function row(key: string, selected = false): RecoveryReviewRow {
  return { key, summary: key + ' · 10 × 10 · 1 layer', age: 'just now', mayMissLatestEdits: false, selected, refreshIdentity: null };
}

function renderReview(rows: RecoveryReviewRow[], overrides: Partial<Parameters<typeof RecoveryReviewDialog>[0]> = {}) {
  const handlers = {
    onClose: vi.fn(), onRefresh: vi.fn(), onRestore: vi.fn(), onRestoreSelected: vi.fn(), onStopRestore: vi.fn(),
    onSelectionChange: vi.fn(), onReviewAllDeletion: vi.fn(), onReviewDeletion: vi.fn(), onLeaveDeletion: vi.fn(), onConfirmDeletion: vi.fn(),
  };
  render(<TooltipProvider><RecoveryReviewDialog inventory="read" notice={copy.inventoryRead} open phase="ready" rows={rows} {...handlers} {...overrides} /></TooltipProvider>);
  const dialog = screen.getByRole('dialog', { name: copy.label });
  const footerButtons = () => within(dialog).getAllByRole('button').filter((button) => button.closest('.sticky'));
  return { dialog, handlers, footerButtons };
}

describe('RecoveryReviewDialog', () => {
  it('offers one checkpoint without selection controls and acts on it as the whole offer', () => {
    const { dialog, handlers, footerButtons } = renderReview([row('only')]);
    expect(footerButtons().map((button) => button.textContent)).toEqual([copy.notNow, deleteCopy.openAll, 'Restore 1 Checkpoint']);
    expect(within(dialog).queryByRole('checkbox')).toBeNull();
    expect(within(dialog).queryByRole('button', { name: copy.selectAll })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: copy.clearSelection })).toBeNull();
    expect(within(dialog).queryByText(copy.selectedCount(0))).toBeNull();
    expect(within(dialog).getByRole('list', { name: copy.identities }).querySelectorAll('li')).toHaveLength(1);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Restore 1 Checkpoint' }));
    expect(handlers.onRestore).toHaveBeenCalledTimes(1);
    expect(handlers.onRestoreSelected).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: deleteCopy.openAll }));
    expect(handlers.onReviewAllDeletion).toHaveBeenCalledTimes(1);
    expect(handlers.onReviewDeletion).not.toHaveBeenCalled();
  });

  it('keeps keyboard focus off the primary when the dialog opens', () => {
    renderReview([row('only')]);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: dialogCloseMeta(copy.label).ariaLabel }));
  });

  it('acts on every offered row when nothing is checked, and on the checked rows otherwise', () => {
    const unchecked = renderReview([row('a'), row('b'), row('c')]);
    expect(within(unchecked.dialog).getAllByRole('checkbox')).toHaveLength(3);
    expect(within(unchecked.dialog).getByRole('button', { name: copy.selectAll })).toBeTruthy();
    expect(within(unchecked.dialog).getByText(copy.selectedCount(0))).toBeTruthy();
    fireEvent.click(within(unchecked.dialog).getByRole('button', { name: 'Restore All 3' }));
    fireEvent.click(within(unchecked.dialog).getByRole('button', { name: deleteCopy.openAll }));
    expect(unchecked.handlers.onRestore).toHaveBeenCalledTimes(1);
    expect(unchecked.handlers.onReviewAllDeletion).toHaveBeenCalledTimes(1);
    expect(unchecked.handlers.onRestoreSelected).not.toHaveBeenCalled();
    expect(unchecked.handlers.onReviewDeletion).not.toHaveBeenCalled();
    cleanup();

    const checked = renderReview([row('a', true), row('b'), row('c', true)]);
    fireEvent.click(within(checked.dialog).getByRole('button', { name: 'Restore 2 Checkpoints' }));
    fireEvent.click(within(checked.dialog).getByRole('button', { name: deleteCopy.openAll }));
    expect(checked.handlers.onRestoreSelected).toHaveBeenCalledTimes(1);
    expect(checked.handlers.onReviewDeletion).toHaveBeenCalledTimes(1);
    expect(checked.handlers.onRestore).not.toHaveBeenCalled();
    expect(checked.handlers.onReviewAllDeletion).not.toHaveBeenCalled();
  });

  it('closes through Not Now exactly as through the header close, and describes what closing leaves', () => {
    const { dialog, handlers } = renderReview([row('only')]);
    const notNow = within(dialog).getByRole('button', { name: copy.notNow });
    expect(notNow.getAttribute('aria-describedby')).toBeTruthy();
    expect(document.getElementById(notNow.getAttribute('aria-describedby')!)?.textContent).toBe(recoveryDismissalNote);
    fireEvent.click(notNow);
    expect(handlers.onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(within(dialog).getByRole('button', { name: dialogCloseMeta(copy.label).ariaLabel }));
    expect(handlers.onClose).toHaveBeenCalledTimes(2);
  });

  it('keeps every caveat in a closed About recovery disclosure and the success notice out of view', () => {
    const { dialog } = renderReview([row('only')]);
    const about = dialog.querySelector('details');
    expect(about?.open).toBe(false);
    expect(about?.querySelector('summary')?.textContent).toBe(copy.about);
    for (const fact of [...copy.aboutFacts, recoveryDismissalNote]) expect(about?.textContent).toContain(fact);
    expect(within(dialog).getByRole('status').textContent).toBe('');
    expect(dialog.textContent).not.toContain(copy.inventoryRead);
  });

  it('keeps a failed read in view with Retry Reading beside the list heading', () => {
    const { dialog, handlers } = renderReview([], { inventory: 'unconfirmed', notice: copy.inventoryUnconfirmed });
    expect(within(dialog).getByRole('status').textContent).toBe(copy.inventoryUnconfirmed);
    fireEvent.click(within(dialog).getByRole('button', { name: copy.retryReading }));
    expect(handlers.onRefresh).toHaveBeenCalledTimes(1);
    expect(within(dialog).getByRole('button', { name: 'Restore' })).toHaveProperty('disabled', true);
    expect(within(dialog).getByRole('button', { name: deleteCopy.openAll })).toHaveProperty('disabled', true);
  });

  it('refreshes from the small control beside the list heading', () => {
    const { dialog, handlers, footerButtons } = renderReview([row('a'), row('b')]);
    expect(footerButtons().some((button) => button.textContent === copy.refresh)).toBe(false);
    fireEvent.click(within(dialog).getByRole('button', { name: copy.refresh }));
    expect(handlers.onRefresh).toHaveBeenCalledTimes(1);
  });
});
