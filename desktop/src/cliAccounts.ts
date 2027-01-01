// Sign-in state of the person's AI command-line tools (claude, codex, gemini, agy), and the one way the app helps them
// sign in: opening the CLI's own login in Terminal. State only crosses IPC; no credential is ever read by this app.
//
// - Candidates: claude, codex and agy at `aiCliCatalog.candidatePaths`; gemini in the same folders.
//   A candidate counts only when `isSafeExecutable`; its version comes from `--version` (scrubbed env, 5 s).
// - Signed-in comes only from a CLI's own offline status subcommand, run under `sandbox-exec` with every network
//   operation denied and this app's data folder unreadable, from an empty working folder, with the scrubbed
//   environment and a 5 s timeout. Only the enum survives: stdout and stderr are dropped once read.
//   - claude: `auth status` (JSON `loggedIn`), and only on a claude whose offline `auth --help` lists `status` and
//     `login`. On an older claude (2.1.37) `auth status` is not a command but a prompt sent to the model.
//     The same answer says whether a Claude plan or an account billed by use pays; no name or address of it is kept.
//   - codex: `login status` (exit 0 signed in, exit 1 not).
//   - gemini and agy have no offline status command: `unknown`.
//   Evidence (each answer identical with the network denied): docs/adr/0274-draft-adr-the-desktop-shell-s-accounts-section-key-hint-and.md.
// - Sign-in (a person's click only): a private 0700 folder holds a 0700 `signin.command` that execs the catalogued
//   CLI path with a fixed login argv per id; `/usr/bin/open -a Terminal <file>` runs it (no shell, no osascript).
//   The folder is removed after 10 minutes or at quit. Nothing of the login is read back: the next probe tells.

import { execFile } from 'node:child_process';
import { existsSync, lstatSync, statSync } from 'node:fs';
import * as nodeFs from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import * as nodePath from 'node:path';

import {
  DESKTOP_AGY_VERSION_WAIT_MS,
  DESKTOP_ACCOUNT_CLIS,
  isRefusedAt,
  type DesktopAccountCli,
  type DesktopAccountCliId,
  type DesktopAccountList,
} from '../../src/lib/platform/host/desktopBridgeContract';
import { candidatePaths, canRunCli, cliSearchPath, fixedCliFolders, isNativeProgram, isSafeExecutable, newestExecutable, parseVersion, refusedAt, SCRUBBED_PATH, scrubbedEnvironment, statCli, versionManagerPaths } from './aiCliCatalog';
import { DesktopSectionError } from './ipcRouter';

export const ACCOUNT_PROBE_TIMEOUT_MS = 5000;
const PROBE_OUTPUT_BUFFER = 64 * 1024;
export const SIGN_IN_CLEANUP_MS = 10 * 60 * 1000;
export const SANDBOX_EXEC = '/usr/bin/sandbox-exec';
export const OPEN = '/usr/bin/open';
/** A path written into the sign-in script, single-quoted: no quote, `$`, backtick, backslash or newline can pass. */
export const SIGN_IN_PATH = /^[A-Za-z0-9/._ -]+$/u;
const ACCOUNT_VERSION = /^[0-9A-Za-z.+-]{1,64}$/u;

/** The argv that starts each CLI's own sign-in (from each CLI's `--help`). gemini signs in on its first interactive start. */
export const SIGN_IN_ARGV: Readonly<Record<DesktopAccountCliId, readonly string[]>> = Object.freeze({
  claude: Object.freeze(['auth', 'login']),
  codex: Object.freeze(['login']),
  gemini: Object.freeze([]),
  agy: Object.freeze(['login']),
});

/** The offline status subcommand per CLI; null when the CLI has none (its state is `unknown`). */
export const STATUS_ARGV: Readonly<Record<DesktopAccountCliId, readonly string[] | null>> = Object.freeze({
  claude: Object.freeze(['auth', 'status']),
  codex: Object.freeze(['login', 'status']),
  gemini: null,
  agy: null,
});
const CLAUDE_AUTH_HELP = Object.freeze(['auth', '--help']);

