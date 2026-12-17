// CLI sign-in state and the Terminal sign-in, with fake stat, probes, files and `open`. No CLI runs here.

import { describe, expect, it, vi } from 'vitest';

import { DESKTOP_CHANNELS, DESKTOP_EVENTS } from '../../src/lib/platform/host/desktopBridgeContract';
import { SCRUBBED_PATH } from './aiCliCatalog';
import {
  accountCandidates,
  createCliAccounts,
  OPEN,
  SIGN_IN_ARGV,
  SIGN_IN_CLEANUP_MS,
  signInScript,
  statusSandboxProfile,
  type CliAccountsDeps,
  type ProbeOutcome,
} from './cliAccounts';

const HOME = '/Users/person';
const EXEC = { isFile: true, mode: 0o100755 };
const CLAUDE_AUTH_HELP = 'Usage: claude auth [options] [command]\n\nCommands:\n  help [command]\n  login [options]   Sign in\n  logout\n  status [options]  Show authentication status\n';
const CLAUDE_OLD_HELP = 'Usage: claude [options] [command] [prompt]\n\nCommands:\n  doctor\n  setup-token\n';

interface Fake {
  deps: CliAccountsDeps;
  installed: Map<string, { isFile: boolean; mode: number }>;
  versions: Map<string, string>;
  sandboxedCalls: [string, readonly string[]][];
  sandboxAnswers: Map<string, ProbeOutcome>;
  files: Map<string, { text: string; mode: number }>;
  folders: string[];
  removed: string[];
  opened: [string, readonly string[]][];
  timers: { callback: () => void; ms: number; cleared: boolean }[];
}

function fake(): Fake {
  const f: Fake = {
    installed: new Map(),
    versions: new Map(),
    sandboxedCalls: [],
    sandboxAnswers: new Map(),
    files: new Map(),
    folders: [],
    removed: [],
    opened: [],
    timers: [],
    deps: undefined as never,
  };
  let folderCount = 0;
  f.deps = {
    home: HOME,
    stat: path => Promise.resolve(f.installed.get(path) ?? null),
    version: path => (f.versions.has(path) ? Promise.resolve(f.versions.get(path)!) : Promise.reject(new Error('no'))),
    sandboxed: (path, args) => {
      f.sandboxedCalls.push([path, args]);
      return Promise.resolve(f.sandboxAnswers.get(`${path} ${args.join(' ')}`) ?? { code: null, stdout: '' });
    },
    makePrivateFolder: () => {
      folderCount += 1;
      const folder = `/private/tmp/gimpshop-signin-${String(folderCount)}`;
      f.folders.push(folder);
      return Promise.resolve(folder);
    },
    writeExecutable: (path, text) => { f.files.set(path, { text, mode: 0o700 }); return Promise.resolve(); },
    removeFolder: (path) => { f.removed.push(path); return Promise.resolve(); },
    open: (file, args) => { f.opened.push([file, args]); return Promise.resolve(); },
    setTimer: (callback, ms) => { const timer = { callback, ms, cleared: false }; f.timers.push(timer); return timer; },
    clearTimer: (handle) => { (handle as { cleared: boolean }).cleared = true; },
  };
  return f;
}

function install(f: Fake, path: string, version: string): void {
  f.installed.set(path, EXEC);
  f.versions.set(path, version);
}

/** The four CLIs installed at the first candidate this Mac uses, claude with the auth commands. */
function everyCli(): Fake {
  const f = fake();
  install(f, '/opt/homebrew/bin/claude', '2.1.340 (Claude Code)');
  install(f, '/opt/homebrew/bin/codex', 'codex-cli 0.174.0');
  install(f, '/opt/homebrew/bin/gemini', '0.65.0');
  install(f, `${HOME}/.local/bin/agy`, '1.5.29');
  f.sandboxAnswers.set('/opt/homebrew/bin/claude auth --help', { code: 0, stdout: CLAUDE_AUTH_HELP });
  return f;
}

