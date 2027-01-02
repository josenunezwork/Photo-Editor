/** How `agy` is started for `--helium agy`: inside macOS `sandbox-exec` with `agyLock.sb`. Refused where `sandbox-exec` is missing. */
import { accessSync, closeSync, constants, existsSync, openSync, readSync, realpathSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';

import { hasMacSandbox, MAC_SANDBOX_EXEC, wrapWithMacSandbox, type MacSandboxLaunch } from '../../desktop/scripts/pydesk/macSandbox';

export interface AgySandboxAllowance {
  /** Seatbelt `-D` parameter name in `agyLock.sb`. */
  readonly param: string;
  /** Generic path label (never a personal path). */
  readonly label: string;
  /** Access granted inside the lock. */
  readonly access: 'read' | 'read-write' | 'exec-file';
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

/** Single list of every folder/file carved out of the `agyLock.sb` deny rules, with a reason for each. */
export const AGY_SANDBOX_ALLOWANCES: readonly AgySandboxAllowance[] = Object.freeze([
  {
    param: 'WORKSPACE',
    label: '<temp>/ask-agy-* (own empty 0o500 folder)',
    access: 'read',
    reason: 'Isolated empty working directory passed as cwd so agy never starts inside the repository or home folder.',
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
    param: 'AGY_GEMINI',
    label: '~/.gemini',
    access: 'read-write',
    reason: 'Antigravity CLI sign-in state, OAuth session metadata, and CLI configuration.',
    resolvePath: ({ home }) => realpathIfExists(join(home, '.gemini')),
  },
  {
    param: 'AGY_SUPPORT',
    label: '~/Library/Application Support/Antigravity',
    access: 'read-write',
    reason: 'Antigravity application support and shared sign-in state on macOS.',
    resolvePath: ({ home }) => realpathIfExists(join(home, 'Library', 'Application Support', 'Antigravity')),
  },
  {
    param: 'AGY_CACHES',
    label: '~/Library/Caches/com.google.antigravity',
    access: 'read-write',
    reason: 'Antigravity cache directory used during startup and sign-in.',
    resolvePath: ({ home }) => realpathIfExists(join(home, 'Library', 'Caches', 'com.google.antigravity')),
  },
  {
    param: 'AGY_KEYCHAINS',
    label: '~/Library/Keychains',
    access: 'read',
    reason: 'macOS login keychain files read by Security.framework during Google OAuth sign-in.',
    resolvePath: ({ home }) => realpathIfExists(join(home, 'Library', 'Keychains')),
  },
  {
    param: 'AGY_SECURITY_PREFS',
    label: '~/Library/Preferences/com.apple.security.plist',
    access: 'read',
    reason: 'macOS Security.framework keychain search-list preference read during sign-in.',
    resolvePath: ({ home }) => realpathIfExists(join(home, 'Library', 'Preferences', 'com.apple.security.plist')),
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

function resolveOnPath(name: string, env: NodeJS.ProcessEnv): string | null {
  if (name === 'node' && isExecutableFile(process.execPath)) return realpathSync(process.execPath);
  for (const folder of (env.PATH ?? '').split(delimiter)) {
    if (!folder) continue;
    const candidate = join(folder, name);
    if (isExecutableFile(candidate)) return realpathSync(candidate);
  }
  return null;
}

/**
 * Native binaries (like the real `agy` Mach-O executable) need no other program in `process-exec`.
 * Only when the target file begins with `#!` (stand-in scripts in tests) do we allow its exact interpreter binary.
 */
function shebangInterpreters(programReal: string, env: NodeJS.ProcessEnv): readonly [string, string] {
  const header = Buffer.alloc(256);
  let bytesRead = 0;
  let fd: number | null = null;
  try {
    fd = openSync(programReal, 'r');
    bytesRead = readSync(fd, header, 0, header.length, 0);
  } catch {
    return [programReal, programReal];
  } finally {
    if (fd !== null) {
      try { closeSync(fd); } catch { /* Already closed. */ }
    }
  }
  if (bytesRead < 3 || header[0] !== 0x23 || header[1] !== 0x21) {
    return [programReal, programReal];
  }
  const firstLine = header.subarray(2, bytesRead).toString('utf8').split(/\r?\n/, 1)[0]?.trim() ?? '';
  const tokens = firstLine.split(/\s+/).filter(Boolean);
  const first = tokens[0];
  if (!first) return [programReal, programReal];
  const interpA = realpathIfExists(first);
  if ((first === '/usr/bin/env' || interpA === '/usr/bin/env') && tokens[1]) {
    const targetName = tokens[1] === '-S' ? tokens[2] : tokens[1];
    const resolved = targetName ? resolveOnPath(targetName, env) : null;
    return [interpA, resolved ?? interpA];
  }
  return [interpA, interpA];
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
  const tmpRoot = realpathIfExists(tmpdir());
  const workspace = realpathSync(input.workspace);
  const programLink = resolve(input.executable);
  const programReal = realpathSync(programLink);
  const [interpA, interpB] = shebangInterpreters(programReal, input.env);

  const params: Record<string, string> = {
    HOME: home,
    TMPROOT: tmpRoot,
    PROGRAM_LINK: programLink,
    INTERP_A: interpA,
    INTERP_B: interpB,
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
