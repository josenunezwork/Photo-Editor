// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { DocumentTabSummary } from '@/lib/documentTabs';
import { useEditorStore } from '@/state/editorStore';
import {
  CanvasActionsProvider,
  useCanvasActionsRegistry,
  type CanvasActions,
} from '@/ui/canvas/CanvasActionsContext';
import { DocumentTabStrip } from './DocumentTabStrip';

function makeActions(
  overrides: Partial<Pick<
    CanvasActions,
    | 'activeDocumentTabId'
    | 'canAddDocumentTab'
    | 'documentTabs'
    | 'documentTabsBusy'
    | 'documentTabsMemoryLabel'
  >> = {},
) {
  return {
    activeDocumentTabId: 'tab-a',
    canAddDocumentTab: true,
    closeDocumentTab: vi.fn(async () => undefined),
    createNewDocument: vi.fn(async () => undefined),
    documentTabs: [
      { id: 'tab-a', title: 'First draft', kind: 'document', dirty: false, memoryBytes: 0 },
      { id: 'tab-b', title: 'Second draft', kind: 'document', dirty: true, memoryBytes: 2 * 1024 * 1024 },
    ] satisfies DocumentTabSummary[],
    documentTabsBusy: false,
    documentTabsMemoryLabel: '2 tabs · 2.0 MB live session',
    switchDocumentTab: vi.fn(async () => undefined),
    ...overrides,
  } as unknown as CanvasActions;
}

function ActionsBridge({ actions }: { actions: CanvasActions }) {
  const { setActions } = useCanvasActionsRegistry();

  useEffect(() => {
    setActions(actions);
    return () => setActions(null);
  }, [actions, setActions]);

  return <DocumentTabStrip />;
}

function renderStrip(actions: CanvasActions) {
  return render(
    <CanvasActionsProvider>
      <ActionsBridge actions={actions} />
    </CanvasActionsProvider>,
  );
}

afterEach(() => {
  cleanup();
  useEditorStore.setState({ hubOpen: false });
  vi.clearAllMocks();
});

describe('DocumentTabStrip', () => {
  it('publishes fresh context identities so live tab state never freezes mid-transition', async () => {
    const initial = makeActions({
      canAddDocumentTab: false,
      documentTabs: [
        { id: 'tab-a', title: 'Pending title', kind: 'document', dirty: false, memoryBytes: 0 },
      ],
      documentTabsBusy: true,
      documentTabsMemoryLabel: '1 tab · 0 KB retained',
    });
    const view = renderStrip(initial);

    const pendingTab = await screen.findByRole('tab', { name: 'Pending title' });
    expect((pendingTab as HTMLButtonElement).disabled).toBe(true);
    expect(pendingTab.getAttribute('aria-selected')).toBe('true');
    expect((screen.getByRole('button', { name: 'Create a new blank document tab' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole('status').textContent).toContain('1 tab · 0 KB retained');

    const next = makeActions({
      activeDocumentTabId: 'tab-b',
      canAddDocumentTab: true,
      documentTabs: [
        { id: 'tab-a', title: 'Renamed first draft', kind: 'document', dirty: false, memoryBytes: 1024 * 1024 },
        { id: 'tab-b', title: 'Ready second draft', kind: 'document', dirty: true, memoryBytes: 2 * 1024 * 1024 },
      ],
      documentTabsBusy: false,
      documentTabsMemoryLabel: '2 tabs · 3.0 MB live session',
    });
    view.rerender(
      <CanvasActionsProvider>
        <ActionsBridge actions={next} />
      </CanvasActionsProvider>,
    );

    const active = await screen.findByRole('tab', { name: 'Ready second draft, unsaved changes' });
    expect((active as HTMLButtonElement).disabled).toBe(false);
    expect(active.getAttribute('aria-selected')).toBe('true');
    expect(active.getAttribute('tabindex')).toBe('0');
    expect(active.getAttribute('title')).toBe('Ready second draft, unsaved changes · 2.0 MB live session');
    expect(screen.getByRole('tab', { name: 'Renamed first draft' }).getAttribute('aria-selected')).toBe('false');
    expect(screen.queryByRole('tab', { name: 'Pending title' })).toBeNull();
    expect((screen.getByRole('button', { name: 'Create a new blank document tab' }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByRole('status').textContent).toContain('2 tabs · 3.0 MB live session');
  });

  it('routes switching, closing, middle-click closing, new-tab creation, and Project Hub navigation', async () => {
    const actions = makeActions();
    const user = userEvent.setup();
    useEditorStore.setState({ hubOpen: false });
    renderStrip(actions);

    const second = await screen.findByRole('tab', { name: 'Second draft, unsaved changes' });
    await user.click(second);
    expect(actions.switchDocumentTab).toHaveBeenCalledWith('tab-b');

    await user.click(screen.getByRole('button', { name: 'Close Second draft, unsaved changes' }));
    expect(actions.closeDocumentTab).toHaveBeenCalledWith('tab-b');

    fireEvent(
      screen.getByRole('tab', { name: 'First draft' }),
      new MouseEvent('auxclick', { bubbles: true, button: 1 }),
    );
    expect(actions.closeDocumentTab).toHaveBeenCalledWith('tab-a');

    await user.click(screen.getByRole('button', { name: 'Create a new blank document tab' }));
    expect(actions.createNewDocument).toHaveBeenCalledWith({
      dpi: 72,
      fill: 'transparent',
      height: 1000,
      width: 1600,
    });

    await user.click(screen.getByRole('button', { name: 'Back to the Project Hub' }));
    expect(useEditorStore.getState().hubOpen).toBe(true);
  });

  it('supports roving keyboard activation and closes the newly active tab', async () => {
    const first = makeActions();
    const view = renderStrip(first);
    const active = await screen.findByRole('tab', { name: 'First draft' });
    active.focus();

    fireEvent.keyDown(active, { key: 'ArrowRight' });

    expect(first.switchDocumentTab).toHaveBeenCalledWith('tab-b');
    expect(globalThis.document.activeElement).toBe(screen.getByRole('tab', { name: 'Second draft, unsaved changes' }));

    const second = makeActions({ activeDocumentTabId: 'tab-b' });
    view.rerender(
      <CanvasActionsProvider>
        <ActionsBridge actions={second} />
      </CanvasActionsProvider>,
    );
    const newlyActive = await screen.findByRole('tab', { name: 'Second draft, unsaved changes' });
    await waitFor(() => expect(newlyActive.getAttribute('aria-selected')).toBe('true'));
    newlyActive.focus();
    fireEvent.keyDown(newlyActive, { key: 'Delete' });

    expect(second.closeDocumentTab).toHaveBeenCalledWith('tab-b');
  });

  it('blocks tab actions and keyboard dispatch while a transition is busy', async () => {
    const actions = makeActions({ documentTabsBusy: true });
    renderStrip(actions);

    const active = await screen.findByRole('tab', { name: 'First draft' });
    expect((active as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Close First draft' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Create a new blank document tab' }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.keyDown(screen.getByRole('tablist', { name: 'Open document tabs' }), { key: 'ArrowRight' });
    expect(actions.switchDocumentTab).not.toHaveBeenCalled();
    expect(actions.closeDocumentTab).not.toHaveBeenCalled();
  });
});
