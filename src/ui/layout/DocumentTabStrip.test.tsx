// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  createRef,
  forwardRef,
  memo,
  StrictMode,
  useEffect,
  useImperativeHandle,
  useState,
} from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { DocumentTabSession, DocumentTabSummary } from '@/lib/document/documentTabs';
import { documentTabLimitMessage } from '@/lib/document/documentTabLimit';
import { createBlankDocument } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import {
  CanvasActionsProvider,
  useCanvasActionsRegistry,
  type CanvasActions,
} from '@/ui/canvas/CanvasActionsContext';
import {
  useAgentCanvasGateway,
  type AgentCanvasGatewayCommands,
} from '@/ui/canvas/hooks/useAgentCanvasGateway';
import { TooltipProvider } from '@/ui/primitives';
import { clearProjectDocumentLinks, rememberProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { DocumentTabStrip } from './DocumentTabStrip';
import { dimensionText, shortenName } from '@/lib/shell/copyFormat';
import { DOCUMENT_NAVIGATOR_COPY } from './documentNavigatorCopy';
import { DOCUMENT_TAB_MENU_COPY, DOCUMENT_TAB_STRIP_COPY } from './documentTabStripCopy';

Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
  configurable: true,
  value: vi.fn(),
});

function makeActions(
  overrides: Partial<Pick<
    CanvasActions,
    | 'activeDocumentTabId'
    | 'canAddDocumentTab'
    | 'closeDocumentTab'
    | 'documentTabs'
    | 'documentTabsBusy'
    | 'documentTabsMemoryLabel'
    | 'duplicateDocumentTab'
    | 'switchDocumentTab'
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

/** jsdom ships no PointerEvent; a drag reads pointerId, button and clientX. */
class TestPointerEvent extends MouseEvent {
  readonly pointerId: number;
  constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 0; }
}

/** What a tab's tooltip says, read the way a keyboard reaches it. */
function tabTip(tab: HTMLElement): string {
  act(() => { tab.blur(); tab.focus(); });
  return window.document.querySelector('[data-gimpshop-tooltip] > span, [data-gimpshop-tooltip]')?.firstChild?.textContent ?? '';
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
    <TooltipProvider><CanvasActionsProvider>
      <ActionsBridge actions={actions} />
    </CanvasActionsProvider></TooltipProvider>,
  );
}

function renderStrictStrip(actions: CanvasActions) {
  return render(
    <StrictMode>
      <TooltipProvider><CanvasActionsProvider>
        <ActionsBridge actions={actions} />
      </CanvasActionsProvider></TooltipProvider>
    </StrictMode>,
  );
}

function tabTransitionStatus(): HTMLElement {
  const status = screen.getByRole('button', { name: 'New Canvas' })
    .parentElement?.querySelector<HTMLElement>('[role="status"]');
  if (!status) throw new Error('Expected the document-tab transition status.');
  return status;
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((finish) => {
    resolve = finish;
  });
  return { promise, resolve };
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
  const { setActions, publishActionsView } = useCanvasActionsRegistry();
  const [state, setState] = useState(initialState);

  useImperativeHandle(ref, () => ({
    publish: setState,
  }), []);
  useAgentCanvasGateway({
    ...state,
    commands,
    register: setActions,
    publishView: publishActionsView,
  });

  return null;
});

// Keep the strip isolated from the publisher's local rerender. The gateway's
// view announcement must reach this sibling for it to paint the next state.
const MemoizedDocumentTabStrip = memo(DocumentTabStrip);

function gatewayTab(summary: DocumentTabSummary): DocumentTabSession {
  return { ...summary, session: null };
}

afterEach(() => {
  cleanup();
  clearProjectDocumentLinks();
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  useEditorStore.setState({ hubOpen: false, document: null });
  useLibraryStore.setState({ projects: [], hubProjectId: null, hubSection: 'start' });
  vi.clearAllMocks();
});

