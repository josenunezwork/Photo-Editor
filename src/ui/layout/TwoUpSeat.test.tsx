// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { useDocumentTabsStore, type DocumentTabsState } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { fitViewport } from '@/state/slices/viewportSlice';
import { TWO_UP_DEFAULT_SHARE, useTwoUpStore } from '@/state/twoUpStore';

const switchDocumentTab = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useCanvasActionsView: () => ({ switchDocumentTab }) }));
vi.mock('@/ui/primitives/Tooltip', () => ({ Tooltip: ({ children }: { children: React.ReactNode }) => <>{children}</> }));

import { refitReturnedTab, TwoUpSeat } from './TwoUpSeat';

const PREVIEW = 'data:image/png;base64,AAAA';
const tab = (id: string) => ({ id, kind: 'document', title: id, preview: PREVIEW, session: { document: createBlankDocument(400, 200, id) } });
const publish = (activeTabId: string, ...ids: string[]) => useDocumentTabsStore.setState({ tabs: ids.map(tab) as unknown as DocumentTabsState['tabs'], activeTabId, busy: false });
const original = useEditorStore.getState();

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(500);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600);
  useTwoUpStore.setState({ open: true, used: true, tabId: null, synced: false, share: TWO_UP_DEFAULT_SHARE, views: {} });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  switchDocumentTab.mockClear();
  useEditorStore.setState(original, true);
});

describe('TwoUpSeat', () => {
  it('shows the other tab as a labeled preview and switches through the ordinary tab switch', async () => {
    publish('one', 'one', 'two');
    const { container } = render(<TwoUpSeat />);
    expect(await screen.findByRole('region', { name: 'Two Up: preview of two' })).toBeTruthy();
    expect(screen.getByText('Preview')).toBeTruthy();
    expect(container.querySelector('img')?.getAttribute('src')).toBe(PREVIEW);
    expect(container.querySelector('canvas')).toBeNull();
    // Two documents: nothing to choose between.
    expect(screen.queryByRole('button', { name: /Choose a document/ })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Switch to two' }));
    expect(switchDocumentTab).toHaveBeenCalledWith('two');
    act(() => publish('two', 'one', 'two'));
    expect(screen.getByRole('region', { name: 'Two Up: preview of one' })).toBeTruthy();
  });

  it('swaps in the tab just left only when the shown tab becomes the canvas', async () => {
    publish('one', 'one', 'two', 'three', 'four');
    act(() => useTwoUpStore.getState().show('three'));
    render(<TwoUpSeat />);
    expect(await screen.findByRole('button', { name: 'three. Choose a document' })).toBeTruthy();
    act(() => publish('two', 'one', 'two', 'three', 'four'));
    expect(screen.getByRole('region', { name: 'Two Up: preview of three' })).toBeTruthy();
    act(() => publish('three', 'one', 'two', 'three', 'four'));
    expect(screen.getByRole('region', { name: 'Two Up: preview of two' })).toBeTruthy();
  });

  it('pans on its own, and moves the canvas instead while synced', async () => {
    const document = createBlankDocument(400, 200, 'one');
    useEditorStore.setState({ document, viewport: { zoom: 1, panX: 50, panY: 200 }, canvasSize: { width: 500, height: 600, dpr: 1 } });
    publish('one', 'one', 'two');
    render(<TwoUpSeat />);
    const stage = await screen.findByRole('group', { name: 'Two Up: preview of two' });
    const key = (name: string) => { const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }); act(() => { stage.dispatchEvent(event); }); return event; };

    expect(key('ArrowRight').defaultPrevented).toBe(true);
    expect(useTwoUpStore.getState().views.two).toBeTruthy();
    expect(useEditorStore.getState().viewport).toEqual({ zoom: 1, panX: 50, panY: 200 });

    fireEvent.click(screen.getByRole('button', { name: 'Sync zoom and pan' }));
    key('ArrowRight');
    expect(useEditorStore.getState().viewport).toEqual({ zoom: 1, panX: 10, panY: 200 });
  });

  it('ends when no other document is left, and stays closed when one is opened later', async () => {
    publish('one', 'one', 'two');
    render(<TwoUpSeat />);
    await screen.findByRole('region');
    act(() => publish('one', 'one'));
    await waitFor(() => expect(useTwoUpStore.getState().open).toBe(false));
    act(() => publish('one', 'one', 'three'));
    expect(screen.queryByRole('region')).toBeNull();
  });
});

describe('refitReturnedTab', () => {
  const document = createBlankDocument(400, 200, 'one');
  const wide = { width: 1000, height: 600, dpr: 1 };
  const narrow = { ...wide, width: 500 };

  it('fits a photo again that was fitted to a canvas of another width', () => {
    useEditorStore.setState({ document, viewport: fitViewport(document, wide), canvasSize: narrow, viewportFollowsCanvas: false });
    refitReturnedTab();
    expect(useEditorStore.getState().viewport).toEqual(fitViewport(document, narrow));
  });

  it('leaves a view a person set', () => {
    const viewport = { ...fitViewport(document, wide), panX: 20 };
    useEditorStore.setState({ document, viewport, canvasSize: narrow, viewportFollowsCanvas: false });
    refitReturnedTab();
    expect(useEditorStore.getState().viewport).toBe(viewport);
  });
});
