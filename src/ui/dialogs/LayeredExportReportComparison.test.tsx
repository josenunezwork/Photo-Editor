// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { namedLayeredExportWarnings, type LayeredExportDetails } from '@/lib/project/layeredExportWorkflow';
import { LayeredExportReportComparison } from './LayeredExportReportComparison';
import { LAYERED_EXPORT_DIALOG_COPY as COPY } from './layeredExportCopy';
afterEach(cleanup);

describe('layered export warning names', () => {
  it('captures a layer name and places its internal identifiers only inside closed details', () => {
    const document = createBlankDocument(32, 32, 'Export');
    const layer = document.layers[0]!;
    layer.name = 'Portrait';
    const warnings = namedLayeredExportWarnings(document, [{ code: 'mask-not-editable', severity: 'lossy', message: 'The mask is flattened.', path: layer.id }]);
    const current: LayeredExportDetails = { documentId: document.id, documentName: document.name, documentRevision: 1,
      mode: 'openraster', fileName: 'portrait.ora', width: 32, height: 32, bytes: 1024, fidelity: 'lossy', warnings };
    layer.name = 'Changed later';
    const view = render(<LayeredExportReportComparison current={current} reference={null} />);
    expect(screen.getByText('Portrait:')).toBeTruthy();
    const details = screen.getByText(COPY.warningDetails).closest('details')!;
    expect(details.open).toBe(false);
    expect(details.textContent).toContain(layer.id);
    const warning = details.closest('li')!.cloneNode(true) as HTMLElement;
    warning.querySelector('details')!.remove();
    expect(warning.textContent).not.toContain(layer.id);
    view.rerender(<LayeredExportReportComparison current={{ ...current, warnings: [{ ...warnings[0]!, message: 'Layer “Portrait” has a mask.' }] }} reference={null} />);
    expect(screen.getByText('Layer “Portrait” has a mask.').closest('li')!.textContent?.match(/Portrait/g)).toHaveLength(1);
  });
});
