// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { DesktopEngineConfigure, DesktopEnginePlanner, DesktopEngineSetup } from '@/lib/platform/host/desktopBridgeContract';
import type { PlatformHost } from '@/lib/platform/host/platformHost';
import { ACCOUNTS_COPY as COPY } from './accountsCopy';
import { DesktopAccountsDialog } from './DesktopAccountsDialog';
import type { DesktopAccountsActions } from './desktopAccountsActions';
import type { AccountsKeyStore } from './useDesktopAccounts';

const NEW_KEY = 'synthetic-invalid-second-key-0000';
type P = 'openai' | 'gemini';
interface Opts { configureFails?: boolean; setupFailsFirst?: number; setFails?: number }

// Mirrors the shell: keyUse lives in engine preferences, keys.forget leaves it alone, configure writes it.
function fake(initialSaved: P[], initialUse: { openai: boolean; gemini: boolean }, opts: Opts = {}) {
  const saved = new Set<P>(initialSaved);
  let setCalls = 0;
  const keyUse = { ...initialUse };
  let planner: DesktopEnginePlanner = 'claude-cli';
  let setupReads = 0;
  const gates: Array<() => void> = [];
  let holdSetup = false;
  const setupNow = (): DesktopEngineSetup => ({
    runtime: 'bundled', sandbox: 'ready', nativeModels: 'not-configured', keyUse: { ...keyUse },
    planner: { chosen: planner, choices: ['claude-cli', ...saved] },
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
    list: async () => [...saved], set: async (p) => { if (setCalls < (opts.setFails ?? 0)) { setCalls += 1; throw new Error('x'); } saved.add(p); }, forget: async (p) => { saved.delete(p); return true; },
  };
  const actions = {
    testProviderKey: vi.fn(async () => 'ok' as const), signInCli: vi.fn(async () => true),
    configureEngine: vi.fn(async (_e: unknown, request: DesktopEngineConfigure) => {
      if (opts.configureFails) return null;
      if (request.planner) planner = request.planner;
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

async function forgetThenSave(f: ReturnType<typeof fake>) {
  render(<DesktopAccountsDialog open onOpenChange={vi.fn()} host={f.host} actions={f.actions} keyStore={f.store} />);
  await flush();
  askForget(); fireEvent.click(within(row('[data-key-row="openai"]')).getByRole('button', { name: COPY.forget }));
  await flush();
  const noteAfterForget = within(row('[data-key-row="openai"]')).queryByRole('status')?.textContent ?? null;
  fireEvent.change(within(row('[data-key-row="openai"]')).getByLabelText('OpenAI API key'), { target: { value: NEW_KEY } });
  fireEvent.click(within(row('[data-key-row="openai"]')).getByRole('button', { name: COPY.save }));
  await flush();
  return { noteAfterForget, drives: row('[data-key-row="openai"]').querySelector('[data-power-badge]') !== null, shell: f.keyUse.openai };
}

it('A: Forget whose switch-off the shell could not save does not pass in silence', async () => {
  const r = await forgetThenSave(fake(['openai'], { openai: true, gemini: false }, { configureFails: true }));
  // Either the person is told the switch stayed on, or the new key does not start with spending on.
  expect(r).toSatisfy((v: typeof r) => v.noteAfterForget !== null || v.shell === false);
});

it('B: Forget while engine.setup had not answered still leaves the next key off', async () => {
  // The two reads at open fail (engine busy); later reads answer.
  const r = await forgetThenSave(fake(['openai'], { openai: true, gemini: false }, { setupFailsFirst: 2 }));
  expect(r).toSatisfy((v: typeof r) => v.shell === false && !v.drives);
});

it('C: a setup read begun by Save does not overwrite a choice made after it', async () => {
  const f = fake(['gemini'], { openai: false, gemini: false });
  render(<DesktopAccountsDialog open onOpenChange={vi.fn()} host={f.host} actions={f.actions} keyStore={f.store} />);
  await flush();
  f.hold(true);
  fireEvent.change(within(row('[data-key-row="openai"]')).getByLabelText('OpenAI API key'), { target: { value: NEW_KEY } });
  fireEvent.click(within(row('[data-key-row="openai"]')).getByRole('button', { name: COPY.save }));
  await flush(); // Save's setup read is in flight, holding the old setup.
  fireEvent.click(row('[data-power-card="thinking"]'));
  fireEvent.click(within(row('[data-power-choice="gemini"]')).getByRole('button'));
  fireEvent.click(within(row('[data-power-spend]')).getByRole('button', { name: COPY.useKey }));
  await flush(); // The shell now plans with Gemini.
  expect(row('[data-power-card="thinking"]').getAttribute('data-power-source')).toBe('gemini');
  f.release();
  await flush();
  expect(f.keyUse.gemini).toBe(true);
  expect(row('[data-power-card="thinking"]').getAttribute('data-power-source')).toBe('gemini');
});

it('D: a Forget whose switch-off failed keeps a dedicated note through the next Save', async () => {
  const r = await forgetThenSave(fake(['openai'], { openai: true, gemini: false }, { configureFails: true, setupFailsFirst: 99 }));
  expect(r.noteAfterForget).toBe(COPY.forgetSwitchKept);
  expect(within(row('[data-key-row="openai"]')).getByText(COPY.forgetSwitchKept)).toBeTruthy();
});

async function saveAgain(value: string) {
  fireEvent.change(within(row('[data-key-row="openai"]')).getByLabelText('OpenAI API key'), { target: { value } });
  fireEvent.click(within(row('[data-key-row="openai"]')).getByRole('button', { name: COPY.save }));
  await flush();
}
const rowText = () => row('[data-key-row="openai"]').textContent ?? '';

it('E: triple failure (switch-off fails, setup unreadable, first Save throws) shows both notes', async () => {
  await forgetThenSave(fake(['openai'], { openai: true, gemini: false }, { configureFails: true, setupFailsFirst: 99, setFails: 1 }));
  expect(rowText()).toContain(COPY.forgetSwitchKept);
  expect(rowText()).toContain(COPY.saveFailed);
});

it('F: a second failing Save still leaves the switch-still-on note', async () => {
  await forgetThenSave(fake(['openai'], { openai: true, gemini: false }, { configureFails: true, setupFailsFirst: 99, setFails: 2 }));
  await saveAgain(NEW_KEY);
  expect(rowText()).toContain(COPY.forgetSwitchKept);
  expect(rowText()).toContain(COPY.saveFailed);
});
