// @vitest-environment jsdom
import { IDBFactory } from 'fake-indexeddb';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { deleteProjectWithTileIntegrity, mutateProject } from '@/lib/library/libraryDb';
import type { LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { ProjectDuplicateDialog } from './ProjectDuplicateDialog';
import { ProjectLifecycleList } from './ProjectLifecycleArea';
import { PROJECT_LIFECYCLE_COPY as COPY } from './projectLifecycleCopy';
import { useProjectCreationWorkflow } from './useProjectCreationWorkflow';
import { useProjectDuplicateWorkflow } from './useProjectDuplicateWorkflow';

const initialLibrary = useLibraryStore.getState();
const initialEditor = useEditorStore.getState();

function CreationHarness() {
  const creation = useProjectCreationWorkflow('hub');
  return (
    <div>
      <button onClick={(event) => creation.begin(event.currentTarget)} type="button">New Project</button>
      {creation.view ? <div data-testid="creation-phase">{creation.view.phase}</div> : null}
    </div>
  );
}

function DuplicateHarness({ target }: { target: LibraryProject }) {
  const duplicate = useProjectDuplicateWorkflow();
  return (
    <div>
      <button onClick={(event) => { duplicate.begin(target.id, target.name, event.currentTarget); }} type="button">Duplicate</button>
      {duplicate.view ? <div data-testid="duplicate-phase">{duplicate.view.phase}</div> : null}
    </div>
  );
}

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  useEditorStore.setState({ hubOpen: true });
  useLibraryStore.setState({
    hydrated: true,
    hydrationStatus: 'ready',
    hydrationFailure: null,
    projects: [],
    lastDeletedProjectId: null,
    lastArchivedProjectId: null,
    hubSection: 'projects',
    hubProjectId: null,
    cullRequest: null,
    projectAutomationProjectId: null,
  });
});

afterEach(() => {
  cleanup();
  useLibraryStore.setState(initialLibrary);
  useEditorStore.setState(initialEditor);
  vi.unstubAllGlobals();
});

describe('ProjectLifecycleList stale cross-tab restore and unarchive', () => {
  // Defect: src/ui/projects/ProjectLifecycleArea.tsx:139-141 unconditionally calls setRestored({ name, view })
  // even when restoreDeletedProject observed status 'missing' and dropped the permanently deleted project.
  it('does not falsely announce a project was restored when another tab already permanently deleted it', async () => {
    const store = useLibraryStore.getState();
    const project = await store.createProject('Campaign');
    const sibling = await store.createProject('Other deleted');
    await store.deleteProject(project.id);
    await store.deleteProject(sibling.id);
    const deletedAt = useLibraryStore.getState().projects.find((p) => p.id === project.id)!.deletedAt!;

    // Another tab permanently deletes the project directly in IndexedDB while this tab still shows it.
    await deleteProjectWithTileIntegrity(project.id, Date.now(), undefined, true, deletedAt);

    render(<ProjectLifecycleList view="deleted" />);
    const campaignRow = document.querySelector<HTMLElement>(`[data-project-row="${project.id}"]`)!;
    const restoreCampaign = campaignRow.querySelector<HTMLButtonElement>('button')!;
    fireEvent.click(restoreCampaign);

    // Wait for the async restore handler (including finally { setBusy(false) }) to finish completely.
    await waitFor(() => {
      expect(useLibraryStore.getState().projects.find((p) => p.id === project.id)).toBeUndefined();
      const siblingButton = document.querySelector<HTMLElement>(`[data-project-row="${sibling.id}"] button`);
      expect(siblingButton?.getAttribute('aria-disabled')).toBe('false');
    });
    expect(screen.queryByText(COPY.restoredNotice('Campaign'))).toBeNull();
  });

  // Defect: src/ui/projects/ProjectLifecycleArea.tsx:140-141 unconditionally announces "back in Projects" even
  // when archiveProject(id, false) was a no-op because another tab moved the project to Recently deleted.
  it('does not falsely announce an archived project is back in Projects when another tab moved it to Recently deleted', async () => {
    const store = useLibraryStore.getState();
    const project = await store.createProject('Spring');
    const sibling = await store.createProject('Other archived');
    await store.archiveProject(project.id, true);
    await store.archiveProject(sibling.id, true);

    // Another tab moves the archived project to Recently deleted while this tab still renders Archived.
    await mutateProject(project.id, (current) => ({ ...current, deletedAt: Date.now() }));

    render(<ProjectLifecycleList view="archived" />);
    const springRow = document.querySelector<HTMLElement>(`[data-project-row="${project.id}"]`)!;
    const unarchiveSpring = springRow.querySelector<HTMLButtonElement>('button')!;
    fireEvent.click(unarchiveSpring);

    // Wait for the async restore handler (including finally { setBusy(false) }) to finish completely.
    await waitFor(() => {
      expect(useLibraryStore.getState().projects.find((p) => p.id === project.id)?.deletedAt).toEqual(expect.any(Number));
      const siblingButton = document.querySelector<HTMLElement>(`[data-project-row="${sibling.id}"] button`);
      expect(siblingButton?.getAttribute('aria-disabled')).toBe('false');
    });
    expect(screen.queryByText(COPY.unarchivedNotice('Spring'))).toBeNull();
  });

  it('announces the restore, not a failure, when another tab already restored the project', async () => {
    const store = useLibraryStore.getState();
    const project = await store.createProject('Autumn');
    await store.createProject('Other deleted');
    await store.deleteProject(project.id);

    // Another tab restores the project while this tab still shows it in Recently deleted.
    await mutateProject(project.id, (current) => { const next = { ...current }; delete next.deletedAt; return next; });

    render(<ProjectLifecycleList view="deleted" />);
    fireEvent.click(document.querySelector<HTMLElement>(`[data-project-row="${project.id}"] button`)!);

    expect(await screen.findByText(COPY.restoredNotice('Autumn'))).not.toBeNull();
    expect(screen.queryByText(COPY.failure)).toBeNull();
  });
});

