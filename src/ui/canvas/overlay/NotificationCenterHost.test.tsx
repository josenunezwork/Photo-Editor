// @vitest-environment jsdom
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { EditorNotification } from '@/lib/platform/notifications';

const load = vi.hoisted(() => ({ fails: true, calls: 0 }));
vi.mock('./NotificationCenter', () => ({
  get NotificationCenter() {
    load.calls += 1;
    if (load.fails) throw new TypeError('Failed to fetch dynamically imported module: /assets/NotificationCenter.js');
    return ({ active }: { active: readonly EditorNotification[] }) => <p>Full center: {active.length.toString()}</p>;
  },
}));
import { NotificationCenterHost } from './NotificationCenterHost';

const notice = (id: number, message: string, extra: Partial<EditorNotification> = {}): EditorNotification => ({
  id, message, tone: 'error', createdAt: id, ending: { kind: 'standing' }, ...extra,
} as EditorNotification);
const host = (active: EditorNotification[], onDismiss = vi.fn()) => <NotificationCenterHost active={active} history={active} onClearHistory={() => {}} onDismiss={onDismiss} />;

beforeEach(() => { load.fails = true; load.calls = 0; vi.spyOn(console, 'error').mockImplementation(() => {}); });

it('says what went wrong, not that the notification center is missing, when its own file cannot load', async () => {
  const onDismiss = vi.fn(), run = vi.fn();
  const failed = 'The saved copy could not be opened. Your edits are still here.';
  render(host([notice(1, failed, { action: { label: 'Try Again', run } })], onDismiss));
  expect((await screen.findByRole('alert')).textContent).toBe(failed);
  expect(screen.queryByText(/load Notifications/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
  expect(run).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(onDismiss).toHaveBeenCalledTimes(2);
});

it('lets a timed notice leave by itself', async () => {
  const onDismiss = vi.fn();
  render(host([notice(1, 'Done', { tone: 'success', ending: { kind: 'timed', delayMs: 1 } })], onDismiss));
  await screen.findByRole('status');
  await vi.waitFor(() => expect(onDismiss).toHaveBeenCalledWith(1), { timeout: 9000 });
}, 12_000);

// Last: the center stays loaded once it has loaded.
it('asks for the full center again on the next notice and when the connection returns', async () => {
  const view = render(host([notice(1, 'First')]));
  await screen.findByText('First');
  const before = load.calls;
  view.rerender(host([notice(1, 'First'), notice(2, 'Second')]));
  await screen.findByText('Second');
  expect(load.calls).toBeGreaterThan(before);
  load.fails = false;
  await act(async () => { window.dispatchEvent(new Event('online')); });
  expect(await screen.findByText('Full center: 2')).toBeTruthy();
});
