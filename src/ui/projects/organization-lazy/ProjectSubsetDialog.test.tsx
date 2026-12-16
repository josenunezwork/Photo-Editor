// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { TooltipProvider } from '@/ui/primitives';
import { PROJECT_SUBSET_COPY as COPY } from '@/ui/projects/projectSubsetCopy';
import type { ProjectSubsetView, ProjectSubsetWorkflow } from '@/ui/projects/useProjectSubsetWorkflow';
import { ProjectSubsetDialog } from './ProjectSubsetDialog';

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

function makeWorkflow(view: ProjectSubsetView): ProjectSubsetWorkflow {
  return {
    view,
    DialogComponent: null,
    begin: vi.fn(),
    submit: vi.fn(async () => {}),
    close: vi.fn(),
    changeName: vi.fn(),
    openProject: vi.fn(),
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
      makeDoc('d3', 'ceramic-plate-03', THUMB_A),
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

describe('ProjectSubsetDialog', () => {
  it('renders rich header, DialogPreviewStrip, borderless name input focused on open, and omits 0 hidden prose', () => {
    const workflow = makeWorkflow({
      phase: 'draft',
      name: '',
      count: 2,
      hidden: 0,
      message: '',
    });

    render(
      <TooltipProvider>
        <ProjectSubsetDialog workflow={workflow} />
      </TooltipProvider>,
    );

    const dialog = screen.getByRole('dialog', { name: 'New Project from 2 Photos' });
    expect(dialog.querySelector('[data-dialog-icon-tile="tool"]')).not.toBeNull();
    expect(within(dialog).getByText('From Studio Ceramics Fall · shared on this device')).toBeTruthy();

    // Never shows the awkward "0 hidden photos when opened" technical string.
    expect(dialog.textContent).not.toContain('0 hidden');
    expect(dialog.textContent).not.toContain('when opened');

    // Renders thumbnails in DialogPreviewStrip for the selected photos.
    const strip = within(dialog).getByRole('list', { name: COPY.selectedPhotos });
    const images = within(strip).getAllByRole('img');
    expect(images).toHaveLength(2);
    expect(images[0]?.getAttribute('alt')).toBe('ceramic-bowl-01');
    expect(images[1]?.getAttribute('alt')).toBe('ceramic-mug-02');

    // Borderless filled name field with placeholder receives initial focus, never header ×.
    const nameInput = within(dialog).getByLabelText<HTMLInputElement>(COPY.name);
    expect(document.activeElement).toBe(nameInput);
    expect(nameInput.placeholder).toBe('Studio Ceramics Fall — Selection');
    expect(nameInput.className).toContain('bg-control-fill');
    expect(nameInput.className).not.toContain('bg-input');

    // Caveats live in collapsed Details with Cloud backup / non-backup facts.
    const details = within(dialog).getByText(COPY.detailsSummary).closest('details');
    expect(details).not.toBeNull();
    expect(details?.hasAttribute('open')).toBe(false);
    expect(details?.textContent).toContain(COPY.factNotCopied);
    expect(details?.textContent).toContain(COPY.factNotBackup);

    // Pinned footer has quiet Cancel and count-bearing Create Project (2) primary.
    expect(within(dialog).getByRole('button', { name: COPY.cancel })).toBeTruthy();
    const createBtn = within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Create Project (2)' });
    expect(createBtn.disabled).toBe(true);
  });

  it('submits from the pinned footer button and shows hidden count only when hidden > 0', () => {
    const view: ProjectSubsetView = {
      phase: 'draft',
      name: 'Fall Picks',
      count: 3,
      hidden: 1,
      message: '',
    };
    const workflow = makeWorkflow(view);

    render(
      <TooltipProvider>
        <ProjectSubsetDialog workflow={workflow} />
      </TooltipProvider>,
    );

    const dialog = screen.getByRole('dialog', { name: 'New Project from 3 Photos' });
    expect(within(dialog).getByText(/1 hidden photo included/u)).toBeTruthy();

    const createBtn = within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Create Project (3)' });
    expect(createBtn.disabled).toBe(false);
    fireEvent.click(createBtn);
    expect(workflow.submit).toHaveBeenCalledWith(view);
  });

  it('switches to success tone and Open Project primary after creation', () => {
    const view: ProjectSubsetView = {
      phase: 'settled',
      name: 'Fall Picks',
      count: 2,
      hidden: 0,
      message: COPY.created('Fall Picks', 2),
      outcome: { status: 'created', id: 'new-1', name: 'Fall Picks', count: 2, cached: true, recovered: false },
    };
    const workflow = makeWorkflow(view);

    render(
      <TooltipProvider>
        <ProjectSubsetDialog workflow={workflow} />
      </TooltipProvider>,
    );

    const dialog = screen.getByRole('dialog', { name: COPY.title });
    expect(dialog.querySelector('[data-dialog-icon-tile="success"]')).not.toBeNull();

    const openBtn = within(dialog).getByRole('button', { name: COPY.open });
    fireEvent.click(openBtn);
    expect(workflow.openProject).toHaveBeenCalledWith(view);
  });

  it('prefills the suggested name once so Create is enabled, and selects it on focus', () => {
    const workflow = makeWorkflow({ phase: 'draft', name: '', count: 2, hidden: 0, message: '' });
    const { rerender } = render(
      <TooltipProvider>
        <ProjectSubsetDialog workflow={workflow} />
      </TooltipProvider>,
    );
    expect(workflow.changeName).toHaveBeenCalledTimes(1);
    expect(workflow.changeName).toHaveBeenCalledWith(workflow.view, COPY.namePlaceholder('Studio Ceramics Fall'));

    const filled = makeWorkflow({ phase: 'draft', name: 'Studio Ceramics Fall — Selection', count: 2, hidden: 0, message: '' });
    rerender(
      <TooltipProvider>
        <ProjectSubsetDialog workflow={filled} />
      </TooltipProvider>,
    );
    const dialog = screen.getByRole('dialog');
    const create = within(dialog).getByRole('button', { name: COPY.createWithCount(2) });
    expect((create as HTMLButtonElement).disabled).toBe(false);
    const field = within(dialog).getByRole('textbox') as HTMLInputElement;
    field.setSelectionRange(0, 0);
    fireEvent.focus(field);
    expect(field.selectionStart).toBe(0);
    expect(field.selectionEnd).toBe(field.value.length);
    expect(filled.changeName).not.toHaveBeenCalled();
  });
});
