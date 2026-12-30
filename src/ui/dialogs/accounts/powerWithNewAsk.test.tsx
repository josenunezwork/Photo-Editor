// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { DesktopEngineSetup } from '@/lib/platform/host/desktopBridgeContract';
import type { PlatformHost } from '@/lib/platform/host/platformHost';
import { useProgramBoxWindow } from '@/lib/shell/programBoxWindowState';
import { ACCOUNTS_COPY } from './accountsCopy';
import { ASK_WAY_CHOICE_COPY as COPY } from './askWayChoiceCopy';
import { DesktopAccountsDialog } from './DesktopAccountsDialog';

const ok = <T,>(value: T) => vi.fn(async () => ({ ok: true as const, value }));
const SETUP: DesktopEngineSetup = {
  runtime: 'bundled', sandbox: 'ready', nativeModels: 'not-configured', planner: { chosen: 'claude-cli', saved: 'claude-cli', choices: ['claude-cli', 'codex-cli', 'gemini'] },
  pictures: { chosen: 'gemini', saved: 'gemini', choices: ['gemini', 'openai', 'none'] }, keyUse: { openai: false, gemini: true }, picturesInUse: null,
};
async function mount(isOn: boolean, claude: 'yes' | 'no' = 'yes', saved: readonly ('gemini' | 'openai')[] = ['gemini'], hasKey = true) {
  useProgramBoxWindow.setState({ on: isOn });
  const host = {
    window: { focus: () => undefined },
    keys: { describe: ok({ providers: saved.map(provider => ({ provider, hint: '7Qx2' })) }) },
    accounts: { list: ok({ clis: [{ id: 'claude', installed: true, signedIn: claude }, { id: 'codex', installed: false, signedIn: 'unknown' }] }), refresh: vi.fn(), signIn: vi.fn(), onChanged: () => () => undefined },
    engine: { status: ok({ state: 'stopped' }), onChanged: () => () => undefined, setup: ok(SETUP) },
    askWay: { state: ok({ chosen: null, hasKey, hint: hasKey ? 'abcd' : null }) },
  } as unknown as PlatformHost;
  render(<DesktopAccountsDialog open onOpenChange={vi.fn()} host={host} keyStore={{ list: async () => [...saved], set: vi.fn(), forget: vi.fn() }} />);
  await act(async () => { for (let i = 0; i < 5; i += 1) await new Promise(resolve => setTimeout(resolve, 0)); });
}
const all = (selector: string) => [...document.querySelectorAll(selector)];
afterEach(() => { cleanup(); useProgramBoxWindow.setState({ on: false }); });

it('with the new Ask on asks how it runs and what makes pictures, and closes away what only the image engine uses', async () => {
  await mount(true);
  const engine = document.querySelector<HTMLDetailsElement>('[data-power-engine]')!;
  expect(engine.open).toBe(false);
  expect(screen.getByRole('radiogroup', { name: COPY.heading })).toBeTruthy();
  expect(all('[data-power-card]').map(card => [card.getAttribute('data-power-card'), engine.contains(card)])).toEqual([['pictures', false], ['thinking', true]]);
  // No account stands there twice: the key for pictures is beside its card, and tools are signed in to where they are chosen.
  expect(all('[data-cli-row]')).toEqual([]);
  expect(all('[data-key-row]').map(row => [row.getAttribute('data-key-row'), engine.contains(row)])).toEqual([['gemini', false]]);
  expect(engine.querySelector('[data-accounts-icon="engine-needs"]')).toBeNull();
});

it('keeps every other saved key within reach, to test or forget', async () => {
  await mount(true, 'yes', ['gemini', 'openai']);
  expect(all('[data-power-engine] [data-key-row]').map(row => row.getAttribute('data-key-row'))).toEqual(['openai']);
});

it('says once that Claude is signed out, where Ask asks for it', async () => {
  await mount(true, 'no');
  expect(screen.getAllByRole('button', { name: ACCOUNTS_COPY.signIn })).toHaveLength(1);
  expect(all('[data-planner-notice]')).toEqual([]);
});

it('says where to get a tool that is not here in the list that offers it', async () => {
  await mount(true);
  fireEvent.click(document.querySelector('[data-power-card="thinking"]')!);
  expect(within(document.querySelector<HTMLElement>('[data-power-choice="codex-cli"]')!).getByText(/^Get it from/u)).toBeTruthy();
});

it('with the new Ask off is the screen it was', async () => {
  await mount(false, 'yes', ['gemini'], false);
  expect(screen.queryByRole('radiogroup', { name: COPY.heading })).toBeNull();
  expect(all('[data-saved-claude-key]')).toEqual([]);
  expect(all('[data-cli-row]').map(row => row.getAttribute('data-cli-row'))).toEqual(['claude', 'codex']);
  expect(all('[data-power-engine]')).toEqual([]);
});

it('shows a saved Claude key once, whether the new Ask is on or off', async () => {
  await mount(false);
  expect(screen.getByRole('button', { name: COPY.forgetNamed })).toBeTruthy();
  expect(all('[data-ask-way]')).toEqual([]);
  cleanup();
  await mount(true);
  expect(all('[data-saved-claude-key]')).toEqual([]);
  expect(all('[data-ask-way]')).toHaveLength(1);
});

it('names the key for pictures in its menu', async () => {
  await mount(true);
  fireEvent.keyDown(screen.getByRole('button', { name: ACCOUNTS_COPY.more('Google Gemini') }), { key: 'Enter' });
  expect(within(screen.getByRole('menu')).getByText('Ends in 7Qx2')).toBeTruthy();
});
