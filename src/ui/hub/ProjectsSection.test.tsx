// @vitest-environment jsdom
/**
 * Render guards for the Projects grid toolbar and empty state. Both defects they
 * close were statements that never met the thing they described — a "durable"
 * promise over an origin the app never asked the browser to keep, and a project
 * count that was not the count of the cards below it — so these assert the
 * rendered tree rather than the copy functions.
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
// `useCanvasActions` throws without a provider (it delegates to
// `useCanvasActionsRegistry`, where a missing provider is a loud wiring bug);
// only `useOptionalCanvasActions` degrades to `null`. Wrapping is the cheap,
// shipped shape — `ProjectCard.test.tsx` does the same.
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

// `SyncControls` reaches for `useHostedAccess`, which throws without a provider;
// neither control participates in the behaviour under test.
vi.mock('@/ui/projects/SyncControls', () => ({
  BrowserRefreshButton: () => null,
  RemoteProjectActions: () => null,
  ProjectCardSyncBadge: () => null,
}));

vi.mock('@/lib/library/storageUsage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/library/storageUsage')>();
  return {
    ...actual,
    browserStoragePersisted: vi.fn(),
    requestBrowserStoragePersistence: vi.fn(),
  };
});

import {
  browserStoragePersisted,
  LIBRARY_STORAGE_COPY,
  requestBrowserStoragePersistence,
} from '@/lib/library/storageUsage';

import { ProjectsSection } from './ProjectsSection';
import { PROJECTS_SECTION_COPY } from './projectsSectionCopy';

const persistedMock = vi.mocked(browserStoragePersisted);
const requestMock = vi.mocked(requestBrowserStoragePersistence);

function project(overrides: Partial<LibraryProject> & { id: string; name: string }): LibraryProject {
  return { createdAt: 1_000, updatedAt: 2_000, documents: [], ...overrides };
}

function seed(projects: LibraryProject[]) {
  useLibraryStore.setState({
    hydrated: true,
    hydrationStatus: 'ready',
    hydrationFailure: null,
    projects,
    remoteProjects: [],
    hubProjectId: null,
  });
}

function renderSection() {
  return render(
    <CanvasActionsProvider>
      <TooltipProvider><ProjectsSection /></TooltipProvider>
    </CanvasActionsProvider>,
  );
}

beforeEach(() => {
  persistedMock.mockReset();
  requestMock.mockReset();
  persistedMock.mockResolvedValue(false);
  requestMock.mockResolvedValue(false);
  seed([]);
});

afterEach(cleanup);

describe('what the Library says about its own storage', () => {
  it('says the browser can clear the Library when persistence was never granted', async () => {
    persistedMock.mockResolvedValue(false);
    const { container } = renderSection();

    await waitFor(() => {
      expect(container.querySelector('[data-projects-empty="true"]')).not.toBeNull();
    });

    expect(screen.getByText(LIBRARY_STORAGE_COPY.bestEffort)).toBeTruthy();
    expect(container.textContent).not.toMatch(/durable/iu);
  });

  it('offers Keep on This Device only when the browser has not been asked, and only on a click', async () => {
    seed([project({ id: 'p1', name: 'Yosemite' })]);
    persistedMock.mockResolvedValue(true);
    const granted = renderSection();
    await waitFor(() => {
      expect(granted.container.querySelector('[data-project-count]')).not.toBeNull();
    });
    expect(screen.queryByRole('button', { name: LIBRARY_STORAGE_COPY.keepLabel })).toBeNull();
    cleanup();

    persistedMock.mockResolvedValue(null);
    const unsupported = renderSection();
    await waitFor(() => {
      expect(unsupported.container.querySelector('[data-project-count]')).not.toBeNull();
    });
    expect(screen.queryByRole('button', { name: LIBRARY_STORAGE_COPY.keepLabel })).toBeNull();
    cleanup();

    persistedMock.mockResolvedValue(false);
    renderSection();
    const keep = await screen.findByRole('button', { name: LIBRARY_STORAGE_COPY.keepLabel });
    // Reading the gate must never raise the browser's permission prompt.
    expect(requestMock).not.toHaveBeenCalled();

    await userEvent.click(keep);
    expect(requestMock).toHaveBeenCalledTimes(1);
  });

  it('mounts the storage live region empty and fills it only on the outcome', async () => {
    seed([project({ id: 'p1', name: 'Yosemite' })]);
    persistedMock.mockResolvedValue(false);
    requestMock.mockResolvedValue(false);
    const { container } = renderSection();

    const region = container.querySelector('[data-project-storage-announcement]');
    expect(region).not.toBeNull();
    expect(region?.textContent).toBe('');

    await userEvent.click(await screen.findByRole('button', { name: LIBRARY_STORAGE_COPY.keepLabel }));

    await waitFor(() => {
      expect(
        container.querySelector('[data-project-storage-announcement]')?.textContent,
      ).toBe(LIBRARY_STORAGE_COPY.keepRefused);
    });
  });
});

describe('the Projects toolbar count', () => {
  it('narrows the toolbar count with the colour filter it sits beside', async () => {
    seed([
      project({ id: 'p1', name: 'Yosemite', colorTag: 'red' }),
      project({ id: 'p2', name: 'Big Sur', colorTag: 'red' }),
      project({ id: 'p3', name: 'Tahoe', colorTag: 'blue' }),
    ]);
    const { container } = renderSection();

    await waitFor(() => {
      expect(container.querySelector('[data-project-count]')).not.toBeNull();
    });
    expect(container.querySelector('[data-project-count]')?.textContent).toBe(
      PROJECTS_SECTION_COPY.projectCountLabel(3, 3, 0),
    );
    expect(container.querySelectorAll('[data-project-grid="true"] > *')).toHaveLength(3);

    await userEvent.click(screen.getByRole('button', { name: 'Filter by red' }));

    await waitFor(() => {
      expect(container.querySelector('[data-project-count]')?.textContent).toBe(
        PROJECTS_SECTION_COPY.projectCountLabel(2, 3, 0),
      );
    });
    expect(container.querySelectorAll('[data-project-grid="true"] > *')).toHaveLength(2);
  });
});
