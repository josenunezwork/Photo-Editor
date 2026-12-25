import { chmod, mkdtemp, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AGY_CLI_INACTIVITY_TIMEOUT_MS, createAgyAcpWarmRunner, runAgyCliProcess, type VerifiedClaudeExecutable } from './agyCliProcess';
import { admitAgyStream } from './agyCliProtocol';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';

const childStderr = vi.hoisted(() => new Map<number, Readable>());
vi.mock('node:child_process', async importOriginal => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return {
    ...actual,
    spawn: (...args: Parameters<typeof actual.spawn>) => {
      const child = actual.spawn(...args);
      const { pid, stderr } = child;
      if (pid !== undefined && stderr) {
        childStderr.set(pid, stderr);
        child.once('close', () => { childStderr.delete(pid); });
      }
      return child;
    },
  };
});

// The child acknowledges the RPC stage on stderr, outside the ACP transcript.
function abortWhenFixtureIsReady(controller: AbortController) {
  return (pid: number) => {
    childStderr.get(pid)?.once('data', () => controller.abort());
  };
}

const roots: string[] = [];
async function fixture(body: string): Promise<VerifiedClaudeExecutable> {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'gia-agy-fixture-'));
  roots.push(root);
  const path = join(root, 'fake-agy');
  await writeFile(path, `#!${process.execPath}\n${body}`);
  await chmod(path, 0o700);
  const s = await stat(path);
  return { path, requestedPath: path, identity: [s.dev, s.ino, s.size, s.mtimeMs, s.ctimeMs, s.mode].join(':') };
}

