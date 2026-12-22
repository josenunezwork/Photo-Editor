// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { type LayeredExportDetails } from '@/lib/project/layeredExportWorkflow';
import { LayeredExportReportComparison } from './LayeredExportReportComparison';
import { LAYERED_EXPORT_DIALOG_COPY as COPY } from './layeredExportCopy';
afterEach(cleanup);

describe('layered export warning names', () => {

  it('keeps captured revision numbers out of the main view and inside closed Details for support without bg-input wells', () => {
    const current: LayeredExportDetails = {
      documentId: 'doc-1',
      documentName: 'studio-vase-blue',
      documentRevision: 3,
      mode: 'photoshop',
      fileName: 'studio-vase-blue.psd',
      width: 960,
      height: 720,
      bytes: 496_640,
      fidelity: 'full',
      warnings: [],
    };
    const { container } = render(<LayeredExportReportComparison current={current} reference={null} />);
    expect(container.querySelector('.bg-input')).toBeNull();
    const summaryList = screen.getByRole('list', { name: `${COPY.currentPreparedFile} summary` });
    expect(within(summaryList).getByText(COPY.full)).toBeTruthy();
    expect(within(summaryList).getByText('studio-vase-blue.psd')).toBeTruthy();

    const supportDetails = screen.getByText('Details for support').closest('details')!;
    expect(supportDetails.open).toBe(false);
    expect(supportDetails.textContent).toContain(COPY.capturedRevision(3));

    const clone = container.cloneNode(true) as HTMLElement;
    for (const el of clone.querySelectorAll('details')) el.remove();
    expect(clone.textContent).not.toContain(COPY.capturedRevision(3));
    expect(clone.textContent).not.toContain('doc-1');
  });
});
