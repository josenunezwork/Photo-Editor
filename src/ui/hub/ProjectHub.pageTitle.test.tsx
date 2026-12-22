// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { LibraryProject } from '@/lib/library/types';
import { emptyCanvasActionMeta } from '@/lib/shell/emptyCanvas';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';
import { PROJECT_LIFECYCLE_COPY } from '@/ui/projects/projectLifecycleCopy';

vi.mock('@/ui/projects/SyncControls', () => ({
  BrowserRefreshButton: () => null,
  RemoteProjectActions: () => null,
  ProjectCardSyncBadge: () => null,
}));

vi.mock('@/ui/projects/ProjectDetail', () => ({
  ProjectDetail: ({ project }: { project: LibraryProject }) => (
    <div data-project-detail={project.id}>{project.name}</div>
  ),
}));

vi.mock('@/lib/library/storageUsage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/library/storageUsage')>();
  return {
    ...actual,
    browserStoragePersisted: vi.fn(async () => true),
  };
});

import { ProjectHub, type ProjectHubProps } from './ProjectHub';
import { ProjectsSection } from './ProjectsSection';
import { PROJECTS_SECTION_COPY } from './projectsSectionCopy';

function makeProject(id: string, name: string, overrides?: Partial<LibraryProject>): LibraryProject {
  return { id, name, createdAt: 1000, updatedAt: 2000, documents: [], ...overrides };
}

function props(overrides?: Partial<ProjectHubProps>): ProjectHubProps {
  return {
    projectsSlot: <ProjectsSection />,
    continueTabs: [], onActivateTab: vi.fn(), hasLiveDocument: false,
    newMeta: emptyCanvasActionMeta('new'), openMeta: emptyCanvasActionMeta('open'),
    pasteMeta: emptyCanvasActionMeta('paste'), sampleMeta: emptyCanvasActionMeta('sample'),
    sampleTourItems: [],
    quickCanvasRequest: { width: 100, height: 100, dpi: 72, fill: 'transparent' },
    onOpenNewDocumentSetup: vi.fn(), onOpenFilePicker: vi.fn(),
    onImportFolder: vi.fn(), onPasteImage: vi.fn(), onCreateSample: vi.fn(), onCreateNewDocument: vi.fn(),
    onOpenSampleTour: vi.fn(), recentPreview: [], recentAssets: {}, onOpenRecent: vi.fn(),
    ...overrides,
  };
}

function renderHub(overrides?: Partial<ProjectHubProps>) {
  return render(
    <CanvasActionsProvider>
      <TooltipProvider>
        <ProjectHub {...props(overrides)} />
      </TooltipProvider>
    </CanvasActionsProvider>,
  );
}

const savedScrollIntoView = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView');

beforeAll(() => {
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: () => undefined });
});

afterAll(() => {
  if (savedScrollIntoView) Object.defineProperty(Element.prototype, 'scrollIntoView', savedScrollIntoView);
  else Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
});

beforeEach(() => {
  useEditorStore.setState({ hubOpen: true, document: null });
  useLibraryStore.setState({
    hydrated: true,
    hydrationStatus: 'ready',
    hydrationFailure: null,
    projects: [],
    remoteProjects: [],
    hubSection: 'projects',
    hubProjectId: null,
    hubAdaptiveLandingPending: false,
  });
});

afterEach(cleanup);

