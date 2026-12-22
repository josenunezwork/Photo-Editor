// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TooltipProvider } from '@/ui/primitives';

import { ProjectCreateDialog } from './ProjectCreateDialog';
import { PROJECT_CREATE_COPY as COPY } from './projectCreateCopy';
import type { ProjectCreationView, ProjectCreationWorkflow } from './useProjectCreationWorkflow';

afterEach(cleanup);

function makeWorkflow(view: ProjectCreationView | null): ProjectCreationWorkflow {
  const pending = view?.phase === 'pending';
  return {
    view,
    pending,
    busy: pending || view !== null,
    begin: vi.fn(), changeStart: vi.fn(),
    changeName: vi.fn(),
    submit: vi.fn(),
    close: vi.fn(),
    viewProjects: vi.fn(),
    openProject: vi.fn(),
  };
}

describe('ProjectCreateDialog', () => {
  it('says what it is in words: saved on this device, starts empty (only while drafting), and a Create Project button', () => {
    const view = render(
      <TooltipProvider>
        <ProjectCreateDialog nameId="project-create-name" workflow={makeWorkflow({ phase: 'draft', name: 'Studio' })} />
      </TooltipProvider>,
    );
    const dialog = screen.getByRole('dialog', { name: COPY.title });
    expect(COPY.subtitle).toBe('Saved on this device');
    expect(dialog.textContent).not.toContain('browser');
    expect(COPY.startsEmpty).toBe('Starts empty. Add photos after it opens.');
    expect(within(dialog).getByText(COPY.startsEmpty).className).toContain('text-[12px]');
    expect(within(dialog).getByRole('button', { name: 'Create Project' })).toBeTruthy();
    // The empty field asks for a name; it never reads like a default the person could keep.
    expect(within(dialog).getByLabelText(COPY.name).getAttribute('placeholder')).toBe('Name this project');
    view.unmount();
    render(
      <TooltipProvider>
        <ProjectCreateDialog nameId="project-create-name" workflow={makeWorkflow({ phase: 'pending', name: 'Studio' })} />
      </TooltipProvider>,
    );
    expect(screen.queryByText(COPY.startsEmpty)).toBeNull();
  });

  it('renders DialogIconTile, one-line subtitle, borderless 13px input, pinned footer, and focuses the Name input', () => {
    const workflow = makeWorkflow({ phase: 'draft', name: 'Studio Ceramics Fall' });
    render(
      <TooltipProvider>
        <ProjectCreateDialog nameId="project-create-name" workflow={workflow} />
      </TooltipProvider>,
    );

    const dialog = screen.getByRole('dialog', { name: COPY.title });
    expect(dialog.querySelector('[data-dialog-icon-tile="tool"]')).not.toBeNull();
    expect(dialog.textContent).toContain(COPY.subtitle);
    // No loose body prose paragraph before the field.
    expect(dialog.textContent).not.toContain(COPY.description);

    const input = within(dialog).getByLabelText(COPY.name) as HTMLInputElement;
    expect(input.getAttribute('data-project-create-name')).toBe('true');
    expect(input.className).toContain('bg-control-fill');
    expect(input.className).toContain('text-[13px]');
    expect(input.className).not.toContain('bg-input');
    expect(input.className).not.toContain('border-border');
    expect(document.activeElement).toBe(input);

    const form = dialog.querySelector('form');
    expect(form).not.toBeNull();
    const submit = within(dialog).getByRole('button', { name: COPY.create }) as HTMLButtonElement;
    const cancel = within(dialog).getByRole('button', { name: COPY.cancel });
    expect(form?.contains(submit)).toBe(false);
    expect(form?.contains(cancel)).toBe(false);
    expect(submit.getAttribute('form')).toBe(form?.id);
    expect(submit.disabled).toBe(false);
  });

  it('submits on Enter from the input and blocks Enter during IME composition', async () => {
    const user = userEvent.setup();
    const view: ProjectCreationView = { phase: 'draft', name: 'Lookbook' };
    const workflow = makeWorkflow(view);
    render(
      <TooltipProvider>
        <ProjectCreateDialog nameId="project-create-name" workflow={workflow} />
      </TooltipProvider>,
    );

    const input = screen.getByLabelText(COPY.name);
    fireEvent.compositionStart(input);
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.submit(input.closest('form')!);
    expect(workflow.submit).not.toHaveBeenCalled();

    fireEvent.compositionEnd(input);
    await user.type(input, '{Enter}');
    expect(workflow.submit).toHaveBeenCalledWith(view);
  });

  it('renders outcome states with warn tone, says each once, and keeps project IDs out of visible text', () => {
    const unconfirmed = makeWorkflow({ phase: 'unconfirmed', name: 'Fall' });
    const { rerender } = render(
      <TooltipProvider>
        <ProjectCreateDialog nameId="project-create-name" workflow={unconfirmed} />
      </TooltipProvider>,
    );

    let dialog = screen.getByRole('dialog', { name: COPY.title });
    expect(dialog.querySelector('[data-dialog-icon-tile="warn"]')).not.toBeNull();
    const box = within(dialog).getByRole('status');
    expect(box.textContent).toBe('Could not confirm “Fall” was createdIt may already be in Projects. Look there before you create it again.');
    expect(box.querySelector('details')).toBeNull();

    const created = makeWorkflow({
      phase: 'created',
      project: { id: 'proj-uuid-secret-99', name: 'Fall' },
      canOpen: true,
    });
    rerender(
      <TooltipProvider>
        <ProjectCreateDialog nameId="project-create-name" workflow={created} />
      </TooltipProvider>,
    );

    dialog = screen.getByRole('dialog', { name: COPY.title });
    expect(dialog.querySelector('[data-project-created-id="proj-uuid-secret-99"]')).not.toBeNull();
    expect(dialog.textContent).not.toContain('proj-uuid-secret-99');
    expect(within(dialog).getByRole('status').textContent).toBe('“Fall” was created but did not open.');
    expect(within(dialog).getByRole('button', { name: COPY.openProject })).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: COPY.close })).toBeTruthy();

    const gone = makeWorkflow({ phase: 'created', project: { id: 'proj-uuid-secret-99', name: 'Fall' }, canOpen: false });
    rerender(
      <TooltipProvider>
        <ProjectCreateDialog nameId="project-create-name" workflow={gone} />
      </TooltipProvider>,
    );
    dialog = screen.getByRole('dialog', { name: COPY.title });
    expect(within(dialog).getByRole('status').textContent).toBe('“Fall” was created but did not open.It is no longer in Projects.');
  });
});
