// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { MENU_PREVIEW_COPY } from '@/lib/shell/menuEffectPreviewCopy';
import { Dropdown } from './Dropdown';

afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

async function setup(options: { coarse?: boolean; disabled?: boolean; accepted?: boolean } = {}) {
  vi.stubGlobal('matchMedia', () => ({ matches: options.coarse ?? false }));
  const show = vi.fn(() => options.accepted ?? true);
  const prepare = vi.fn(() => true);
  const hide = vi.fn();
  const select = vi.fn();
  const result = render(<Dropdown trigger={<button>Image</button>} items={[
    { label: 'Auto Contrast', disabled: options.disabled, preview: { prepare, show, hide }, onSelect: select },
    { label: 'Unpreviewable' },
  ]} />);
  await userEvent.click(screen.getByRole('button', { name: 'Image' }));
  const item = screen.getByRole('menuitem', { name: /^Auto Contrast/ });
  vi.useFakeTimers();
  return { ...result, item, prepare, show, hide, select };
}

it('waits 120 ms, explains an accepted preview, ends on leave, and only selects on click', async () => {
  const { item, show, hide, select } = await setup();
  fireEvent.focus(item);
  act(() => { vi.advanceTimersByTime(119); });
  expect(show).not.toHaveBeenCalled();
  act(() => { vi.advanceTimersByTime(2); });
  expect(show).toHaveBeenCalledOnce();
  expect(screen.getByText(MENU_PREVIEW_COPY.hint)).toBeTruthy();
  expect(select).not.toHaveBeenCalled();
  fireEvent.pointerLeave(item);
  expect(hide).toHaveBeenCalled();
  expect(screen.queryByText(MENU_PREVIEW_COPY.hint)).toBeNull();
  fireEvent.click(item);
  expect(select).toHaveBeenCalledOnce();
});

it('cancels delayed work on blur, Escape and unmount', async () => {
  const { item, show, unmount } = await setup();
  fireEvent.focus(item);
  fireEvent.blur(item);
  act(() => { vi.runAllTimers(); });
  expect(show).not.toHaveBeenCalled();
  fireEvent.focus(item);
  fireEvent.keyDown(item, { key: 'Escape' });
  act(() => { vi.runAllTimers(); });
  expect(show).not.toHaveBeenCalled();
  unmount();
  act(() => { vi.runAllTimers(); });
  expect(show).not.toHaveBeenCalled();
});

it.each([{ coarse: true }, { disabled: true }])('does not audition with %j', async (options) => {
  const { item, show } = await setup(options);
  fireEvent.focus(item);
  fireEvent.pointerEnter(item, { pointerType: 'touch' });
  act(() => { vi.runAllTimers(); });
  expect(show).not.toHaveBeenCalled();
});

it('does not explain a rejected preview', async () => {
  const { item, show } = await setup({ accepted: false });
  fireEvent.focus(item);
  act(() => { vi.advanceTimersByTime(121); });
  expect(show).toHaveBeenCalledOnce();
  expect(screen.queryByText(MENU_PREVIEW_COPY.hint)).toBeNull();
});

it('cancels idle computation after focus moves to another item', async () => {
  let compute = () => {};
  vi.stubGlobal('requestIdleCallback', (callback: () => void) => { compute = callback; return 1; });
  vi.stubGlobal('cancelIdleCallback', vi.fn());
  const { item, show } = await setup();
  fireEvent.focus(item);
  act(() => { vi.advanceTimersByTime(120); });
  fireEvent.blur(item);
  fireEvent.focus(screen.getByRole('menuitem', { name: 'Unpreviewable' }));
  act(() => { compute(); });
  expect(show).not.toHaveBeenCalled();
});

it('ends the audition on window blur and document visibility changes', async () => {
  const { item, hide } = await setup();
  fireEvent.focus(item);
  act(() => { vi.advanceTimersByTime(121); });
  expect(screen.getByText(MENU_PREVIEW_COPY.hint)).toBeTruthy();
  fireEvent(window, new Event('blur'));
  expect(screen.queryByText(MENU_PREVIEW_COPY.hint)).toBeNull();
  fireEvent.focus(item);
  act(() => { vi.advanceTimersByTime(121); });
  fireEvent(document, new Event('visibilitychange'));
  expect(screen.queryByText(MENU_PREVIEW_COPY.hint)).toBeNull();
  expect(hide).toHaveBeenCalled();
});


it('prepares only after opening, in idle time, without auditioning or selecting', async () => {
  const callbacks: Array<() => void> = [];
  vi.stubGlobal('requestIdleCallback', (callback: () => void) => { callbacks.push(callback); return callbacks.length; });
  const prepare = vi.fn(() => true);
  const show = vi.fn(() => true);
  const select = vi.fn();
  render(<Dropdown trigger={<button>Image</button>} items={[
    { label: 'Auto Contrast', preview: { prepare, show, hide: vi.fn() }, onSelect: select },
  ]} />);
  expect(callbacks).toHaveLength(0);
  expect(prepare).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'Image' }));
  expect(callbacks).toHaveLength(1);
  expect(prepare).not.toHaveBeenCalled();
  act(() => { callbacks.forEach(callback => callback()); });
  expect(prepare).toHaveBeenCalledOnce();
  expect(show).not.toHaveBeenCalled();
  expect(select).not.toHaveBeenCalled();
});

it('cancels preparation on close even if an already queued callback is delivered', async () => {
  let callback = () => {};
  vi.stubGlobal('requestIdleCallback', (next: () => void) => { callback = next; return 7; });
  const cancel = vi.fn();
  vi.stubGlobal('cancelIdleCallback', cancel);
  const { item, prepare } = await setup();
  fireEvent.keyDown(item, { key: 'Escape' });
  act(() => { callback(); });
  expect(cancel).toHaveBeenCalledWith(7);
  expect(prepare).not.toHaveBeenCalled();
});

it.each([{ coarse: true }, { disabled: true }])('does not queue preparation with %j', async options => {
  const idle = vi.fn();
  vi.stubGlobal('requestIdleCallback', idle);
  const { prepare } = await setup(options);
  expect(idle).not.toHaveBeenCalled();
  expect(prepare).not.toHaveBeenCalled();
});

it('queues submenu preparation only when that submenu opens', async () => {
  const callbacks: Array<() => void> = [];
  vi.stubGlobal('requestIdleCallback', (callback: () => void) => { callbacks.push(callback); return callbacks.length; });
  const prepare = vi.fn(() => true);
  render(<Dropdown trigger={<button>Filter</button>} items={[
    { label: 'Blur', children: [{ label: 'Gaussian Blur', preview: { prepare, show: () => true, hide: vi.fn() } }] },
  ]} />);
  await userEvent.click(screen.getByRole('button', { name: 'Filter' }));
  expect(callbacks).toHaveLength(0);
  fireEvent.keyDown(screen.getByRole('menuitem', { name: 'Blur' }), { key: 'ArrowRight' });
  expect(screen.getByRole('menuitem', { name: 'Gaussian Blur' })).toBeTruthy();
  expect(callbacks).toHaveLength(1);
  act(() => { callbacks.forEach(callback => callback()); });
  expect(prepare).toHaveBeenCalledOnce();
});
