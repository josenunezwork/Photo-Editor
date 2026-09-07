// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useLibraryStore } from '@/state/libraryStore';

import { ProjectCleanupNotice } from './ProjectCleanupNotice';
import { PROJECT_CLEANUP_COPY } from './projectCleanupCopy';

const originalRetry = useLibraryStore.getState().retryProjectCleanup;
afterEach(() => {
  cleanup();
  useLibraryStore.setState({ pendingProjectCleanup: [], projectCleanupStatus: 'idle', retryProjectCleanup: originalRetry });
});

describe('ProjectCleanupNotice', () => {
  it('stays quiet without pending work', () => {
    render(<ProjectCleanupNotice />);
    expect(screen.queryByRole('region')).toBeNull();
  });

  it('offers explicit retry, remains across remount, reports failure and clears after success', async () => {
    const retry = vi.fn(async () => { useLibraryStore.setState({ projectCleanupStatus: 'retrying' }); });
    useLibraryStore.setState({ pendingProjectCleanup: [{ operationId: 'captured-1', projectId: 'deleted-1' }], retryProjectCleanup: retry });
    const first = render(<ProjectCleanupNotice />);
    expect(retry).not.toHaveBeenCalled();
    expect(screen.getByRole('status').textContent).toBe(PROJECT_CLEANUP_COPY.pending(1));
    first.unmount();
    render(<ProjectCleanupNotice />);
    await userEvent.setup().click(screen.getByRole('button', { name: PROJECT_CLEANUP_COPY.retry }));
    expect(retry).toHaveBeenCalledTimes(1);
    const busy = screen.getByRole('button', { name: PROJECT_CLEANUP_COPY.retrying }) as HTMLButtonElement;
    expect(busy.disabled).toBe(true);
    await act(async () => useLibraryStore.setState({ projectCleanupStatus: 'error' }));
    expect(screen.getByRole('status').textContent).toContain(PROJECT_CLEANUP_COPY.retryFailed);
    expect(screen.getByRole('button', { name: PROJECT_CLEANUP_COPY.retry })).toBeTruthy();
    await act(async () => useLibraryStore.setState({ pendingProjectCleanup: [], projectCleanupStatus: 'idle' }));
    expect(screen.queryByRole('region')).toBeNull();
  });

  it('does not claim a project was deleted from an unreadable journal record', () => {
    useLibraryStore.setState({ pendingProjectCleanup: [{ operationId: 'corrupt', projectId: null }] });
    render(<ProjectCleanupNotice />);
    expect(screen.getByRole('status').textContent).toBe(PROJECT_CLEANUP_COPY.unreadable);
  });
});
