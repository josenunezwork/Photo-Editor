// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  createRef,
  forwardRef,
  memo,
  useEffect,
  useImperativeHandle,
  useState,
} from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { DocumentTabSession, DocumentTabSummary } from '@/lib/document/documentTabs';
import { useEditorStore } from '@/state/editorStore';
import {
  CanvasActionsProvider,
  useCanvasActionsRegistry,
  type CanvasActions,
} from '@/ui/canvas/CanvasActionsContext';
import {
  useAgentCanvasGateway,
  type AgentCanvasGatewayCommands,
} from '@/ui/canvas/hooks/useAgentCanvasGateway';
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

interface GatewayState {
  activeDocumentTabId: string;
  creativeStudioRendererGeneration: number;
  documentTabs: readonly DocumentTabSession[];
  documentTabsBusy: boolean;
  renderPrecision: CanvasActions['renderPrecision'];
}

interface GatewayPublisherHandle {
  publish: (state: GatewayState) => void;
}

const GatewayPublisher = forwardRef<GatewayPublisherHandle, {
  commands: AgentCanvasGatewayCommands;
  initialState: GatewayState;
}>(function GatewayPublisher({ commands, initialState }, ref) {
  const { setActions } = useCanvasActionsRegistry();
  const [state, setState] = useState(initialState);

  useImperativeHandle(ref, () => ({
    publish: setState,
  }), []);
  useAgentCanvasGateway({
    ...state,
    commands,
    register: setActions,
  });

  return null;
});

// Keep the strip isolated from the publisher's local rerender. Context must
// propagate a fresh identity for this sibling to paint the next gateway state.
const MemoizedDocumentTabStrip = memo(DocumentTabStrip);

function gatewayTab(summary: DocumentTabSummary): DocumentTabSession {
  return { ...summary, session: null };
}

afterEach(() => {
  cleanup();
  useEditorStore.setState({ hubOpen: false });
  vi.clearAllMocks();
});

describe('DocumentTabStrip', () => {
  it('repaints through the real gateway when live tab authority changes without remounting', async () => {
    const commands = makeActions() as unknown as AgentCanvasGatewayCommands;
    const initialState: GatewayState = {
      activeDocumentTabId: 'tab-a',
      documentTabs: [
        gatewayTab({ id: 'tab-a', title: 'Pending title', kind: 'document', dirty: false, memoryBytes: 0 }),
      ],
      documentTabsBusy: true,
      renderPrecision: 'uint8',
      creativeStudioRendererGeneration: 1,
    };
    const publisherRef = createRef<GatewayPublisherHandle>();
    render(
      <CanvasActionsProvider>
        <GatewayPublisher commands={commands} initialState={initialState} ref={publisherRef} />
        <MemoizedDocumentTabStrip />
      </CanvasActionsProvider>,
    );

    const pendingTab = await screen.findByRole('tab', { name: 'Pending title' });
    expect((pendingTab as HTMLButtonElement).disabled).toBe(true);
    expect(pendingTab.getAttribute('aria-selected')).toBe('true');
    expect((screen.getByRole('button', { name: 'Create a new blank document tab' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole('status').textContent).toBe('0 KB retained');

    const nextState: GatewayState = {
      activeDocumentTabId: 'tab-b',
      documentTabs: [
        gatewayTab({ id: 'tab-a', title: 'Renamed first draft', kind: 'document', dirty: false, memoryBytes: 1024 * 1024 }),
        gatewayTab({ id: 'tab-b', title: 'Ready second draft', kind: 'document', dirty: true, memoryBytes: 2 * 1024 * 1024 }),
      ],
      documentTabsBusy: false,
      renderPrecision: 'float16',
      creativeStudioRendererGeneration: 1,
    };
    act(() => publisherRef.current?.publish(nextState));

    const active = await screen.findByRole('tab', { name: 'Ready second draft, unsaved changes' });
    expect((active as HTMLButtonElement).disabled).toBe(false);
    expect(active.getAttribute('aria-selected')).toBe('true');
    expect(active.getAttribute('tabindex')).toBe('0');
    expect(active.getAttribute('title')).toBe('Ready second draft, unsaved changes · 2.0 MB live session');
    expect(screen.getByRole('tab', { name: 'Renamed first draft' }).getAttribute('aria-selected')).toBe('false');
    expect(screen.queryByRole('tab', { name: 'Pending title' })).toBeNull();
    expect((screen.getByRole('button', { name: 'Create a new blank document tab' }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByRole('status').textContent).toBe('3.0 MB retained');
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
