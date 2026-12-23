// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { toggleTwoUp, TWO_UP_WIDTH_VARIABLE, useTwoUpStore } from '@/state/twoUpStore';

const pane = vi.hoisted(() => ({ load: null as null | { promise: Promise<void>; arrive: () => void; fail: (error: Error) => void } }));
vi.mock('./TwoUpPane', async () => {
  await pane.load!.promise;
  return { TwoUpPane: () => <section aria-label="The real pane" /> };
});

const tabs = [{ id: 'a', kind: 'document' }, { id: 'b', kind: 'document' }];
const seatWidth = () => document.documentElement.style.getPropertyValue(TWO_UP_WIDTH_VARIABLE);

beforeEach(() => {
  vi.resetModules();
  let arrive = () => {};
  let fail: (error: Error) => void = () => {};
  const promise = new Promise<void>((resolve, reject) => { arrive = resolve; fail = reject; });
  promise.catch(() => {});
  pane.load = { promise, arrive, fail };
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

  await act(async () => { pane.load!.arrive(); await pane.load!.promise; });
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

/** The seat keeps its lazy pane at module level, so each test takes a fresh one that shares the stores above. */
async function seat() {
  vi.doMock('@/state/twoUpStore', () => twoUpStore);
  vi.doMock('@/state/documentTabsStore', () => documentTabsStore);
  return import('./TwoUpSeat');
}
const twoUpStore = await import('@/state/twoUpStore');
const documentTabsStore = await import('@/state/documentTabsStore');
