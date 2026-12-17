// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Dialog, TooltipProvider } from '@/ui/primitives';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { PROJECT_ARCHIVE_RECEIPT_COPY as COPY } from '@/ui/projects/projectArchiveReceiptCopy';
import type { ProjectArchiveReceipt } from '@/ui/projects/projectArchiveReceiptModel';

import { ProjectArchiveReceiptDialog } from './ProjectArchiveReceiptDialog';

afterEach(cleanup);

function makeReceipt(overrides: Partial<ProjectArchiveReceipt> = {}): ProjectArchiveReceipt {
  return {
    projectName: 'Studio Ceramics Fall',
    filename: 'Studio Ceramics Fall.gimpshoproj',
    byteCount: 221_184,
    includedCount: 2,
    excludedCount: 0,
    snapshotCount: 1,
    originalFileCount: 1,
    detailsAvailable: true,
    requestStatus: 'requested',
    rows: [
      {
        kind: 'included',
        id: 'library-doc-ref-32ee5677-5493-4760-ad9e-387749e6c25c',
        title: 'ceramic-bowl-01',
        sourceKind: 'snapshot',
        width: 960,
        height: 720,
      },
      {
        kind: 'included',
        id: 'library-doc-ref-6c09e801-e4aa-4ffc-b0ce-94c65482abc2',
        title: 'ceramic-mug-02',
        sourceKind: 'handle',
        width: 1200,
        height: 900,
      },
    ],
    ...overrides,
  };
}

function renderInHostDialog(
  receipt: ProjectArchiveReceipt = makeReceipt(),
  props: Partial<{
    recoveryAvailable: boolean;
    exportAvailable: boolean;
    onClose: () => void;
    onRecover: (opener: HTMLButtonElement) => void;
    onExport: (opener: HTMLButtonElement) => void;
  }> = {},
) {
  const onClose = props.onClose ?? vi.fn();
  const onRecover = props.onRecover ?? vi.fn();
  const onExport = props.onExport ?? vi.fn();

  render(
    <TooltipProvider>
      <Dialog onOpenChange={(open) => { if (!open) onClose(); }} open title={COPY.title}>
        <ProjectArchiveReceiptDialog
          exportAvailable={props.exportAvailable ?? true}
          onClose={onClose}
          onExport={onExport}
          onRecover={onRecover}
          receipt={receipt}
          recoveryAvailable={props.recoveryAvailable ?? false}
        />
      </Dialog>
    </TooltipProvider>,
  );

  return { onClose, onRecover, onExport };
}

