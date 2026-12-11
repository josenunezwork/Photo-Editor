// @vitest-environment jsdom
import { createRef } from 'react';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectDocumentSelectionToolbar } from './ProjectDocumentSelectionToolbar';
import { PROJECT_DOCUMENT_SELECTION_COPY as COPY } from './projectDetailCopy';

afterEach(cleanup);

function view(busy: boolean, total: number) {
  const noop = vi.fn();
  return render(<ProjectDocumentSelectionToolbar enabled total={total} hidden={0} busy={busy} canExport triggerRef={createRef()}
    isCurrentView={() => true} inspecting={false} inspectionId="i" inspectionTriggerRef={createRef()} onInspect={noop}
    onSelectShown={noop} onClear={noop} onReveal={noop} onCull={noop} onExport={noop} onCreateProject={noop} onAddToProject={noop}
    onOpenSelected={noop} onRemove={noop} onRating={noop} onFlag={noop} onRename={noop} onAskSet={noop} />);
}
const status = (c: HTMLElement) => c.querySelector('[data-project-selection-busy="true"]');
const titled = (c: HTMLElement) => ['clear', 'ask', 'export', 'more'].filter(k => c.querySelector(`[data-project-selection-${k}="true"]`)?.getAttribute('title') === COPY.busyWaiting);

describe('selection bar while busy', () => {
  it('explains the greyed controls when busy with a selection', () => {
    const { container } = view(true, 5);
    expect(status(container)?.getAttribute('role')).toBe('status');
    expect(status(container)?.textContent).toBe(COPY.busyWaiting);
    expect(titled(container)).toEqual(['clear', 'ask', 'export', 'more']);
  });
  it('shows nothing extra when idle', () => {
    const { container } = view(false, 5);
    expect(status(container)).toBeNull();
    expect(titled(container)).toEqual([]);
  });
  it('shows nothing extra when busy with nothing selected', () => {
    const { container } = view(true, 0);
    expect(status(container)).toBeNull();
    expect(titled(container)).toEqual([]);
  });
});
