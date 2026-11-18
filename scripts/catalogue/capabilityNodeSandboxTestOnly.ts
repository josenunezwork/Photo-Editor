/**
 * Test-only Node child-process security-probe entry for `project-capability-v1`.
 *
 * Never imported by production code (`capabilityCompiler.policy.test.ts` guards every non-test
 * file under `src/` and `scripts/` against importing this module or referencing its option names).
 * Injects adversarial VM source into the exact production session lifecycle in
 * `capabilityNodeSandbox.ts` so framing, kill, respawn, and reply handling never drift from what
 * ships.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  validateWorkerReplyEnvelope,
  type CapabilityDefinition,
} from '@/lib/automation/generalImage/capability/capabilityProtocol';
import {
  buildCapabilityWorkerSourceForSecurityTest,
  type CapabilitySecurityTestOptions,
} from '@/lib/automation/generalImage/capability/capabilitySandboxTestOnly';
import {
  buildCapabilityChildNodeArgs,
  createParentStdoutFrameReader,
  nextRandomCapabilityRunId,
  openNodeCapabilitySandboxWithVmSourceForTestOnly,
  type CapabilityNodeSession,
} from './capabilityNodeSandbox';

export interface CapabilityNodeSecurityTestOptions extends CapabilitySecurityTestOptions {
  readonly nodeExecPath?: string;
}

export function openNodeCapabilitySandboxForSecurityTest(
  def: CapabilityDefinition,
  options?: CapabilityNodeSecurityTestOptions,
): CapabilityNodeSession {
  const vmScriptSource = buildCapabilityWorkerSourceForSecurityTest(def, 'node', options);
  return openNodeCapabilitySandboxWithVmSourceForTestOnly(def, vmScriptSource, {
    freshWorkerPerRun: options?.freshWorkerPerRun,
    nodeExecPath: options?.nodeExecPath,
  });
}

function encodeTestReplyFrame(headerObj: Record<string, unknown>, payload?: Uint8Array): Buffer {
  const headerBuf = Buffer.from(JSON.stringify(headerObj), 'utf8');
  const payloadLen = payload ? payload.byteLength : 0;
  const prefix = Buffer.allocUnsafe(8);
  prefix.writeUInt32BE(headerBuf.byteLength >>> 0, 0);
  prefix.writeUInt32BE(payloadLen >>> 0, 4);
  return payloadLen > 0
    ? Buffer.concat([prefix, headerBuf, Buffer.from(payload!.buffer, payload!.byteOffset, payload!.byteLength)])
    : Buffer.concat([prefix, headerBuf]);
}

export interface NodeChildEnvironmentProbeReport {
  readonly childCwd: string;
  readonly envKeys: readonly string[];
  readonly initIdWasRandom: boolean;
  readonly runIdsWereRandomAndDistinct: boolean;
  readonly forgedNextRunReplyRejected: boolean;
  readonly sequentialIdReplyRejected: boolean;
  readonly strayIdleStdoutKilledChild: boolean;
  readonly oversizedReplyBufferRejected: boolean;
}

/**
 * Security-test probe that spawns real children with the production child flags/temp cwd/frame reader
 * to prove neutral cwd, empty env, random reply ids, buffer cap, and rejection of forged/stray replies.
 */
