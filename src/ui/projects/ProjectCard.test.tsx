// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ actions: { current: null as unknown } }));

vi.mock('@/ui/canvas/CanvasActionsContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/canvas/CanvasActionsContext')>()),
  useCanvasActions: () => mocks.actions.current,
}));

import type { LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { HostedAccessGate } from '@/ui/hosted/HostedAccessGate';
import { ProjectCard } from './ProjectCard';

const originalDuplicateProject = useLibraryStore.getState().duplicateProject;

afterEach(() => {
  cleanup();
  mocks.actions.current = null;
  useLibraryStore.setState({ duplicateProject: originalDuplicateProject });
});

const project: LibraryProject = {
  id: 'project-1', name: 'Summer campaign', createdAt: 1, updatedAt: 1, documents: [],
};

describe('ProjectCard ingest progress', () => {
  it('reports processed files with the project name without claiming they were added', () => {
    render(
      <CanvasActionsProvider>
        <HostedAccessGate>
          <ProjectCard ingestProgress={{ done: 2, total: 5 }} onOpen={() => undefined} project={project} />
        </HostedAccessGate>
      </CanvasActionsProvider>,
    );
    const progress = screen.getByRole('progressbar', { name: 'Processing files for Summer campaign' });
    expect(progress.getAttribute('aria-busy')).toBe('true');
    expect(progress.getAttribute('aria-valuemin')).toBe('0');
    expect(progress.getAttribute('aria-valuemax')).toBe('5');
    expect(progress.getAttribute('aria-valuenow')).toBe('2');
    expect(progress.getAttribute('aria-valuetext')).toBe('Processed 2 of 5 files');
    expect(progress.textContent).toContain('Processed 2 of 5 files');
    expect(progress.textContent).not.toContain('Added');
  });

  it('uses singular grammar for one processed file', () => {
    render(
      <CanvasActionsProvider>
        <HostedAccessGate>
          <ProjectCard ingestProgress={{ done: 1, total: 1 }} onOpen={() => undefined} project={project} />
        </HostedAccessGate>
      </CanvasActionsProvider>,
    );
    expect(screen.getByRole('progressbar').getAttribute('aria-valuetext')).toBe('Processed 1 of 1 file');
  });
});

describe('ProjectCard duplicate', () => {
  it('toasts the refusal when the duplicate write rejects', async () => {
    // The success path already toasts; a floating rejection closed the menu as
    // if the copy had been made.
    const showToast = vi.fn();
    mocks.actions.current = { showToast };
    useLibraryStore.setState({
      duplicateProject: vi.fn(async () => {
        throw new Error('Storage is unavailable.');
      }) as unknown as typeof originalDuplicateProject,
    });
    const user = userEvent.setup();
    render(
      <CanvasActionsProvider>
        <HostedAccessGate>
          <ProjectCard onOpen={() => undefined} project={project} />
        </HostedAccessGate>
      </CanvasActionsProvider>,
    );

    await user.click(screen.getByRole('button', { name: 'Project actions for Summer campaign' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Duplicate project' }));
    await waitFor(() => {
      expect(showToast).toHaveBeenCalledWith('Storage is unavailable.', 'error');
    });
  });
});
