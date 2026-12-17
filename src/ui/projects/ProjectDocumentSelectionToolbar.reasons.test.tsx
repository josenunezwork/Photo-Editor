// @vitest-environment jsdom
import { createRef } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectDocumentSelectionToolbar } from './ProjectDocumentSelectionToolbar';
import { PROJECT_DOCUMENT_SELECTION_COPY as COPY } from './projectDetailCopy';
import { PROJECT_EDITOR_NOT_READY_REFUSAL } from './refusedProjectControlCopy';

afterEach(cleanup);

function view(total: number, canExport = true) {
  const handlers = { onExport: vi.fn(), onAskSet: vi.fn(), onClear: vi.fn(), onOpenSelected: vi.fn() };
  const noop = vi.fn();
  const result = render(<ProjectDocumentSelectionToolbar enabled total={total} hidden={0} busy={false} canExport={canExport} triggerRef={createRef()}
    isCurrentView={() => true} inspecting={false} inspectionId="i" inspectionTriggerRef={createRef()} onInspect={noop}
    onSelectShown={noop} onReveal={noop} onCull={noop} onCreateProject={noop} onAddToProject={noop}
    onRemove={noop} onRating={noop} onFlag={noop} onRename={noop} {...handlers} />);
  return { ...result, handlers };
}
const control = (c: HTMLElement, key: string) => c.querySelector<HTMLElement>(`[data-project-selection-${key}="true"]`)!;
const description = (el: HTMLElement) => (el.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean)
  .map(id => el.ownerDocument.getElementById(id)?.textContent ?? '').join(' ');

describe('selection bar refusal reasons', () => {
  it('says to select photos first when Select is on and nothing is selected', () => {
    const { container } = view(0);
    for (const key of ['export', 'ask', 'clear']) {
      const el = control(container, key);
      expect(el.getAttribute('aria-disabled'), key).toBe('true');
      expect(el.hasAttribute('disabled'), key).toBe(false);
      expect(description(el), key).toBe(COPY.selectFirst);
      expect(el.getAttribute('title'), key).toBe(COPY.selectFirst);
    }
  });
  it('says the editor is still opening when Export cannot run yet', () => {
    const { container } = view(2, false);
    const exportButton = control(container, 'export');
    expect(exportButton.getAttribute('aria-disabled')).toBe('true');
    expect(description(exportButton)).toBe(PROJECT_EDITOR_NOT_READY_REFUSAL);
    expect(exportButton.getAttribute('title')).toBe(PROJECT_EDITOR_NOT_READY_REFUSAL);
    expect(control(container, 'ask').getAttribute('aria-disabled')).toBeNull();
  });
  it('leaves live controls without a reason', () => {
    const { container } = view(2);
    for (const key of ['export', 'ask', 'clear']) {
      expect(control(container, key).getAttribute('aria-disabled'), key).toBeNull();
      expect(control(container, key).getAttribute('aria-describedby'), key).toBeNull();
    }
  });
  it('refused buttons do not call their handlers', async () => {
    const user = userEvent.setup();
    const { container, handlers } = view(0);
    await user.click(control(container, 'export'));
    await user.click(control(container, 'ask'));
    await user.click(control(container, 'clear'));
    expect(handlers.onExport).not.toHaveBeenCalled();
    expect(handlers.onAskSet).not.toHaveBeenCalled();
    expect(handlers.onClear).not.toHaveBeenCalled();
    cleanup();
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
  it('explains Open Selected in More while the editor is still opening', async () => {
    const user = userEvent.setup();
    const { container } = view(2, false);
    await user.click(control(container, 'more'));
    await screen.findByRole('menu');
    const open = document.querySelector<HTMLElement>('[data-project-selection-open="true"]')!;
    expect(description(open)).toBe(PROJECT_EDITOR_NOT_READY_REFUSAL);
  });
});
