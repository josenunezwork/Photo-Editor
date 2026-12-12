import { execFileSync } from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';
import type { PlatformHost } from '@/lib/platform/host/platformHost';
import { REFUSED, configureEngine, signInCli, startEngineSandbox, testProviderKey, type PersonClick } from './desktopAccountsActions';

const SETUP = {
  runtime: 'bundled', sandbox: 'ready', nativeModels: 'not-configured',
  planner: { chosen: 'claude-cli', choices: ['claude-cli', 'openai'] }, keyUse: { openai: false, gemini: false },
} as const;

function fakeHost() {
  const keys = { test: vi.fn(async () => ({ ok: true as const, value: { result: 'ok' as const } })) };
  const accounts = { signIn: vi.fn(async () => ({ ok: true as const, value: undefined })) };
  const engine = {
    configure: vi.fn(async () => ({ ok: true as const, value: SETUP })),
    startSandbox: vi.fn(async () => ({ ok: true as const, value: SETUP })),
  };
  return { keys, accounts, engine, host: { keys, accounts, engine } as unknown as PlatformHost };
}

const PERSON: PersonClick = { type: 'click', isTrusted: true };
const SCRIPTED: PersonClick = { type: 'click', isTrusted: false };
const NOT_A_CLICK: PersonClick = { type: 'keydown', isTrusted: true };
const MISSING = undefined as unknown as PersonClick;

describe('desktopAccountsActions', () => {
  it('each action refuses a missing, scripted or non-click event and never reaches the shell', async () => {
    const f = fakeHost();
    for (const event of [MISSING, null as unknown as PersonClick, SCRIPTED, NOT_A_CLICK, { type: 'click' }]) {
      expect(await testProviderKey(event, 'openai', f.host)).toBe(REFUSED);
      expect(await signInCli(event, 'claude', f.host)).toBe(REFUSED);
      expect(await configureEngine(event, { planner: 'openai' }, f.host)).toBe(REFUSED);
      expect(await startEngineSandbox(event, f.host)).toBe(REFUSED);
    }
    expect(f.keys.test).not.toHaveBeenCalled();
    expect(f.accounts.signIn).not.toHaveBeenCalled();
    expect(f.engine.configure).not.toHaveBeenCalled();
    expect(f.engine.startSandbox).not.toHaveBeenCalled();
  });

  it('a person’s click reaches each channel once with its request', async () => {
    const f = fakeHost();
    expect(await testProviderKey(PERSON, 'gemini', f.host)).toBe('ok');
    expect(f.keys.test).toHaveBeenCalledWith({ provider: 'gemini' });
    expect(await signInCli(PERSON, 'codex', f.host)).toBe(true);
    expect(f.accounts.signIn).toHaveBeenCalledWith({ id: 'codex' });
    expect(await configureEngine({ type: 'change', isTrusted: true }, { keyUse: { provider: 'openai', allowed: true } }, f.host)).toEqual(SETUP);
    expect(f.engine.configure).toHaveBeenCalledWith({ keyUse: { provider: 'openai', allowed: true } });
    expect(await startEngineSandbox(PERSON, f.host)).toEqual(SETUP);
    expect(f.engine.startSandbox).toHaveBeenCalledTimes(1);
  });

  it('a change event is a pick only for configure', async () => {
    const f = fakeHost();
    const change = { type: 'change', isTrusted: true };
    expect(await testProviderKey(change, 'openai', f.host)).toBe(REFUSED);
    expect(await signInCli(change, 'claude', f.host)).toBe(REFUSED);
    expect(await startEngineSandbox(change, f.host)).toBe(REFUSED);
  });

  it('a failing or throwing shell reads as failed, never as success', async () => {
    const f = fakeHost();
    f.keys.test.mockRejectedValueOnce(new Error('bridge gone'));
    expect(await testProviderKey(PERSON, 'openai', f.host)).toBe('failed');
    f.accounts.signIn.mockResolvedValueOnce({ ok: false, code: 'unavailable' } as never);
    expect(await signInCli(PERSON, 'claude', f.host)).toBe(false);
    f.engine.configure.mockResolvedValueOnce({ ok: false, code: 'unavailable' } as never);
    expect(await configureEngine(PERSON, { planner: 'openai' }, f.host)).toBeNull();
    const none = { keys: null, accounts: null, engine: null } as unknown as PlatformHost;
    expect(await testProviderKey(PERSON, 'openai', none)).toBe('failed');
    expect(await startEngineSandbox(PERSON, none)).toBeNull();
  });
});

// Source pin: the renderer reaches these four shell channels only through desktopAccountsActions.ts.
// POSIX ERE for `git grep -E` (no `\b`): a word edge is spelled out.
const EDGE = '(^|[^A-Za-z0-9_$])';
const CALL_SITE = String.raw`(${EDGE}keys[?]?\.test|${EDGE}accounts[?]?\.signIn|\.startSandbox|${EDGE}engine[?]?\.configure)[[:space:]]*\(`;
const CHANNEL_NAME = String.raw`['"\x60](keys\.test|accounts\.signIn|engine\.configure|engine\.startSandbox)['"\x60]`;
const ACTIONS_FILE = 'src/ui/dialogs/accounts/desktopAccountsActions.ts';
// The seam that defines the channels and binds them to the bridge; no feature code.
const CHANNEL_DEFINITIONS = new Set([
  'src/lib/platform/host/desktopBridgeContract.ts',
  'src/lib/platform/host/desktopPlatformHost.ts',
  'src/lib/platform/host/platformHost.ts',
]);

function grepSources(pattern: string, path = 'src'): string[] {
  try {
    const out = execFileSync('git', ['grep', '--untracked', '-l', '-E', pattern, '--', path, ':!*.test.ts', ':!*.test.tsx'], { encoding: 'utf8' });
    return out.split('\n').filter(Boolean);
  } catch (error) {
    if ((error as { status?: number }).status === 1) return [];
    throw error;
  }
}

describe('desktopAccountsActions source pin', () => {
  it('only desktopAccountsActions.ts calls keys.test, accounts.signIn, engine.configure and engine.startSandbox', () => {
    expect(grepSources(CALL_SITE)).toEqual([ACTIONS_FILE]);
  });

  it('only the platform seam names those channels', () => {
    expect(grepSources(CHANNEL_NAME).filter(file => !CHANNEL_DEFINITIONS.has(file))).toEqual([]);
  });

  it('nothing under src/lib/automation reaches them', () => {
    expect(grepSources(String.raw`(engine|accounts|keys)[?]?\.(test|signIn|configure|startSandbox)([[:space:]]*\(|['"\x60])|\.(signIn|startSandbox)[[:space:]]*\(`, 'src/lib/automation')).toEqual([]);
  });
});
