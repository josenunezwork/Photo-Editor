// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { DesktopEngineSetup } from '@/lib/platform/host/desktopBridgeContract';
import type { PlatformHost } from '@/lib/platform/host/platformHost';
import { ACCOUNTS_COPY as COPY } from './accountsCopy';
import { DesktopAccountsDialog } from './DesktopAccountsDialog';
import type { DesktopAccountsActions } from './desktopAccountsActions';
import type { AccountsKeyStore } from './useDesktopAccounts';

const NEW_KEY = 'synthetic-invalid-second-key-0000';
type P = 'openai' | 'gemini';
interface Opts { configureFails?: boolean; setupFailsFirst?: number; setFails?: number; forgetFails?: boolean; listFails?: boolean }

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
    list: async () => { if (opts.listFails) throw new Error('x'); return [...saved]; }, set: async (p) => { if (setCalls < (opts.setFails ?? 0)) { setCalls += 1; throw new Error('x'); } saved.add(p); }, forget: async (p) => { if (opts.forgetFails) return false; saved.delete(p); return true; },
  };
  const actions = {
    testProviderKey: vi.fn(async () => 'ok' as const), signInCli: vi.fn(async () => true),
    configureEngine: vi.fn(async (_e: unknown, request: { keyUse?: { provider: P; allowed: boolean } }) => {
      if (opts.configureFails) return null;
      if (request.keyUse) keyUse[request.keyUse.provider] = request.keyUse.allowed;
      return setupNow();
    }), startEngineSandbox: vi.fn(async () => setupNow()),
  } satisfies DesktopAccountsActions;
  return { opts, host, engine, store, actions, keyUse, hold: (on: boolean) => { holdSetup = on; }, release: () => { gates.splice(0).forEach(g => g()); } };
}
const flush = () => act(async () => { for (let i = 0; i < 8; i += 1) await new Promise(resolve => setTimeout(resolve, 0)); });
const row = (selector: string) => document.querySelector(selector) as HTMLElement;
afterEach(() => { cleanup(); });


const R = '[data-key-row="openai"]';
const txt = () => row(R).textContent ?? '';
const ui = (f: ReturnType<typeof fake>, open: boolean) => <DesktopAccountsDialog open={open} onOpenChange={vi.fn()} host={f.host} actions={f.actions} keyStore={f.store} />;
it('round 3 M: a key list that cannot be read does not claim a saved key was forgotten', async () => {
  const f = fake(['openai'], { openai: true, gemini: false }, { listFails: true });
  render(ui(f, true)); await flush();
  expect(txt()).not.toContain('This key was forgotten');
});
it('round 3 M2: list read fails only after a failed Forget (key still saved)', async () => {
  const f = fake(['openai'], { openai: true, gemini: false }, { configureFails: true, forgetFails: true });
  render(ui(f, true)); await flush();
  f.opts.listFails = true;
  (fireEvent.click(within(row(R)).getByRole('button', { name: COPY.forget })), fireEvent.click(within(row(R)).getByRole('button', { name: COPY.forget })));
  await flush();
  expect(txt()).toContain(COPY.forgetFailed);
  expect(txt()).not.toContain('This key was forgotten');
});
it('round 3 J: sticky warning, new key saved, then a Forget that fails twice', async () => {
  const f = fake(['openai'], { openai: true, gemini: false }, { configureFails: true });
  render(ui(f, true)); await flush();
  (fireEvent.click(within(row(R)).getByRole('button', { name: COPY.forget })), fireEvent.click(within(row(R)).getByRole('button', { name: COPY.forget }))); await flush();
  fireEvent.change(within(row(R)).getByLabelText('OpenAI API key'), { target: { value: NEW_KEY } });
  fireEvent.click(within(row(R)).getByRole('button', { name: COPY.save })); await flush();
  f.opts.forgetFails = true;
  (fireEvent.click(within(row(R)).getByRole('button', { name: COPY.forget })), fireEvent.click(within(row(R)).getByRole('button', { name: COPY.forget }))); await flush();
  expect(row(R).getAttribute('data-key-saved')).toBe('true');
  expect(txt()).toContain(COPY.forgetFailed);
  expect(txt()).not.toContain('This key was forgotten');
});
it('round 3 K: reopen with setup unreadable keeps the warning', async () => {
  const f = fake(['openai'], { openai: true, gemini: false }, { configureFails: true });
  const r = render(ui(f, true)); await flush();
  (fireEvent.click(within(row(R)).getByRole('button', { name: COPY.forget })), fireEvent.click(within(row(R)).getByRole('button', { name: COPY.forget }))); await flush();
  expect(txt()).toContain(COPY.forgetSwitchKept);
  r.rerender(ui(f, false)); await flush();
  f.opts.setupFailsFirst = 9999;
  r.rerender(ui(f, true)); await flush();
  expect(f.keyUse.openai).toBe(true);
  expect(txt()).toContain(COPY.forgetSwitchKept);
});
const forgetThenSave = async (f: ReturnType<typeof fake>) => {
  (fireEvent.click(within(row(R)).getByRole('button', { name: COPY.forget })), fireEvent.click(within(row(R)).getByRole('button', { name: COPY.forget }))); await flush();
  fireEvent.change(within(row(R)).getByLabelText('OpenAI API key'), { target: { value: NEW_KEY } });
  fireEvent.click(within(row(R)).getByRole('button', { name: COPY.save })); await flush();
  return f;
};
it('round 3 N: sticky warning, new key saved, list read after the save fails', async () => {
  const f = fake(['openai'], { openai: true, gemini: false }, { configureFails: true });
  render(ui(f, true)); await flush();
  (fireEvent.click(within(row(R)).getByRole('button', { name: COPY.forget })), fireEvent.click(within(row(R)).getByRole('button', { name: COPY.forget }))); await flush();
  f.opts.listFails = true;
  fireEvent.change(within(row(R)).getByLabelText('OpenAI API key'), { target: { value: NEW_KEY } });
  fireEvent.click(within(row(R)).getByRole('button', { name: COPY.save })); await flush();
  expect(txt()).not.toContain('This key was forgotten');
});
it('round 3 N2: sticky warning, new key saved, Forget where everything fails', async () => {
  const f = fake(['openai'], { openai: true, gemini: false }, { configureFails: true });
  render(ui(f, true)); await flush();
  await forgetThenSave(f);
  f.opts.forgetFails = true; f.opts.listFails = true;
  (fireEvent.click(within(row(R)).getByRole('button', { name: COPY.forget })), fireEvent.click(within(row(R)).getByRole('button', { name: COPY.forget }))); await flush();
  expect(txt()).toContain(COPY.forgetFailed);
  expect(txt()).not.toContain('This key was forgotten');
});
it('round 3 P: setup never readable, new key saved, then a failing Forget', async () => {
  const f = fake(['openai'], { openai: true, gemini: false }, { configureFails: true, setupFailsFirst: 9999 });
  render(ui(f, true)); await flush();
  await forgetThenSave(f);
  expect(row(R).getAttribute('data-key-saved')).toBe('true');
  f.opts.forgetFails = true;
  (fireEvent.click(within(row(R)).getByRole('button', { name: COPY.forget })), fireEvent.click(within(row(R)).getByRole('button', { name: COPY.forget }))); await flush();
  expect(txt()).toContain(COPY.forgetFailed);
  expect(txt()).not.toContain('This key was forgotten');
});
