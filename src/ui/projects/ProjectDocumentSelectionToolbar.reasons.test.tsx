// @vitest-environment jsdom
import { createRef } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectDocumentSelectionToggle, ProjectDocumentSelectionToolbar } from './ProjectDocumentSelectionToolbar';
import { PROJECT_DOCUMENT_SELECTION_COPY as COPY } from './projectDetailCopy';
import { PROJECT_GRID_COPY } from './projectGridCopy';
import { PROJECT_EDITOR_NOT_READY_REFUSAL } from './refusedProjectControlCopy';

afterEach(cleanup);

function view(total: number, canExport = true, hidden = 0) {
  const handlers = { onExport: vi.fn(), onAskSet: vi.fn(), onClear: vi.fn(), onOpenSelected: vi.fn() };
  const noop = vi.fn();
  const result = render(<ProjectDocumentSelectionToolbar enabled total={total} hidden={hidden} busy={false} canExport={canExport} triggerRef={createRef()}
    isCurrentView={() => true} inspecting={false} inspectionId="i" inspectionTriggerRef={createRef()} onInspect={noop}
    onSelectShown={noop} onReveal={noop} onCull={noop} onCreateProject={noop} onAddToProject={noop}
    onRemove={noop} onRating={noop} onFlag={noop} onRename={noop} {...handlers} />);
  return { ...result, handlers };
}
const control = (c: HTMLElement, key: string) => c.querySelector<HTMLElement>(`[data-project-selection-${key}="true"]`)!;
const description = (el: HTMLElement) => (el.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean)
  .map(id => el.ownerDocument.getElementById(id)?.textContent ?? '').join(' ');

describe('the Select toggle', () => {
  const toggle = (enabled: boolean) => render(<ProjectDocumentSelectionToggle busy={false} enabled={enabled} onToggle={vi.fn()} photosOnly triggerRef={createRef()} />);
  it('reads Done while pressed, says the selection stays, and keeps the width of Select Photos', () => {
    const { container, unmount } = toggle(false);
    const idle = container.querySelector('button')!;
    expect(idle.textContent).toBe('Select Photos');
    expect(idle.getAttribute('title')).toBe(COPY.selectTooltip);
    unmount();
    const { container: pressedView } = toggle(true);
    const pressed = pressedView.querySelector('button')!;
    expect(pressed.textContent).toBe('Done');
    expect(pressed.getAttribute('aria-pressed')).toBe('true');
    expect(pressed.getAttribute('title')).toBe('Stop ticking. Your selection stays.');
    expect(pressed.querySelector('span')!.getAttribute('data-reserve')).toBe(COPY.selectPhotos);
  });
});

it('offers Open on the bar only while the page says one photo can open, and hands it that press', async () => {
  const noop = vi.fn();
  const onOpenOne = vi.fn();
  const bar = (total: number, open?: typeof onOpenOne) => <ProjectDocumentSelectionToolbar enabled total={total} hidden={0} busy={false} canExport triggerRef={createRef()}
    isCurrentView={() => true} inspecting={false} inspectionId="i" inspectionTriggerRef={createRef()} onInspect={noop} onClear={noop} onExport={noop}
    onSelectShown={noop} onReveal={noop} onCull={noop} onCreateProject={noop} onAddToProject={noop} onOpenSelected={noop} onOpenOne={open}
    onRemove={noop} onRating={noop} onFlag={noop} onRename={noop} />;
  const { container, rerender } = render(bar(1, onOpenOne));
  const open = control(container, 'open-one');
  expect(open.textContent).toBe(PROJECT_GRID_COPY.menu.open);
  await userEvent.setup().click(open);
  expect(onOpenOne).toHaveBeenCalledWith(open);
  rerender(bar(2));
  expect(control(container, 'open-one')).toBeNull();
});

