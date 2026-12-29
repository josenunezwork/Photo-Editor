// @vitest-environment jsdom
//
// The review's footer is Delete… · Not Now · Restore, in that order on screen
// and in Tab order. With nothing checked,
// Delete… and Restore act on every offered checkpoint (the former Delete All
// Offered… and Restore All); with rows checked they act on those rows (the
// former Delete Selected… and Restore Selected). One offered checkpoint needs
// no choosing, so the selection controls appear only for two or more.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { dialogCloseMeta } from '@/lib/shell/dialogMeta';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import type { RecoveryReviewRow } from '@/ui/canvas/hooks/useRecoveryReview';
import { RECOVERY_REVIEW_COPY as copy, RECOVERY_SELECTED_DELETE_COPY as deleteCopy, RECOVERY_STARTUP_NOTICE_COPY, recoveryDismissalNote } from '@/ui/canvas/recoverySessionCopy';
import type { RecoveryCheckpointWitness } from '@/lib/platform/sessionRecovery';
import type { SelectedRecoveryDeletionRow } from '@/ui/canvas/selectedRecoveryDeletion';
import { RecoveryReviewDialog } from './RecoveryReviewDialog';

afterEach(cleanup);

function row(key: string, selected = false): RecoveryReviewRow {
  return { key, summary: key + ' · 10 × 10 · 1 layer', age: 'just now', mayMissLatestEdits: false, newerThanSave: false, selected, refreshIdentity: null };
}

function renderReview(rows: RecoveryReviewRow[], overrides: Partial<Parameters<typeof RecoveryReviewDialog>[0]> = {}) {
  const handlers = {
    onClose: vi.fn(), onRefresh: vi.fn(), onRestore: vi.fn(), onRestoreSelected: vi.fn(), onStopRestore: vi.fn(),
    onSelectionChange: vi.fn(), onReviewAllDeletion: vi.fn(), onReviewDeletion: vi.fn(), onLeaveDeletion: vi.fn(), onConfirmDeletion: vi.fn(),
  };
  render(<TooltipProvider><RecoveryReviewDialog inventory="read" notice={copy.inventoryRead} open phase="ready" rows={rows} {...handlers} {...overrides} /></TooltipProvider>);
  const dialog = screen.getByRole('dialog', { name: copy.label });
  const footerButtons = () => within(dialog).getAllByRole('button').filter((button) => button.closest('.border-t'));
  return { dialog, handlers, footerButtons };
}

