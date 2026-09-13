// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { LibraryProject } from '@/lib/library/types';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { HostedAccessGate } from '@/ui/hosted/HostedAccessGate';
import { ProjectCard } from './ProjectCard';

afterEach(cleanup);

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