describe('stale hubProjectId after cross-tab delete breaks New Project and Duplicate on the active grid', () => {
  // Defect: src/ui/projects/useProjectCreationWorkflow.ts:24-25 checks library.projects.some(p => p.id === hubProjectId)
  // without excluding deleted/archived projects, silently disabling New Project when hubProjectId is stale.
  it.fails('still allows starting New Project when hubProjectId holds a project another tab moved to Recently deleted', async () => {
    const store = useLibraryStore.getState();
    const opened = await store.createProject('Opened in detail');
    await store.createProject('Other active');
    useLibraryStore.setState({ hubProjectId: opened.id });

    // Another tab deletes the opened project; cache refresh updates projects without clearing hubProjectId,
    // so ProjectsSection renders the active grid while hubProjectId still names the deleted project.
    await mutateProject(opened.id, (current) => ({ ...current, deletedAt: Date.now() }));
    await act(async () => { await store.hydrateLibrary(); });

    render(<CreationHarness />);
    fireEvent.click(screen.getByRole('button', { name: 'New Project' }));

    expect(screen.queryByTestId('creation-phase')?.textContent).toBe('draft');
  });

  // Defect: src/ui/projects/useProjectDuplicateWorkflow.ts:13 requires library.hubProjectId === null, silently
  // disabling Duplicate on every card when hubProjectId still names a project deleted in another tab.
  it.fails('still allows Duplicating an active project when hubProjectId holds a project another tab deleted', async () => {
    const store = useLibraryStore.getState();
    const opened = await store.createProject('Opened in detail');
    const survivor = await store.createProject('Survivor');
    useLibraryStore.setState({ hubProjectId: opened.id });

    await mutateProject(opened.id, (current) => ({ ...current, deletedAt: Date.now() }));
    await act(async () => { await store.hydrateLibrary(); });

    render(<DuplicateHarness target={survivor} />);
    fireEvent.click(screen.getByRole('button', { name: 'Duplicate' }));

    expect(screen.queryByTestId('duplicate-phase')).not.toBeNull();
    await waitFor(() => {
      expect(screen.queryByTestId('duplicate-phase')?.textContent).toBe('created');
    });
  });
});

describe('ProjectDuplicateDialog copy cover tile', () => {
  // Defect: src/ui/projects/ProjectDuplicateDialog.tsx:69 passes view.source.id instead of copyTarget.id to the
  // right-hand ProjectCoverTile, so the copy's cover disappears if the source project is removed.
  it.fails('renders the created copy cover from copy.id rather than source.id when source is gone', () => {
    const thumb = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const copyProject: LibraryProject = {
      id: 'copy-id',
      name: 'Portraits copy',
      createdAt: 2,
      updatedAt: 2,
      documents: [{
        id: 'copy-doc',
        title: 'Shot 1',
        width: 100,
        height: 100,
        layerCount: 1,
        thumbnail: thumb,
        addedAt: 2,
        source: { kind: 'snapshot', tileDocumentId: 'tile-1' },
      }],
    };
    // Source project was removed after duplication finished; only the copy remains in the store.
    useLibraryStore.setState({ projects: [copyProject] });

    render(
      <ProjectDuplicateDialog
        close={() => undefined}
        openCopy={() => undefined}
        view={{
          source: { id: 'source-gone', name: 'Portraits' },
          phase: 'created',
          copy: { id: copyProject.id, name: copyProject.name, count: 1 },
        }}
      />,
    );

    const figures = document.querySelectorAll('[data-project-duplicate-covers] figure');
    expect(figures).toHaveLength(2);
    const copyImg = figures[1]?.querySelector('img');
    expect(copyImg?.getAttribute('src')).toBe(thumb);
  });
});