describe('Project Hub header title', () => {
  it('shows the Projects title and count in the top bar with one h1 and no large in-content heading', async () => {
    const projects = Array.from({ length: 44 }, (_, i) => ({
      id: `p-${i}`,
      name: `Catalogue ${i}`,
      createdAt: 1000 + i,
      updatedAt: 2000 + i,
      documents: [],
    }));
    useLibraryStore.setState({ projects, hubSection: 'projects', hubProjectId: null });
    const { container } = renderHub();

    const header = container.querySelector('[data-hub-header]')!;
    const headings = container.querySelectorAll('h1');
    expect(headings).toHaveLength(1);
    const h1 = screen.getByRole('heading', { level: 1, name: 'Projects' });
    expect(header.contains(h1)).toBe(true);
    expect(h1.className).not.toContain('sr-only');
    expect(h1.className).toContain('text-[15px]');
    expect(h1.className).toContain('font-semibold');

    const count = header.querySelector('[data-project-count]')!;
    expect(count).not.toBeNull();
    expect(count.textContent).toBe(PROJECTS_SECTION_COPY.projectCountLabel(44, 44, 0));
    expect(count.textContent).toBe('44');
    // Spoken as words, not as an image: the short count is hidden and its full words sit beside it.
    expect(count.getAttribute('aria-hidden')).toBe('true');
    expect(count.hasAttribute('role')).toBe(false);
    expect(count.hasAttribute('aria-label')).toBe(false);
    const spoken = count.nextElementSibling!;
    expect(spoken.className).toBe('sr-only');
    expect(spoken.textContent).toBe('44 projects');
    expect(header.querySelector('[role="img"]')).toBeNull();
    expect(count.className).toContain('text-secondary');
    expect(h1.compareDocumentPosition(count) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    await waitFor(() => {
      expect(container.querySelector('[data-projects-header]')).not.toBeNull();
    });
    const sectionHeader = container.querySelector('[data-projects-header]')!;
    expect(sectionHeader.querySelector('h2')).toBeNull();
    expect(within(screen.getByRole('list', { name: PROJECTS_SECTION_COPY.projectGridName })).getAllByRole('listitem')).toHaveLength(44);
    expect(sectionHeader.querySelector('[data-project-count]')).toBeNull();
    expect(sectionHeader.querySelector('[data-project-sort]')).not.toBeNull();
  });

  it('updates the top-bar count when Projects filters narrow the grid and counts the archived rows on Archived', async () => {
    useLibraryStore.setState({
      projects: [
        makeProject('p-1', 'Red one', { colorTag: 'red' }),
        makeProject('p-2', 'Red two', { colorTag: 'red' }),
        makeProject('p-3', 'Blue one', { colorTag: 'blue' }),
        makeProject('p-4', 'Old archive', { archivedAt: 5000 }),
      ],
      hubSection: 'projects',
      hubProjectId: null,
    });
    const { container } = renderHub();

    const header = container.querySelector('[data-hub-header]')!;
    await waitFor(() => {
      expect(header.querySelector('[data-project-count]')?.textContent).toBe(
        PROJECTS_SECTION_COPY.projectCountLabel(3, 3, 0),
      );
    });

    await userEvent.click(screen.getByRole('button', { name: 'Filter by red' }));
    await waitFor(() => {
      expect(header.querySelector('[data-project-count]')?.textContent).toBe(
        PROJECTS_SECTION_COPY.projectCountLabel(2, 3, 0),
      );
    });

    await userEvent.click(screen.getByRole('button', { name: PROJECT_LIFECYCLE_COPY.archived }));
    await waitFor(() => {
      expect(header.querySelector('[data-project-count]')?.textContent).toBe('1');
    });
    expect(screen.getByRole('heading', { level: 1, name: 'Projects' }).className).not.toContain('sr-only');

    await userEvent.click(screen.getByRole('button', { name: PROJECT_LIFECYCLE_COPY.active }));
    await waitFor(() => {
      expect(header.querySelector('[data-project-count]')?.textContent).toBe(
        PROJECTS_SECTION_COPY.projectCountLabel(2, 3, 0),
      );
    });
  });

  it('keeps the top bar unchanged inside an open project (sr-only h1 naming the project, no project count)', () => {
    useLibraryStore.setState({
      projects: [makeProject('p-0', 'First'), makeProject('p-1', 'Second')],
      hubSection: 'projects',
      hubProjectId: 'p-0',
    });
    const { container } = renderHub();

    expect(container.querySelectorAll('h1')).toHaveLength(1);
    const h1 = screen.getByRole('heading', { level: 1, name: 'First' });
    expect(h1.className).toContain('sr-only');
    expect(container.querySelector('[data-hub-header] [data-project-count]')).toBeNull();
  });

  it('keeps Start and Recents titles visible in the top bar with the same type style and no count', () => {
    useLibraryStore.setState({
      projects: [makeProject('p-0', 'First'), makeProject('p-1', 'Second')],
    });
    for (const [hubSection, expectedLabel] of [['start', 'Start'], ['recents', 'Recents']] as const) {
      useLibraryStore.setState({ hubSection, hubProjectId: null });
      const { container, unmount } = renderHub();
      const header = container.querySelector('[data-hub-header]')!;
      const h1 = screen.getByRole('heading', { level: 1, name: expectedLabel });
      expect(header.contains(h1)).toBe(true);
      expect(h1.className).not.toContain('sr-only');
      expect(h1.className).toContain('text-[15px]');
      expect(h1.className).toContain('font-semibold');
      expect(header.querySelector('[data-project-count]')).toBeNull();
      unmount();
    }
  });

  it('omits the count and empty section header when Projects is empty', async () => {
    useLibraryStore.setState({
      projects: [],
      remoteProjects: [],
      hubSection: 'projects',
      hubProjectId: null,
    });
    const { container } = renderHub();

    const h1 = screen.getByRole('heading', { level: 1, name: 'Projects' });
    expect(h1.className).not.toContain('sr-only');
    expect(container.querySelector('[data-hub-header] [data-project-count]')).toBeNull();
    await waitFor(() => {
      expect(container.querySelector('[data-projects-empty="true"]')).not.toBeNull();
    });
    expect(container.querySelector('[data-projects-header]')).toBeNull();
  });
});
