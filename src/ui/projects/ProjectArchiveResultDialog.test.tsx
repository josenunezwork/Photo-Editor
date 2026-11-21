// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { ProjectArchiveResultDialog } from './ProjectArchiveResultDialog';
import { PROJECT_ARCHIVE_RECEIPT_COPY } from './projectArchiveReceiptCopy';

afterEach(cleanup);

it('shows guidance for a skipped archive document instead of an exception', () => {
  const raw = 'worker 409 /private/photo.png';
  render(<ProjectArchiveResultDialog actionLabel="Continue" excluded={[{ title: 'Photo', reason: raw }]}
    includedCount={1} onAction={vi.fn()} onOpenChange={vi.fn()} open title="Archive" />);
  expect(screen.queryByText(raw)).toBeNull();
  expect(screen.getByText(PROJECT_ARCHIVE_RECEIPT_COPY.excludedUnknown)).toBeTruthy();
});