afterEach(async () => {
  vi.unstubAllEnvs();
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

const invoke = (
  executable: VerifiedClaudeExecutable,
  overrides: Partial<Parameters<typeof runAgyCliProcess>[0]> = {},
  controller = new AbortController(),
  duration = 6000,
) => runAgyCliProcess({
  executable,
  model: 'gemini-4-neon-high',
  effort: 'high',
  systemAppend: 'no tools',
  promptBlocks: [{ type: 'text', text: 'hello' }, { type: 'image', mimeType: 'image/png', data: 'YWJj' }],
  deadline: performance.now() + duration,
  ...overrides,
}, controller.signal);

describe('Agy process owner', () => {

  it('collects an aborted process and kills the entire process group on deadline', async () => {
    const sleeper = await fixture('setInterval(()=>{},1000)');
    const controller = new AbortController();
    const aborted = await invoke(sleeper, { onStart: () => controller.abort() }, controller, 6000);
    expect(aborted.receipt).toMatchObject({ failure: 'aborted', groupAbsent: true, workspaceRemoved: true });

    const spawner = await fixture("require('node:child_process').spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});setInterval(()=>{},1000)");
    const timedOut = await invoke(spawner, {}, new AbortController(), 5500);
    expect(timedOut.receipt).toMatchObject({ failure: 'deadline', groupAbsent: true, workspaceRemoved: true });
  }, 180_000);
});

describe('Agy warm ACP server runner', () => {
  const sampleRequest: GeneralImageModelRequest = {
    version: GENERAL_IMAGE_PROTOCOL,
    taskId: 'task-warm',
    intentEpoch: 0,
    role: 'planner',
    routingPolicyId: 'a'.repeat(64),
    routing: { route: 'routine', reason: 'routine' },
    maxModelCostMicros: 210_000,
    planAllowed: true,
    goal: 'Recolor the chair',
    assets: [{ id: 'source', name: 'source', role: 'source', width: 1, height: 1 }],
    journal: [],
    previews: [],
    feedback: '',
    shareEvidence: false,
    remainingInspections: 4,
    observations: [],
    userDirections: [],
    previousProgram: null,
    remainingExperiments: 8,
    imageServicesAllowed: false,
    maxImageCostMicros: 0,
    requirements: [{ id: 'req-1', text: 'Recolor the chair.', status: 'open' }],
    step: 1,
  };

  it('respawns the warm server when a turn hangs during session/close', async () => {
    const executable = await fixture(`
      const rl = require('node:readline').createInterface({ input: process.stdin });
      let nextSess = 0;
      rl.on('line', line => {
        const msg = JSON.parse(line);
        if (msg.method === 'initialize') {
          console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } }));
        } else if (msg.method === 'session/new') {
          console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 's-' + (++nextSess), configOptions: [] } }));
        } else if (msg.method === 'session/set_model') {
          console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: {} }));
        } else if (msg.method === 'session/close') {
          // Intentionally hang on the first turn's close (when prompt was 'hang-close').
          if (globalThis.shouldHangClose) return;
          console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: {} }));
        } else if (msg.method === 'session/prompt') {
          const text = msg.params.prompt[0].text;
          if (text === 'hang-close') globalThis.shouldHangClose = true;
          const payload = JSON.stringify({ proposal: { kind: 'finish', outcome: 'partial', summary: String(process.pid), unmet: ['none'] } });
          console.log(JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: msg.params.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: payload } } } }));
          console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn', usage: { inputTokens: 10, outputTokens: 10 } } }));
        }
      });
    `);

    const runner = createAgyAcpWarmRunner();
    try {
      const hung = await runner.runTurn({
        executable,
        model: 'gemini-4-neon-low',
        effort: 'low',
        systemAppend: 'no tools',
        promptBlocks: [{ type: 'text', text: 'hang-close' }],
        deadline: performance.now() + 9000,
      }, new AbortController().signal);
      expect(hung.receipt).toMatchObject({ failure: 'protocol-error', groupAbsent: true, workspaceRemoved: true });
      const hungPid = hung.receipt.pid!;

      const fresh = await runner.runTurn({
        executable,
        model: 'gemini-4-neon-low',
        effort: 'low',
        systemAppend: 'no tools',
        promptBlocks: [{ type: 'text', text: 'ok' }],
        deadline: performance.now() + 9000,
      }, new AbortController().signal);
      expect(fresh.receipt).toMatchObject({ failure: null, exitCode: 0, groupAbsent: true, workspaceRemoved: true });
      expect(fresh.receipt.pid).not.toBe(hungPid);
    } finally {
      await runner.close();
    }
  }, 180_000);

  it('defaults the inactivity watchdog to 120 s, aborts a silent hung turn, and lets a slow-streaming turn finish', async () => {
    expect(AGY_CLI_INACTIVITY_TIMEOUT_MS).toBe(120_000);
    const executable = await fixture(`
      const rl = require('node:readline').createInterface({ input: process.stdin });
      let nextSess = 0;
      rl.on('line', line => {
        const msg = JSON.parse(line);
        if (msg.method === 'initialize') {
          console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } }));
        } else if (msg.method === 'session/new') {
          console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 's-' + (++nextSess), configOptions: [] } }));
        } else if (msg.method === 'session/set_model' || msg.method === 'session/close') {
          console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: {} }));
        } else if (msg.method === 'session/prompt') {
          const text = msg.params.prompt[0].text;
          const sid = msg.params.sessionId;
          if (text === 'silent-hang') {
            // Stay silent without responding to prompt.
            return;
          }
          // Slow-streaming thinking + message chunks every 100 ms across 600 ms (> 350 ms inactivity window).
          const payload = JSON.stringify({ proposal: { kind: 'finish', outcome: 'partial', summary: 'Streamed.', unmet: ['none'] } });
          let tick = 0;
          const timer = setInterval(() => {
            tick += 1;
            if (tick <= 5) {
              console.log(JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: sid, update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: '.' } } } }));
            } else {
              clearInterval(timer);
              console.log(JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: sid, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: payload } } } }));
              console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn', usage: { inputTokens: 20, outputTokens: 15, thoughtTokens: 5 } } }));
            }
          }, 100);
        }
      });
    `);

    const runner = createAgyAcpWarmRunner();
    try {
      const hung = await runner.runTurn({
        executable,
        model: 'gemini-4-neon-low',
        effort: 'low',
        systemAppend: 'no tools',
        promptBlocks: [{ type: 'text', text: 'silent-hang' }],
        deadline: performance.now() + 8000,
        inactivityTimeoutMs: 350,
      }, new AbortController().signal);
      expect(hung.receipt).toMatchObject({ failure: 'inactivity', groupAbsent: true, workspaceRemoved: true });
      expect(hung.receipt.seconds).toBeLessThan(3);

      const streamed = await runner.runTurn({
        executable,
        model: 'gemini-4-neon-low',
        effort: 'low',
        systemAppend: 'no tools',
        promptBlocks: [{ type: 'text', text: 'slow-stream' }],
        deadline: performance.now() + 8000,
        inactivityTimeoutMs: 350,
      }, new AbortController().signal);
      expect(streamed.receipt).toMatchObject({ failure: null, exitCode: 0, groupAbsent: true, workspaceRemoved: true });
      expect(streamed.receipt.seconds).toBeGreaterThanOrEqual(0.5);
      const admitted = admitAgyStream(streamed.stdout, sampleRequest, 64_000, 8192, streamed.expectedIds);
      expect(admitted.error).toBeNull();
      expect(admitted.diagnostic.thoughtChunks).toBe(5);
    } finally {
      await runner.close();
    }
  }, 180_000);

  it('reaps the entire warm server process group when aborted during session/new or on a hung session/close', async () => {
    const hungNewExecutable = await fixture(`
      const { spawn } = require('node:child_process');
      const rl = require('node:readline').createInterface({ input: process.stdin });
      // Spawn a grandchild in the same process group and ignore stdin EOF so teardown must signal the group.
      spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
      setInterval(() => {}, 1000);
      rl.on('line', line => {
        const msg = JSON.parse(line);
        if (msg.method === 'initialize') {
          console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } }));
        } else if (msg.method === 'session/new') {
          process.stderr.write('session/new received');
          // Leave the RPC pending so abort has to reap the process group.
        }
      });
    `);

    const hungPromptAndCloseExecutable = await fixture(`
      const { spawn } = require('node:child_process');
      const rl = require('node:readline').createInterface({ input: process.stdin });
      spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
      setInterval(() => {}, 1000);
      rl.on('line', line => {
        const msg = JSON.parse(line);
        if (msg.method === 'initialize') {
          console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } }));
        } else if (msg.method === 'session/new') {
          console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'stuck-1', configOptions: [] } }));
        } else if (msg.method === 'session/set_model') {
          console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: {} }));
        } else if (msg.method === 'session/prompt') {
          process.stderr.write('prompt received');
        }
        // Intentionally ignore session/prompt, session/cancel, and session/close.
      });
    `);

    const runner1 = createAgyAcpWarmRunner();
    try {
      const abortCtrl = new AbortController();
      const aborted = await runner1.runTurn({
        executable: hungNewExecutable,
        model: 'gemini-4-neon-low',
        effort: 'low',
        systemAppend: 'no tools',
        promptBlocks: [{ type: 'text', text: 'abort-during-new' }],
        deadline: performance.now() + 8000,
        onStart: abortWhenFixtureIsReady(abortCtrl),
      }, abortCtrl.signal);
      expect(aborted.receipt).toMatchObject({ failure: 'aborted', groupAbsent: true, workspaceRemoved: true });
      const reapedPid = aborted.receipt.pid!;
      expect(reapedPid).toBeGreaterThan(0);
      expect(() => process.kill(-reapedPid, 0)).toThrow();
    } finally {
      await runner1.close().catch(() => undefined);
    }

    const runner2 = createAgyAcpWarmRunner();
    try {
      const abortCtrl = new AbortController();
      const aborted = await runner2.runTurn({
        executable: hungPromptAndCloseExecutable,
        model: 'gemini-4-neon-low',
        effort: 'low',
        systemAppend: 'no tools',
        promptBlocks: [{ type: 'text', text: 'abort-hung-close' }],
        deadline: performance.now() + 8000,
        onStart: abortWhenFixtureIsReady(abortCtrl),
      }, abortCtrl.signal);
      expect(aborted.receipt).toMatchObject({ failure: 'aborted', groupAbsent: true, workspaceRemoved: true });
      const reapedPid = aborted.receipt.pid!;
      expect(reapedPid).toBeGreaterThan(0);
      expect(() => process.kill(-reapedPid, 0)).toThrow();
    } finally {
      await runner2.close().catch(() => undefined);
    }
  }, 180_000);
});