/** The sandbox a status probe runs in: no network at all, and nothing under `denyRead` (this app's data). */
export function statusSandboxProfile(denyRead: string): string | null {
  if (!SIGN_IN_PATH.test(denyRead) || !nodePath.isAbsolute(denyRead)) return null;
  return `(version 1)(allow default)(deny network*)(deny file-read* (subpath "${denyRead}"))`;
}

/** The exact text of the sign-in script for `path` and `id`; null when the path is not safe to write. */
export function signInScript(path: string, id: DesktopAccountCliId): string | null {
  if (!SIGN_IN_PATH.test(path) || !nodePath.isAbsolute(path)) return null;
  const argv = SIGN_IN_ARGV[id];
  const search = cliSearchPath(path);
  if (search !== SCRUBBED_PATH && !SIGN_IN_PATH.test(search.replaceAll(':', ''))) return null;
  return `#!/bin/zsh -f\nexport PATH=${search === SCRUBBED_PATH ? search : `'${search}'`}\nexec '${path}'${argv.map(word => ` ${word}`).join('')}\n`;
}

export interface ProbeOutcome {
  /** The exit code; null on a signal, the timeout or a failure to start. */
  readonly code: number | null;
  readonly stdout: string;
}

export interface CliAccountsDeps {
  readonly home: string;
  /** Kind and mode of the file at `path`, following links; null when absent or not allowed to run (`canRunCli`). */
  readonly stat: (path: string) => Promise<{ readonly isFile: boolean; readonly mode: number } | null>;
  /** What `accountRefusal` answers for this home; asked only for a CLI with no copy that may run. */
  readonly refusedAt: (id: DesktopAccountCliId) => string | null;
  /** `<file> --version`: no shell, scrubbed env, 5 s. Resolves stdout; rejects on any failure. */
  readonly version: (file: string, timeoutMs?: number) => Promise<string>;
  /** Whether `file` is a compiled program, not a launcher script. */
  readonly isNative: (file: string) => Promise<boolean>;
  /** Runs `file args` under the status sandbox (network denied, our data unreadable), empty cwd, scrubbed env, 5 s. */
  readonly sandboxed: (file: string, args: readonly string[]) => Promise<ProbeOutcome>;
  /** Makes a fresh private (0700) folder. */
  readonly makePrivateFolder: () => Promise<string>;
  /** Creates `path` (must not exist) with `text`, mode 0700. */
  readonly writeExecutable: (path: string, text: string) => Promise<void>;
  readonly removeFolder: (path: string) => Promise<void>;
  /** `execFile(file, args)`, no shell. */
  readonly open: (file: string, args: readonly string[]) => Promise<void>;
  readonly setTimer: (callback: () => void, ms: number) => unknown;
  readonly clearTimer: (handle: unknown) => void;
}

interface Found {
  readonly path: string;
  readonly version?: string;
  /** For claude: whether this claude has the offline `auth` commands. Always true for the others. */
  readonly authCommands: boolean;
}

/** The candidate executables per id: the catalogue's for claude, codex and agy; the same folders for gemini. */
export function accountCandidates(home: string): Readonly<Record<DesktopAccountCliId, readonly string[]>> {
  const catalogue = candidatePaths(home);
  return Object.freeze({
    claude: catalogue.claude,
    codex: catalogue.codex,
    gemini: Object.freeze([...fixedCliFolders(home).map(folder => nodePath.join(folder, 'gemini')), ...versionManagerPaths(home, 'gemini')]),
    agy: catalogue.agy,
  });
}

/**
 * `entry` with the home folder written `~`. The home is known by the folder itself, not its name: a link can spell it
 * through `/System/Volumes/Data` or in other letter case. A name elsewhere that holds the account name becomes an ellipsis.
 */