describe('DocumentTabStrip', () => {
  it('distinguishes duplicate names in visible tabs, close controls and the finder', async () => {
    const actions = makeActions({ documentTabs: [
      { id: 'tab-a', title: 'photo', kind: 'document', dirty: false, memoryBytes: 0 },
      { id: 'tab-b', title: 'photo', kind: 'document', dirty: true, memoryBytes: 0 },
    ] });
    renderStrip(actions);
    expect(screen.getByRole('tab', { name: 'photo' }).textContent).toContain('photo');
    expect(screen.getByRole('tab', { name: 'photo (2), unsaved changes' }).textContent).toContain('photo (2)');
    expect(screen.getByRole('button', { name: 'Close photo (2), unsaved changes' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: DOCUMENT_NAVIGATOR_COPY.open }));
    const search = await screen.findByRole('combobox');
    fireEvent.change(search, { target: { value: 'photo (2)' } });
    expect(screen.getAllByRole('option')).toHaveLength(1);
    expect(screen.getByRole('option').getAttribute('aria-label')).toContain('photo (2)');
  });

  it('uses one dot rule (accent only when unsaved) and keeps both ends of a long name', () => {
    const longName = 'Quarterly-Product-Photo-Final-version-2.png';
    renderStrip(makeActions({ activeDocumentTabId: 'tab-a', documentTabs: [
      { id: 'tab-a', title: longName, kind: 'document', dirty: false, memoryBytes: 0 },
      { id: 'tab-b', title: 'Second draft', kind: 'document', dirty: true, memoryBytes: 0 },
    ] }));
    const saved = screen.getByRole('tab', { name: longName });
    const unsaved = screen.getByRole('tab', { name: 'Second draft, unsaved changes' });
    expect(saved.parentElement!.querySelector('[data-tab-unsaved-dot]')).toBeNull();
    expect(saved.innerHTML).not.toContain('bg-muted');
    // The dot rests in the close button's seat, over its X, which returns under the pointer.
    const close = unsaved.parentElement!.querySelector('button[aria-label^="Close "]')!;
    expect(close.querySelector('[data-tab-unsaved-dot]')?.getAttribute('class')).toContain('bg-accent');
    expect(close.querySelector('svg')?.getAttribute('class')).toContain('opacity-0');
    expect(close.querySelector('svg')?.getAttribute('class')).toContain('group-hover:opacity-100');
    // The name keeps its start and its end; the full name stays in the accessible name and tooltip.
    expect(saved.textContent).toContain('Quarterly');
    expect(saved.textContent).toContain('on-2.png');
    expect(saved.textContent).toContain('…');
    expect(tabTip(saved)).toContain(longName);
  });

  it('shows composite thumbnails, provenance and pixel sizes in the strip and finder', async () => {
    const preview = 'data:image/png;base64,preview';
    const origin = { kind: 'recovered' as const, name: 'photo' };
    renderStrip(makeActions({ documentTabs: [
      { id: 'tab-a', title: 'photo', displayTitle: 'photo (3)', kind: 'document', dirty: true,
        memoryBytes: 0, width: 6000, height: 4000, preview, origin },
    ] }));
    const tab = screen.getByRole('tab', { name: 'photo (3), unsaved changes' });
    expect(tab.querySelector('img')?.getAttribute('src')).toBe(preview);
    expect(tabTip(tab)).toBe('photo (3) · ' + DOCUMENT_TAB_STRIP_COPY.origin(origin));
    fireEvent.click(screen.getByRole('button', { name: DOCUMENT_NAVIGATOR_COPY.open }));
    const row = await screen.findByRole('option');
    expect(row.querySelector('img')?.getAttribute('src')).toBe(preview);
    expect(row.textContent).toContain(dimensionText(6000, 4000));
    expect(row.textContent).toContain(DOCUMENT_NAVIGATOR_COPY.editedState);
  });

  it('returns focus to the strip trigger after closing the lazy finder', async () => {
    const user = userEvent.setup();
    renderStrip(makeActions());
    const trigger = screen.getByRole('button', { name: DOCUMENT_NAVIGATOR_COPY.open });
    await user.click(trigger);
    const search = await screen.findByRole('combobox');
    await waitFor(() => expect(globalThis.document.activeElement).toBe(search));
    await user.keyboard('{Escape}');
    await waitFor(() => expect(globalThis.document.activeElement).toBe(trigger));
  });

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
      <TooltipProvider><CanvasActionsProvider>
        <GatewayPublisher commands={commands} initialState={initialState} ref={publisherRef} />
        <MemoizedDocumentTabStrip />
      </CanvasActionsProvider></TooltipProvider>,
    );

    const pendingTab = await screen.findByRole('tab', { name: 'Pending title' });
    expect(pendingTab.getAttribute('aria-disabled')).toBe('true');
    expect(pendingTab.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('button', { name: 'New Canvas' }).getAttribute('aria-disabled')).toBe('true');
    expect(tabTransitionStatus().textContent).toBe(DOCUMENT_TAB_STRIP_COPY.busyStatus);
    expect(screen.getByText('0 B retained').getAttribute('data-document-tabs-memory')).toBe('true');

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
    expect(active.getAttribute('aria-disabled')).toBeNull();
    expect(active.getAttribute('aria-selected')).toBe('true');
    expect(active.getAttribute('tabindex')).toBe('0');
    expect(tabTip(active)).toBe('Ready second draft');
    expect(screen.getByRole('tab', { name: 'Renamed first draft' }).getAttribute('aria-selected')).toBe('false');
    expect(screen.queryByRole('tab', { name: 'Pending title' })).toBeNull();
    expect(screen.getByRole('button', { name: 'New Canvas' }).getAttribute('aria-disabled')).toBeNull();
    // Quiet at rest: the region is mounted and empty so it speaks only on a
    // real transition. The figure itself stays readable on demand, non-live.
    expect(tabTransitionStatus().textContent).toBe('');
    expect(screen.getByText('3.0 MB retained').getAttribute('data-document-tabs-memory')).toBe('true');
  });

  it('routes switching, closing, middle-click closing, new-tab creation, and Project Hub navigation', async () => {
    const actions = makeActions();
    const user = userEvent.setup();
    useEditorStore.setState({ hubOpen: false });
    renderStrip(actions);

    const second = await screen.findByRole('tab', { name: 'Second draft, unsaved changes' });
    await user.click(second);
    expect(actions.switchDocumentTab).toHaveBeenCalledWith('tab-b', undefined);

    await user.click(screen.getByRole('button', { name: 'Close Second draft, unsaved changes' }));
    expect(actions.closeDocumentTab).toHaveBeenCalledWith('tab-b', undefined);

    fireEvent(
      screen.getByRole('tab', { name: 'First draft' }),
      new MouseEvent('auxclick', { bubbles: true, button: 1 }),
    );
    expect(actions.closeDocumentTab).toHaveBeenCalledWith('tab-a', undefined);

    await user.click(screen.getByRole('button', { name: 'New Canvas' }));
    expect(actions.createNewDocument).toHaveBeenCalledWith({
      dpi: 72,
      fill: 'transparent',
      height: 1000,
      width: 1600,
    });

    const backButton = screen.getByRole('button', { name: DOCUMENT_TAB_STRIP_COPY.backToProjects });
    expect(backButton.textContent).toContain(DOCUMENT_TAB_STRIP_COPY.projects);
    expect(backButton.getAttribute('data-tab-return-project')).toBeNull();
    await user.click(backButton);
    expect(useEditorStore.getState().hubOpen).toBe(true);
  });

  it('labels the return button with the linked project name and returns straight to that project', async () => {
    const user = userEvent.setup();
    const doc = createBlankDocument(1000, 1000, 'Mailbox');
    const longProjectName = 'Lockers & Mailboxes Catalogue';
    useEditorStore.setState({ hubOpen: false, document: doc });
    useLibraryStore.setState({
      hubSection: 'start',
      hubProjectId: null,
      projects: [{ id: 'proj-cat', name: longProjectName, createdAt: 1, updatedAt: 1, documents: [] }],
    });
    rememberProjectDocumentLink(doc.id, { projectId: 'proj-cat', refId: 'ref-1', projectCreatedAt: 1 });
    const leaveEditorForProjectHub = vi.fn(async () => undefined);
    renderStrip(makeActions({ leaveEditorForProjectHub } as Partial<CanvasActions>));

    expect(DOCUMENT_TAB_STRIP_COPY.backToProject('Shop')).toBe('Back to “Shop”');
    const backButton = await screen.findByRole('button', { name: DOCUMENT_TAB_STRIP_COPY.backToProject(longProjectName) });
    expect(backButton.getAttribute('data-tab-return-project')).toBe('true');
    expect(backButton.textContent).toBe(shortenName(longProjectName, 18));
    await user.click(backButton);
    expect(leaveEditorForProjectHub).toHaveBeenCalledWith({ section: 'projects', projectId: 'proj-cat' });
  });

  it('says which project a photo belongs to, and its name there when the tab shows another', () => {
    const active = createBlankDocument(10, 10, 'Front');
    const parked = createBlankDocument(10, 10, 'DSC_0012');
    const photo = (id: string, title: string) => ({ id, title, width: 10, height: 10, layerCount: 1, addedAt: 1, thumbnail: null,
      source: { kind: 'snapshot' as const, tileDocumentId: id, fidelity: 'editable' as const } });
    useEditorStore.setState({ document: active });
    useLibraryStore.setState({ projects: [
      { id: 'p1', name: 'Catalogue', createdAt: 1, updatedAt: 1, documents: [photo('r1', 'Front.jpg')] },
      { id: 'p2', name: 'Spring', createdAt: 1, updatedAt: 1, documents: [photo('r2', 'Side view')] },
    ] });
    rememberProjectDocumentLink(active.id, { projectId: 'p1', refId: 'r1', projectCreatedAt: 1 });
    rememberProjectDocumentLink(parked.id, { projectId: 'p2', refId: 'r2', projectCreatedAt: 1 });
    const prior = useDocumentTabsStore.getState().tabs;
    const summaries: DocumentTabSummary[] = [
      { id: 'tab-a', title: 'Front', kind: 'document', dirty: false, memoryBytes: 0 },
      { id: 'tab-b', title: 'DSC_0012', kind: 'document', dirty: false, memoryBytes: 0, origin: { kind: 'opened-file', name: 'DSC_0012.jpg' } },
    ];
    useDocumentTabsStore.setState({ tabs: [gatewayTab(summaries[0]!),
      { ...gatewayTab(summaries[1]!), session: { document: parked } as DocumentTabSession['session'] }] });
    try {
      renderStrip(makeActions({ documentTabs: summaries }));
      expect(tabTip(screen.getByRole('tab', { name: 'Front' }))).toBe('Front · In “Catalogue”');
      expect(tabTip(screen.getByRole('tab', { name: 'DSC_0012' }))).toBe('DSC_0012 · “Side view” in “Spring” · Opened file: DSC_0012.jpg');
    } finally {
      useDocumentTabsStore.setState({ tabs: prior });
    }
  });

  describe('the menu on a tab', () => {
    const four: DocumentTabSummary[] = ['a', 'b', 'c', 'd'].map((id) => (
      { id: 'tab-' + id, title: 'Photo ' + id, kind: 'document' as const, dirty: id === 'c', memoryBytes: 0 }));
    /** A close that answers as the canvas does; `stopAt` is the tab whose question is cancelled. */
    const closing = (stopAt?: string) => vi.fn(async (tabId: string, observer?: Parameters<CanvasActions['closeDocumentTab']>[1]) => {
      observer?.({ phase: 'settled', outcome: { disposition: tabId === stopAt ? 'cancelled' : 'completed', code: 'none' } });
    });
    const open = async (tab: string) => {
      fireEvent.contextMenu(screen.getByRole('tab', { name: tab }), { clientX: 40, clientY: 20 });
      return screen.findByRole('menu', { name: DOCUMENT_TAB_MENU_COPY.label(tab.replace(', unsaved changes', '')) }, { timeout: 20_000 });
    };
    const choose = async (menu: HTMLElement, name: string) => {
      fireEvent.click(within(menu).getByRole('menuitem', { name }));
      await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
      await waitFor(() => expect(screen.getByRole('navigation', { name: 'Open documents' }).getAttribute('data-document-tabs-busy')).toBe('false'));
    };
    const closed = (spy: ReturnType<typeof closing>) => spy.mock.calls.map(([id]) => id);

    it('closes the others one at a time through the tab’s own close, the active one last', async () => {
      const closeDocumentTab = closing();
      renderStrip(makeActions({ closeDocumentTab, documentTabs: four }));
      await choose(await open('Photo b'), DOCUMENT_TAB_MENU_COPY.closeOthers);
      expect(closed(closeDocumentTab)).toEqual(['tab-c', 'tab-d', 'tab-a']);
    });

    it('stops at the first question that is cancelled', async () => {
      const closeDocumentTab = closing('tab-c');
      renderStrip(makeActions({ closeDocumentTab, documentTabs: four }));
      await choose(await open('Photo a'), DOCUMENT_TAB_MENU_COPY.closeRight);
      expect(closed(closeDocumentTab)).toEqual(['tab-b', 'tab-c']);
    });

    it('closes only saved documents with Close Saved', async () => {
      const closeDocumentTab = closing();
      renderStrip(makeActions({ closeDocumentTab, documentTabs: four }));
      await choose(await open('Photo c, unsaved changes'), DOCUMENT_TAB_MENU_COPY.closeSaved);
      expect(closed(closeDocumentTab)).toEqual(['tab-b', 'tab-d', 'tab-a']);
    });

    it('says why a row cannot run, and offers Duplicate only below the tab limit', async () => {
      const duplicateDocumentTab = vi.fn(async () => undefined);
      const actions = { closeDocumentTab: closing(), documentTabs: four, duplicateDocumentTab };
      const view = renderStrip(makeActions(actions));
      const menu = await open('Photo d');
      expect(within(menu).getByRole('menuitem', { name: `${DOCUMENT_TAB_MENU_COPY.closeRight}, unavailable: ${DOCUMENT_TAB_MENU_COPY.noneRight}` })).toBeTruthy();
      expect(within(menu).queryByRole('menuitem', { name: /Show in/ })).toBeNull();
      await choose(menu, DOCUMENT_TAB_MENU_COPY.duplicate);
      expect(duplicateDocumentTab).toHaveBeenCalledExactlyOnceWith('tab-d');
      view.unmount();
      renderStrip(makeActions({ ...actions, canAddDocumentTab: false }));
      expect(within(await open('Photo d')).getByRole('menuitem', { name: `${DOCUMENT_TAB_MENU_COPY.duplicate}, unavailable: ${documentTabLimitMessage()}` })).toBeTruthy();
    });

    it('shows a project photo in its project, at that photo', async () => {
      const project = { id: 'proj-show', name: 'Shoot', createdAt: 1, updatedAt: 1, documents: [{ id: 'ref-9', title: 'Photo a', addedAt: 1 }] };
      useLibraryStore.setState({ projects: [project as never], hubSearchHitRefId: null });
      const photo = createBlankDocument(100, 100, 'Photo a');
      useEditorStore.setState({ document: photo });
      rememberProjectDocumentLink(photo.id, { projectId: 'proj-show', refId: 'ref-9', projectCreatedAt: 1 });
      const leaveEditorForProjectHub = vi.fn<NonNullable<CanvasActions['leaveEditorForProjectHub']>>(async (options) => { options?.onApplied?.(); });
      renderStrip(makeActions({ closeDocumentTab: closing(), documentTabs: four, leaveEditorForProjectHub } as Partial<CanvasActions>));
      fireEvent.contextMenu(screen.getAllByRole('tab')[0]!, { clientX: 40, clientY: 20 });
      fireEvent.click(await screen.findByRole('menuitem', { name: /Show in/ }, { timeout: 20_000 }));
      await waitFor(() => expect(useLibraryStore.getState().hubSearchHitRefId).toBe('ref-9'));
      expect(leaveEditorForProjectHub).toHaveBeenCalledWith(expect.objectContaining({ section: 'projects', projectId: 'proj-show' }));
    });

    it('opens from the keyboard with Shift+F10 and gives focus back to the tab on Escape', async () => {
      renderStrip(makeActions({ closeDocumentTab: closing(), documentTabs: four }));
      const tab = screen.getByRole('tab', { name: 'Photo a' });
      act(() => tab.focus());
      fireEvent.keyDown(tab, { key: 'F10', shiftKey: true });
      const menu = await screen.findByRole('menu', {}, { timeout: 20_000 });
      fireEvent.keyDown(menu, { key: 'Escape' });
      await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
      expect(globalThis.document.activeElement).toBe(tab);
    });
  });

  it('scrolls the row with a plain mouse wheel and leaves zoom and sideways gestures alone', () => {
    renderStrip(makeActions());
    const row = screen.getByRole('tablist');
    fireEvent.wheel(row, { deltaY: 90 });
    expect(row.scrollLeft).toBe(90);
    fireEvent.wheel(row, { deltaY: 90, ctrlKey: true });
    fireEvent.wheel(row, { deltaX: 90, deltaY: 10 });
    expect(row.scrollLeft).toBe(90);
  });

  it('keeps its height and its active tab clear of the end buttons when tabs overflow', () => {
    renderStrip(makeActions());
    const row = screen.getByRole('tablist');
    // The end buttons are w-7 and overlay the row, so the scroll padding must match them.
    expect(row.className).toContain('scroll-px-7');
    expect(row.className).toContain('[scrollbar-width:none]');
    expect(row.className).toContain('[&::-webkit-scrollbar]:hidden');
  });

  it('closes on a middle-click anywhere on the tab, once, and not while documents change', async () => {
    const actions = makeActions();
    const view = renderStrip(actions);
    const press = () => fireEvent(screen.getByRole('button', { name: 'Close Second draft, unsaved changes' }),
      new MouseEvent('auxclick', { bubbles: true, button: 1 }));
    press();
    await waitFor(() => expect(actions.closeDocumentTab).toHaveBeenCalledTimes(1));
    expect(actions.closeDocumentTab).toHaveBeenCalledWith('tab-b', undefined);
    view.unmount();
    const busy = makeActions({ documentTabsBusy: true });
    renderStrip(busy);
    press();
    expect(busy.closeDocumentTab).not.toHaveBeenCalled();
  });

  it('follows the committed active tab after a strip-initiated keyboard switch', async () => {
    const switchCompletion = deferred();
    const first = makeActions({ switchDocumentTab: vi.fn(() => switchCompletion.promise) });
    const view = renderStrip(first);
    const active = await screen.findByRole('tab', { name: 'First draft' });
    active.focus();

    fireEvent.keyDown(active, { key: 'ArrowRight' });

    expect(first.switchDocumentTab).toHaveBeenCalledWith('tab-b', undefined);
    expect(screen.getByRole('tablist', { name: 'Open document tabs' }).getAttribute('aria-busy')).toBe('true');

    const second = makeActions({ activeDocumentTabId: 'tab-b' });
    view.rerender(
      <TooltipProvider><CanvasActionsProvider>
        <ActionsBridge actions={second} />
      </CanvasActionsProvider></TooltipProvider>,
    );
    const newlyActive = await screen.findByRole('tab', { name: 'Second draft, unsaved changes' });
    await waitFor(() => expect(newlyActive.getAttribute('aria-selected')).toBe('true'));
    act(() => switchCompletion.resolve());
    await waitFor(() => expect(globalThis.document.activeElement).toBe(newlyActive));
  });

  it('anchors bare navigation and close keys to the focused tab after an external switch', async () => {
    const view = renderStrip(makeActions());
    const first = await screen.findByRole('tab', { name: 'First draft' });
    first.focus();

    const externallySwitched = makeActions({ activeDocumentTabId: 'tab-b' });
    view.rerender(
      <TooltipProvider><CanvasActionsProvider>
        <ActionsBridge actions={externallySwitched} />
      </CanvasActionsProvider></TooltipProvider>,
    );
    await waitFor(() => expect(screen.getByRole('tab', { name: 'Second draft, unsaved changes' }).getAttribute('aria-selected')).toBe('true'));
    expect(globalThis.document.activeElement).toBe(first);

    fireEvent.keyDown(first, { key: 'ArrowRight' });
    expect(externallySwitched.switchDocumentTab).toHaveBeenCalledWith('tab-b', undefined);
    await waitFor(() => expect(screen.getByRole('tablist', { name: 'Open document tabs' }).getAttribute('aria-busy')).toBe('false'));
    first.focus();
    fireEvent.keyDown(first, { key: 'Delete' });
    expect(externallySwitched.closeDocumentTab).toHaveBeenCalledWith('tab-a', undefined);
  });

  it('carries the focused tab with Shift+arrow, stopping at the ends, and says where it went', async () => {
    useDocumentTabsStore.getState().publish(['tab-a', 'tab-b'].map(id => gatewayTab({ id, title: id, kind: 'document', dirty: false, memoryBytes: 0 })), 'tab-a');
    const order = () => useDocumentTabsStore.getState().tabs.map(tab => tab.id);
    const actions = makeActions();
    renderStrip(actions);
    const first = await screen.findByRole('tab', { name: 'First draft' });
    first.focus();
    fireEvent.keyDown(first, { key: 'ArrowLeft', shiftKey: true });
    expect(order()).toEqual(['tab-a', 'tab-b']);
    fireEvent.keyDown(first, { key: 'ArrowRight', shiftKey: true });
    expect(order()).toEqual(['tab-b', 'tab-a']);
    expect(screen.getByText(DOCUMENT_TAB_STRIP_COPY.moved(2, 2))).toBeTruthy();
    expect(actions.switchDocumentTab).not.toHaveBeenCalled();
  });

  it('drops a dragged tab where the line shows, opens nothing for it, and lets Escape call it off', async () => {
    vi.stubGlobal('PointerEvent', TestPointerEvent);
    useDocumentTabsStore.getState().publish(['tab-a', 'tab-b'].map(id => gatewayTab({ id, title: id, kind: 'document', dirty: false, memoryBytes: 0 })), 'tab-a');
    const order = () => useDocumentTabsStore.getState().tabs.map(tab => tab.id);
    const actions = makeActions();
    renderStrip(actions);
    const second = await screen.findByRole('tab', { name: 'Second draft, unsaved changes' });
    document.querySelectorAll<HTMLElement>('[data-document-tab]').forEach((seat, index) => {
      seat.getBoundingClientRect = () => new DOMRect(index * 100, 0, 100, 30);
    });
    const line = () => document.querySelector('[data-tab-drop-line]')?.closest('[data-document-tab]')?.getAttribute('data-document-tab');

    fireEvent.pointerDown(second, { button: 0, clientX: 150, pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: 20, pointerId: 1 });
    expect(line()).toBe('tab-a');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(line()).toBeUndefined();
    fireEvent.pointerUp(window, { clientX: 20, pointerId: 1 });
    expect(order()).toEqual(['tab-a', 'tab-b']);

    fireEvent.pointerDown(second, { button: 0, clientX: 150, pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: 20, pointerId: 1 });
    fireEvent.pointerUp(window, { clientX: 20, pointerId: 1 });
    fireEvent.click(second, { detail: 1 });
    expect(order()).toEqual(['tab-b', 'tab-a']);
    expect(actions.switchDocumentTab).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('keeps focus on the committed active tab when a requested switch is refused', async () => {
    const completion = deferred();
    const actions = makeActions({ switchDocumentTab: vi.fn(() => completion.promise) });
    renderStrip(actions);
    const first = await screen.findByRole('tab', { name: 'First draft' });
    first.focus();

    fireEvent.keyDown(first, { key: 'ArrowRight' });
    act(() => completion.resolve());

    await waitFor(() => expect(globalThis.document.activeElement).toBe(first));
    expect(screen.getByRole('tab', { name: 'Second draft, unsaved changes' }).getAttribute('aria-selected')).toBe('false');
  });

  it('focuses the surviving committed tab after a clean close and leaves a dirty-cancel focusable', async () => {
    const cleanCompletion = deferred();
    const closeClean = vi.fn(() => cleanCompletion.promise);
    const cleanTabs = makeActions().documentTabs.map((tab) => (
      tab.id === 'tab-b' ? { ...tab, dirty: false } : tab
    ));
    const cleanActions = makeActions({ activeDocumentTabId: 'tab-b', closeDocumentTab: closeClean, documentTabs: cleanTabs });
    const view = renderStrip(cleanActions);
    const cleanClose = await screen.findByRole('button', { name: 'Close Second draft' });
    cleanClose.focus();
    await userEvent.setup().click(cleanClose);
    expect(closeClean).toHaveBeenCalledWith('tab-b', undefined);

    const afterCleanClose = makeActions({
      closeDocumentTab: closeClean,
      documentTabs: [makeActions().documentTabs[0]!],
    });
    view.rerender(
      <TooltipProvider><CanvasActionsProvider>
        <ActionsBridge actions={afterCleanClose} />
      </CanvasActionsProvider></TooltipProvider>,
    );
    act(() => cleanCompletion.resolve());
    const first = await screen.findByRole('tab', { name: 'First draft' });
    await waitFor(() => expect(globalThis.document.activeElement).toBe(first));

    const dirtyCompletion = deferred();
    const closeDirty = vi.fn(() => dirtyCompletion.promise);
    const dirtyActions = makeActions({ activeDocumentTabId: 'tab-b', closeDocumentTab: closeDirty });
    view.rerender(
      <TooltipProvider><CanvasActionsProvider>
        <ActionsBridge actions={dirtyActions} />
      </CanvasActionsProvider></TooltipProvider>,
    );
    const dirtyClose = await screen.findByRole('button', { name: 'Close Second draft, unsaved changes' });
    dirtyClose.focus();
    await userEvent.setup().click(dirtyClose);
    act(() => dirtyCompletion.resolve());
    const dirtyTab = await screen.findByRole('tab', { name: 'Second draft, unsaved changes' });
    await waitFor(() => expect(globalThis.document.activeElement).toBe(dirtyTab));
  });

  it.each(['open', 'closed'] as const)('restores a detached close opener only from a %s dialog as appropriate', async (dialogState) => {
    const completion = deferred();
    const actions = makeActions({ closeDocumentTab: vi.fn(() => completion.promise) });
    const view = renderStrip(actions);
    const opener = await screen.findByRole('button', { name: 'Close First draft' });
    opener.focus();
    fireEvent.click(opener);

    const dialog = globalThis.document.createElement('section');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('data-state', dialogState);
    const dialogControl = globalThis.document.createElement('button');
    dialog.append(dialogControl);
    globalThis.document.body.append(dialog);
    try {
      dialogControl.focus();
      view.rerender(
        <TooltipProvider><CanvasActionsProvider>
          <ActionsBridge actions={makeActions({
            activeDocumentTabId: 'tab-b',
            documentTabs: [actions.documentTabs[1]!],
          })} />
        </CanvasActionsProvider></TooltipProvider>,
      );
      expect(opener.isConnected).toBe(false);
      act(() => completion.resolve());
      await waitFor(() => expect(screen.getByRole('tablist').getAttribute('aria-busy')).toBe('false'));
      const survivor = screen.getByRole('tab', { name: 'Second draft, unsaved changes' });
      expect(globalThis.document.activeElement).toBe(dialogState === 'closed' ? survivor : dialogControl);
    } finally {
      dialog.remove();
    }
  });

  it('does not update focus after an operation settles post-unmount', async () => {
    const completion = deferred();
    const actions = makeActions({ closeDocumentTab: vi.fn(() => completion.promise) });
    const view = renderStrip(actions);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Close First draft' }));
    view.unmount();
    await act(async () => completion.resolve());
    expect(actions.closeDocumentTab).toHaveBeenCalledWith('tab-a', undefined);
  });

  it('does not steal focus back when a user moves away during a pending strip operation', async () => {
    const completion = deferred();
    const actions = makeActions({ switchDocumentTab: vi.fn(() => completion.promise) });
    renderStrip(actions);
    const second = await screen.findByRole('tab', { name: 'Second draft, unsaved changes' });
    await userEvent.setup().click(second);
    const home = screen.getByRole('button', { name: DOCUMENT_TAB_STRIP_COPY.backToProjects });
    home.focus();

    act(() => completion.resolve());
    await waitFor(() => expect(screen.getByRole('tablist', { name: 'Open document tabs' }).getAttribute('aria-busy')).toBe('false'));
    expect(globalThis.document.activeElement).toBe(home);
  });

  it('settles strip operations under Strict Mode effect replay', async () => {
    const completion = deferred();
    const actions = makeActions({ switchDocumentTab: vi.fn(() => completion.promise) });
    renderStrictStrip(actions);
    const first = await screen.findByRole('tab', { name: 'First draft' });
    fireEvent.keyDown(first, { key: 'ArrowRight' });
    act(() => completion.resolve());

    await waitFor(() => expect(screen.getByRole('tablist', { name: 'Open document tabs' }).getAttribute('aria-busy')).toBe('false'));
    expect(globalThis.document.activeElement).toBe(first);
  });

  it.each([['an arrow key', true], ['a mouse click', false]] as const)('after a switch by %s drops focus to the page, returns it: %s', async (_how, byKey) => {
    const completion = deferred();
    renderStrip(makeActions({ switchDocumentTab: vi.fn(() => completion.promise) }));
    const first = await screen.findByRole('tab', { name: 'First draft' });
    first.focus();
    if (byKey) fireEvent.keyDown(first, { key: 'ArrowRight' });
    else fireEvent.click(screen.getByRole('tab', { name: 'Second draft, unsaved changes' }));
    // jsdom keeps focus on a button that becomes disabled; a browser moves it to the page.
    first.blur();
    act(() => completion.resolve());

    await waitFor(() => expect(screen.getByRole('tablist', { name: 'Open document tabs' }).getAttribute('aria-busy')).toBe('false'));
    expect(globalThis.document.activeElement).toBe(byKey ? first : globalThis.document.body);
  });

  it('keeps an externally activated tab in view without stealing current focus', async () => {
    const scrollIntoView = HTMLElement.prototype.scrollIntoView as unknown as ReturnType<typeof vi.fn>;
    const first = makeActions();
    const view = renderStrip(first);
    const home = await screen.findByRole('button', { name: DOCUMENT_TAB_STRIP_COPY.backToProjects });
    home.focus();
    scrollIntoView.mockClear();

    view.rerender(
      <TooltipProvider><CanvasActionsProvider>
        <ActionsBridge actions={makeActions({ activeDocumentTabId: 'tab-b' })} />
      </CanvasActionsProvider></TooltipProvider>,
    );

    const second = await screen.findByRole('tab', { name: 'Second draft, unsaved changes' });
    expect(globalThis.document.activeElement).toBe(home);
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
    expect(second.getAttribute('aria-selected')).toBe('true');

    scrollIntoView.mockClear();
    view.rerender(
      <TooltipProvider><CanvasActionsProvider>
        <ActionsBridge actions={makeActions({ activeDocumentTabId: 'tab-b' })} />
      </CanvasActionsProvider></TooltipProvider>,
    );
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it('uses instant active-tab visibility updates for reduced motion', async () => {
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true })));
    const scrollIntoView = HTMLElement.prototype.scrollIntoView as unknown as ReturnType<typeof vi.fn>;
    const view = renderStrip(makeActions());
    scrollIntoView.mockClear();

    view.rerender(
      <TooltipProvider><CanvasActionsProvider>
        <ActionsBridge actions={makeActions({ activeDocumentTabId: 'tab-b' })} />
      </CanvasActionsProvider></TooltipProvider>,
    );

    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'auto', block: 'nearest', inline: 'nearest' });
    vi.unstubAllGlobals();
  });

  it('keeps overflow observation stable across fresh gateway summary arrays', async () => {
    const observe = vi.fn();
    const disconnect = vi.fn();
    class ResizeObserverMock {
      static callbacks = new Set<ResizeObserverCallback>();

      constructor(callback: ResizeObserverCallback) {
        ResizeObserverMock.callbacks.add(callback);
      }

      disconnect = () => {
        disconnect();
        ResizeObserverMock.callbacks.clear();
      };
      observe = observe;

      static notify(): void {
        for (const callback of ResizeObserverMock.callbacks) {
          callback([], {} as ResizeObserver);
        }
      }
    }
    vi.stubGlobal('ResizeObserver', ResizeObserverMock);
    const commands = makeActions() as unknown as AgentCanvasGatewayCommands;
    const publisherRef = createRef<GatewayPublisherHandle>();
    const initialState: GatewayState = {
      activeDocumentTabId: 'tab-a',
      creativeStudioRendererGeneration: 1,
      documentTabs: [
        gatewayTab({ id: 'tab-a', title: 'First draft', kind: 'document', dirty: false, memoryBytes: 0 }),
        gatewayTab({ id: 'tab-b', title: 'Second draft', kind: 'document', dirty: true, memoryBytes: 0 }),
      ],
      documentTabsBusy: false,
      renderPrecision: 'uint8',
    };
    const view = render(
      <TooltipProvider><CanvasActionsProvider>
        <GatewayPublisher commands={commands} initialState={initialState} ref={publisherRef} />
        <MemoizedDocumentTabStrip />
      </CanvasActionsProvider></TooltipProvider>,
    );
    await screen.findByRole('tab', { name: 'First draft' });
    const viewport = screen.getByRole('tablist', { name: 'Open document tabs' });
    Object.defineProperties(viewport, {
      clientWidth: { configurable: true, value: 160 },
      scrollLeft: { configurable: true, value: 0, writable: true },
      scrollWidth: { configurable: true, value: 160 },
    });
    observe.mockClear();
    disconnect.mockClear();

    act(() => publisherRef.current?.publish({
      ...initialState,
      documentTabs: initialState.documentTabs.map((tab) => (
        tab.id === 'tab-b' ? { ...tab, title: 'A renamed document that now needs much more tab width' } : { ...tab }
      )),
    }));
    expect(disconnect).not.toHaveBeenCalled();
    expect(observe).not.toHaveBeenCalled();

    Object.defineProperty(viewport, 'scrollWidth', { configurable: true, value: 480 });
    act(() => ResizeObserverMock.notify());
    expect(await screen.findByRole('button', { name: DOCUMENT_TAB_STRIP_COPY.next })).not.toBeNull();
    view.unmount();
    expect(disconnect).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  it('exposes bounded overflow navigation and an observable busy status', async () => {
    const actions = makeActions();
    renderStrip(actions);
    const viewport = screen.getByRole('tablist', { name: 'Open document tabs' });
    const scrollBy = vi.fn();
    Object.defineProperties(viewport, {
      clientWidth: { configurable: true, value: 160 },
      scrollBy: { configurable: true, value: scrollBy },
      scrollLeft: { configurable: true, value: 0, writable: true },
      scrollWidth: { configurable: true, value: 480 },
    });
    fireEvent.scroll(viewport);

    const next = await screen.findByRole('button', { name: DOCUMENT_TAB_STRIP_COPY.next });
    expect(screen.getByText(DOCUMENT_TAB_STRIP_COPY.overflowHint)).not.toBeNull();
    await userEvent.setup().click(next);
    expect(scrollBy).toHaveBeenCalledWith({ behavior: 'smooth', left: 120 });

    Object.defineProperty(viewport, 'scrollLeft', { configurable: true, value: 320, writable: true });
    fireEvent.scroll(viewport);
    const previous = await screen.findByRole('button', { name: DOCUMENT_TAB_STRIP_COPY.previous });
    act(() => { previous.focus(); });
    expect((await screen.findByRole('tooltip')).textContent).toContain(DOCUMENT_TAB_STRIP_COPY.previous);
  });

  it('blocks tab actions and keyboard dispatch while a transition is busy', async () => {
    const actions = makeActions({ documentTabsBusy: true });
    renderStrip(actions);

    const active = await screen.findByRole('tab', { name: 'First draft' });
    expect(active.getAttribute('aria-disabled')).toBe('true');
    const close = screen.getByRole('button', { name: 'Close First draft' });
    expect(close.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(close);
    const newTab = screen.getByRole('button', { name: 'New Canvas' });
    expect(newTab.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(newTab);
    expect(actions.createNewDocument).not.toHaveBeenCalled();

    fireEvent.keyDown(screen.getByRole('tablist', { name: 'Open document tabs' }), { key: 'ArrowRight' });
    expect(actions.switchDocumentTab).not.toHaveBeenCalled();
    expect(actions.closeDocumentTab).not.toHaveBeenCalled();
  });

  it('keeps the live region empty at rest and speaks only while documents change', async () => {
    // The region's rest-state content used to be the retained-memory label, so
    // one brush stroke, one filter or one added layer announced "214.6 MB
    // retained" — over a session, the single most frequent thing the app said,
    // and nothing the tree did not already carry non-live.
    const { rerender } = renderStrip(
      makeActions({ documentTabsMemoryLabel: '2 tabs · 2.0 MB live session' }),
    );

    await screen.findByRole('tab', { name: 'First draft' });
    expect(tabTransitionStatus().textContent).toBe('');
    expect(screen.getByText('2 tabs · 2.0 MB live session')).not.toBeNull();

    rerender(
      <TooltipProvider><CanvasActionsProvider>
        <ActionsBridge
          actions={makeActions({ documentTabsMemoryLabel: '2 tabs · 214.6 MB live session' })}
        />
      </CanvasActionsProvider></TooltipProvider>,
    );

    await screen.findByText('2 tabs · 214.6 MB live session');
    expect(tabTransitionStatus().textContent).toBe('');
  });

  it('lets the tab list own its tabs directly', async () => {
    renderStrip(makeActions());

    const tablist = await screen.findByRole('tablist', { name: 'Open document tabs' });
    expect(tablist.firstElementChild?.getAttribute('role')).toBe('presentation');
    expect(within(tablist).getAllByRole('tab')).toHaveLength(2);
  });

  describe('button tooltips', () => {
    async function tooltipText(element: HTMLElement): Promise<string> {
      act(() => { element.focus(); });
      const text = (await screen.findByRole('tooltip')).textContent ?? '';
      act(() => { element.blur(); });
      await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull());
      return text;
    }

    it('keeps the New button focusable at the tab cap and gives the full limit sentence', async () => {
      const actions = makeActions({ canAddDocumentTab: false });
      renderStrip(actions);
      await screen.findByRole('tab', { name: 'First draft' });

      const newTab = screen.getByRole('button', { name: 'New Canvas' }) as HTMLButtonElement;
      expect(newTab.disabled).toBe(false);
      expect(newTab.getAttribute('aria-disabled')).toBe('true');
      expect(newTab.hasAttribute('title')).toBe(false);
      act(() => { newTab.focus(); });
      expect(document.activeElement).toBe(newTab);
      act(() => { newTab.blur(); });
      // The same sentence as the toast for this limit (ProjectPanel, MenuBar).
      expect(await tooltipText(newTab)).toContain(documentTabLimitMessage());
      fireEvent.click(newTab);
      expect(actions.createNewDocument).not.toHaveBeenCalled();
    });

    it('names the New button the same way below the cap', async () => {
      renderStrip(makeActions());
      await screen.findByRole('tab', { name: 'First draft' });
      const newTab = screen.getByRole('button', { name: 'New Canvas' });
      expect(newTab.getAttribute('aria-disabled')).toBeNull();
      expect(await tooltipText(newTab)).toContain(DOCUMENT_TAB_STRIP_COPY.newTab);
      // Both end icons share one quiet tone.
      expect(newTab.classList).toContain('text-secondary');
      expect(newTab.className).toContain('hover:text-primary');
      expect(screen.getByRole('button', { name: DOCUMENT_NAVIGATOR_COPY.open }).classList).toContain('text-secondary');
    });

    it('uses the File menu wording on the Close tooltip, with plain words for unsaved changes', async () => {
      renderStrip(makeActions());
      await screen.findByRole('tab', { name: 'First draft' });

      const closeSaved = screen.getByRole('button', { name: 'Close First draft' });
      const closeDirty = screen.getByRole('button', { name: 'Close Second draft, unsaved changes' });
      expect(closeSaved.hasAttribute('title')).toBe(false);
      expect(closeDirty.hasAttribute('title')).toBe(false);
      const saved = await tooltipText(closeSaved);
      const dirty = await tooltipText(closeDirty);
      expect(saved).toContain('Close Document');
      expect(dirty).toContain('Close Document');
      expect(dirty).toContain('unsaved changes');
      expect(dirty).not.toContain('confirmation required');
    });

    it('marks the tab strip navigation for canvas Space-pan handoff', async () => {
      renderStrip(makeActions());
      await screen.findByRole('tab', { name: 'First draft' });
      const nav = screen.getByRole('navigation', { name: 'Open documents' });
      expect(nav.getAttribute('data-document-tab-strip')).toBe('true');
    });
  });

  describe('keys and presses that belong to the tab, not the canvas', () => {
    it('keeps up, down and Shift+arrow keys on a focused tab away from the canvas nudge', async () => {
      const actions = makeActions();
      renderStrip(actions);
      const first = await screen.findByRole('tab', { name: 'First draft' });
      first.focus();
      // The canvas nudge listens on window and bails on defaultPrevented.
      const reached: string[] = [];
      const canvasNudge = (event: KeyboardEvent) => { if (!event.defaultPrevented) reached.push(event.key + (event.shiftKey ? '+shift' : '')); };
      window.addEventListener('keydown', canvasNudge);
      try {
        for (const init of [
          { key: 'ArrowUp' }, { key: 'ArrowDown' },
          { key: 'ArrowLeft', shiftKey: true }, { key: 'ArrowRight', shiftKey: true },
          { key: 'ArrowUp', shiftKey: true }, { key: 'ArrowDown', shiftKey: true },
        ]) {
          expect(fireEvent.keyDown(first, init)).toBe(false);
        }
        // A chord stays with the app, and Space still hands off to canvas panning.
        fireEvent.keyDown(first, { key: 'ArrowUp', metaKey: true });
        expect(fireEvent.keyDown(first, { key: ' ' })).toBe(true);
      } finally {
        window.removeEventListener('keydown', canvasNudge);
      }
      expect(reached).toEqual(['ArrowUp', ' ']);
      expect(actions.switchDocumentTab).not.toHaveBeenCalled();
      expect(actions.closeDocumentTab).not.toHaveBeenCalled();
    });

    it('stops middle-press autoscroll on a tab and still closes it on release', async () => {
      const actions = makeActions();
      renderStrip(actions);
      const second = await screen.findByRole('tab', { name: 'Second draft, unsaved changes' });
      expect(fireEvent.mouseDown(second, { button: 1 })).toBe(false);
      // A primary press keeps its default so focus and click behave as before.
      expect(fireEvent.mouseDown(second, { button: 0 })).toBe(true);
      fireEvent(second, new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 }));
      await waitFor(() => expect(actions.closeDocumentTab).toHaveBeenCalledWith('tab-b', undefined));
    });
  });
});
