// @vitest-environment jsdom
import { createRef } from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PROJECT_CARD_COPY } from './projectCardCopy';
import { PROJECT_LIFECYCLE_COPY } from './projectLifecycleCopy';
import { ProjectOptionsMenu, type ProjectOptionsAction } from './ProjectOptionsMenu';

afterEach(cleanup);

function setup(overrides: Partial<ProjectOptionsAction> = {}) {
  const run = vi.fn();
  const refusedRun = vi.fn();
  const actions: ProjectOptionsAction[] = [
    { key: 'files', label: 'Add files…', detail: 'Add image files to this project', dataAttribute: 'data-files', onSelect: run, ...overrides },
    { key: 'export', label: 'Export project…', ariaLabel: 'Export project unavailable: Add a document', detail: 'Add a document before exporting this project.', refused: true, dataAttribute: 'data-export', onSelect: refusedRun },
  ];
  const onColor = vi.fn();
  const onRename = vi.fn();
  const onDelete = vi.fn();
  render(<>
    <ProjectOptionsMenu actions={actions} colorTag="blue" onColor={onColor} onDelete={onDelete} onRename={onRename} triggerRef={createRef()} />
  </>);
  return { run, refusedRun, onColor, onRename, onDelete };
}

describe('ProjectOptionsMenu', () => {
  it('gives every action the project page offers an icon, so labels share one alignment', async () => {
    const keys = ['match-product-list', 'find-duplicates', 'run-recipe', 'run-automation', 'recipe-history', 'archive-project', 'add-current', 'add-files', 'add-folder', 'export', 'continue-project', 'saved-context'];
    const actions: ProjectOptionsAction[] = keys.map((key) => ({ key, label: key, dataAttribute: `data-${key}`, onSelect: vi.fn() }));
    render(<ProjectOptionsMenu actions={actions} colorTag={null} onColor={vi.fn()} onDelete={vi.fn()} onRename={vi.fn()} triggerRef={createRef()} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Project options' }));
    for (const key of keys) {
      expect(screen.getByRole('menuitem', { name: key }).querySelector('svg'), key).not.toBeNull();
    }
  });

  it('reaches every action by keyboard under its own accessible name, refused ones included', async () => {
    setup();
    const user = userEvent.setup();
    screen.getByRole('button', { name: 'Project options' }).focus();
    await user.keyboard('{Enter}');
    const items = await screen.findAllByRole('menuitem');
    expect(items.map((item) => item.getAttribute('aria-label') ?? item.textContent?.trim())).toEqual([
      'Add files…', 'Export project unavailable: Add a document', 'Rename Project', 'Color Label', 'Delete project',
    ]);
    expect(screen.getByRole('menuitem', { name: 'Add files…' }).getAttribute('aria-describedby')).toBeTruthy();

    const visited: string[] = [];
    for (let step = 0; step < items.length; step += 1) {
      const active = document.activeElement;
      visited.push(active?.getAttribute('aria-label') ?? active?.textContent?.trim() ?? '');
      await user.keyboard('{ArrowDown}');
    }
    expect(visited).toEqual(['Add files…', 'Export project unavailable: Add a document', 'Rename Project', 'Color Label', 'Delete project']);
  });

  it('shows the same visible names as the hub card menu', async () => {
    setup();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Project options' }));
    expect(PROJECT_CARD_COPY.renameAction).toBe('Rename Project…');
    expect((await screen.findByRole('menuitem', { name: 'Rename Project' })).textContent).toBe(PROJECT_CARD_COPY.renameAction);
    expect(screen.getByRole('menuitem', { name: PROJECT_CARD_COPY.colorLabel }).textContent).toBe(PROJECT_CARD_COPY.colorLabel);
    expect(screen.getByRole('menuitem', { name: 'Delete project' }).textContent).toBe(PROJECT_LIFECYCLE_COPY.deleteProject);
  });

  it('keeps every enabled item in primary text on one line, with Delete in the danger colour', async () => {
    setup();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Project options' }));
    const rename = await screen.findByRole('menuitem', { name: 'Rename Project' });
    expect(rename.className).toContain('text-primary');
    expect(rename.className).not.toContain('text-secondary');
    expect(screen.getByRole('menuitem', { name: 'Add files…' }).className).toContain('text-primary');
    expect(screen.getByRole('menuitem', { name: 'Delete project' }).className).toContain('text-danger');
    // The description is read by assistive technology but shown only as a tooltip, so no row has a second line.
    const description = document.getElementById(screen.getByRole('menuitem', { name: 'Add files…' }).getAttribute('aria-describedby') ?? '');
    expect(description?.className).toContain('sr-only');
  });

  it('runs an action, and leaves a refused one doing nothing with the menu still open', async () => {
    const { run, refusedRun } = setup();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Project options' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Export project unavailable: Add a document' }));
    expect(refusedRun).not.toHaveBeenCalled();
    expect(screen.getByRole('menu')).toBeTruthy();

    await user.click(screen.getByRole('menuitem', { name: 'Add files…' }));
    expect(run).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  });

  it('sets the colour label from its submenu, with the current label checked', async () => {
    const { onColor } = setup();
    const user = userEvent.setup();
    // By keyboard, as jsdom has no layout for the submenu's pointer grace area.
    screen.getByRole('button', { name: 'Project options' }).focus();
    await user.keyboard('{Enter}');
    (await screen.findByRole('menuitem', { name: 'Color Label' })).focus();
    await user.keyboard('{ArrowRight}');
    expect((await screen.findByRole('menuitemradio', { name: 'Set project color blue' })).getAttribute('aria-checked')).toBe('true');
    await waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toBe('Set project color red'));
    await user.keyboard('{Enter}');
    expect(onColor).toHaveBeenCalledWith('red');
  });

  it('hands rename to the title once the menu has closed, and asks before deleting', async () => {
    const { onRename, onDelete } = setup();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Project options' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Rename Project' }));
    await waitFor(() => expect(onRename).toHaveBeenCalledTimes(1));

    await user.click(screen.getByRole('button', { name: 'Project options' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Delete project' }));
    expect(onDelete).toHaveBeenCalledTimes(1);
  });
});
