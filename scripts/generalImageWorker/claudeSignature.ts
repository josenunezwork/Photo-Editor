/** On macOS every Claude that Anthropic signed is approved: the system checks the signature, then the version is read. */
import { execFile } from 'node:child_process';
import { realpath, stat } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { CLAUDE_CLI_PROFILE, executableIdentity, recheckClaudeExecutable, type VerifiedClaudeExecutable } from './claudeCliProcess';

const SIGNED_BY_ANTHROPIC = '=anchor apple generic and identifier "com.anthropic.claude-code" and certificate leaf[subject.OU] = "Q6L2SF6YDW"';
const CHECK_TIMEOUT_MS = 10_000;

export type ClaudeRefusal = 'not-signed' | 'too-old' | 'version-unknown';
const REFUSED: Readonly<Record<ClaudeRefusal, string>> = Object.freeze({
  'not-signed': 'The Claude CLI is not from Anthropic: macOS found no valid Anthropic signature on it, so nothing was sent to it. Install Claude Code from Anthropic.',
  'too-old': `The Claude CLI is too old for this engine, which needs ${CLAUDE_CLI_PROFILE.version} or newer. Update it (claude update).`,
  'version-unknown': 'The Claude CLI was updated and names its version in a way this engine does not know yet, so nothing was sent to it.',
});
export class ClaudeExecutableRefusedError extends Error {
  constructor(readonly refusal: ClaudeRefusal) { super(REFUSED[refusal]); this.name = 'ClaudeExecutableRefusedError'; }
}

export interface ClaudeSignaturePort {
  /** False only when the system said no; a check that could not run rejects. */
  readonly signedByAnthropic: (file: string, signal: AbortSignal, timeoutMs: number) => Promise<boolean>;
  readonly versionLine: (file: string, signal: AbortSignal, timeoutMs: number) => Promise<string>;
}

function run(file: string, args: readonly string[], signal: AbortSignal, timeout: number): Promise<Readonly<{ code: number; stdout: string }>> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { cwd: '/', env: { DISABLE_AUTOUPDATER: '1' }, signal, timeout, killSignal: 'SIGKILL', maxBuffer: 65_536 }, (error, stdout) => {
      if (!error) resolve({ code: 0, stdout });
      else if (typeof error.code === 'number' && !error.killed) resolve({ code: error.code, stdout });
      // Without the cause: a missing codesign must not read as a missing Claude.
      else reject(new Error('The planner executable could not be checked.'));
    }).stdin?.end();
  });
}

export const MACOS_CLAUDE_SIGNATURE: ClaudeSignaturePort = Object.freeze({
  async signedByAnthropic(file, signal, timeoutMs) {
    const { code } = await run('/usr/bin/codesign', ['--verify', '--strict', '-R', SIGNED_BY_ANTHROPIC, file], signal, timeoutMs);
    if (code !== 0 && code !== 1 && code !== 3) throw new Error('The planner executable could not be checked.');
    return code === 0;
  },
  async versionLine(file, signal, timeoutMs) {
    const { code, stdout } = await run(file, ['--version'], signal, timeoutMs);
    return code === 0 ? stdout : '';
  },
} satisfies ClaudeSignaturePort);

const versionParts = (version: string) => version.split('.').map(Number);
export function isClaudeVersionBelow(version: string, floor: string): boolean {
  const left = versionParts(version), right = versionParts(floor), at = left.findIndex((part, index) => part !== right[index]);
  return at >= 0 && left[at]! < right[at]!;
}

export async function verifySignedClaude(path: string, signal: AbortSignal, deadline: number, port: ClaudeSignaturePort): Promise<VerifiedClaudeExecutable> {
  if (!isAbsolute(path)) throw new Error('The planner executable path must be absolute.');
  const left = () => {
    const ms = Math.min(CHECK_TIMEOUT_MS, Math.floor(deadline - performance.now()));
    if (signal.aborted || ms < 1) throw new Error('The planner operation was cancelled.');
    return ms;
  };
  left();
  const target = await realpath(path), file = await stat(target);
  if (!file.isFile() || (file.mode & 0o111) === 0) throw new ClaudeExecutableRefusedError('not-signed');
  const checked = { path: target, requestedPath: path, identity: executableIdentity(file) };
  if (!await port.signedByAnthropic(target, signal, left())) throw new ClaudeExecutableRefusedError('not-signed');
  // The version line runs the file, so it must still be the one whose signature was good.
  await recheckClaudeExecutable(checked, signal, deadline);
  const signedVersion = /^(\d{1,6}\.\d{1,6}\.\d{1,6})(?![\d.])/.exec(await port.versionLine(target, signal, left()))?.[1];
  await recheckClaudeExecutable(checked, signal, deadline);
  if (signedVersion === undefined) throw new ClaudeExecutableRefusedError('version-unknown');
  if (isClaudeVersionBelow(signedVersion, CLAUDE_CLI_PROFILE.version)) throw new ClaudeExecutableRefusedError('too-old');
  return Object.freeze({ ...checked, signedVersion });
}
