// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DesktopAccountList, DesktopEngineSetup } from '@/lib/platform/host/desktopBridgeContract';
import type { PlatformHost } from '@/lib/platform/host/platformHost';
import { ACCOUNTS_COPY as COPY, KEY_TEST_COPY, type KeyTestResult } from './accountsCopy';
import { DesktopAccountsDialog } from './DesktopAccountsDialog';
import type { DesktopAccountsActions } from './desktopAccountsActions';
import type { AccountsKeyStore } from './useDesktopAccounts';

const current = vi.hoisted(() => ({ host: null as unknown }));
vi.mock('@/lib/platform/host/platformHost', () => ({ getPlatformHost: () => current.host }));


const LIST: DesktopAccountList = { clis: [
  { id: 'claude', installed: true, version: '2.1.340', signedIn: 'yes' },
  { id: 'codex', installed: true, version: '0.9.1', signedIn: 'no' },
  { id: 'gemini', installed: true, signedIn: 'unknown' },
  { id: 'agy', installed: false, signedIn: 'unknown' },
] };

const SETUP: DesktopEngineSetup = {
  runtime: 'bundled', sandbox: 'stopped', nativeModels: 'not-configured',
  planner: { chosen: null, choices: ['claude-cli', 'codex-cli', 'openai'] }, keyUse: { openai: false, gemini: false },
};

function fakeHost(options: { accounts?: boolean; setup?: boolean; saved?: Array<'openai' | 'gemini'> } = {}) {
  let emit = null as ((list: DesktopAccountList) => void) | null;
  const saved = new Set<'openai' | 'gemini'>(options.saved ?? ['openai']);
  const keys = {
    describe: vi.fn(async () => ({ ok: true as const, value: { providers: [...saved].map(provider => ({ provider, hint: '0000' })) } })),
    test: vi.fn(), list: vi.fn(), get: vi.fn(), set: vi.fn(), forget: vi.fn(),
  };
  const accounts = {
    list: vi.fn(async () => ({ ok: true as const, value: LIST })),
    refresh: vi.fn(async () => ({ ok: true as const, value: LIST })),
    signIn: vi.fn(),
    onChanged: vi.fn((listener: (list: DesktopAccountList) => void) => { emit = listener; return () => { emit = null; }; }),
  };
  const engine = {
    status: vi.fn(async () => ({ ok: true as const, value: { state: 'running' as const } })),
    onChanged: vi.fn(() => () => undefined),
    start: vi.fn(), stop: vi.fn(), pairing: vi.fn(), configure: vi.fn(), startSandbox: vi.fn(),
    setup: vi.fn(async () => (options.setup === false ? { ok: false as const, code: 'unavailable' as const } : { ok: true as const, value: SETUP })),
  };
  const host = {
    window: { focus: () => undefined }, keys, engine, accounts: options.accounts === false ? null : accounts,
  } as unknown as PlatformHost;
  const store: AccountsKeyStore & { list: ReturnType<typeof vi.fn>; set: ReturnType<typeof vi.fn>; forget: ReturnType<typeof vi.fn> } = {
    list: vi.fn(async () => [...saved]),
    set: vi.fn(async (provider: 'openai' | 'gemini') => { saved.add(provider); }),
    forget: vi.fn(async (provider: 'openai' | 'gemini') => { saved.delete(provider); return true; }),
  };
  const actions = {
    testProviderKey: vi.fn(async (): Promise<KeyTestResult | 'refused'> => 'ok'),
    signInCli: vi.fn(async () => true),
    configureEngine: vi.fn(async () => ({ ...SETUP, keyUse: { openai: true, gemini: false } })),
    startEngineSandbox: vi.fn(async () => ({ ...SETUP, sandbox: 'ready' as const })),
  } satisfies DesktopAccountsActions;
  return { host, keys, accounts, engine, store, actions, emit: (list: DesktopAccountList) => act(async () => { emit?.(list); }) };
}

const flush = () => act(async () => { for (let i = 0; i < 5; i += 1) await new Promise(resolve => setTimeout(resolve, 0)); });

