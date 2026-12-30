// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { DesktopAskWayState } from '@/lib/platform/host/desktopBridgeContract';
import type { PlatformHost } from '@/lib/platform/host/platformHost';
import { ACCOUNTS_COPY } from './accountsCopy';
import { ASK_WAY_CHOICE_COPY as COPY } from './askWayChoiceCopy';
import { SavedClaudeKey } from './SavedClaudeKey';

const settle = () => act(async () => { for (let i = 0; i < 5; i += 1) await new Promise(resolve => setTimeout(resolve, 0)); });
const NONE: DesktopAskWayState = { chosen: null, hasKey: false, hint: null }, SAVED: DesktopAskWayState = { chosen: 'key', hasKey: true, hint: 'abcd' };
async function mount(state: DesktopAskWayState, does: 'forgets' | 'fails' = 'forgets', isPerson?: () => boolean) {
  const forgetKey = vi.fn(async () => (does === 'forgets' ? { ok: true as const, value: NONE } : { ok: false as const, error: 'internal' as const }));
  const askWay = { state: vi.fn(async () => ({ ok: true as const, value: state })), forgetKey } as unknown as NonNullable<PlatformHost['askWay']>;
  render(<SavedClaudeKey askWay={askWay} {...(isPerson ? { isPerson } : {})} />);
  await settle();
  return forgetKey;
}
afterEach(cleanup);

it('shows nothing without a saved key', async () => {
  await mount(NONE);
  expect(document.querySelector('[data-saved-claude-key]')).toBeNull();
});

it('forgets the key after a second click, and says so', async () => {
  const forgetKey = await mount(SAVED, 'forgets', () => true);
  expect(screen.getByText(/Ends in abcd/u)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: COPY.forgetNamed }));
  expect(forgetKey).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: ACCOUNTS_COPY.keep }));
  fireEvent.click(screen.getByRole('button', { name: ACCOUNTS_COPY.forget }));
  await settle();
  expect(forgetKey).toHaveBeenCalledTimes(1);
  expect(screen.queryByText(/Ends in abcd/u)).toBeNull();
  expect(document.activeElement).toBe(screen.getByText(COPY.forgotten));
});

it('keeps the key when the person says so, or on Escape', async () => {
  const forgetKey = await mount(SAVED, 'forgets', () => true);
  fireEvent.click(screen.getByRole('button', { name: COPY.forgetNamed }));
  fireEvent.keyDown(screen.getByRole('button', { name: ACCOUNTS_COPY.keep }), { key: 'Escape' });
  expect(screen.queryByText(COPY.forget)).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: COPY.forgetNamed }));
  expect(forgetKey).not.toHaveBeenCalled();
});

it('takes no click that a script made', async () => {
  const forgetKey = await mount(SAVED);
  fireEvent.click(screen.getByRole('button', { name: COPY.forgetNamed }));
  fireEvent.click(screen.getByRole('button', { name: ACCOUNTS_COPY.forget }));
  await settle();
  expect(forgetKey).not.toHaveBeenCalled();
});

it('says when the key could not be forgotten, and still shows it', async () => {
  await mount(SAVED, 'fails', () => true);
  fireEvent.click(screen.getByRole('button', { name: COPY.forgetNamed }));
  fireEvent.click(screen.getByRole('button', { name: ACCOUNTS_COPY.forget }));
  await settle();
  expect(screen.getByText(ACCOUNTS_COPY.forgetFailed)).toBeTruthy();
  expect(screen.getByText(/Ends in abcd/u)).toBeTruthy();
});
