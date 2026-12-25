// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { toggleTwoUp, TWO_UP_WIDTH_VARIABLE, useTwoUpStore } from '@/state/twoUpStore';

const pane = { arrive: () => {}, error: null as Error | null };
const RealPane = () => <section aria-label="The real pane"><button data-two-up-close="true" type="button">Close it</button></section>;

const tabs = [{ id: 'a', kind: 'document' }, { id: 'b', kind: 'document' }];
const seatWidth = () => document.documentElement.style.getPropertyValue(TWO_UP_WIDTH_VARIABLE);

beforeEach(() => {
  vi.resetModules();
  pane.error = null;
  const loaded = new Promise<void>((resolve) => { pane.arrive = resolve; });
  vi.doMock('./TwoUpPane', async () => {
    await loaded;
    return { get TwoUpPane() { if (pane.error) throw pane.error; return RealPane; } };
  });
  useDocumentTabsStore.setState({ activeTabId: 'a', busy: false, tabs: tabs as never });
});
afterEach(() => {
  cleanup();
  useTwoUpStore.setState({ open: false, opening: false, used: false });
  useDocumentTabsStore.setState({ activeTabId: null, tabs: [] });
});

it('says it is opening, stays wanted through a second press, and then toggles as usual', async () => {
  const { TwoUpSeat } = await seat();
  render(<TwoUpSeat />);
  act(toggleTwoUp);
  expect(screen.getByRole('region', { name: 'Two Up' })).not.toBeNull();
  expect(screen.getByRole('status').textContent).toBe('Opening Two Up…');
  expect(seatWidth()).not.toBe('');

  act(toggleTwoUp);
  expect(useTwoUpStore.getState().open).toBe(true);

  await act(async () => { pane.arrive(); });
  await screen.findByRole('region', { name: 'The real pane' });
  expect(screen.queryByText('Opening Two Up…')).toBeNull();
  expect(useTwoUpStore.getState().opening).toBe(false);

  act(toggleTwoUp);
  expect(useTwoUpStore.getState().open).toBe(false);
});

it('can be closed while it is opening, and gives the width back', async () => {
  const { TwoUpSeat } = await seat();
  render(<TwoUpSeat />);
  act(toggleTwoUp);
  fireEvent.click(screen.getByRole('button', { name: 'Close Two Up' }));
  expect(useTwoUpStore.getState()).toMatchObject({ open: false, opening: false });
  expect(seatWidth()).toBe('');
});

it('hands keyboard focus on to the pane that arrives, and leaves focus elsewhere alone', async () => {
  const { TwoUpSeat } = await seat();
  render(<><button type="button">Elsewhere</button><TwoUpSeat /></>);
  act(toggleTwoUp);
  screen.getByRole('button', { name: 'Close Two Up' }).focus();
  await act(async () => { pane.arrive(); });
  await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close it' })));

  act(toggleTwoUp);
  screen.getByRole('button', { name: 'Elsewhere' }).focus();
  act(toggleTwoUp);
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Elsewhere' }));
});

it('keeps a failed load inside the stage, below dialogs, and moves focus to it', async () => {
  const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
  const { TwoUpSeat } = await seat();
  render(<div data-testid="stage"><TwoUpSeat /></div>);
  act(toggleTwoUp);
  screen.getByRole('button', { name: 'Close Two Up' }).focus();
  pane.error = new TypeError('Failed to fetch dynamically imported module: /two-up.js');
  await act(async () => { pane.arrive(); });
  const notice = await screen.findByRole('region', { name: 'Two Up' });
  expect(screen.getByTestId('stage').contains(notice)).toBe(true);
  expect(notice.className).toContain('z-cover');
  await vi.waitFor(() => expect(notice.contains(document.activeElement)).toBe(true));
  act(toggleTwoUp);
  expect(useTwoUpStore.getState().open).toBe(false);
  quiet.mockRestore();
});

it('asks soon again while the canvas is busy, and ever less often for a photo the graphics card cannot draw', async () => {
  vi.useFakeTimers();
  try {
    const drawPhotoPart = vi.fn(async (): Promise<null> => null);
    vi.doMock('@/ui/canvas/CanvasActionsContext', () => ({ useCanvasActionsView: () => ({ drawPhotoPart }) }));
    vi.doMock('@/state/documentTabsStore', () => documentTabsStore);
    useDocumentTabsStore.setState({ tabs: [{ id: 'b', kind: 'document', session: { document: { width: 4000, height: 3000 } } }] as never });
    const { TwoUpSharpPhoto } = await import('./TwoUpSharpPhoto');
    const box = { width: 600, height: 400 }, viewport = { panX: 0, panY: 0, zoom: 1 }, onDrawn = () => {};
    const askedIn = async (ms: number) => {
      drawPhotoPart.mockClear();
      const { unmount } = render(<TwoUpSharpPhoto box={box} onDrawn={onDrawn} tabId="b" viewport={viewport} />);
      await act(() => vi.advanceTimersByTimeAsync(ms));
      unmount();
      return drawPhotoPart.mock.calls.length;
    };
    expect(await askedIn(20_000)).toBeGreaterThan(30);
    drawPhotoPart.mockImplementation(() => Promise.reject(new Error('The graphics card has no room.')));
    expect(await askedIn(20_000)).toBeLessThan(8);
  } finally {
    vi.useRealTimers();
  }
});

/** The seat keeps its lazy pane at module level, so each test takes a fresh one that shares the stores above. */
async function seat() {
  vi.doMock('@/state/twoUpStore', () => twoUpStore);
  vi.doMock('@/state/documentTabsStore', () => documentTabsStore);
  return import('./TwoUpSeat');
}
const twoUpStore = await import('@/state/twoUpStore');
const documentTabsStore = await import('@/state/documentTabsStore');