describe('RecoveryReviewDialog', () => {
  it('sets the delete action alone on the far left, with Tab order matching what is seen', () => {
    const { dialog, footerButtons } = renderReview([row('only')]);
    const [del, notNow, restore] = footerButtons();
    expect(del!.textContent).toBe(deleteCopy.openAll);
    expect(notNow!.textContent).toBe(copy.notNow);
    expect(del!.className).toContain('mr-auto');
    for (const button of [del, notNow, restore]) expect(button!.className).not.toMatch(/(^|\s)order-/);
    expect(notNow!.className).not.toContain('mr-auto');
    expect(restore!.className).not.toContain('mr-auto');
    // DOM order is Tab order: every button in the dialog, Close first, then the footer left to right.
    const tabbable = within(dialog).getAllByRole('button').filter((button) => !button.hasAttribute('disabled'));
    expect(tabbable.indexOf(del!)).toBeLessThan(tabbable.indexOf(notNow!));
    expect(tabbable.indexOf(notNow!)).toBeLessThan(tabbable.indexOf(restore!));
    // Opening focus stays on the header's Close, not on Delete… now that it comes first in the footer.
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: dialogCloseMeta(copy.label).ariaLabel }));
  });

  it('offers one checkpoint without selection controls and acts on it as the whole offer', () => {
    const { dialog, handlers, footerButtons } = renderReview([row('only')]);
    expect(footerButtons().map((button) => button.textContent)).toEqual([deleteCopy.openAll, copy.notNow, 'Restore 1 Recovery Copy']);
    expect(within(dialog).queryByRole('checkbox')).toBeNull();
    expect(within(dialog).queryByRole('button', { name: copy.selectAll })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: copy.clearSelection })).toBeNull();
    expect(within(dialog).queryByText(copy.selectedCount(0))).toBeNull();
    expect(within(dialog).getByRole('list', { name: copy.identities }).querySelectorAll('li')).toHaveLength(1);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Restore 1 Recovery Copy' }));
    expect(handlers.onRestore).toHaveBeenCalledTimes(1);
    expect(handlers.onRestoreSelected).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: deleteCopy.openAll }));
    expect(handlers.onReviewAllDeletion).toHaveBeenCalledTimes(1);
    expect(handlers.onReviewDeletion).not.toHaveBeenCalled();
  });

  it('offers no Restore for copies that cannot be brought back here, and still offers their Delete', () => {
    const held: RecoveryReviewRow = { ...row('held'), limit: 'A newer version saved it.', cannotRestore: true };
    const { handlers, footerButtons } = renderReview([held]);
    const [del, , restore] = footerButtons();
    expect((restore as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(del!);
    expect(handlers.onReviewAllDeletion).toHaveBeenCalledTimes(1);
    cleanup();

    const mixed = renderReview([{ ...held, selected: true }, row('whole')]);
    fireEvent.click(mixed.footerButtons()[2]!);
    expect(mixed.handlers.onRestoreSelected).not.toHaveBeenCalled();
    expect(mixed.handlers.onRestore).not.toHaveBeenCalled();
  });

  it('does not restore under a late click on Delete, nor delete under a late click on Restore', () => {
    vi.useFakeTimers();
    try {
      const deletion = { identity: {}, rows: [{ key: 'a', summary: 'a', age: 'just now', witness: { checkpointId: 'c1' } as unknown as RecoveryCheckpointWitness, outcome: 'ready' as const }] };
      const handlers = { onClose: vi.fn(), onRefresh: vi.fn(), onRestore: vi.fn(), onRestoreSelected: vi.fn(), onStopRestore: vi.fn(),
        onSelectionChange: vi.fn(), onReviewAllDeletion: vi.fn(), onReviewDeletion: vi.fn(), onLeaveDeletion: vi.fn(), onConfirmDeletion: vi.fn() };
      const dialog = (deleting: boolean) => <TooltipProvider><RecoveryReviewDialog inventory="read" notice={null} open phase="ready" rows={[row('a')]}
        {...(deleting ? { deletion } : {})} {...handlers} /></TooltipProvider>;
      const view = render(dialog(false));
      for (const [deleting, name, acted] of [[true, deleteCopy.confirm(1), handlers.onConfirmDeletion], [false, copy.restoreLabel(0, 1), handlers.onRestore]] as const) {
        view.rerender(dialog(deleting));
        const button = screen.getByRole('button', { name });
        act(() => { vi.advanceTimersByTime(100); });
        expect(button.getAttribute('aria-disabled')).toBe('true');
        fireEvent.click(button);
        expect(acted).not.toHaveBeenCalled();
        act(() => { vi.advanceTimersByTime(700); });
        fireEvent.click(button);
        expect(acted).toHaveBeenCalledTimes(1);
      }
    } finally { vi.useRealTimers(); }
  });

  it('keeps keyboard focus off the primary when the dialog opens', () => {
    renderReview([row('only')]);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: dialogCloseMeta(copy.label).ariaLabel }));
  });

  it('acts on every offered row when nothing is checked, and on the checked rows otherwise', () => {
    const unchecked = renderReview([row('a'), row('b'), row('c')]);
    expect(within(unchecked.dialog).getAllByRole('checkbox')).toHaveLength(3);
    expect(within(unchecked.dialog).getByRole('button', { name: copy.selectAll })).toBeTruthy();
    expect(within(unchecked.dialog).getByText('3 recovery copies')).toBeTruthy();
    fireEvent.click(within(unchecked.dialog).getByRole('button', { name: 'Restore All 3' }));
    fireEvent.click(within(unchecked.dialog).getByRole('button', { name: deleteCopy.openAll }));
    expect(unchecked.handlers.onRestore).toHaveBeenCalledTimes(1);
    expect(unchecked.handlers.onReviewAllDeletion).toHaveBeenCalledTimes(1);
    expect(unchecked.handlers.onRestoreSelected).not.toHaveBeenCalled();
    expect(unchecked.handlers.onReviewDeletion).not.toHaveBeenCalled();
    cleanup();

    const checked = renderReview([row('a', true), row('b'), row('c', true)]);
    fireEvent.click(within(checked.dialog).getByRole('button', { name: 'Restore 2 Recovery Copies' }));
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

  it('keeps every caveat in a closed How it works disclosure and the success notice out of view', () => {
    const { dialog } = renderReview([row('only')]);
    const about = dialog.querySelector('details');
    expect(about?.open).toBe(false);
    // The copies come first; the small print follows them.
    expect(within(dialog).getByRole('list', { name: copy.identities }).compareDocumentPosition(about!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(about?.querySelector('summary')?.textContent).toBe(copy.about);
    for (const fact of [...copy.aboutFacts, recoveryDismissalNote]) expect(about?.textContent).toContain(fact);
    expect(within(dialog).getByRole('status').textContent).toBe('');
    expect(dialog.textContent).not.toContain(copy.inventoryRead);
  });

  it('keeps a failed read in view with Try Again beside the list heading', () => {
    const { dialog, handlers } = renderReview([], { inventory: 'unconfirmed', notice: copy.inventoryUnconfirmed });
    expect(within(dialog).getByRole('status').textContent).toBe(copy.inventoryUnconfirmed);
    fireEvent.click(within(dialog).getByRole('button', { name: copy.retryReading }));
    expect(handlers.onRefresh).toHaveBeenCalledTimes(1);
    expect(within(dialog).getByRole('button', { name: 'Restore' })).toHaveProperty('disabled', true);
    expect(within(dialog).getByRole('button', { name: deleteCopy.openAll })).toHaveProperty('disabled', true);
  });

  it('keeps Refresh under How it works while the list is healthy, and one count line with one selection button', () => {
    const { dialog, handlers, footerButtons } = renderReview([row('a', true), row('b')]);
    expect(footerButtons().some((button) => button.textContent === copy.refresh)).toBe(false);
    const refresh = within(dialog).getByRole('button', { name: copy.refresh });
    expect(refresh.closest('details')?.querySelector('summary')?.textContent).toBe(copy.about);
    fireEvent.click(refresh);
    expect(handlers.onRefresh).toHaveBeenCalledTimes(1);
    expect(within(dialog).getByText('2 recovery copies · 1 selected')).toBeTruthy();
    expect(within(dialog).getAllByRole('button', { name: /^(Select All|Clear Selection)$/ })).toHaveLength(1);
  });

  it('states every deletion fact in the Delete step: what goes, no undo, projects untouched, older ones kept', () => {
    const witness = { checkpointId: 'c1' } as unknown as RecoveryCheckpointWitness;
    const deletionRow = (key: string, deletable: boolean): SelectedRecoveryDeletionRow => ({
      key, summary: key + ' · 10 × 10', age: 'just now', witness: deletable ? witness : null, outcome: deletable ? 'ready' : 'unsupported',
    });
    const handlers = {
      onClose: vi.fn(), onRefresh: vi.fn(), onRestore: vi.fn(), onRestoreSelected: vi.fn(), onStopRestore: vi.fn(),
      onSelectionChange: vi.fn(), onReviewAllDeletion: vi.fn(), onReviewDeletion: vi.fn(), onLeaveDeletion: vi.fn(), onConfirmDeletion: vi.fn(),
    };
    render(<TooltipProvider><RecoveryReviewDialog inventory="read" notice={null} open phase="ready" rows={[row('a'), row('b'), row('old')]}
      deletion={{ identity: {}, rows: [deletionRow('a', true), deletionRow('b', true), deletionRow('old', false)] }} {...handlers} /></TooltipProvider>);
    const dialog = screen.getByRole('dialog', { name: deleteCopy.title });
    const text = dialog.textContent ?? '';
    expect(text).toContain('2 recovery copies will be deleted; 1 older recovery copy will be kept.');
    expect(text).toContain('deleted from this device');
    expect(text).toContain('cannot be undone');
    expect(text).toContain('Saved project files and Library snapshots are not affected');
    expect(text).toContain('can be restored but not deleted here');
    expect(text).toContain(deleteCopy.unsupportedHelp);
    expect(within(dialog).getByRole('button', { name: 'Delete 2 Recovery Copies' })).toBeTruthy();
    expect(deleteCopy.confirm(1)).toBe('Delete 1 Recovery Copy');
    expect(deleteCopy.confirm(0)).toBe('Delete');
    expect(text.split(deleteCopy.ready).length - 1).toBe(2);
    expect(text.split(deleteCopy.unsupported).length - 1).toBe(1);
  });

  it('counts what will be deleted and kept at the edges', () => {
    expect(deleteCopy.scope(2, 2)).toBe('2 recovery copies will be deleted.');
    expect(deleteCopy.scope(1, 1)).toBe('1 recovery copy will be deleted.');
    expect(deleteCopy.scope(3, 1)).toBe('1 recovery copy will be deleted; 2 older recovery copies will be kept.');
    expect(deleteCopy.scope(1, 0)).toBe('No recovery copies will be deleted; 1 older recovery copy will be kept.');
    expect(deleteCopy.settled(1, 2)).toBe('Deleted 1 of 2 recovery copies. Each result is listed below.');
  });

  it('names outcomes, not storage internals, in every recovery line', () => {
    const lines: string[] = [];
    const collect = (value: unknown): void => {
      if (typeof value === 'string') lines.push(value);
      else if (typeof value === 'function') {
        const call = value as (...args: unknown[]) => unknown;
        let out: unknown;
        try { out = call(2, 1, 1); } catch { out = call('Poster', 'just now'); }
        if (typeof out === 'string') lines.push(out);
      }
      else if (Array.isArray(value)) value.forEach(collect);
      else if (value && typeof value === 'object') Object.values(value).forEach(collect);
    };
    collect([copy, deleteCopy, RECOVERY_STARTUP_NOTICE_COPY]);
    expect(lines.length).toBeGreaterThan(40);
    for (const line of lines) expect(line).not.toMatch(/inventory|identit|\boffer(s|ed)?\b|validate|unsupported|legacy|recognized|pixel resource/i);
  });

  it('renders no nested overflow-y-auto scrollbox inside the dialog body in review or delete mode', () => {
    const { dialog } = renderReview([row('a'), row('b')]);
    const reviewScrollers = [...dialog.querySelectorAll<HTMLElement>('*')].filter((element) =>
      /(?:^|\s)(?:overflow-auto|overflow-y-auto|max-h-\[24vh\]|max-h-\[40vh\])/u.test(element.className),
    );
    expect(reviewScrollers).toHaveLength(1);
    expect(within(dialog).getByRole('region', { name: copy.identities }).className).not.toContain('overflow-y-auto');

    cleanup();
    const witness = { checkpointId: 'c1' } as unknown as RecoveryCheckpointWitness;
    const deletionRow: SelectedRecoveryDeletionRow = {
      key: 'a', summary: 'a · 10 × 10', age: 'just now', witness, outcome: 'ready',
    };
    const handlers = {
      onClose: vi.fn(), onRefresh: vi.fn(), onRestore: vi.fn(), onRestoreSelected: vi.fn(), onStopRestore: vi.fn(),
      onSelectionChange: vi.fn(), onReviewAllDeletion: vi.fn(), onReviewDeletion: vi.fn(), onLeaveDeletion: vi.fn(), onConfirmDeletion: vi.fn(),
    };
    render(<TooltipProvider><RecoveryReviewDialog inventory="read" notice={null} open phase="ready" rows={[row('a')]}
      deletion={{ identity: {}, rows: [deletionRow] }} {...handlers} /></TooltipProvider>);
    const deleteDialog = screen.getByRole('dialog', { name: deleteCopy.title });
    const deleteScrollers = [...deleteDialog.querySelectorAll<HTMLElement>('*')].filter((element) =>
      /(?:^|\s)(?:overflow-auto|overflow-y-auto|max-h-\[40vh\])/u.test(element.className),
    );
    expect(deleteScrollers).toHaveLength(1);
  });
});
