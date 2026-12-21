// @vitest-environment jsdom
import * as Dialog from '@radix-ui/react-dialog';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import type { AutomationJobTargetResult } from '@/lib/automation/project/jobs/targetResultsSnapshot';

import { BatchTargetSplitCompareDialog } from './BatchTargetSplitCompareDialog';
import { TARGET_RESULTS_REVIEW_COPY as COPY } from './targetResultsLabels';

afterEach(cleanup);

const ROW = {
  ordinal: 0, name: 'Sample', evidence: 'matched', status: 'succeeded', downloadRequestCount: 1, reason: null,
} as unknown as AutomationJobTargetResult;

function Harness({ onClosed }: { readonly onClosed: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Dialog.Root open={open} onOpenChange={(next) => { setOpen(next); if (!next) onClosed(); }}>
        <Dialog.Trigger asChild><button type="button">Opener</button></Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Content aria-describedby={undefined}>
            <Dialog.Title>Results</Dialog.Title>
            <BatchTargetSplitCompareDialog
              hasNext hasPrevious onBack={vi.fn()} onClose={() => { setOpen(false); onClosed(); }} onNext={vi.fn()}
              onPrevious={vi.fn()} open={open} row={ROW}
              urls={{ beforeUrl: 'blob:before', afterUrl: 'blob:after' }} />
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}

it('renders both sides with one pinned footer, closes on Escape and restores focus to the opener', async () => {
  const onClosed = vi.fn();
  render(<Harness onClosed={onClosed} />);
  const user = userEvent.setup();
  const opener = screen.getByRole('button', { name: 'Opener' });
  await user.click(opener);
  const compare = document.querySelector('[data-batch-target-compare-dialog]') as HTMLElement;
  expect(compare).not.toBeNull();
  expect(within(compare).getByRole('img', { name: `${COPY.before} — Sample` })).toBeTruthy();
  expect(within(compare).getByRole('img', { name: `${COPY.after} — Sample` })).toBeTruthy();
  expect(compare.querySelectorAll('.bg-dialog-footer')).toHaveLength(1);
  expect(within(compare).getAllByRole('button', { name: COPY.close })).toHaveLength(1);
  expect(compare.querySelector('[data-dialog-icon-tile]')).not.toBeNull();
  await user.keyboard('{Escape}');
  expect(onClosed).toHaveBeenCalledTimes(1);
  expect(document.activeElement).toBe(opener);
});

it('closes from the footer Close button', async () => {
  const onClosed = vi.fn();
  render(<Harness onClosed={onClosed} />);
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Opener' }));
  await user.click(screen.getByRole('button', { name: COPY.close }));
  expect(onClosed).toHaveBeenCalledTimes(1);
});

it('lists the comparison modes Side by Side, then Split, matching the version review dialog', async () => {
  render(<Harness onClosed={vi.fn()} />);
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Opener' }));
  const group = screen.getByRole('group', { name: COPY.compareModeLabel });
  const names = within(group).getAllByRole('button').map((button) => button.textContent);
  expect(names.slice(0, 2)).toEqual([COPY.compareSideBySide, COPY.compareSplit]);
});
