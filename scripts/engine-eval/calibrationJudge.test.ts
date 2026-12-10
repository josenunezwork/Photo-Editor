import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { CodexProcessResult } from '../generalImageWorker/codexCliProcess';
import { codexCalibrationFailure } from './calibrationJudge';

// The two calibration runners halt at once when a judge error names a limit; read their guards from source.
function haltGuard(file: string): RegExp {
  const source = readFileSync(join(__dirname, file), 'utf8');
  const match = /\/(rate\.limit[^/]*)\/i\.test\(/.exec(source);
  if (!match) throw new Error(`No halt guard in ${file}.`);
  return new RegExp(match[1]!, 'i');
}
const guards = [haltGuard('rejudge.ts'), haltGuard('judgeAgreement.ts')];

function failed(extra: Partial<CodexProcessResult>): CodexProcessResult {
  return {
    stdout: new Uint8Array(), lastMessage: new Uint8Array(), ...extra,
    receipt: {
      pid: 1, exitCode: 1, seconds: 1, stdoutBytes: 0, stderrBytes: 0, lastMessageBytes: 0, signalFailures: 0,
      groupAbsent: true, workspaceRemoved: true, retainedWorkspace: null, failure: null,
    },
  };
}

describe('codexCalibrationFailure', () => {
  it.each([
    ['a used-up usage limit', { usageLimited: true as const }],
    ['a billing 402', { providerHttpStatus: 402 }],
    ['a rate limit 429', { providerHttpStatus: 429 }],
  ])('names %s so both calibration runners halt at once', (_name, extra) => {
    const message = codexCalibrationFailure(failed(extra));
    for (const guard of guards) expect(guard.test(message), `${guard} on ${message}`).toBe(true);
  });

  it('leaves an ordinary failed turn to the consecutive-failure count', () => {
    const message = codexCalibrationFailure(failed({}));
    expect(message).toBe('Codex judge failed (exit).');
    for (const guard of guards) expect(guard.test(message)).toBe(false);
  });
});