function withoutAccountName(entry: string, home: string): string {
  const account = nodePath.basename(home).toLowerCase();
  const hidden = (rest: string) => rest.split('/').map(name => (account !== '' && name.toLowerCase().includes(account) ? '\u2026' : name)).join('/');
  try {
    const own = statSync(home, { bigint: true });
    for (let at = entry; at !== '/'; at = nodePath.dirname(at)) {
      const info = lstatSync(at, { bigint: true });
      if (info.dev === own.dev && info.ino === own.ino) return `~${hidden(entry.slice(at.length))}`;
    }
  } catch { /* Gone meanwhile: no home to find. */ }
  const prefix = ['/opt/homebrew', '/usr/local'].find(brew => entry === brew || entry.startsWith(`${brew}/`)) ?? '';
  return prefix + hidden(entry.slice(prefix.length));
}

/**
 * What keeps the app from running a copy of `id` that is there: the first folder, link or file on the way to it that
 * another account can change, with the home folder written `~`. Null when there is no such copy.
 */
export function accountRefusal(id: DesktopAccountCliId, home: string): string | null {
  const copies = [...fixedCliFolders(home).map(folder => nodePath.join(folder, id)), ...(id === 'agy' ? [] : versionManagerPaths(home, id, undefined, existsSync))];
  for (const copy of copies) {
    const entry = refusedAt(copy);
    if (entry === null) continue;
    const shown = withoutAccountName(entry, home);
    if (isRefusedAt(shown)) return shown;
  }
  return null;
}

/** Whether `claude auth --help` output is the auth command's own help listing both `status` and `login`. */
export function claudeHasAuthCommands(stdout: string): boolean {
  if (!stdout.startsWith('Usage: claude auth')) return false;
  return /^\s+status\b/mu.test(stdout) && /^\s+login\b/mu.test(stdout);
}

/** The enum a status probe answers. Anything unexpected is `unknown`, never a guess. */
export function signedInFrom(id: DesktopAccountCliId, outcome: ProbeOutcome): DesktopAccountCli['signedIn'] {
  if (id === 'codex') return outcome.code === 0 ? 'yes' : outcome.code === 1 ? 'no' : 'unknown';
  if (id === 'claude') {
    let loggedIn: unknown;
    try {
      loggedIn = (JSON.parse(outcome.stdout) as { loggedIn?: unknown } | null)?.loggedIn;
    } catch {
      return 'unknown';
    }
    if (loggedIn === true && outcome.code === 0) return 'yes';
    if (loggedIn === false) return 'no';
  }
  return 'unknown';
}

type PaidBy = NonNullable<DesktopAccountCli['paidBy']>;
/**
 * The plans whose price includes their use, by the names in `subscriptionType`. Read on 31 December 2026 in Anthropic's help: Pro, Max and Ultra
 * (support.claude.com/en/articles/11145838) and every seat of Team (support.claude.com/en/articles/11845131). Seen in the command's own answer: `team`
 * (2.1.358), and by others `pro` and `max`, which it also says of Ultra; `ultra` stands here for the day it says so. Not Enterprise: there the seat may
 * hold no use, and all of it is billed (support.claude.com/en/articles/9797531). A name that is not here is no plan that the app knows.
 */
const INCLUDES_USE: ReadonlySet<unknown> = new Set(['pro', 'max', 'ultra', 'team']);
/**
 * What the sign-in of claude is paid by, from its own `auth status`; null where it does not say. `apiKeySource` is there when a key answers: one
 * that the sign-in with a Console account made, or one of the person's settings. A plan is only one of those above, with no word of a key beside it.
 */
export function paidByFrom(outcome: ProbeOutcome): PaidBy | null {
  let status: Record<string, unknown> | null;
  try { status = JSON.parse(outcome.stdout) as Record<string, unknown> | null; } catch { return null; }
  if (outcome.code !== 0 || typeof status !== 'object' || status?.loggedIn !== true) return null;
  const { apiKeySource: key, apiProvider: provider, authMethod: method, subscriptionType: plan } = status;
  if ((typeof key === 'string' && key !== 'none') || (typeof provider === 'string' && provider !== 'firstParty')) return 'billed';
  const hasNoKey = key === undefined || key === null || key === 'none';
  return hasNoKey && method === 'claude.ai' && provider === 'firstParty' && INCLUDES_USE.has(plan) ? 'plan' : null;
}

