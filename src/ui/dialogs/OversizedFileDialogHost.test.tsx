// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { OversizedFileDialogHost } from './OversizedFileDialogHost';
import { askToOpenOversizedCopy, showOversizedCopyDetails, useOversizedFileStore } from './oversizedFileStore';

const facts = {
  copyName: 'poster copy',
  reason: 'The file is 1.3 GB, above the 512 MB limit.',
  facts: [
    { label: '3 layers unchanged', tone: 'success' as const },
    { label: 'Sky', value: 'Reduced to 4000 × 4000 px', tone: 'warn' as const },
  ],
};

beforeEach(() => { useOversizedFileStore.setState({ review: undefined }); });
afterEach(cleanup);

it('says why, what the copy holds and that the file stays as it is, and waits for a choice', async () => {
  render(<OversizedFileDialogHost />);
  const asked = askToOpenOversizedCopy(facts);
  expect(await screen.findByRole('alertdialog', { name: 'This File Is Too Large to Open' })).toBeTruthy();
  expect(screen.getByText(/The file itself won’t change/).textContent).toContain('The file is 1.3 GB, above the 512 MB limit.');
  expect(screen.getByText('Reduced to 4000 × 4000 px')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Open a Copy' }));
  await expect(asked).resolves.toBe(true);
  await waitFor(() => { expect(screen.queryByRole('alertdialog')).toBeNull(); });
});

it('Cancel and a second file both answer no', async () => {
  render(<OversizedFileDialogHost />);
  const first = askToOpenOversizedCopy(facts);
  const second = askToOpenOversizedCopy(facts);
  await expect(first).resolves.toBe(false);
  fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
  await expect(second).resolves.toBe(false);
});

it('lists the same facts again after opening, with only Close', async () => {
  render(<OversizedFileDialogHost />);
  showOversizedCopyDetails(facts);
  expect(await screen.findByRole('dialog', { name: 'What Opened' })).toBeTruthy();
  expect(screen.getByText('3 layers unchanged')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Open a Copy' })).toBeNull();
  const [close] = screen.getAllByRole('button', { name: 'Close' });
  fireEvent.click(close!);
  await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull(); });
});
