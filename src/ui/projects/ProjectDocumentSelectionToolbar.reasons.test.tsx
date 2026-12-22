// @vitest-environment jsdom
import { createRef } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectDocumentSelectionToolbar } from './ProjectDocumentSelectionToolbar';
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
  it('explains Open Selected in More while the editor is still opening', async () => {
    const user = userEvent.setup();
    const { container } = view(2, false);
    await user.click(control(container, 'more'));
    await screen.findByRole('menu');
    const open = document.querySelector<HTMLElement>('[data-project-selection-open="true"]')!;
    expect(description(open)).toBe(PROJECT_EDITOR_NOT_READY_REFUSAL);
  });
});
