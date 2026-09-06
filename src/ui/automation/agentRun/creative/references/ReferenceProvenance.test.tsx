// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ReferenceProvenance } from './ReferenceProvenance';
import { CREATIVE_REFERENCE_COPY as copy } from './referenceCopy';

afterEach(cleanup);
it('names the selected source and makes inspection explicit without borrowing or execution', () => {
  const onInspect = vi.fn();
  render(<ReferenceProvenance provenance={{ kind: 'same-document-candidate', candidateId: 'v1', source: { documentId: 'd', revision: 1, generation: 1, resourceGeneration: 1, snapshotId: 's' }, field: 'temperature' }} available sourceLabel="Version 1" onInspect={onInspect} />);
  expect(screen.getByText('Version 1')).toBeTruthy();
  expect(onInspect).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: copy.inspect }));
  expect(onInspect).toHaveBeenCalledOnce();
});
