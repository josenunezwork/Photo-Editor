/** Shared macOS sandbox-exec launcher used by lockedPython.ts and lockedAgy.ts. */
import { existsSync } from 'node:fs';

export const MAC_SANDBOX_EXEC = '/usr/bin/sandbox-exec';

export function hasMacSandbox(sandboxExecPath = MAC_SANDBOX_EXEC): boolean {
  return process.platform === 'darwin' && existsSync(sandboxExecPath);
}

export interface MacSandboxLaunch {
  readonly command: string;
  readonly args: readonly string[];
}

export function wrapWithMacSandbox(input: Readonly<{
  profilePath: string;
  params: Readonly<Record<string, string>>;
  run: readonly [string, ...string[]];
  sandboxExecPath?: string;
}>): MacSandboxLaunch {
  const sandbox = input.sandboxExecPath ?? MAC_SANDBOX_EXEC;
  const paramArgs = Object.entries(input.params).flatMap(([name, value]) => ['-D', `${name}=${value}`]);
  return {
    command: sandbox,
    args: [...paramArgs, '-f', input.profilePath, ...input.run],
  };
}
