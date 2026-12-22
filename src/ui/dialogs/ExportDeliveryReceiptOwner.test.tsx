// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/ui/primitives';
import { ExportDeliveryReceiptOwner } from './ExportDeliveryReceiptOwner';
import type { ExportDeliveryReceipt, ExportDeliveryReceiptFile } from './exportDeliveryReceiptModel';
import { EXPORT_DELIVERY_RECEIPT_OWNER_COPY as OWNER_COPY } from './exportDeliveryReceiptOwnerCopy';
import { EXPORT_DELIVERY_RECEIPT_COPY as REVIEW_COPY } from './export-delivery-review-lazy/exportDeliveryReceiptCopy';

function makeFile(overrides: Partial<ExportDeliveryReceiptFile> = {}): ExportDeliveryReceiptFile {
  return {
    fileName: 'studio-vase-blue.jpg',
    plannedFileName: 'studio-vase-blue.jpg',
    width: 960,
    height: 720,
    scale: 1,
    suffix: '',
    format: 'jpeg',
    background: 'white',
    bitDepth: 8,
    quality: 0.82,
    maxBytes: undefined,
    metadata: null,
    status: 'download-requested',
    omitted: false,
    earlierUnconfirmed: false,
    reason: null,
    sourceChanged: false,
    ...overrides,
  };
}

function makeReceipt(overrides: Partial<ExportDeliveryReceipt> = {}): ExportDeliveryReceipt {
  return {
    outcome: 'finished',
    counts: { total: 1, requested: 1, unconfirmed: 0, notRequested: 0, omitted: 0, earlierUnconfirmed: 0 },
    detailsUnavailable: null,
    details: {
      source: {
        documentId: 'doc-b7c73ef9-7d76-4440-9a9a-6f1ba40bb3af',
        documentName: 'studio-vase-blue',
        documentRevision: 3,
        documentWidth: 960,
        documentHeight: 720,
        documentDpi: 72,
        activeLayerId: 'layer-c71b0b21-dbc0-46dc-b976-ba7fefc3f917',
        activeLayerName: 'studio-vase-blue',
        hasSelection: false,
      },
      scope: 'document',
      queuedCount: 1,
      files: [makeFile()],
    },
    ...overrides,
  };
}

function renderOwner({
  receipt = makeReceipt(),
  open = true,
  busy = false,
  onClear = vi.fn(),
}: {
  receipt?: ExportDeliveryReceipt | null;
  open?: boolean;
  busy?: boolean;
  onClear?: () => void;
} = {}) {
  const visit = { active: true };
  const result = render(
    <TooltipProvider>
      <div role="dialog">
        <ExportDeliveryReceiptOwner busy={busy} onClear={onClear} open={open} receipt={receipt} visit={visit} />
      </div>
    </TooltipProvider>,
  );
  return { ...result, onClear, visit };
}

afterEach(() => {
  cleanup();
});

