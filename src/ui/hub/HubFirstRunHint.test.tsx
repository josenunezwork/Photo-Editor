// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FIRST_RUN_COPY } from './firstRunCopy';
import { HubFirstRunHint } from './HubFirstRunHint';
import { FIRST_RUN_HINT_STORAGE_KEY, firstRunHintState, noteLibraryHydrated } from './hubFirstRun';

const { requestProjectMethods } = vi.hoisted(() => ({ requestProjectMethods: vi.fn() }));
vi.mock('@/ui/projects/projectMethodsRequest', () => ({ PROJECT_METHODS_LAUNCH: 'Make These Consistent', requestProjectMethods }));

beforeEach(() => { localStorage.clear(); vi.clearAllMocks(); });
afterEach(cleanup);

describe('first-run next-step hint', () => {
  it('arms only on a device that had no projects when the library loaded', () => {
    noteLibraryHydrated(0);
    expect(firstRunHintState()).toBe('waiting');
    noteLibraryHydrated(3);
    expect(firstRunHintState()).toBe('waiting');
    localStorage.clear();
    noteLibraryHydrated(2);
    expect(firstRunHintState()).toBe('done');
  });

  it('never shows for someone who already had projects', () => {
    noteLibraryHydrated(4);
    render(<HubFirstRunHint photoCount={6} projectId="p1" />);
    expect(screen.queryByRole('button', { name: 'Make These Consistent' })).toBeNull();
  });

  it('waits for a project with at least two photos', () => {
    noteLibraryHydrated(0);
    render(<HubFirstRunHint photoCount={1} projectId="p1" />);
    expect(screen.queryByText(FIRST_RUN_COPY.nextStep)).toBeNull();
  });

  it('opens Make These Consistent once, then never shows again', async () => {
    noteLibraryHydrated(0);
    const { unmount } = render(<HubFirstRunHint photoCount={6} projectId="p1" />);
    expect(screen.getByText(FIRST_RUN_COPY.nextStep)).toBeTruthy();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Make These Consistent' }));
    expect(requestProjectMethods).toHaveBeenCalledExactlyOnceWith('p1');
    expect(screen.queryByText(FIRST_RUN_COPY.nextStep)).toBeNull();
    expect(localStorage.getItem(FIRST_RUN_HINT_STORAGE_KEY)).toBe('done');
    unmount();
    render(<HubFirstRunHint photoCount={6} projectId="p2" />);
    expect(screen.queryByText(FIRST_RUN_COPY.nextStep)).toBeNull();
  });

  it('is remembered as dismissed', async () => {
    noteLibraryHydrated(0);
    render(<HubFirstRunHint photoCount={6} projectId="p1" />);
    await userEvent.setup().click(screen.getByRole('button', { name: FIRST_RUN_COPY.dismiss }));
    expect(screen.queryByText(FIRST_RUN_COPY.nextStep)).toBeNull();
    expect(requestProjectMethods).not.toHaveBeenCalled();
    expect(firstRunHintState()).toBe('done');
  });

  it('shows nothing and throws nothing when storage is unavailable', () => {
    const blocked = () => { throw new Error('blocked'); };
    vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked, clear: () => undefined });
    try {
      noteLibraryHydrated(0);
      expect(firstRunHintState()).toBe('done');
      render(<HubFirstRunHint photoCount={6} projectId="p1" />);
      expect(screen.queryByText(FIRST_RUN_COPY.nextStep)).toBeNull();
    } finally { vi.unstubAllGlobals(); }
  });
});
