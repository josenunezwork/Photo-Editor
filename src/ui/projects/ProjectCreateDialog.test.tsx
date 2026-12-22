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
    begin: vi.fn(),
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
});