export interface CliAccounts {
  list(): Promise<DesktopAccountList>;
  /** One of them alone, looked up anew. */
  one(id: DesktopAccountCliId): Promise<DesktopAccountCli>;
  /** Opens the CLI's own sign-in in Terminal. Errors: `not-found` (not installed), `unavailable`. */
  signIn(id: DesktopAccountCliId): Promise<void>;
  /** Removes every sign-in folder still held (quit). */
  stop(): Promise<void>;
}

export function createCliAccounts(deps: CliAccountsDeps): CliAccounts {
  const pending = new Map<string, unknown>();

  const find = async (id: DesktopAccountCliId): Promise<Found | null> => {
    const installed: string[] = [];
    for (const path of accountCandidates(deps.home)[id]) {
      if (!isSafeExecutable(await deps.stat(path))) continue;
      installed.push(path);
      if (id !== 'claude') break;
    }
    // The newest claude, else the first: the copy the engine's planner runs (`engineSetup.ts`), so the sign-in shown is its own.
    const newest = installed.length > 1
      ? await newestExecutable({ isSafe: async () => true, probe: path => deps.version(path) }, installed) : null;
    const path = newest?.path ?? installed[0];
    if (path === undefined) return null;
    // The version of agy decides whether it may make pictures, and a launcher script's answer is not that of what it starts next.
    if (id === 'agy' && !await deps.isNative(path)) return { path, authCommands: true };
    if (id === 'agy') return withVersion(path, true, DESKTOP_AGY_VERSION_WAIT_MS);
    if (id !== 'claude') return withVersion(path, true);
    // A claude without the offline auth commands is reported but never probed.
    const help = await deps.sandboxed(path, CLAUDE_AUTH_HELP).catch(() => ({ code: null, stdout: '' }));
    return withVersion(path, help.code === 0 && claudeHasAuthCommands(help.stdout));
  };

  const withVersion = async (path: string, authCommands: boolean, timeoutMs?: number): Promise<Found> => {
    const version = parseVersion(await deps.version(path, timeoutMs).catch(() => ''));
    return { path, authCommands, ...(version !== null && ACCOUNT_VERSION.test(version) ? { version } : {}) };
  };

  const describe = async (id: DesktopAccountCliId): Promise<DesktopAccountCli> => {
    const found = await find(id);
    if (found === null) {
      const entry = deps.refusedAt(id);
      return { id, installed: false, signedIn: 'unknown', ...(entry === null ? {} : { refusedAt: entry }) };
    }
    const status = STATUS_ARGV[id];
    let signedIn: DesktopAccountCli['signedIn'] = 'unknown', paidBy: PaidBy | null = null;
    if (status !== null && found.authCommands) {
      const outcome = await deps.sandboxed(found.path, status).catch(() => ({ code: null, stdout: '' }));
      signedIn = signedInFrom(id, outcome);
      if (id === 'claude' && signedIn === 'yes') paidBy = paidByFrom(outcome);
    }
    return { id, installed: true, ...(found.version === undefined ? {} : { version: found.version }), signedIn, ...(paidBy === null ? {} : { paidBy }) };
  };

  const removeLater = (folder: string): void => {
    const handle = deps.setTimer(() => {
      pending.delete(folder);
      void deps.removeFolder(folder).catch(() => undefined);
    }, SIGN_IN_CLEANUP_MS);
    pending.set(folder, handle);
  };

  return {
    list: async () => ({ clis: await Promise.all(DESKTOP_ACCOUNT_CLIS.map(describe)) }),
    one: describe,
    signIn: async (id) => {
      if (!(DESKTOP_ACCOUNT_CLIS as readonly string[]).includes(id)) throw new DesktopSectionError('bad-request');
      const found = await find(id);
      if (found === null) throw new DesktopSectionError('not-found');
      if (!found.authCommands) throw new DesktopSectionError('unavailable');
      const script = signInScript(found.path, id);
      if (script === null) throw new DesktopSectionError('unavailable');
      let folder: string;
      try {
        folder = await deps.makePrivateFolder();
      } catch {
        throw new DesktopSectionError('unavailable');
      }
      removeLater(folder);
      const file = nodePath.join(folder, 'signin.command');
      try {
        await deps.writeExecutable(file, script);
        await deps.open(OPEN, ['-a', 'Terminal', file]);
      } catch {
        throw new DesktopSectionError('unavailable');
      }
    },
    stop: async () => {
      const folders = [...pending];
      pending.clear();
      await Promise.all(folders.map(async ([folder, handle]) => {
        deps.clearTimer(handle);
        await deps.removeFolder(folder).catch(() => undefined);
      }));
    },
  };
}

