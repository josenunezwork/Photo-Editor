// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { Dialog, TooltipProvider } from '@/ui/primitives';
import { PROJECT_COLLECTION_APPEND_COPY as COPY } from '@/ui/projects/projectCollectionAppendCopy';
import type {
  ProjectCollectionAppendView,
  ProjectCollectionAppendWorkflow,
} from '@/ui/projects/useProjectCollectionAppendWorkflow';
import { ProjectCollectionAppendDialog } from './ProjectCollectionAppendDialog';

const THUMB_A =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==';
const THUMB_B =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYPgPAAEDAQAIicLsAAAASUVORK5CYII=';

const initialLibrary = useLibraryStore.getState();

function makeDoc(id: string, title: string, thumbnail = THUMB_A): LibraryDocumentRef {
  return {
    id,
    title,
    width: 960,
    height: 720,
    layerCount: 1,
    thumbnail,
    source: { kind: 'snapshot', tileDocumentId: `tile-${id}`, fidelity: 'editable' },
    addedAt: 10,
    revisionAtAdd: 1,
    storageBytes: 1024,
  };
}

function makeWorkflow(view: ProjectCollectionAppendView): ProjectCollectionAppendWorkflow {
  return {
    view,
    Body: null,
    begin: vi.fn(),
    choose: vi.fn(async () => {}),
    submit: vi.fn(async () => {}),
    close: vi.fn(),
    openProject: vi.fn(async () => {}),
    refreshLibrary: vi.fn(async () => {}),
  };
}

beforeEach(() => {
  const project: LibraryProject = {
    id: 'proj-1',
    name: 'Studio Ceramics Fall',
    createdAt: 1,
    updatedAt: 2,
    documents: [
      makeDoc('d1', 'ceramic-bowl-01', THUMB_A),
      makeDoc('d2', 'ceramic-mug-02', THUMB_B),
    ],
  };
  useLibraryStore.setState({
    projects: [project],
    hubSection: 'projects',
    hubProjectId: 'proj-1',
  });
  rememberProjectPhotoSelection('proj-1', ['d1', 'd2']);
});

afterEach(() => {
  cleanup();
  rememberProjectPhotoSelection('proj-1', []);
  useLibraryStore.setState(initialLibrary, true);
});

describe('ProjectCollectionAppendDialog', () => {
  it('renders DialogPreviewStrip, moves focus off host × onto SearchInput, shows inline destination delta without duplicate blue box, and keeps Project ID in Details', () => {
    const choice = {
      id: 'dest-outlet-uuid-1234',
      name: 'Outlet Archive',
      count: 0,
      eligible: true,
      createdAt: 1,
      updatedAt: 1,
    };
    const view: ProjectCollectionAppendView = {
      phase: 'draft',
      count: 2,
      hidden: 0,
      choices: [choice],
      destination: { ...choice, incarnation: 'inc-1', documentIds: [] },
      target: { id: choice.id, name: choice.name },
      message: '',
    };
    const workflow = makeWorkflow(view);

    render(
      <TooltipProvider>
        <Dialog onOpenChange={vi.fn()} open title={COPY.title}>
          <ProjectCollectionAppendDialog workflow={workflow} />
        </Dialog>
      </TooltipProvider>,
    );

    const dialog = screen.getByRole('dialog', { name: COPY.title });

    // Initial focus moves off host × onto the search input.
    const searchInput = within(dialog).getByRole('searchbox', { name: COPY.search });
    expect(document.activeElement).toBe(searchInput);

    // Renders selected photo thumbnails in DialogPreviewStrip.
    const strip = within(dialog).getByRole('list', { name: 'Selected photos' });
    expect(within(strip).getAllByRole('img')).toHaveLength(2);

    // Only ONE blue accent-surface box exists (the selected destination card), not two stacked blue boxes.
    const accentBoxes = dialog.querySelectorAll('.bg-accent-surface');
    expect(accentBoxes).toHaveLength(1);
    expect(within(dialog).getByText('0 photos → 2 photos · Local project')).toBeTruthy();

    // Internal Project ID is tucked inside closed Details, never in the main view.
    const idNode = within(dialog).getByText(COPY.identity(choice.id));
    const details = idNode.closest('details');
    expect(details).not.toBeNull();
    expect(details?.hasAttribute('open')).toBe(false);

    // Primary button carries the photo count and submits cleanly.
    const addBtn = within(dialog).getByRole('button', { name: 'Add 2 Photos' });
    fireEvent.click(addBtn);
    expect(workflow.submit).toHaveBeenCalledWith(view);

    // A quiet Cancel sits beside the primary in the same footer row and closes the workflow.
    const cancel = within(dialog).getByRole('button', { name: COPY.cancel });
    expect(cancel.closest('[data-collection-append-actions]')).toBe(addBtn.closest('[data-collection-append-actions]'));
    fireEvent.click(cancel);
    expect(workflow.close).toHaveBeenCalledWith(view);
  });

  it('shows DialogEmptyState when no destination projects exist or search finds no matches', () => {
    const emptyWorkflow = makeWorkflow({
      phase: 'draft',
      count: 2,
      hidden: 0,
      choices: [],
      destination: null,
      target: null,
      message: '',
    });

    const first = render(
      <TooltipProvider>
        <ProjectCollectionAppendDialog workflow={emptyWorkflow} />
      </TooltipProvider>,
    );
    expect(screen.getByText(COPY.noProjects)).toBeTruthy();
    first.unmount();

    const searchWorkflow = makeWorkflow({
      phase: 'draft',
      count: 2,
      hidden: 0,
      choices: [
        { id: 'd1', name: 'Outlet Archive', count: 1, eligible: true, createdAt: 1, updatedAt: 1 },
      ],
      destination: null,
      target: null,
      message: '',
    });
    render(
      <TooltipProvider>
        <ProjectCollectionAppendDialog workflow={searchWorkflow} />
      </TooltipProvider>,
    );
    const searchInput = screen.getByRole('searchbox', { name: COPY.search });
    fireEvent.change(searchInput, { target: { value: 'zzzzz' } });
    expect(screen.getByText(COPY.noMatches)).toBeTruthy();
  });

  it('renders Refresh Projects and Open Project when settled after adding', () => {
    const view: ProjectCollectionAppendView = {
      phase: 'settled',
      count: 2,
      hidden: 0,
      choices: [],
      destination: null,
      target: { id: 'dest-1', name: 'Outlet Archive' },
      message: COPY.added('Outlet Archive', 2),
      outcome: {
        status: 'added',
        id: 'dest-1',
        createdAt: 1,
        incarnation: 'inc-1',
        name: 'Outlet Archive',
        count: 2,
        insertedIds: ['r1', 'r2'],
        cached: true,
        recovered: false,
      },
    };
    const workflow = makeWorkflow(view);

    render(
      <TooltipProvider>
        <ProjectCollectionAppendDialog workflow={workflow} />
      </TooltipProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: COPY.refresh }));
    expect(workflow.refreshLibrary).toHaveBeenCalledWith(view);

    fireEvent.click(screen.getByRole('button', { name: COPY.open }));
    expect(workflow.openProject).toHaveBeenCalledWith(view);
  });
});
