// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { ProjectArchiveResultDialog } from './ProjectArchiveResultDialog';

afterEach(cleanup);

const receipt = (over: Record<string, unknown> = {}) => ({
  projectName: 'P', filename: 'p.zip', byteCount: 10, includedCount: 3, excludedCount: 0, snapshotCount: 3,
  originalFileCount: 0, detailsAvailable: true, requestStatus: 'ready', rows: [], contents: [], leftOut: [], ...over,
}) as never;

const tile = () => document.body.querySelector('[data-dialog-icon-tile]')?.getAttribute('data-dialog-icon-tile');
const show = (props: Record<string, unknown>) => render(
  <ProjectArchiveResultDialog actionLabel="Save" onAction={vi.fn()} onOpenChange={vi.fn()} open title="Backup" {...props} />);

it('shows the success tile only for a clean, complete, ready backup', () => {
  show({ receipt: receipt() });
  expect(tile()).toBe('success');
});

it.each([
  ['uncertain download', { requestStatus: 'uncertain' }],
  ['failed download', { requestStatus: 'failed' }],
  ['skipped photos', { excludedCount: 2 }],
  ['rows left out of the receipt', { detailsAvailable: false }],
])('shows the warn tile for %s', (_name, over) => {
  show({ receipt: receipt(over) });
  expect(tile()).toBe('warn');
});

it('shows the warn tile when a non-receipt result failed', () => {
  show({ includedCount: 2, requestStatus: 'failed' });
  expect(tile()).toBe('warn');
});
