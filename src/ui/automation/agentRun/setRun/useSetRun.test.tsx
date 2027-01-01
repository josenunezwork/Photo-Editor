// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { useProgramBoxWindow } from '@/lib/shell/programBoxWindowState';

const heard = vi.hoisted(() => ({ isDoneHere: [] as unknown[] }));
vi.mock('./setRunHears', async () => ({
  hearsSetRun: (...given: unknown[]) => { heard.isDoneHere.push(given[5]); return given[5] !== true; }, watchWhatIsHere: () => () => undefined,
  useSetRunDesk: (await import('zustand')).create(() => ({ job: { projectId: 'p', useView: { getState: () => ({ show: 'card' }) } } })), NewAskCard: () => 'new', SetRunCard: () => 'set',
}));

import { useSetRun } from './useSetRun';

it('takes no sentence that the person has given to the earlier Ask', async () => {
  useProgramBoxWindow.setState({ on: true, isNew: false, wantsEarlier: false });
  const { result, unmount } = renderHook(() => useSetRun(() => ({ project: null, photos: [] }))), hears = () => result.current.hears('One look for all', false, () => () => undefined, false);
  await waitFor(() => { expect(hears()).toBe(true); });
  act(() => { useProgramBoxWindow.setState({ wantsEarlier: true }); });
  expect(hears()).toBe(false);
  unmount();
  useProgramBoxWindow.setState({ on: false, wantsEarlier: false });
});

it('shows the first card in the place of the set that waits, until it was read', async () => {
  useProgramBoxWindow.setState({ on: true, isNew: true });
  const { result, unmount } = renderHook(() => useSetRun(() => ({ project: { id: 'p', name: 'Shop', documents: [] }, photos: [] }))), shown = () => (result.current.turn?.reply as { type: () => string } | undefined)?.type();
  await waitFor(() => { expect(shown()).toBe('new'); });
  act(() => { useProgramBoxWindow.setState({ isNew: false }); });
  expect(shown()).toBe('set');
  unmount();
  useProgramBoxWindow.setState({ on: false });
});
