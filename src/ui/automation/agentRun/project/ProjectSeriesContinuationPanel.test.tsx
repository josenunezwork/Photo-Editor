// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ProjectSeriesContinuationPanel } from './ProjectSeriesContinuationPanel';
import { PROJECT_SERIES_CONTINUATION_COPY as COPY } from './projectSeriesContinuationCopy';
import type { ProjectSeriesContinuationInputV1 } from './projectSeriesContinuation';
afterEach(cleanup);
it('requires the explicit saved-example action before reading remaining scope', async () => {
  const loadRemaining = vi.fn(async () => null);
  render(<ProjectSeriesContinuationPanel loadRemaining={loadRemaining} />);
  expect(loadRemaining).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: COPY.prepare }));
  await screen.findByText(COPY.failed); expect(loadRemaining).toHaveBeenCalledOnce();
});
it('keeps Stop reachable during the strict remaining-source read and ignores its late result', async () => {
  let resolve!: (value: ProjectSeriesContinuationInputV1 | null) => void;
  const loadRemaining = vi.fn(() => new Promise<ProjectSeriesContinuationInputV1 | null>((done) => { resolve = done; }));
  render(<ProjectSeriesContinuationPanel loadRemaining={loadRemaining} />);
  fireEvent.click(screen.getByRole('button', { name: COPY.prepare }));
  expect((screen.getByRole('button', { name: COPY.preparing }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: COPY.stop })); resolve(null);
  await screen.findByText(COPY.stopped); expect(screen.queryByText(COPY.failed)).toBeNull();
});
