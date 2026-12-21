// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { ProjectArchiveResultDialog } from './ProjectArchiveResultDialog';
import { PROJECT_ARCHIVE_RECEIPT_COPY } from './projectArchiveReceiptCopy';

afterEach(cleanup);

it('shows guidance for a skipped backup photo instead of an exception', () => {
  const raw = 'worker 409 /private/photo.png';
  render(<ProjectArchiveResultDialog actionLabel="Continue" excluded={[{ title: 'Photo', reason: raw }]}
    includedCount={1} onAction={vi.fn()} onOpenChange={vi.fn()} open title="Backup" />);
  expect(screen.queryByText(raw)).toBeNull();
  expect(screen.getByText(PROJECT_ARCHIVE_RECEIPT_COPY.excludedUnknown)).toBeTruthy();
});

it('uses plain backup words for the empty and counted summaries', () => {
  const { rerender } = render(<ProjectArchiveResultDialog actionLabel="Continue" onAction={vi.fn()} onOpenChange={vi.fn()} open title="Backup" />);
  expect(screen.getByText(PROJECT_ARCHIVE_RECEIPT_COPY.emptyDescription)).toBeTruthy();
  rerender(<ProjectArchiveResultDialog actionLabel="Continue" excluded={[{ title: 'Photo', reason: 'x' }]} includedCount={2} onAction={vi.fn()} onOpenChange={vi.fn()} open title="Backup" />);
  expect(screen.getByText('This backup includes 2 photos and skips 1 photo.')).toBeTruthy();
  expect(screen.getByRole('region', { name: PROJECT_ARCHIVE_RECEIPT_COPY.skippedPhotos })).toBeTruthy();
  rerender(<ProjectArchiveResultDialog actionLabel="Continue" excluded={[]} includedCount={6} onAction={vi.fn()} onOpenChange={vi.fn()} open title="Backup" />);
  expect(screen.getByText('This backup includes all 6 photos.')).toBeTruthy();
  expect(screen.queryByText(/skips/)).toBeNull();
  expect(Object.values(PROJECT_ARCHIVE_RECEIPT_COPY).join(' ')).not.toMatch(/archive|document|Request Download|pixels/i);
});

it('does not promise a backup that a failed build released, and explains why Recover Sources is off', () => {
  expect(PROJECT_ARCHIVE_RECEIPT_COPY.buildFailed).not.toMatch(/still available/i);
  expect(PROJECT_ARCHIVE_RECEIPT_COPY.buildFailed).toMatch(/try/i);
  expect(PROJECT_ARCHIVE_RECEIPT_COPY.recoveryUnavailable).toMatch(/Recover Sources/);
  expect(PROJECT_ARCHIVE_RECEIPT_COPY.recoveryUnavailable).toMatch(/not available here/);
});

it('lists added and skipped photos in one flat grouped list each, with every title and reason still shown', () => {
  render(<ProjectArchiveResultDialog actionLabel="Continue" included={[{ title: 'Kept one', reason: 'Saved in full' }, { title: 'Kept two', reason: 'Saved in full' }]}
    excluded={[{ title: 'Skipped one', reason: 'x' }]} includedCount={2} onAction={vi.fn()} onOpenChange={vi.fn()} open title="Backup" />);
  const lists = screen.getAllByRole('list').filter(list => list.className.includes('divide-hairline'));
  expect(lists).toHaveLength(2);
  for (const list of lists) {
    expect(list.className).toContain('max-h-32');
    expect(list.className).toContain('bg-control-fill');
    for (const item of list.querySelectorAll('li')) expect(item.className).not.toMatch(/bg-|rounded/);
  }
  expect(screen.getByText('Kept one')).toBeTruthy();
  expect(screen.getByText('Kept two')).toBeTruthy();
  expect(screen.getByText('Skipped one')).toBeTruthy();
  expect(screen.getByText('Added').className).toContain('font-semibold');
});