/** `cli` is the catalogued path of the CLI, whose folder sets the search path; `file` is that path or sandbox-exec. */
function run(file: string, args: readonly string[], options: { cwd: string; cli: string; timeoutMs?: number }): Promise<ProbeOutcome> {
  return new Promise(resolve => {
    execFile(file, [...args], {
      timeout: options.timeoutMs ?? ACCOUNT_PROBE_TIMEOUT_MS, killSignal: 'SIGKILL', maxBuffer: PROBE_OUTPUT_BUFFER, shell: false, windowsHide: true,
      env: scrubbedEnvironment(process.env, options.cli), cwd: options.cwd, encoding: 'utf8',
    }, (error, stdout) => {
      const code = error === null ? 0 : typeof (error as { code?: unknown }).code === 'number' && (error as { killed?: boolean }).killed !== true
        ? (error as { code: number }).code : null;
      resolve({ code, stdout: String(stdout) });
    });
  });
}

/** The real dependencies. `denyRead` is this app's data folder, which no status probe may read. */
export function nodeCliAccountsDeps(denyRead: string): CliAccountsDeps {
  const profile = statusSandboxProfile(denyRead);
  return {
    home: homedir(),
    refusedAt: id => accountRefusal(id, homedir()),
    stat: statCli,
    isNative: isNativeProgram,
    version: async (file, timeoutMs) => {
      if (!canRunCli(file)) throw new Error('version failed');
      const outcome = await run(file, ['--version'], { cwd: homedir(), cli: file, ...(timeoutMs === undefined ? {} : { timeoutMs }) });
      if (outcome.code !== 0) throw new Error('version failed');
      return outcome.stdout;
    },
    sandboxed: async (file, args) => {
      if (profile === null || !canRunCli(file)) return { code: null, stdout: '' };
      const folder = await nodeFs.mkdtemp(nodePath.join(tmpdir(), 'gimpshop-account-probe-'));
      try {
        return await run(SANDBOX_EXEC, ['-p', profile, file, ...args], { cwd: folder, cli: file });
      } finally {
        await nodeFs.rm(folder, { recursive: true, force: true }).catch(() => undefined);
      }
    },
    makePrivateFolder: async () => {
      const folder = await nodeFs.mkdtemp(nodePath.join(tmpdir(), 'gimpshop-signin-'));
      await nodeFs.chmod(folder, 0o700);
      return folder;
    },
    writeExecutable: async (path, text) => {
      await nodeFs.writeFile(path, text, { mode: 0o700, flag: 'wx' });
      await nodeFs.chmod(path, 0o700);
    },
    removeFolder: path => nodeFs.rm(path, { recursive: true, force: true }),
    open: (file, args) => new Promise((resolve, reject) => {
      execFile(file, [...args], { shell: false, timeout: ACCOUNT_PROBE_TIMEOUT_MS, env: scrubbedEnvironment() }, error => {
        if (error) reject(new Error('open failed'));
        else resolve();
      });
    }),
    setTimer: (callback, ms) => {
      const handle = setTimeout(callback, ms);
      handle.unref();
      return handle;
    },
    clearTimer: handle => clearTimeout(handle as ReturnType<typeof setTimeout>),
  };
}
