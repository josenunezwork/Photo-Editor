// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { LayeredExportDetails } from '@/lib/project/layeredExportWorkflow';
import { LayeredExportReportComparison } from './LayeredExportReportComparison';
import { LAYERED_EXPORT_DIALOG_COPY as COPY } from './layeredExportCopy';

afterEach(cleanup);

function makeDetails(bytes: number): LayeredExportDetails {
  return {
    documentId: 'doc-1',
    documentName: 'Portrait',
    documentRevision: 1,
    mode: 'openraster',
    fileName: 'portrait.ora',
    width: 1200,
    height: 800,
    bytes,
    fidelity: 'full',
    warnings: [],
  };
}

describe('LayeredExportReportComparison file size formatting', () => {
  it('formats sub-megabyte file sizes in KB matching documentStats.formatBytes', () => {
    const view = render(<LayeredExportReportComparison current={makeDetails(350_000)} reference={null} />);
    const fileSizeLabel = screen.getByText(COPY.fileSize);
    expect(fileSizeLabel.nextElementSibling?.textContent).toBe('342 KB');

    view.rerender(<LayeredExportReportComparison current={makeDetails(0)} reference={null} />);
    expect(screen.getByText(COPY.fileSize).nextElementSibling?.textContent).toBe('0 B');

    view.rerender(<LayeredExportReportComparison current={makeDetails(1_572_864)} reference={null} />);
    expect(screen.getByText(COPY.fileSize).nextElementSibling?.textContent).toBe('1.5 MB');
  });
});