describe('ProjectArchiveReceiptDialog', () => {
  it('renders counts in a DialogStatRow, shows photo names with source chips, and keeps raw UUIDs out of the main view', () => {
    renderInHostDialog();

    const dialog = screen.getByRole('dialog', { name: COPY.title });
    const tile = dialog.querySelector('[data-dialog-icon-tile]');
    expect(tile?.getAttribute('data-dialog-icon-tile')).toBe('success');

    const stats = within(dialog).getByLabelText('Backup totals');
    expect(stats.textContent).toContain('2');
    expect(stats.textContent).toContain('0');
    expect(stats.textContent).toContain('216 KB');

    const includedRegion = within(dialog).getByRole('region', { name: COPY.included });
    expect(includedRegion.textContent).toContain('ceramic-bowl-01');
    expect(includedRegion.textContent).toContain(COPY.snapshot);
    expect(includedRegion.textContent).toContain('ceramic-mug-02');
    expect(includedRegion.textContent).toContain(COPY.original);
    // Raw internal library-doc-ref UUIDs must never appear in the main photo list.
    expect(includedRegion.textContent).not.toContain('library-doc-ref-');

    // Support references and disclaimer prose stay tucked inside the closed Backup details disclosure.
    const detailsEl = dialog.querySelector('details') as HTMLDetailsElement | null;
    expect(detailsEl).not.toBeNull();
    expect(detailsEl?.open).toBe(false);
    expect(detailsEl?.textContent).toContain('library-doc-ref-32ee5677-5493-4760-ad9e-387749e6c25c');
    expect(detailsEl?.textContent).toContain(COPY.scope);
    expect(detailsEl?.textContent).toContain(COPY.detached);
  });

  it('moves initial focus to the filled primary Done button instead of the header Close (×) button', () => {
    renderInHostDialog();

    const dialog = screen.getByRole('dialog', { name: COPY.title });
    const doneBtn = within(dialog).getByRole('button', { name: 'Done' });
    expect(doneBtn.className).toContain(DIALOG_SUBMIT_BUTTON_CLASS);
    expect(document.activeElement).toBe(doneBtn);
  });

  it('renders excluded rows with a warn tile, Skipped chip, and plain reason inside the Skipped Photos region', () => {
    const receipt = makeReceipt({
      includedCount: 1,
      excludedCount: 1,
      rows: [
        {
          kind: 'included',
          id: 'library-doc-ref-1',
          title: 'ceramic-bowl-01',
          sourceKind: 'snapshot',
          width: 960,
          height: 720,
        },
        {
          kind: 'excluded',
          title: 'missing-vase',
          reason: 'Its pixels are not on this device.',
        },
      ],
    });
    renderInHostDialog(receipt);

    const dialog = screen.getByRole('dialog', { name: COPY.title });
    expect(dialog.querySelector('[data-dialog-icon-tile]')?.getAttribute('data-dialog-icon-tile')).toBe('warn');

    const excludedRegion = within(dialog).getByRole('region', { name: COPY.excluded });
    expect(excludedRegion.textContent).toContain('missing-vase');
    expect(excludedRegion.textContent).toContain('Skipped');
    expect(excludedRegion.textContent).toContain(COPY.excludedPixels);
  });

  it('caps visible rows at 5 per section and folds remaining rows into a disclosure inside the section', () => {
    const rows = Array.from({ length: 7 }, (_, i) => ({
      kind: 'included' as const,
      id: `library-doc-ref-${i.toString()}`,
      title: `photo-${(i + 1).toString()}`,
      sourceKind: 'snapshot' as const,
      width: 800,
      height: 600,
    }));
    renderInHostDialog(makeReceipt({ includedCount: 7, snapshotCount: 7, originalFileCount: 0, rows }));

    const includedRegion = screen.getByRole('region', { name: COPY.included });
    const primaryList = includedRegion.querySelector(':scope > ul');
    expect(primaryList?.querySelectorAll('li')).toHaveLength(5);
    const overflow = includedRegion.querySelector('details');
    expect(overflow).not.toBeNull();
    expect(overflow?.textContent).toContain('2 more');
    expect(overflow?.textContent).toContain('photo-7');
  });

  it('enforces footer button hierarchy, guards unavailable export, and hides Recover Sources when unavailable', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onExport = vi.fn();
    const onRecover = vi.fn();

    renderInHostDialog(makeReceipt(), {
      exportAvailable: false,
      recoveryAvailable: false,
      onClose,
      onExport,
      onRecover,
    });

    const dialog = screen.getByRole('dialog', { name: COPY.title });
    expect(within(dialog).queryByRole('button', { name: COPY.recover })).toBeNull();

    const exportBtn = within(dialog).getByRole('button', { name: COPY.exportAgain });
    expect(exportBtn.className).toContain(DIALOG_CANCEL_BUTTON_CLASS);
    expect(exportBtn.getAttribute('aria-disabled')).toBe('true');
    await user.click(exportBtn);
    expect(onExport).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('button', { name: 'Done' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('invokes onExport and onRecover with the triggering button when available', async () => {
    const user = userEvent.setup();
    const onExport = vi.fn();
    const onRecover = vi.fn();

    renderInHostDialog(makeReceipt(), {
      exportAvailable: true,
      recoveryAvailable: true,
      onExport,
      onRecover,
    });

    const dialog = screen.getByRole('dialog', { name: COPY.title });
    const exportBtn = within(dialog).getByRole('button', { name: COPY.exportAgain });
    const recoverBtn = within(dialog).getByRole('button', { name: COPY.recover });

    await user.click(exportBtn);
    expect(onExport).toHaveBeenCalledWith(exportBtn);

    await user.click(recoverBtn);
    expect(onRecover).toHaveBeenCalledWith(recoverBtn);
  });
});