describe('ExportDeliveryReceiptOwner and ExportDeliveryReceiptReview', () => {
  it('settles a clean send with the exported drawing, DialogStatRow, and quiet borderless actions with no legacy bg-input wells', () => {
    const { container } = renderOwner();
    expect(container.querySelector('[data-spot="exported"]')).not.toBeNull();
    expect(container.querySelector('[data-dialog-icon-tile]')).toBeNull();

    expect(screen.getByText('Finished')).toBeTruthy();
    expect(screen.getByText('studio-vase-blue · 1 file')).toBeTruthy();

    const statList = container.querySelector('dl');
    expect(statList).not.toBeNull();
    expect(within(statList!).getByText('Sent')).toBeTruthy();
    expect(within(statList!).getByText('Unsure')).toBeTruthy();
    expect(within(statList!).getByText('Skipped')).toBeTruthy();

    const reviewBtn = screen.getByRole('button', { name: OWNER_COPY.review });
    const clearBtn = screen.getByRole('button', { name: OWNER_COPY.clear });
    expect(reviewBtn.getAttribute('aria-disabled')).toBe('false');
    expect(reviewBtn.className).not.toContain('bg-input');
    expect(reviewBtn.className).not.toContain('border-border');
    expect(clearBtn.className).not.toContain('bg-input');
    expect(clearBtn.className).not.toContain('border-border');
  });

  it('uses warn/danger tile tones and includes Not sent stat when files were not sent', () => {
    const failed = makeReceipt({
      outcome: 'failed',
      counts: { total: 2, requested: 1, unconfirmed: 0, notRequested: 1, omitted: 0, earlierUnconfirmed: 0 },
    });
    const { container, rerender } = renderOwner({ receipt: failed });
    expect(container.querySelector('[data-dialog-icon-tile]')?.getAttribute('data-dialog-icon-tile')).toBe('danger');
    expect(screen.getByText('Not sent')).toBeTruthy();

    const partial = makeReceipt({
      outcome: 'stopped',
      counts: { total: 2, requested: 1, unconfirmed: 1, notRequested: 0, omitted: 1, earlierUnconfirmed: 1 },
    });
    rerender(
      <TooltipProvider>
        <div role="dialog">
          <ExportDeliveryReceiptOwner busy={false} onClear={vi.fn()} open receipt={partial} visit={{ active: true }} />
        </div>
      </TooltipProvider>,
    );
    expect(container.querySelector('[data-dialog-icon-tile]')?.getAttribute('data-dialog-icon-tile')).toBe('warn');
    expect(screen.getByText('1 file was unsure earlier.')).toBeTruthy();
  });

  it('expands DialogChecklist file rows, tucks internal IDs into collapsed Details for support, and returns focus on Close', async () => {
    const user = userEvent.setup({ delay: null });
    const hasFocusSpy = vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    try {
      renderOwner();
      const reviewBtn = screen.getByRole('button', { name: OWNER_COPY.review });
      // JSDOM returns empty client rects by default; stub so focus-return guard sees a visible launcher.
      vi.spyOn(reviewBtn, 'getClientRects').mockReturnValue([{ width: 100, height: 32 } as DOMRect] as unknown as DOMRectList);

      await user.click(reviewBtn);

      const heading = await screen.findByRole('heading', { name: REVIEW_COPY.title });
      expect(heading.textContent).toBe('File details');
      expect(reviewBtn.getAttribute('aria-expanded')).toBe('true');
      expect(reviewBtn.getAttribute('aria-disabled')).toBe('false');

      const reviewSection = document.getElementById('export-delivery-receipt-review')!;
      expect(reviewSection).not.toBeNull();
      expect(reviewSection.className).not.toContain('bg-input');
      expect(reviewSection.className).not.toContain('border-accent-muted');

      // File row is shown in DialogChecklist with success tone and compact metadata.
      const filesList = within(reviewSection).getByRole('list', { name: REVIEW_COPY.filesLabel });
      const row = filesList.querySelector('li[data-fact-tone="success"]');
      expect(row?.textContent).toContain('studio-vase-blue.jpg');
      expect(row?.textContent).toContain('960 × 720 · JPEG 82%');

      // Internal IDs and revision numbers live strictly inside the collapsed Details for support fold.
      const supportDetails = reviewSection.querySelector('details')!;
      expect(supportDetails).not.toBeNull();
      expect(supportDetails.hasAttribute('open')).toBe(false);
      expect(within(supportDetails).getByText(REVIEW_COPY.supportDetails)).toBeTruthy();
      expect(within(supportDetails).getByText('doc-b7c73ef9-7d76-4440-9a9a-6f1ba40bb3af')).toBeTruthy();
      expect(within(supportDetails).getByText('layer-c71b0b21-dbc0-46dc-b976-ba7fefc3f917')).toBeTruthy();
      expect(within(supportDetails).getByText(/Version 3/)).toBeTruthy();

      // Outside <details>, neither UUID nor Version number appears.
      const mainWithoutDetails = reviewSection.cloneNode(true) as HTMLElement;
      mainWithoutDetails.querySelectorAll('details').forEach((node) => node.remove());
      expect(mainWithoutDetails.textContent).not.toContain('doc-b7c73ef9');
      expect(mainWithoutDetails.textContent).not.toContain('layer-c71b0b21');
      expect(mainWithoutDetails.textContent).not.toContain('Version 3');

      // Quiet borderless Close icon button closes details and restores focus to launcher.
      const closeBtn = within(reviewSection).getByRole('button', { name: REVIEW_COPY.close });
      expect(closeBtn.className).not.toContain('border-border');
      expect(closeBtn.className).not.toContain('bg-panel');
      closeBtn.focus();
      await user.click(closeBtn);

      await waitFor(() => expect(document.getElementById('export-delivery-receipt-review')).toBeNull());
      expect(document.activeElement).toBe(reviewBtn);
    } finally {
      hasFocusSpy.mockRestore();
    }
  });

  it('keeps file error reasons and omission caveats visible outside Details for support', async () => {
    const user = userEvent.setup({ delay: null });
    const receipt = makeReceipt({
      outcome: 'failed',
      counts: { total: 2, requested: 0, unconfirmed: 1, notRequested: 1, omitted: 1, earlierUnconfirmed: 1 },
      details: {
        ...makeReceipt().details!,
        files: [
          makeFile({
            fileName: 'uncertain.jpg',
            status: 'request-unconfirmed',
            earlierUnconfirmed: true,
            reason: 'Browser blocked the download.',
          }),
          makeFile({
            fileName: 'skipped.jpg',
            status: 'not-requested',
            omitted: true,
            reason: null,
          }),
        ],
      },
    });
    renderOwner({ receipt });
    await user.click(screen.getByRole('button', { name: OWNER_COPY.review }));
    await screen.findByRole('heading', { name: REVIEW_COPY.title });

    const reviewSection = document.getElementById('export-delivery-receipt-review')!;
    const mainWithoutDetails = reviewSection.cloneNode(true) as HTMLElement;
    mainWithoutDetails.querySelectorAll('details').forEach((node) => node.remove());

    expect(mainWithoutDetails.textContent).toContain('Browser blocked the download.');
    expect(mainWithoutDetails.textContent).toContain(REVIEW_COPY.omitted);
    expect(mainWithoutDetails.textContent).toContain(REVIEW_COPY.earlier);
    expect(reviewSection.querySelector('li[data-fact-tone="warn"]')?.textContent).toContain('uncertain.jpg');
    expect(reviewSection.querySelector('li[data-fact-tone="muted"]')?.textContent).toContain('skipped.jpg');
  });

  it('toggles details closed via the launcher button, handles empty state, and invokes onClear', async () => {
    const user = userEvent.setup({ delay: null });
    const onClear = vi.fn();
    const { rerender } = renderOwner({ onClear });

    const reviewBtn = screen.getByRole('button', { name: OWNER_COPY.review });
    await user.click(reviewBtn);
    await screen.findByRole('heading', { name: REVIEW_COPY.title });

    await user.click(reviewBtn);
    expect(document.getElementById('export-delivery-receipt-review')).toBeNull();

    await user.click(screen.getByRole('button', { name: OWNER_COPY.clear }));
    expect(onClear).toHaveBeenCalledTimes(1);

    rerender(
      <TooltipProvider>
        <div role="dialog">
          <ExportDeliveryReceiptOwner busy={false} onClear={onClear} open receipt={null} visit={{ active: true }} />
        </div>
      </TooltipProvider>,
    );
    expect(screen.getByRole('status').textContent).toBe(OWNER_COPY.empty);
    expect(screen.queryByRole('button', { name: OWNER_COPY.review })).toBeNull();
    expect(screen.queryByRole('button', { name: OWNER_COPY.clear })).toBeNull();
  });
});
