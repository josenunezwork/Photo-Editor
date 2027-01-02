/** How `agy` is started for `--helium agy`: inside a default-deny macOS `sandbox-exec` lock (`agyLock.sb`). Refused where `sandbox-exec` is missing. */
import { accessSync, closeSync, constants, existsSync, openSync, readSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';

import { hasMacSandbox, MAC_SANDBOX_EXEC, wrapWithMacSandbox, type MacSandboxLaunch } from '../../desktop/scripts/pydesk/macSandbox';

export interface AgySandboxAllowance {
  /** Seatbelt `-D` parameter name in `agyLock.sb`. */
  readonly param: string;
  /** Generic path label (never a personal path). */
  readonly label: string;
  /** Access granted inside the lock (never read-write: zero persistent disk writes are allowed). */
  readonly access: 'read' | 'exec-file';
  /** Why `agy` needs this folder or file. */
  readonly reason: string;
  /** Resolves the concrete path for this run. */
  readonly resolvePath: (ctx: Readonly<{ home: string; workspace: string; program: string }>) => string;
}

function realpathIfExists(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/** Single list of every path carved out of the default-deny `agyLock.sb` lock, with a reason for each. Zero persistent writes; zero broad home/Keychain directories. */
export const AGY_SANDBOX_ALLOWANCES: readonly AgySandboxAllowance[] = Object.freeze([
  {
    param: 'WORKSPACE',
    label: '<temp>/ask-agy-* (own empty 0o500 folder)',
    access: 'read',
    reason: 'Isolated empty read-only working directory passed as cwd so agy never starts inside the repository or home folder.',
    resolvePath: ({ workspace }) => workspace,
  },
  {
    param: 'PROGRAM',
    label: '<agy program file>',
    access: 'exec-file',
    reason: 'The agy executable itself so macOS can map and run it without opening neighboring files.',
    resolvePath: ({ program }) => program,
  },
  {
    param: 'AGY_UNIFIED_SESSION',
    label: '~/.gemini/antigravity-unified-session',
    access: 'read',
    reason: 'Named Antigravity sign-in session marker file (read-only literal; never directories, settings, or conversations).',
    resolvePath: ({ home }) => realpathIfExists(join(home, '.gemini', 'antigravity-unified-session')),
  },
  {
    param: 'AGY_OAUTH_TOKEN',
    label: '~/.gemini/antigravity-cli/antigravity-oauth-token-unified',
    access: 'read',
    reason: 'Named Antigravity CLI OAuth token file (read-only literal; never conversation history, brain, or settings).',
    resolvePath: ({ home }) => realpathIfExists(join(home, '.gemini', 'antigravity-cli', 'antigravity-oauth-token-unified')),
  },
  {
    param: 'AGY_INSTALLATION_ID',
    label: '~/.gemini/antigravity-cli/installation_id',
    access: 'read',
    reason: 'Named Antigravity CLI installation id file (read-only literal).',
    resolvePath: ({ home }) => realpathIfExists(join(home, '.gemini', 'antigravity-cli', 'installation_id')),
  },
  {
    param: 'AGY_CREDENTIAL_SCOPE',
    label: '~/Library/Application Support/Antigravity/credential-user-scope',
    access: 'read',
    reason: 'Named Antigravity credential scope file (read-only literal; never cookies, storage, or Keychains).',
    resolvePath: ({ home }) => realpathIfExists(join(home, 'Library', 'Application Support', 'Antigravity', 'credential-user-scope')),
  },
]);

export function agyLockProfilePath(): string {
  return realpathSync(join(import.meta.dirname ?? dirname(new URL(import.meta.url).pathname), 'agyLock.sb'));
}

function isExecutableFile(candidate: string): boolean {
  try {
    if (!statSync(candidate).isFile()) return false;
    accessSync(candidate, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function resolveOnPath(name: string, env: NodeJS.ProcessEnv): readonly [string, string] | null {
  for (const folder of (env.PATH ?? '').split(delimiter)) {
    if (!folder) continue;
    const candidate = join(folder, name);
    if (isExecutableFile(candidate)) return [resolve(candidate), realpathSync(candidate)];
  }
  if (name === 'node' && isExecutableFile(process.execPath)) {
    return [resolve(process.execPath), realpathSync(process.execPath)];
  }
  return null;
}

interface ShebangRuntime {
  readonly interpA: string;
  readonly interpB: string;
  readonly interpBLink: string;
  readonly libA: string;
  readonly libB: string;
  readonly libC: string;
}

function interpreterLibs(interpReal: string, fallback: string): readonly [string, string, string] {
  for (const prefix of ['/opt/homebrew', '/usr/local']) {
    if (interpReal.startsWith(`${prefix}/Cellar/`) || interpReal.startsWith(`${prefix}/opt/`)) {
      const ssl = ['openssl@4', 'openssl@3', 'openssl@1.1']
        .map(name => join(prefix, 'etc', name))
        .find(existsSync) ?? fallback;
      return [join(prefix, 'opt'), join(prefix, 'Cellar'), ssl];
    }
  }
  return [fallback, fallback, fallback];
}

/**
 * Native binaries (like the real `agy` Mach-O executable) get zero extra executables or interpreter libraries.
 * Only when the target file begins with `#!` (stand-in scripts in tests) do we allow its exact interpreter and runtime libs.
 */
function shebangRuntime(programReal: string, env: NodeJS.ProcessEnv): ShebangRuntime {
  const native: ShebangRuntime = {
    interpA: programReal,
    interpB: programReal,
    interpBLink: programReal,
    libA: programReal,
    libB: programReal,
    libC: programReal,
  };
  const header = Buffer.alloc(256);
  let bytesRead = 0;
  let fd: number | null = null;
  try {
    fd = openSync(programReal, 'r');
    bytesRead = readSync(fd, header, 0, header.length, 0);
  } catch {
    return native;
  } finally {
    if (fd !== null) {
      try { closeSync(fd); } catch { /* Already closed. */ }
    }
  }
  if (bytesRead < 3 || header[0] !== 0x23 || header[1] !== 0x21) return native;
  const firstLine = header.subarray(2, bytesRead).toString('utf8').split(/\r?\n/, 1)[0]?.trim() ?? '';
  const tokens = firstLine.split(/\s+/).filter(Boolean);
  const first = tokens[0];
  if (!first) return native;
  const interpA = realpathIfExists(first);
  if ((first === '/usr/bin/env' || interpA === '/usr/bin/env') && tokens[1]) {
    const targetName = tokens[1] === '-S' ? tokens[2] : tokens[1];
    const resolved = targetName ? resolveOnPath(targetName, env) : null;
    const [interpBLink, interpB] = resolved ?? [interpA, interpA];
    const [libA, libB, libC] = interpreterLibs(interpB, programReal);
    return { interpA, interpB, interpBLink, libA, libB, libC };
  }
  const [libA, libB, libC] = interpreterLibs(interpA, programReal);
  return { interpA, interpB: interpA, interpBLink: resolve(first), libA, libB, libC };
}

export interface LockedAgyInput {
  readonly executable: string;
  readonly args: readonly string[];
  readonly workspace: string;
  readonly env: NodeJS.ProcessEnv;
  readonly sandboxExecPath?: string;
}

export type LockedAgyResult =
  | { readonly ok: true; readonly launch: MacSandboxLaunch; readonly profilePath: string; readonly params: Readonly<Record<string, string>> }
  | { readonly ok: false; readonly why: 'no-sandbox' | 'no-command' };

/** Wraps an `agy` invocation in macOS `sandbox-exec` (`agyLock.sb`). Refuses if `sandbox-exec` or the executable is missing. */
export function lockedAgy(input: LockedAgyInput): LockedAgyResult {
  const sandboxExecPath = input.sandboxExecPath ?? MAC_SANDBOX_EXEC;
  if (!hasMacSandbox(sandboxExecPath)) return { ok: false, why: 'no-sandbox' };
  if (!isExecutableFile(input.executable)) return { ok: false, why: 'no-command' };

  const home = realpathIfExists(homedir());
  const workspace = realpathSync(input.workspace);
  const programLink = resolve(input.executable);
  const programReal = realpathSync(programLink);
  const runtime = shebangRuntime(programReal, input.env);

  const params: Record<string, string> = {
    PROGRAM_LINK: programLink,
    INTERP_A: runtime.interpA,
    INTERP_B: runtime.interpB,
    INTERP_B_LINK: runtime.interpBLink,
    INTERP_LIB_A: runtime.libA,
    INTERP_LIB_B: runtime.libB,
    INTERP_LIB_C: runtime.libC,
  };
  for (const allowance of AGY_SANDBOX_ALLOWANCES) {
    params[allowance.param] = allowance.resolvePath({ home, workspace, program: programReal });
  }

  const profilePath = agyLockProfilePath();
  if (!existsSync(profilePath)) return { ok: false, why: 'no-sandbox' };

  const launch = wrapWithMacSandbox({
    profilePath,
    params,
    run: [programReal, ...input.args],
    sandboxExecPath,
  });
  return { ok: true, launch, profilePath, params };
}