describe('candidates', () => {
  it('gemini is looked for at the same four fixed directories as the catalogue CLIs', () => {
    const candidates = accountCandidates(HOME);
    expect(candidates.gemini).toEqual(['/opt/homebrew/bin/gemini', '/usr/local/bin/gemini', `${HOME}/.local/bin/gemini`, `${HOME}/.npm-global/bin/gemini`]);
    expect(candidates.claude).toEqual(['/opt/homebrew/bin/claude', '/usr/local/bin/claude', `${HOME}/.local/bin/claude`, `${HOME}/.npm-global/bin/claude`]);
  });
});

describe('accounts list', () => {
  it('detects each CLI, including gemini, with its version; only claude and codex are probed for sign-in', async () => {
    const f = everyCli();
    f.sandboxAnswers.set('/opt/homebrew/bin/claude auth status', { code: 1, stdout: '{"loggedIn":false,"authMethod":"none"}' });
    f.sandboxAnswers.set('/opt/homebrew/bin/codex login status', { code: 0, stdout: '' });
    const list = await createCliAccounts(f.deps).list();
    expect(list).toEqual({
      clis: [
        { id: 'claude', installed: true, version: '2.1.340', signedIn: 'no' },
        { id: 'codex', installed: true, version: '0.174.0', signedIn: 'yes' },
        { id: 'gemini', installed: true, version: '0.65.0', signedIn: 'unknown' },
        { id: 'agy', installed: true, version: '1.5.29', signedIn: 'unknown' },
      ],
    });
    expect(DESKTOP_CHANNELS['accounts.list'].response(list)).toEqual(list);
    expect(f.sandboxedCalls.map(([path, args]) => `${path} ${args.join(' ')}`).sort()).toEqual([
      '/opt/homebrew/bin/claude auth --help', '/opt/homebrew/bin/claude auth status', '/opt/homebrew/bin/codex login status',
    ]);
  });

  it('nothing installed: every CLI is not installed, state unknown, nothing run', async () => {
    const f = fake();
    expect(await createCliAccounts(f.deps).list()).toEqual({ clis: ['claude', 'codex', 'gemini', 'agy'].map(id => ({ id, installed: false, signedIn: 'unknown' })) });
    expect(f.sandboxedCalls).toEqual([]);
  });

  it('a group-writable file is not a CLI', async () => {
    const f = fake();
    f.installed.set('/opt/homebrew/bin/gemini', { isFile: true, mode: 0o100775 });
    expect((await createCliAccounts(f.deps).list()).clis[2]).toEqual({ id: 'gemini', installed: false, signedIn: 'unknown' });
  });

  it('claude yes needs loggedIn true and exit 0; codex exit 1 is no; anything else is unknown', async () => {
    const f = everyCli();
    f.sandboxAnswers.set('/opt/homebrew/bin/claude auth status', { code: 0, stdout: '{"loggedIn":true}' });
    f.sandboxAnswers.set('/opt/homebrew/bin/codex login status', { code: 1, stdout: '' });
    let clis = (await createCliAccounts(f.deps).list()).clis;
    expect([clis[0]!.signedIn, clis[1]!.signedIn]).toEqual(['yes', 'no']);
    f.sandboxAnswers.set('/opt/homebrew/bin/claude auth status', { code: null, stdout: '{"loggedIn":true}' });
    f.sandboxAnswers.set('/opt/homebrew/bin/codex login status', { code: 2, stdout: '' });
    clis = (await createCliAccounts(f.deps).list()).clis;
    expect([clis[0]!.signedIn, clis[1]!.signedIn]).toEqual(['unknown', 'unknown']);
    f.sandboxAnswers.set('/opt/homebrew/bin/claude auth status', { code: 0, stdout: 'not json' });
    expect((await createCliAccounts(f.deps).list()).clis[0]!.signedIn).toBe('unknown');
  });

  it('a status probe that prints "token" never puts it in the reply', async () => {
    const f = everyCli();
    const secret = 'token sk-ant-oat01-SENTINEL refresh_token=SENTINEL person@example.com';
    f.sandboxAnswers.set('/opt/homebrew/bin/claude auth status', { code: 0, stdout: JSON.stringify({ loggedIn: true, email: secret, token: secret }) });
    f.sandboxAnswers.set('/opt/homebrew/bin/codex login status', { code: 0, stdout: secret });
    f.versions.set('/opt/homebrew/bin/gemini', `0.65.0 ${secret}`);
    const list = await createCliAccounts(f.deps).list();
    const text = JSON.stringify(list);
    expect(text.includes('token')).toBe(false);
    expect(text.includes('SENTINEL')).toBe(false);
    expect(text.includes('@')).toBe(false);
    expect(DESKTOP_EVENTS['accounts.changed'].parse(list)).toEqual(list);
  });

  it('an older claude without the auth commands is listed but never asked for its status', async () => {
    const f = everyCli();
    f.sandboxAnswers.set('/opt/homebrew/bin/claude auth --help', { code: 0, stdout: CLAUDE_OLD_HELP });
    f.versions.set('/opt/homebrew/bin/claude', '2.1.37 (Claude Code)');
    const list = await createCliAccounts(f.deps).list();
    expect(list.clis[0]).toEqual({ id: 'claude', installed: true, version: '2.1.37', signedIn: 'unknown' });
    expect(f.sandboxedCalls.some(([, args]) => args.join(' ') === 'auth status')).toBe(false);
  });

  it('prefers a later claude that has the auth commands over an earlier one that has not', async () => {
    const f = everyCli();
    f.sandboxAnswers.set('/opt/homebrew/bin/claude auth --help', { code: 0, stdout: CLAUDE_OLD_HELP });
    install(f, `${HOME}/.local/bin/claude`, '2.1.340 (Claude Code)');
    f.sandboxAnswers.set(`${HOME}/.local/bin/claude auth --help`, { code: 0, stdout: CLAUDE_AUTH_HELP });
    f.sandboxAnswers.set(`${HOME}/.local/bin/claude auth status`, { code: 0, stdout: '{"loggedIn":true}' });
    expect((await createCliAccounts(f.deps).list()).clis[0]).toEqual({ id: 'claude', installed: true, version: '2.1.340', signedIn: 'yes' });
    expect(f.sandboxedCalls.some(([path, args]) => path === '/opt/homebrew/bin/claude' && args.join(' ') === 'auth status')).toBe(false);
  });
});

