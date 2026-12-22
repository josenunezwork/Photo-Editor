// @vitest-environment jsdom
import { createRef } from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { MENU_ROW_CLASS, MENU_ROW_DANGER_CLASS } from '@/ui/primitives/menuStyles';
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
    const keys = ['match-product-list', 'find-duplicates', 'run-recipe', 'run-automation', 'brand-kits', 'recipe-history', 'archive-project', 'add-current', 'add-files', 'add-folder', 'export', 'continue-project', 'saved-context', 'command-line-copy', 'command-line-results', 'watch-folder', 'schedule-run'];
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
      'Add files…', 'Export project unavailable: Add a document', PROJECT_CARD_COPY.renameAction, PROJECT_CARD_COPY.colorLabel, PROJECT_LIFECYCLE_COPY.deleteProject,
    ]);
    expect(screen.getByRole('menuitem', { name: 'Add files…' }).getAttribute('aria-describedby')).toBeTruthy();

    const visited: string[] = [];
    for (let step = 0; step < items.length; step += 1) {
      const active = document.activeElement;
      visited.push(active?.getAttribute('aria-label') ?? active?.textContent?.trim() ?? '');
      await user.keyboard('{ArrowDown}');
    }
    expect(visited).toEqual(['Add files…', 'Export project unavailable: Add a document', PROJECT_CARD_COPY.renameAction, PROJECT_CARD_COPY.colorLabel, PROJECT_LIFECYCLE_COPY.deleteProject]);
  });

  it('shows the same visible names as the hub card menu', async () => {
    setup();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Project options' }));
    // No ellipsis: on the project page Rename edits the title in place, no dialog opens.
    expect(PROJECT_CARD_COPY.renameAction).toBe('Rename');
    expect(PROJECT_LIFECYCLE_COPY.deleteProject).toBe('Delete Project…');
    expect((await screen.findByRole('menuitem', { name: PROJECT_CARD_COPY.renameAction })).textContent).toBe(PROJECT_CARD_COPY.renameAction);
    expect(screen.getByRole('menuitem', { name: PROJECT_CARD_COPY.colorLabel }).textContent).toBe(PROJECT_CARD_COPY.colorLabel);
    expect(screen.getByRole('menuitem', { name: PROJECT_LIFECYCLE_COPY.deleteProject }).textContent).toBe(PROJECT_LIFECYCLE_COPY.deleteProject);
  });

  it('gives each row an accessible name equal to its visible label', async () => {
    const actions: ProjectOptionsAction[] = [
      { key: 'add-files', label: 'Add Photos…', detail: 'Add image files to this project', dataAttribute: 'data-files', onSelect: vi.fn() },
      { key: 'archive-project', label: PROJECT_LIFECYCLE_COPY.archive, dataAttribute: 'data-archive', onSelect: vi.fn() },
    ];
    render(<ProjectOptionsMenu actions={actions} colorTag={null} onColor={vi.fn()} onDelete={vi.fn()} onRename={vi.fn()} triggerRef={createRef()} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Project options' }));
    const items = await screen.findAllByRole('menuitem');
    expect(items).toHaveLength(5);
    for (const item of items) {
      const visibleLabel = Array.from(item.childNodes)
        .filter((node) => !(node instanceof HTMLElement && node.classList.contains('sr-only')))
        .map((node) => node.textContent ?? '')
        .join('')
        .trim();
      expect(visibleLabel).not.toBe('');
      expect(screen.getByRole('menuitem', { name: visibleLabel })).toBe(item);
    }
    expect(screen.getByRole('menuitem', { name: PROJECT_CARD_COPY.renameAction }).getAttribute('aria-label')).toBeNull();
    expect(screen.getByRole('menuitem', { name: PROJECT_CARD_COPY.colorLabel }).getAttribute('aria-label')).toBeNull();
    expect(screen.getByRole('menuitem', { name: PROJECT_LIFECYCLE_COPY.deleteProject }).getAttribute('aria-label')).toBeNull();
  });

  it('draws its rows as every other menu does, on one line, with Delete in the danger colour', async () => {
    setup();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Project options' }));
    const rename = await screen.findByRole('menuitem', { name: PROJECT_CARD_COPY.renameAction });
    expect(rename.className).toContain(MENU_ROW_CLASS);
    expect(screen.getByRole('menuitem', { name: 'Add files…' }).className).toContain(MENU_ROW_CLASS);
    expect(screen.getByRole('menuitem', { name: PROJECT_LIFECYCLE_COPY.deleteProject }).className).toContain(MENU_ROW_DANGER_CLASS);
    // The description is read by assistive technology but shown only as a tooltip, so no row has a second line.
    const description = document.getElementById(screen.getByRole('menuitem', { name: 'Add files…' }).getAttribute('aria-describedby') ?? '');
    expect(description?.className).toContain('sr-only');
  });

  it('keeps a long photo name on one line and scrolls inside a short window', async () => {
    const name = 'Add “a-very-long-photo-file-name-that-would-otherwise-wrap-onto-a-second-line.jpg”';
    setup({ label: name });
    await userEvent.setup().click(screen.getByRole('button', { name: 'Project options' }));
    expect(screen.getByText(name).className).toContain('truncate');
    const menu = screen.getByRole('menu').className;
    expect(menu).toContain('overflow-y-auto');
    expect(menu).toContain('max-h-[var(--radix-popper-available-height,');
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
    await user.click(await screen.findByRole('menuitem', { name: PROJECT_CARD_COPY.renameAction }));
    await waitFor(() => expect(onRename).toHaveBeenCalledTimes(1));

    await user.click(screen.getByRole('button', { name: 'Project options' }));
    await user.click(await screen.findByRole('menuitem', { name: PROJECT_LIFECYCLE_COPY.deleteProject }));
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  it('starts a group with a hairline and runs an after-close item once the menu has closed, leaving focus on ⋯', async () => {
    let menuOpenWhenRun: boolean | null = null;
    const watch = vi.fn(() => { menuOpenWhenRun = screen.queryByRole('menu') !== null; });
    const actions: ProjectOptionsAction[] = [
      { key: 'recipe-history', label: 'Project Activity…', dataAttribute: 'data-history', onSelect: vi.fn() },
      { key: 'watch-folder', label: 'Watch Folder…', dataAttribute: 'data-watch', separatorBefore: true, runsAfterClose: true, onSelect: watch },
    ];
    render(<ProjectOptionsMenu actions={actions} colorTag={null} onColor={vi.fn()} onDelete={vi.fn()} onRename={vi.fn()} triggerRef={createRef()} />);
    const user = userEvent.setup();
    const trigger = screen.getByRole('button', { name: 'Project options' });
    await user.click(trigger);
    const item = await screen.findByRole('menuitem', { name: 'Watch Folder…' });
    expect(item.previousElementSibling?.getAttribute('role')).toBe('separator');
    expect(screen.getByRole('menuitem', { name: 'Project Activity…' }).previousElementSibling).toBeNull();
    await user.click(item);
    await waitFor(() => expect(watch).toHaveBeenCalledTimes(1));
    expect(menuOpenWhenRun).toBe(false);
    // Focus lands on ⋯ after the item ran, so a popover it opened on the next render takes focus from there.
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });
});