describe('selection bar refusal reasons', () => {
  it('shows only a hint, Select All and More when Select is on and nothing is selected', () => {
    const { container } = view(0);
    expect(container.querySelector('[data-project-selection-hint="true"]')?.textContent).toBe(COPY.clickToSelect);
    for (const key of ['export', 'ask', 'clear', 'count', 'hairline']) {
      expect(control(container, key), key).toBeNull();
    }
    expect(control(container, 'more')).toBeTruthy();
    const hint = container.querySelector('[data-project-selection-hint="true"]')!;
    expect(hint.nextElementSibling).toBe(control(container, 'select-shown'));
    expect(control(container, 'select-shown').nextElementSibling).toBe(control(container, 'more'));
  });
  it('says the editor is still opening when Export cannot run yet', () => {
    const { container } = view(2, false);
    const exportButton = control(container, 'export');
    expect(exportButton.getAttribute('aria-disabled')).toBe('true');
    expect(description(exportButton)).toBe(PROJECT_EDITOR_NOT_READY_REFUSAL);
    expect(exportButton.getAttribute('title')).toBe(PROJECT_EDITOR_NOT_READY_REFUSAL);
    expect(control(container, 'ask').getAttribute('aria-disabled')).toBeNull();
  });
  it('makes Export the solid button where this build has no Ask', () => {
    const noop = vi.fn();
    const { container } = render(<ProjectDocumentSelectionToolbar enabled total={2} hidden={0} shown={5} busy={false} canExport triggerRef={createRef()}
      isCurrentView={() => true} inspecting={false} inspectionId="i" inspectionTriggerRef={createRef()} onInspect={noop} onClear={noop} onExport={noop}
      onSelectShown={noop} onReveal={noop} onCull={noop} onCreateProject={noop} onAddToProject={noop} onOpenSelected={noop}
      onRemove={noop} onRating={noop} onFlag={noop} onRename={noop} />);
    expect([...container.querySelectorAll('.bg-ask-action, .bg-action')]).toEqual([control(container, 'export')]);
  });
  it('says why Select All has nothing left to take', async () => {
    const noop = vi.fn();
    const onSelectShown = vi.fn();
    const bar = (total: number, hidden: number, shown: number) => <ProjectDocumentSelectionToolbar enabled total={total} hidden={hidden} shown={shown} busy={false} canExport
      triggerRef={createRef()} isCurrentView={() => true} inspecting={false} inspectionId="i" inspectionTriggerRef={createRef()} onInspect={noop} onClear={noop} onExport={noop}
      onSelectShown={onSelectShown} onReveal={noop} onCull={noop} onCreateProject={noop} onAddToProject={noop} onOpenSelected={noop}
      onRemove={noop} onRating={noop} onFlag={noop} onRename={noop} />;
    const { container, rerender } = render(bar(5, 0, 5));
    const button = control(container, 'select-shown');
    expect(description(button)).toBe(COPY.allShownSelected);
    await userEvent.setup().click(button);
    expect(onSelectShown).not.toHaveBeenCalled();
    // Selected photos the filters hide do not count towards the ones on the page.
    rerender(bar(5, 2, 5));
    expect(button.getAttribute('aria-disabled')).toBeNull();
    await userEvent.setup().click(button);
    expect(onSelectShown).toHaveBeenCalledOnce();
  });
  it('leaves live controls without a reason', () => {
    const { container } = view(2);
    // Ask carries its spark here as it does on the need-you lines.
    expect(control(container, 'ask').querySelector('svg')).not.toBeNull();
    expect(control(container, 'ask').textContent).toBe(COPY.ask);
    for (const key of ['export', 'ask', 'clear']) {
      expect(control(container, key).getAttribute('aria-disabled'), key).toBeNull();
      expect(control(container, key).getAttribute('aria-describedby'), key).toBeNull();
    }
  });
  it('a refused Export does not call its handler', async () => {
    const user = userEvent.setup();
    const notReady = view(2, false);
    await user.click(control(notReady.container, 'export'));
    expect(notReady.handlers.onExport).not.toHaveBeenCalled();
  });
  it('shows one reason row at the top of More when nothing is selected', async () => {
    const user = userEvent.setup();
    const { container } = view(0);
    await user.click(control(container, 'more'));
    await screen.findByRole('menu');
    const rows = document.querySelectorAll('[data-project-selection-menu-reason="true"]');
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toBe(COPY.selectFirst);
    expect(screen.getByRole('menu').firstElementChild).toBe(rows[0]);
  });
  it('shows no reason row in More with a selection', async () => {
    const user = userEvent.setup();
    const { container } = view(2);
    await user.click(control(container, 'more'));
    await screen.findByRole('menu');
    expect(document.querySelector('[data-project-selection-menu-reason="true"]')).toBeNull();
  });
  it('makes the count the list button: it reads the count, and is named Selected Photos to assistive tech', () => {
    const { container } = view(5);
    const button = control(container, 'review');
    expect(button.textContent).toBe(COPY.selected(5, 0));
    expect(button.getAttribute('aria-label')).toBe('Selected Photos');
    expect(button.querySelector('svg')).not.toBeNull();
    expect(container.querySelectorAll('[data-project-selection-count="true"]')).toHaveLength(1);
    expect(button.contains(container.querySelector('[data-project-selection-count="true"]'))).toBe(true);
  });
  it('says at the top of More that its actions reach the hidden selected photos too, and only when some are hidden', async () => {
    const user = userEvent.setup();
    const hiddenView = view(5, true, 2);
    await user.click(control(hiddenView.container, 'more'));
    await screen.findByRole('menu');
    const row = document.querySelector('[data-project-selection-menu-scope="true"]')!;
    expect(row.textContent).toBe('Applies to all 5 selected, including 2 hidden');
    expect(screen.getByRole('menu').firstElementChild).toBe(row);
    expect(screen.queryByRole('menuitem', { name: /Applies to all/ })).toBeNull();
    hiddenView.unmount();
    const plain = view(5);
    await user.click(control(plain.container, 'more'));
    await screen.findByRole('menu');
    expect(document.querySelector('[data-project-selection-menu-scope="true"]')).toBeNull();
  });
  it('explains Open Selected in More while the editor is still opening', async () => {
    const user = userEvent.setup();
    const { container } = view(2, false);
    await user.click(control(container, 'more'));
    await screen.findByRole('menu');
    const open = document.querySelector<HTMLElement>('[data-project-selection-open="true"]')!;
    expect(description(open)).toBe(PROJECT_EDITOR_NOT_READY_REFUSAL);
  });
});