describe('status sandbox profile', () => {
  it('denies every network operation and reading the app data folder', () => {
    expect(statusSandboxProfile('/Users/person/Library/Application Support/GIMPshop')).toBe(
      '(version 1)(allow default)(deny network*)(deny file-read* (subpath "/Users/person/Library/Application Support/GIMPshop"))',
    );
  });
  it('refuses a data folder it cannot quote', () => {
    expect(statusSandboxProfile('/Users/person"b')).toBeNull();
    expect(statusSandboxProfile('relative/path')).toBeNull();
  });
});

describe('sign-in in Terminal', () => {
  const expected: Record<string, [string, string]> = {
    claude: ['/opt/homebrew/bin/claude', 'auth login'],
    codex: ['/opt/homebrew/bin/codex', 'login'],
    gemini: ['/opt/homebrew/bin/gemini', ''],
    agy: [`${HOME}/.local/bin/agy`, 'login'],
  };
  it.each(Object.entries(expected))('%s: a 0700 signin.command execs the catalogued path with the fixed argv, opened by open -a Terminal', async (id, [path, argv]) => {
    const f = everyCli();
    const accounts = createCliAccounts(f.deps);
    await accounts.signIn(id as never);
    expect(f.folders).toEqual(['/private/tmp/gimpshop-signin-1']);
    const file = '/private/tmp/gimpshop-signin-1/signin.command';
    expect([...f.files.keys()]).toEqual([file]);
    expect(f.files.get(file)).toEqual({
      text: `#!/bin/zsh -f\nexport PATH=${SCRUBBED_PATH}\nexec '${path}'${argv === '' ? '' : ` ${argv}`}\n`,
      mode: 0o700,
    });
    expect(f.opened).toEqual([[OPEN, ['-a', 'Terminal', file]]]);
    expect(OPEN).toBe('/usr/bin/open');
  });

  it('the login argv per id is fixed', () => {
    expect(SIGN_IN_ARGV).toEqual({ claude: ['auth', 'login'], codex: ['login'], gemini: [], agy: ['login'] });
  });

  it('refuses a path with a quote or $ (unavailable), writing and opening nothing', async () => {
    for (const bad of [`${HOME}/.local/bin/it's/codex`, `${HOME}/$(touch x)/codex`, `${HOME}/a\`b/codex`, `${HOME}/a\\b/codex`, `${HOME}/a\nb/codex`]) {
      expect(signInScript(bad, 'codex')).toBeNull();
    }
    const f = fake();
    // Only the npm-global candidate can carry an odd home; give the fake a home with a quote.
    const quoted = { ...f.deps, home: "/Users/test'q" };
    f.installed.set("/Users/test'q/.local/bin/agy", EXEC);
    await expect(createCliAccounts(quoted).signIn('agy')).rejects.toMatchObject({ desktopCode: 'unavailable' });
    const dollar = { ...f.deps, home: '/Users/$HOME' };
    f.installed.set('/Users/$HOME/.local/bin/agy', EXEC);
    await expect(createCliAccounts(dollar).signIn('agy')).rejects.toMatchObject({ desktopCode: 'unavailable' });
    expect(f.files.size).toBe(0);
    expect(f.opened).toEqual([]);
  });

  it('refuses an id that is not installed with not-found, and an unknown id with bad-request', async () => {
    const f = fake();
    install(f, '/opt/homebrew/bin/codex', 'codex-cli 0.174.0');
    const accounts = createCliAccounts(f.deps);
    await expect(accounts.signIn('gemini')).rejects.toMatchObject({ desktopCode: 'not-found' });
    await expect(accounts.signIn('bash' as never)).rejects.toMatchObject({ desktopCode: 'bad-request' });
    expect(f.opened).toEqual([]);
    expect(f.folders).toEqual([]);
  });

  it('refuses a claude without the auth commands (its "auth login" would be a prompt) with unavailable', async () => {
    const f = everyCli();
    f.sandboxAnswers.set('/opt/homebrew/bin/claude auth --help', { code: 0, stdout: CLAUDE_OLD_HELP });
    await expect(createCliAccounts(f.deps).signIn('claude')).rejects.toMatchObject({ desktopCode: 'unavailable' });
    expect(f.opened).toEqual([]);
  });

  it('removes the folder after 10 minutes, or at stop, whichever comes first', async () => {
    const f = everyCli();
    const accounts = createCliAccounts(f.deps);
    await accounts.signIn('codex');
    await accounts.signIn('agy');
    expect(f.timers.map(timer => timer.ms)).toEqual([SIGN_IN_CLEANUP_MS, SIGN_IN_CLEANUP_MS]);
    expect(SIGN_IN_CLEANUP_MS).toBe(600_000);
    f.timers[0]!.callback();
    expect(f.removed).toEqual(['/private/tmp/gimpshop-signin-1']);
    await accounts.stop();
    expect(f.removed).toEqual(['/private/tmp/gimpshop-signin-1', '/private/tmp/gimpshop-signin-2']);
    expect(f.timers[1]!.cleared).toBe(true);
  });

  it('a failed open answers unavailable and still removes the folder later', async () => {
    const f = everyCli();
    const deps = { ...f.deps, open: vi.fn(() => Promise.reject(new Error('no Terminal'))) };
    const accounts = createCliAccounts(deps);
    await expect(accounts.signIn('codex')).rejects.toMatchObject({ desktopCode: 'unavailable' });
    await accounts.stop();
    expect(f.removed).toEqual(['/private/tmp/gimpshop-signin-1']);
  });
});
