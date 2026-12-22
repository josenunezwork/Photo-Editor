// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { TooltipProvider } from '@/ui/primitives';
import { DRAFT_ACTIVE_ATTRIBUTE } from '@/ui/primitives/draftInput';

import { ProjectRenameDialog, ProjectRenameOutcome } from './ProjectRenameDialog';
import { PROJECT_RENAME_COPY as COPY } from './projectRenameCopy';
import type { ProjectRenameView, ProjectRenameWorkflow } from './useProjectRenameWorkflow';

const initialLibrary = useLibraryStore.getState();

function makeDoc(id: string): LibraryDocumentRef {
  return {
    id,
    title: id,
    width: 1200,
    height: 900,
    addedAt: 1,
    layerCount: 1,
    thumbnail: null,
    source: { kind: 'snapshot', tileDocumentId: `tile-${id}` },
  };
}

function makeProject(id: string, name: string, count: number): LibraryProject {
  return {
    id,
    name,
    createdAt: 1,
    updatedAt: 2,
    documents: Array.from({ length: count }, (_, idx) => makeDoc(`doc-${idx}`)),
  };
}

function makeWorkflow(
  view: ProjectRenameView | null,
  overrides: Partial<ProjectRenameWorkflow> = {},
): ProjectRenameWorkflow {
  const busy = overrides.busy ?? (view?.phase === 'pending' || view?.phase === 'checking');
  const readOnly = overrides.readOnly ?? (busy || (view !== null && view.phase !== 'draft' && view.phase !== 'saved'));
  return {
    view,
    busy,
    readOnly,
    canSubmit: overrides.canSubmit ?? (!readOnly && Boolean(view?.edited && view.name.trim().length > 0)),
    begin: vi.fn(),
    changeName: vi.fn(),
    submit: vi.fn(),
    cancelDraft: vi.fn(),
    checkStoredName: vi.fn(),
    renameAgain: vi.fn(),
    useStoredName: vi.fn(),
    close: vi.fn(),
    ...overrides,
  };
}

beforeEach(() => {
  useLibraryStore.setState({ projects: [] });
});

afterEach(() => {
  cleanup();
  useLibraryStore.setState(initialLibrary, true);
});

