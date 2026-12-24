// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { DesktopEngineSetup } from '@/lib/platform/host/desktopBridgeContract';
import type { PlatformHost } from '@/lib/platform/host/platformHost';
import { ACCOUNTS_COPY as COPY } from './accountsCopy';
import { DesktopAccountsDialog } from './DesktopAccountsDialog';
import type { DesktopAccountsActions } from './desktopAccountsActions';
import type { AccountsKeyStore } from './useDesktopAccounts';

type P = 'openai' | 'gemini';
interface Opts { configureFails?: boolean; setupFailsFirst?: number; setFails?: number; forgetFails?: boolean }

// Mirrors the shell: keyUse lives in engine preferences, keys.forget leaves it alone, configure writes it.
function fake(initialSaved: P[], initialUse: { openai: boolean; gemini: boolean }, opts: Opts = {}) {
  const saved = new Set<P>(initialSaved);
  let setCalls = 0;
  const keyUse = { ...initialUse };
  let setupReads = 0;
  const gates: Array<() => void> = [];
  let holdSetup = false;
  const setupNow = (): DesktopEngineSetup => ({
    runtime: 'bundled', sandbox: 'ready', nativeModels: 'not-configured', keyUse: { ...keyUse },
    planner: { chosen: 'claude-cli', choices: ['claude-cli', ...saved] },
  });
  const engine = {
    status: vi.fn(async () => ({ ok: true as const, value: { state: 'stopped' as const } })), onChanged: vi.fn(() => () => undefined),
    configure: vi.fn(), startSandbox: vi.fn(),
    setup: vi.fn(async () => {
      setupReads += 1;
      if (setupReads <= (opts.setupFailsFirst ?? 0)) return { ok: false as const, error: { code: 'unavailable', message: 'x' } };
      const value = setupNow();
      if (holdSetup) await new Promise<void>(resolve => { gates.push(resolve); });
      return { ok: true as const, value };
    }),
  };
  const keys = { describe: vi.fn(async () => ({ ok: true as const, value: { providers: [...saved].map(provider => ({ provider, hint: '0000' })) } })) };
  const host = { keys, engine, accounts: null } as unknown as PlatformHost;
  const store: AccountsKeyStore = {
    list: async () => [...saved], set: async (p) => { if (setCalls < (opts.setFails ?? 0)) { setCalls += 1; throw new Error('x'); } saved.add(p); }, forget: async (p) => { if (opts.forgetFails) return false; saved.delete(p); return true; },
  };
  const actions = {
    testProviderKey: vi.fn(async () => 'ok' as const), signInCli: vi.fn(async () => true),
    configureEngine: vi.fn(async (_e: unknown, request: { keyUse?: { provider: P; allowed: boolean } }) => {
      if (opts.configureFails) return null;
      if (request.keyUse) keyUse[request.keyUse.provider] = request.keyUse.allowed;
      return setupNow();
    }), startEngineSandbox: vi.fn(async () => setupNow()), restartEngine: vi.fn(async () => 'idle' as const),
  } satisfies DesktopAccountsActions;
  return { host, engine, store, actions, keyUse, hold: (on: boolean) => { holdSetup = on; }, release: () => { gates.splice(0).forEach(g => g()); } };
}
const flush = () => act(async () => { for (let i = 0; i < 8; i += 1) await new Promise(resolve => setTimeout(resolve, 0)); });
const row = (selector: string) => document.querySelector(selector) as HTMLElement;
/** Forget lives in the key tile's menu; choosing it only asks. */
const askForget = (R = '[data-key-row="openai"]') => {
  fireEvent.keyDown(within(row(R)).getByRole('button', { name: COPY.more('OpenAI') }), { key: 'Enter' });
  fireEvent.click(screen.getByRole('menuitem', { name: COPY.forget }));
};
afterEach(() => { cleanup(); });

const R = '[data-key-row="openai"]';
const txt = () => row(R).textContent ?? '';
it('G: closing and reopening the dialog keeps the switch-still-on warning before the next Save', async () => {
  const f = fake(['openai'], { openai: true, gemini: false }, { configureFails: true });
  const ui = (open: boolean) => <DesktopAccountsDialog open={open} onOpenChange={vi.fn()} host={f.host} actions={f.actions} keyStore={f.store} />;
  const r = render(ui(true));
  await flush();
  askForget(); fireEvent.click(within(row(R)).getByRole('button', { name: COPY.forget }));
  await flush();
  expect(txt()).toContain(COPY.forgetSwitchKept);
  r.rerender(ui(false)); await flush();
  r.rerender(ui(true)); await flush();
  expect(f.keyUse.openai).toBe(true);
  expect(txt()).toContain(COPY.forgetSwitchKept);
});
it('H: when the key could not be forgotten the row does not say it was forgotten', async () => {
  const f = fake(['openai'], { openai: true, gemini: false }, { configureFails: true, forgetFails: true });
  render(<DesktopAccountsDialog open onOpenChange={vi.fn()} host={f.host} actions={f.actions} keyStore={f.store} />);
  await flush();
  askForget(); fireEvent.click(within(row(R)).getByRole('button', { name: COPY.forget }));
  await flush();
  expect(row(R).getAttribute('data-key-saved')).toBe('true');
  expect(txt()).toContain(COPY.forgetFailed);
  expect(txt()).not.toContain('This key was forgotten');
});
