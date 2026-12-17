// @vitest-environment jsdom
import { createRef } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ExportComparisonOwner, SettledExportEncoding } from '@/ui/dialogs/exportEncodingComparisonOwner';
import { ExportEncodingComparison } from './ExportEncodingComparison';
import { EXPORT_ENCODING_COMPARISON_COPY as COPY } from './exportEncodingComparisonCopy';

const asset = (size: number): SettledExportEncoding => ({
  blob: new Blob([new Uint8Array(size)]), binding: 'b', encodingKey: 'k' + size, requestId: size,
  format: 'jpeg', quality: 0.8, width: 100, height: 50, metadataFields: 0,
});

function renderComparison(publication: SettledExportEncoding | null) {
  return render(<ExportEncodingComparison backdropStyle={{}} binding="b" exporting={false} isCurrent={() => true}
    ownerRef={createRef<ExportComparisonOwner>() as never} publication={publication} publicationNotice={null}
    restoreSettings={() => true}><div>preview</div></ExportEncodingComparison>);
}

describe('ExportEncodingComparison layout', () => {
  beforeEach(() => { vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} })); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('shows the three reference actions as quiet buttons with no bordered or bg-input boxes', () => {
    const { container } = renderComparison(asset(1000));
    fireEvent.click(screen.getByRole('button', { name: COPY.hold }));
    for (const name of [COPY.replace, COPY.restore, COPY.clear]) {
      const button = screen.getByRole('button', { name });
      expect(button.className).not.toMatch(/\bborder\b|bg-input/);
    }
    expect(container.querySelectorAll('.bg-input, .border-border:not(div)')).toHaveLength(0);
    expect(container.querySelector('section')?.className).toContain('rounded-floating');
  });

  it('lists current, reference and the byte difference as rows and keeps the disclaimer reachable', () => {
    const view = renderComparison(asset(1000));
    expect(screen.getByText(COPY.current, { selector: 'dt' })).toBeTruthy();
    expect(screen.queryByText(COPY.reference, { selector: 'dt' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: COPY.hold }));
    expect(screen.getByText(COPY.reference, { selector: 'dt' })).toBeTruthy();
    expect(screen.getByText('Difference')).toBeTruthy();
    expect(view.container.textContent).toContain(COPY.disclaimer);
    expect(view.container.textContent).not.toContain('...');
  });
});