describe('ProjectRenameDialog', () => {
  it('renders DialogIconTile, current project + photo count subtitle, borderless 13px input, pinned footer, and focuses Name', () => {
    useLibraryStore.setState({ projects: [makeProject('proj-1', 'Studio Ceramics Fall', 4)] });
    const workflow = makeWorkflow({
      projectId: 'proj-1',
      name: 'Studio Ceramics Winter',
      edited: true,
      phase: 'draft',
      requestedName: null,
      storedName: null,
    });

    render(
      <TooltipProvider>
        <ProjectRenameDialog workflow={workflow} />
      </TooltipProvider>,
    );

    const dialog = screen.getByRole('dialog', { name: COPY.title });
    expect(dialog.querySelector('[data-dialog-icon-tile="tool"]')).not.toBeNull();
    // Subtitle tracks the saved project name + photo count, not the edited draft.
    expect(dialog.textContent).toContain('Studio Ceramics Fall · 4 photos');
    expect(dialog.textContent).not.toContain('proj-1');
    expect(dialog.textContent).not.toContain(COPY.description);

    const input = within(dialog).getByLabelText(COPY.name) as HTMLInputElement;
    expect(input.getAttribute('data-project-rename-name')).toBe('true');
    expect(input.value).toBe('Studio Ceramics Winter');
    expect(input.className).toContain('bg-control-fill');
    expect(input.className).toContain('text-[13px]');
    expect(input.className).not.toContain('bg-input');
    expect(input.className).not.toContain('border-border');
    expect(document.activeElement).toBe(input);

    const form = dialog.querySelector('form');
    expect(form).not.toBeNull();
    const submit = within(dialog).getByRole('button', { name: COPY.rename }) as HTMLButtonElement;
    const cancel = within(dialog).getByRole('button', { name: COPY.cancel });
    expect(form?.contains(submit)).toBe(false);
    expect(form?.contains(cancel)).toBe(false);
    expect(submit.getAttribute('form')).toBe(form?.id);
    expect(submit.disabled).toBe(false);
  });

  it('uses singular photo count and falls back cleanly when the project is absent from store', () => {
    useLibraryStore.setState({ projects: [makeProject('proj-single', 'Lookbook', 1)] });
    const singleWorkflow = makeWorkflow({
      projectId: 'proj-single',
      name: 'Lookbook',
      edited: false,
      phase: 'draft',
      requestedName: null,
      storedName: null,
    });
    const { rerender } = render(
      <TooltipProvider>
        <ProjectRenameDialog workflow={singleWorkflow} />
      </TooltipProvider>,
    );
    expect(screen.getByRole('dialog').textContent).toContain('Lookbook · 1 photo');

    const missingWorkflow = makeWorkflow({
      projectId: 'proj-missing',
      name: 'Orphan',
      edited: false,
      phase: 'draft',
      requestedName: null,
      storedName: null,
    });
    rerender(
      <TooltipProvider>
        <ProjectRenameDialog workflow={missingWorkflow} />
      </TooltipProvider>,
    );
    expect(screen.getByRole('dialog').textContent).toContain(COPY.description);
  });

  it('submits on Enter and preserves IME composition Enter and Escape guards', async () => {
    useLibraryStore.setState({ projects: [makeProject('proj-1', 'Campaign', 2)] });
    const user = userEvent.setup();
    const workflow = makeWorkflow({
      projectId: 'proj-1',
      name: 'New Campaign',
      edited: true,
      phase: 'draft',
      requestedName: null,
      storedName: null,
    });
    render(
      <TooltipProvider>
        <ProjectRenameDialog workflow={workflow} />
      </TooltipProvider>,
    );

    const input = screen.getByLabelText(COPY.name);
    fireEvent.compositionStart(input);
    expect(input.getAttribute(DRAFT_ACTIVE_ATTRIBUTE)).toBe('true');
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(workflow.close).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.submit(input.closest('form')!);
    expect(workflow.submit).not.toHaveBeenCalled();

    fireEvent.compositionEnd(input);
    expect(input.getAttribute(DRAFT_ACTIVE_ATTRIBUTE)).toBeNull();
    await user.type(input, '{Enter}');
    expect(workflow.submit).toHaveBeenCalledTimes(1);
  });

  it('renders DialogDetails and borderless recovery actions for uncertain outcomes', () => {
    useLibraryStore.setState({ projects: [makeProject('proj-1', 'Campaign', 2)] });
    const workflow = makeWorkflow({
      projectId: 'proj-1',
      name: 'Requested Name',
      edited: true,
      phase: 'different',
      requestedName: 'Requested Name',
      storedName: 'Stored Name',
    });
    render(
      <TooltipProvider>
        <ProjectRenameDialog workflow={workflow} />
      </TooltipProvider>,
    );

    const dialog = screen.getByRole('dialog', { name: COPY.title });
    expect(dialog.querySelector('[data-dialog-icon-tile="warn"]')).not.toBeNull();
    const outcome = dialog.querySelector('[data-project-rename-outcome="different"]');
    expect(outcome).not.toBeNull();
    const summary = outcome?.querySelector('details summary');
    expect(summary?.textContent).toContain(COPY.details);
    expect(summary?.className).toContain('list-none');

    const againBtn = within(dialog).getByRole('button', { name: COPY.renameAgain });
    expect(againBtn.className).toContain('bg-button-fill');
    expect(againBtn.className).not.toContain('bg-input');
    expect(within(dialog).getByRole('button', { name: COPY.useStoredName })).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: COPY.close })).toBeTruthy();
  });

  it.each([
    ['unconfirmed', null, [COPY.checkStoredName, COPY.close]],
    ['checking', null, [COPY.checkStoredName, COPY.close]],
    ['missing', null, [COPY.checkStoredName, COPY.close]],
    ['unreadable', null, [COPY.checkStoredName, COPY.close]],
    ['different', 'Stored Name', [COPY.renameAgain, COPY.useStoredName, COPY.close]],
    ['matched', 'Requested Name', [COPY.checkStoredName, COPY.useStoredName, COPY.close]],
  ] as const)('shows only the recovery actions that still apply in %s', (phase, storedName, expected) => {
    useLibraryStore.setState({ projects: [makeProject('proj-1', 'Campaign', 2)] });
    const workflow = makeWorkflow({
      projectId: 'proj-1',
      name: 'Requested Name',
      edited: true,
      phase,
      requestedName: 'Requested Name',
      storedName,
    });
    render(
      <TooltipProvider>
        <ProjectRenameDialog workflow={workflow} />
      </TooltipProvider>,
    );

    const dialog = screen.getByRole('dialog', { name: COPY.title });
    const labels = within(dialog).getAllByRole('button')
      .map(button => button.textContent?.trim() ?? '')
      .filter(label => label !== COPY.details && label !== '');
    expect(labels).toEqual(expected);
  });

  it('only speaks a rename where the page title already shows the name, and says nothing more once the name moves on', () => {
    const saved = { projectId: 'proj-1', name: 'Fall', edited: false, phase: 'saved', requestedName: 'Fall', storedName: 'Fall' } as const;
    const { rerender } = render(<ProjectRenameOutcome id="outcome" titleShowsName workflow={makeWorkflow(saved)} />);
    expect(screen.getByRole('status').className).toBe('sr-only');
    expect(screen.getByRole('status').textContent).toBe(COPY.saved('Fall'));
    // Undo put the earlier name back; "Renamed to Fall" is no longer true.
    rerender(<ProjectRenameOutcome id="outcome" titleShowsName workflow={makeWorkflow({ ...saved, name: 'Spring' })} />);
    expect(screen.getByRole('status').textContent).toBe('');
  });

  it('runs the existing handlers from the two buttons left in different', async () => {
    const user = userEvent.setup();
    const workflow = makeWorkflow({
      projectId: 'proj-1',
      name: 'Requested Name',
      edited: true,
      phase: 'different',
      requestedName: 'Requested Name',
      storedName: 'Stored Name',
    });
    render(
      <TooltipProvider>
        <ProjectRenameDialog workflow={workflow} />
      </TooltipProvider>,
    );

    const dialog = screen.getByRole('dialog', { name: COPY.title });
    await user.click(within(dialog).getByRole('button', { name: COPY.renameAgain }));
    expect(workflow.renameAgain).toHaveBeenCalledTimes(1);
    await user.click(within(dialog).getByRole('button', { name: COPY.useStoredName }));
    expect(workflow.useStoredName).toHaveBeenCalledTimes(1);
    expect(workflow.checkStoredName).not.toHaveBeenCalled();
  });
});