export async function probeNodeChildEnvironmentForSecurityTest(
  def: CapabilityDefinition,
  nodeExecPath?: string,
): Promise<NodeChildEnvironmentProbeReport> {
  // 1. Verify temp cwd, empty env after bootstrap scrubbing, and random ids
  const execPath = nodeExecPath ?? process.execPath;
  const tempDir = mkdtempSync(join(tmpdir(), 'gimpshop-cap-envprobe-'));
  let childCwd = '';
  let envKeys: string[] = [];
  try {
    const baseArgs = buildCapabilityChildNodeArgs(def.limits.maxMemoryBytes, execPath);
    const bootstrap = baseArgs[baseArgs.length - 1]!;
    const suffix = `;(() => { process.stderr.write('ENV_CWD=' + JSON.stringify({ cwd: process.cwd(), env: Object.keys(process.env) }) + '\\n'); process.exit(0); })();`;
    const proc = spawn(execPath, [...baseArgs.slice(0, -1), bootstrap + suffix], {
      cwd: tempDir,
      env: {},
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const stderr = await new Promise<string>((resolveOut, rejectOut) => {
      let buf = '';
      proc.stderr.on('data', (c: Buffer) => { buf += c.toString('utf8'); });
      proc.on('error', rejectOut);
      proc.on('exit', () => resolveOut(buf));
    });
    const line = stderr.split('\n').find((l) => l.startsWith('ENV_CWD='));
    if (!line) throw new Error(`Missing ENV_CWD line: ${stderr}`);
    const parsed = JSON.parse(line.slice('ENV_CWD='.length)) as { cwd: string; env: string[] };
    childCwd = parsed.cwd;
    envKeys = parsed.env;
  } finally {
    try { rmSync(tempDir, { recursive: true, force: true }); } catch { /* teardown is best-effort: the target may already be gone */ }
  }

  const initId = nextRandomCapabilityRunId();
  const runId1 = nextRandomCapabilityRunId();
  const runId2 = nextRandomCapabilityRunId();
  const initIdWasRandom = initId > 1_000;
  const runIdsWereRandomAndDistinct =
    runId1 !== initId && runId2 !== runId1 && runId2 !== runId1 + 1 && runId1 > 1_000 && runId2 > 1_000;

  // 2. Forged next-run reply appended right after a valid reply frame -> must be fatal ('capability-stray-stdout')
  let forgedNextRunReplyRejected = false;
  {
    let fatalReason = '';
    const reader = createParentStdoutFrameReader({
      onFrame: () => {},
      onFatal: (reason) => { fatalReason = reason; },
    });
    reader.beginReply(1024);
    const validFrame = encodeTestReplyFrame(
      { id: runId1, ok: true, kind: def.outputKind, usedBytes: 16, fuelRemaining: 100 },
      new Uint8Array(16),
    );
    const forgedNextFrame = encodeTestReplyFrame(
      { id: runId1 + 1, ok: true, kind: def.outputKind, usedBytes: 16, fuelRemaining: 100 },
      new Uint8Array(16),
    );
    reader.push(Buffer.concat([validFrame, forgedNextFrame]));
    forgedNextRunReplyRejected = fatalReason === 'capability-stray-stdout';
  }

  // 3. Forged reply with guessed sequential id (1 or runId1 + 1) instead of random runId2 -> rejected by envelope check
  let sequentialIdReplyRejected = false;
  {
    const guessedPayload = new Uint8Array(16);
    const envCheck = validateWorkerReplyEnvelope(
      {
        id: runId1 + 1,
        ok: true,
        kind: def.outputKind,
        buffer: guessedPayload.buffer,
        usedBytes: 16,
        fuelRemaining: 100,
      },
      runId2,
      def.outputKind,
      1024 * 1024,
    );
    sequentialIdReplyRejected = !envCheck.valid;
  }

  // 4. Stray bytes arriving on stdout while child is idle between runs -> fatal ('capability-stray-stdout')
  let strayIdleStdoutKilledChild = false;
  {
    let fatalReason = '';
    const reader = createParentStdoutFrameReader({
      onFrame: () => {},
      onFatal: (reason) => { fatalReason = reason; },
    });
    // Idle (beginReply not called)
    reader.push(Buffer.from('stray-forged-bytes'));
    strayIdleStdoutKilledChild = fatalReason === 'capability-stray-stdout';
  }

  // 5. Oversized reply stream exceeding parent read buffer cap -> fatal ('capability-reply-buffer-exceeded')
  let oversizedReplyBufferRejected = false;
  {
    let fatalReason = '';
    const reader = createParentStdoutFrameReader({
      onFrame: () => {},
      onFatal: (reason) => { fatalReason = reason; },
    });
    reader.beginReply(256); // max buffer = 8 + 4096 + 256 = 4360 bytes
    reader.push(Buffer.alloc(5000));
    oversizedReplyBufferRejected = fatalReason === 'capability-reply-buffer-exceeded';
  }

  return {
    childCwd,
    envKeys,
    initIdWasRandom,
    runIdsWereRandomAndDistinct,
    forgedNextRunReplyRejected,
    sequentialIdReplyRejected,
    strayIdleStdoutKilledChild,
    oversizedReplyBufferRejected,
  };
}
