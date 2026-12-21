// @vitest-environment jsdom
/**
 * A filter control that removes itself when pressed ("Show all", a pressed chip at 0) must hand the
 * caret to a control that stays, not drop it on the page; focus the person already moved is left alone.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { LibraryProject } from '@/lib/library/types';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { useLibraryStore } from '@/state/libraryStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';
import { TEXT_LINK } from '@/ui/projects/projectButtonStyles';

vi.mock('@/ui/projects/SyncControls', () => ({
  BrowserRefreshButton: () => null,
  RemoteProjectActions: () => null,
  ProjectCardSyncBadge: () => null,
}));

vi.mock('@/lib/library/storageUsage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/library/storageUsage')>();
  return { ...actual, browserStoragePersisted: vi.fn(async () => false), requestBrowserStoragePersistence: vi.fn(async () => false) };
});

import { ProjectsSection } from './ProjectsSection';
import { rememberProjectHubBrowseState, resetProjectHubBrowseState } from './projectHubBrowseState';
import { PROJECTS_SECTION_COPY } from './projectsSectionCopy';

function project(overrides: Partial<LibraryProject> & { id: string; name: string }): LibraryProject {
  return { createdAt: 1_000, updatedAt: 2_000, documents: [], ...overrides };
}

function photoDoc(id: string) {
  return {
    id, title: id, width: 10, height: 10, addedAt: 1, layerCount: 1, thumbnail: null,
    source: { kind: 'snapshot' as const, tileDocumentId: `tile-${id}` },
  };
}

function methodJob(id: string, target: LibraryProject, status: AutomationJobRecord['status'], docId: string): AutomationJobRecord {
  return {
    id, createdAt: 10, updatedAt: 10, status,
    plan: {
      kind: 'project-method-v1',
      target: { kind: 'project', projectId: target.id },
      projectMethod: { projectCreatedAt: target.createdAt, targets: [{ documentRefId: docId }] },
    },
  } as unknown as AutomationJobRecord;
}

function seed(projects: LibraryProject[]) {
  useLibraryStore.setState({
    hydrated: true, hydrationStatus: 'ready', hydrationFailure: null, projects, remoteProjects: [], hubProjectId: null,
  });
}

/** Two projects with a running and a stopped status, so two chips stay whatever is pressed. */
function seedWithStatuses() {
  const running = project({ id: 'p-run', name: 'Running cat', updatedAt: 1_000, documents: [photoDoc('d-run')] });
  const stopped = project({ id: 'p-stop', name: 'Stopped cat', updatedAt: 2_000, documents: [photoDoc('d-stop')] });
  seed([running, stopped]);
  useAutomationJobsStore.setState({
    jobs: [methodJob('job-run', running, 'running', 'd-run'), methodJob('job-stop', stopped, 'interrupted', 'd-stop')],
  });
}

function renderSection() {
  return render(
    <CanvasActionsProvider>
      <TooltipProvider><ProjectsSection /></TooltipProvider>
    </CanvasActionsProvider>,
  );
}

const chipName = (kind: Parameters<typeof PROJECTS_SECTION_COPY.statusChipLabel>[0], count: number) =>
  `${PROJECTS_SECTION_COPY.statusChipLabel(kind)} ${count}`;

const savedScrollIntoView = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView');
beforeAll(() => {
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: () => undefined });
});
afterAll(() => {
  if (savedScrollIntoView) Object.defineProperty(Element.prototype, 'scrollIntoView', savedScrollIntoView);
  else Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
});

let listItems = null as { mockRestore: () => void } | null;
beforeEach(() => {
  resetProjectHubBrowseState();
  listItems = vi.spyOn(automationJobsDatabase, 'listItems').mockResolvedValue({ items: [], corruptCount: 0 });
  useAutomationJobsStore.setState({ jobs: [] });
  seed([]);
});
afterEach(() => {
  cleanup();
  listItems?.mockRestore();
  useAutomationJobsStore.setState({ jobs: [] });
});

describe('filter controls that remove themselves hand focus on', () => {
  it('moves focus from the status-row Show all to a status chip', async () => {
    seedWithStatuses();
    const { container } = renderSection();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: chipName('running', 1) }));

    const reset = container.querySelector<HTMLButtonElement>('[data-project-status-reset="true"]')!;
    // Show All inside the chip row is the one in-sentence link, not an accent-coloured hover underline.
    expect(reset.className).toBe(TEXT_LINK);
    reset.focus();
    await user.keyboard('{Enter}');

    expect(reset.isConnected).toBe(false);
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(container.querySelector('button[data-project-status-chip]'));
  });

  it('moves focus from the filter-empty Show all to the first project card', async () => {
    seed([project({ id: 'p-a', name: 'Alpha', updatedAt: 3_000 }), project({ id: 'p-b', name: 'Beta', updatedAt: 1_000 })]);
    rememberProjectHubBrowseState({ statusKinds: ['review'] });
    const { container } = renderSection();
    const user = userEvent.setup();

    await screen.findByRole('button', { name: chipName('review', 0) });
    const emptyReset = container.querySelector<HTMLButtonElement>('[data-project-filter-reset="true"]')!;
    expect(container.querySelector('button[data-project-card]')).toBeNull();
    emptyReset.focus();
    await user.keyboard('{Enter}');

    expect(emptyReset.isConnected).toBe(false);
    expect(document.activeElement).toBe(container.querySelector('button[data-project-card]'));
  });

  it('moves focus from a pressed 0-count chip turned off to the first remaining chip', async () => {
    seedWithStatuses();
    rememberProjectHubBrowseState({ statusKinds: ['review'] });
    const { container } = renderSection();
    const user = userEvent.setup();

    const zeroChip = await screen.findByRole('button', { name: chipName('review', 0) });
    await screen.findByRole('button', { name: chipName('running', 1) });
    zeroChip.focus();
    await user.keyboard('{Enter}');

    expect(zeroChip.isConnected).toBe(false);
    const first = container.querySelector<HTMLButtonElement>('button[data-project-status-chip]');
    expect(first?.dataset.projectStatusChip).not.toBe('review');
    expect(document.activeElement).toBe(first);
  });

  it('does not override focus that is elsewhere when Show all is pressed', async () => {
    seedWithStatuses();
    const { container } = renderSection();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: chipName('running', 1) }));

    const sortTrigger = screen.getByRole('combobox', { name: 'Sort projects' });
    sortTrigger.focus();
    // A pointer press that does not focus the button (as Safari does) leaves focus where it was.
    fireEvent.click(container.querySelector<HTMLButtonElement>('[data-project-status-reset="true"]')!);

    expect(container.querySelector('[data-project-status-reset="true"]')).toBeNull();
    expect(document.activeElement).toBe(sortTrigger);
  });
});
