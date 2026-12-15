// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { ProjectRejectRemovalResultDialog } from './ProjectRejectRemovalResultDialog';

afterEach(cleanup);

it('shows removed and needs-attention counts as stats and each failure as a row', () => {
  render(<ProjectRejectRemovalResultDialog onOpenChange={vi.fn()} open
    result={{ attempted: 3, removed: 2, failed: [{ title: 'Shot A', message: 'Try again.' }] }} />);
  const totals = screen.getByLabelText('Removal totals');
  expect(within(totals).getByText('Removed').parentElement?.textContent).toContain('2');
  expect(within(totals).getByText('Needs attention').parentElement?.textContent).toContain('1');
  const rows = screen.getByRole('list', { name: 'Documents that could not be removed' });
  expect(rows.textContent).toContain('Shot A');
  expect(rows.textContent).toContain('Try again.');
  expect(screen.getByRole('status').textContent).toMatch(/Removed 2 of 3/);
});