async function mount(f: ReturnType<typeof fakeHost>) {
  current.host = f.host;
  const view = render(<DesktopAccountsDialog open onOpenChange={vi.fn()} host={f.host} actions={f.actions} keyStore={f.store} />);
  await flush();
  return view;
}


const row = (selector: string) => document.querySelector(selector) as HTMLElement;

afterEach(() => { cleanup(); current.host = null; vi.clearAllMocks(); });

const icon = (scope: Element, name: string) => scope.querySelector(`svg[data-accounts-icon="${name}"]`);

describe('DesktopAccountsDialog status glyphs', () => {
  it('marks each key, tool and engine state with a hidden glyph and keeps the words', async () => {
    const f = fakeHost();
    await mount(f);
    const openai = row('[data-key-row="openai"]');
    expect(icon(openai, 'key')?.getAttribute('aria-hidden')).toBe('true');
    expect(within(openai).getByTitle('Saved · ends in 0000')).toBeTruthy();
    expect(icon(row('[data-cli-row="claude"]'), 'signed-in')).toBeTruthy();
    expect(icon(row('[data-cli-row="codex"]'), 'sign-in')).toBeTruthy();
    expect(icon(row('[data-cli-row="gemini"]'), 'cant-tell')).toBeTruthy();
    expect(icon(row('[data-cli-row="agy"]'), 'missing')).toBeTruthy();
    expect(within(row('[data-cli-row="agy"]')).getByText(COPY.notInstalled)).toBeTruthy();
    // Each section heading carries its glyph; the default native-models state (not set up) shows no row at all.
    expect(document.querySelector('[data-engine-native]')).toBeNull();
    expect(icon(row('#accounts-keys'), 'lock')).toBeTruthy();
    expect(icon(row('#accounts-clis'), 'terminal')).toBeTruthy();
    expect(icon(row('#accounts-engine'), 'chip')).toBeTruthy();
    for (const svg of document.querySelectorAll('svg[data-accounts-icon]')) expect(svg.getAttribute('aria-hidden')).toBe('true');
  });

  it('shows beside a glyph only what the glyph does not say, keeping the rest for tooltips and screen readers', async () => {
    await mount(fakeHost());
    const status = (selector: string) => row(selector).querySelector('span[title]') as HTMLElement;
    const visible = (el: HTMLElement) => Array.from(el.childNodes).filter(node => !(node instanceof HTMLElement && node.classList.contains('sr-only'))).map(node => node.textContent).join('');
    const cases = [
      ['[data-key-row="openai"]', 'Saved · ends in 0000', 'Ends in 0000'],
      ['[data-cli-row="claude"]', 'Installed · Signed in', COPY.signedIn],
      ['[data-cli-row="codex"]', 'Installed · Not signed in', COPY.notSignedIn],
      ['[data-cli-row="gemini"]', 'Installed · Sign-in not confirmed', 'Installed · Sign-in not confirmed'],
      ['[data-cli-row="agy"]', COPY.notInstalled, COPY.notInstalled],
    ] as const;
    for (const [selector, full, shown] of cases) {
      const el = status(selector);
      expect(el.getAttribute('title')).toBe(full);
      expect(visible(el)).toBe(shown);
      // Read aloud, the hidden lead-in plus the visible words still say the whole status.
      expect(el.textContent?.toLowerCase()).toBe(full.toLowerCase());
    }
  });

  it.each([['ok', 'test-ok'], ['rejected', 'test-refused'], ['rate-limited', 'test-wait'], ['unreachable', 'test-offline'], ['failed', 'test-refused']] as const)(
    'shows a glyph for a %s key test with its sentence', async (result, name) => {
      const f = fakeHost();
      f.actions.testProviderKey.mockResolvedValue(result);
      await mount(f);
      const openai = row('[data-key-row="openai"]');
      fireEvent.click(within(openai).getByRole('button', { name: COPY.test }));
      await flush();
      const status = openai.querySelector(`[data-key-test="${result}"]`) as HTMLElement;
      expect(status.textContent).toBe(KEY_TEST_COPY[result as KeyTestResult]);
      expect(icon(status, name)).toBeTruthy();
    });
});
