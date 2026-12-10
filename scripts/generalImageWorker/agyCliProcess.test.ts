import { createHash } from 'node:crypto';
import { chmod, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AGY_CLI_INACTIVITY_TIMEOUT_MS,
  AGY_CLI_PROFILE,
  agyCliArguments,
  createAgyAcpWarmRunner,
  runAgyCliProcess,
  verifyAgyExecutable,
  type VerifiedClaudeExecutable,
} from './agyCliProcess';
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
  it('builds sandboxed ACP arguments with telemetry disabled, without --dangerously-skip-permissions, and rejects invalid model/effort', () => {
    const args = agyCliArguments({ model: 'gemini-4-neon-low', effort: 'low' });
    expect(args).toEqual(['acp', '--stdio', '--sandbox', '--include-default-customizations=false', '--disable-telemetry']);
    expect(args).not.toContain('--dangerously-skip-permissions');
    expect(() => agyCliArguments({ model: '--bad', effort: 'high' })).toThrow();
    expect(() => agyCliArguments({ model: 'BAD UPPER', effort: 'high' })).toThrow();
    expect(() => agyCliArguments({ model: 'gemini-4-neon-high', effort: 'turbo' as never })).toThrow();
  });

  it('uses a read-only 0o500 empty workspace, strips provider keys, freezes auto-updates, omits plan mode, and passes image blocks', async () => {
    for (const key of ['OPENAI_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'ANTHROPIC_API_KEY', 'NODE_OPTIONS']) {
      vi.stubEnv(key, 'fixture-secret');
    }
    const executable = await fixture(`
      const fs = require('node:fs');
      const rl = require('node:readline').createInterface({ input: process.stdin });
      const seen = [];
      let writeBlocked = false;
      try { fs.writeFileSync(process.cwd() + '/x.txt', 'no'); } catch { writeBlocked = true; }
      const leaked = ['OPENAI_API_KEY','GEMINI_API_KEY','GOOGLE_API_KEY','ANTHROPIC_API_KEY','NODE_OPTIONS'].filter(k => process.env[k]);
      rl.on('line', line => {
        const msg = JSON.parse(line);
        seen.push(msg);
        if (msg.method === 'initialize') {
          console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } }));
        } else if (msg.method === 'session/new') {
          console.log(JSON.stringify({
            jsonrpc: '2.0', id: msg.id,
            result: {
              sessionId: 'sess-1',
              configOptions: [
                { id: 'mode', currentValue: 'default', options: [{ value: 'default' }, { value: 'plan' }] },
                { id: 'thought_level', currentValue: 'high', options: [{ value: 'low' }, { value: 'medium' }, { value: 'high' }] },
              ],
            },
          }));
        } else if (msg.method === 'session/set_model') {
          console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: {} }));
        } else if (msg.method === 'session/set_config_option') {
          console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { configOptions: [] } }));
        } else if (msg.method === 'session/prompt') {
          const summary = {
            argv: process.argv.slice(2),
            cwd: process.cwd(),
            mode: fs.statSync(process.cwd()).mode & 0o777,
            writeBlocked,
            leaked,
            disableAutoUpdate: process.env.AGY_CLI_DISABLE_AUTO_UPDATE,
            methods: seen.map(m => m.method),
            modelId: seen.find(m => m.method === 'session/set_model').params.modelId,
            modeSet: seen.find(m => m.method === 'session/set_config_option' && m.params.configId === 'mode')?.params.value ?? null,
            effortSet: seen.find(m => m.method === 'session/set_config_option' && m.params.configId === 'thought_level')?.params.value ?? null,
            promptBlocks: msg.params.prompt,
          };
          console.log(JSON.stringify({
            jsonrpc: '2.0', method: 'session/update',
            params: { sessionId: 'sess-1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: JSON.stringify(summary) } } },
          }));
          console.log(JSON.stringify({
            jsonrpc: '2.0', id: msg.id,
            result: { stopReason: 'end_turn', usage: { inputTokens: 100, outputTokens: 10, cachedReadTokens: 0, cachedWriteTokens: 0, totalTokens: 110 } },
          }));
        }
      });
    `);

    const result = await invoke(executable, { model: 'gemini-4-carbon-high', effort: 'medium' });
    expect(result.receipt).toMatchObject({ failure: null, exitCode: 0, groupAbsent: true, workspaceRemoved: true, permissionDenials: 0 });
    const frames = Buffer.from(result.stdout).toString('utf8').trim().split('\n').map(l => JSON.parse(l));
    const chunk = frames.find(f => f.method === 'session/update').params.update.content.text;
    const observedPayload = JSON.parse(chunk);
    expect(observedPayload).toMatchObject({
      argv: ['acp', '--stdio', '--sandbox', '--include-default-customizations=false', '--disable-telemetry'],
      mode: 0o500,
      writeBlocked: true,
      leaked: [],
      disableAutoUpdate: 'true',
      methods: ['initialize', 'session/new', 'session/set_model', 'session/set_config_option', 'session/prompt'],
      modelId: 'gemini-4-carbon-high',
      modeSet: null,
      effortSet: 'medium',
      promptBlocks: [{ type: 'text', text: 'hello' }, { type: 'image', mimeType: 'image/png', data: 'YWJj' }],
    });
    await expect(stat(observedPayload.cwd)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('denies every session/request_permission from the ACP server and records permissionDenials', async () => {
    const executable = await fixture(`
      const rl = require('node:readline').createInterface({ input: process.stdin });
      let permAnswer = null;
      rl.on('line', line => {
        const msg = JSON.parse(line);
        if (msg.method === 'initialize') console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } }));
        else if (msg.method === 'session/new') console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'sess-1', configOptions: [] } }));
        else if (msg.method === 'session/set_model') console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: {} }));
        else if (msg.method === 'session/prompt') {
          console.log(JSON.stringify({
            jsonrpc: '2.0', id: 'perm-1', method: 'session/request_permission',
            params: { sessionId: 'sess-1', toolCall: { name: 'run_command' }, options: [{ optionId: 'allow', kind: 'allow_once' }, { optionId: 'deny', kind: 'reject_once' }] },
          }));
        } else if (msg.id === 'perm-1') {
          permAnswer = msg.result;
          console.log(JSON.stringify({
            jsonrpc: '2.0', method: 'session/update',
            params: { sessionId: 'sess-1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: JSON.stringify(permAnswer) } } },
          }));
          console.log(JSON.stringify({ jsonrpc: '2.0', id: 6, result: { stopReason: 'end_turn', usage: { inputTokens: 10, outputTokens: 5 } } }));
        }
      });
    `);
    const result = await invoke(executable);
    expect(result.receipt).toMatchObject({ failure: null, permissionDenials: 1, groupAbsent: true, workspaceRemoved: true });
    const frames = Buffer.from(result.stdout).toString('utf8').trim().split('\n').map(l => JSON.parse(l));
    const reply = JSON.parse(frames.find(f => f.method === 'session/update').params.update.content.text);
    expect(reply).toEqual({ outcome: { outcome: 'selected', optionId: 'deny' } });
  });

  it('pins AGY_CLI_PROFILE to agy 1.5.15 and verifies executable digest and exact --version line', async () => {
    expect(AGY_CLI_PROFILE).toEqual({
      version: '1.5.15',
      versionLine: '1.5.15',
      bytes: 229_617_904,
      sha256: '8097b24de18aba93324ee24d0d3f060906c58ba58562f4f1bd66f380906056a2',
    });
    const executable = await fixture("console.log('1.5.15')");
    const bytes = await readFile(executable.path);
    const profile = { version: '1.5.15', versionLine: '1.5.15', bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
    await expect(verifyAgyExecutable(executable.path, new AbortController().signal, performance.now() + 2000, profile)).resolves.toMatchObject({ path: executable.path });
    await expect(verifyAgyExecutable(executable.path, new AbortController().signal, performance.now() + 2000, { ...profile, sha256: '0'.repeat(64) })).rejects.toThrow();
    await expect(verifyAgyExecutable(executable.path, new AbortController().signal, performance.now() + 2000, { ...profile, versionLine: '1.5.13' })).rejects.toThrow();
  });

  it('collects an aborted process and kills the entire process group on deadline', async () => {
    const sleeper = await fixture('setInterval(()=>{},1000)');
    const controller = new AbortController();
    const aborted = await invoke(sleeper, { onStart: () => controller.abort() }, controller, 6000);
    expect(aborted.receipt).toMatchObject({ failure: 'aborted', groupAbsent: true, workspaceRemoved: true });

    const spawner = await fixture("require('node:child_process').spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});setInterval(()=>{},1000)");
    const timedOut = await invoke(spawner, {}, new AbortController(), 5500);
    expect(timedOut.receipt).toMatchObject({ failure: 'deadline', groupAbsent: true, workspaceRemoved: true });
  }, 10_000);

  it('refuses oversized stdout and classifies auth/quota failures on protocol errors', async () => {
    const flood = await fixture('process.stdout.write(Buffer.alloc(4194305));setInterval(()=>{},1000)');
    const flooded = await invoke(flood);
    expect(flooded.receipt).toMatchObject({ failure: 'output-limit', workspaceRemoved: true });
    expect(flooded.stdout.length).toBe(0);

    const authFail = await fixture(`
      const rl = require('node:readline').createInterface({ input: process.stdin });
      rl.on('line', line => {
        const msg = JSON.parse(line);
        console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: 'authentication required' } }));
      });
    `);
    const authRes = await invoke(authFail);
    expect(authRes.receipt).toMatchObject({ failure: 'protocol-error', workspaceRemoved: true });
    expect(authRes.notSignedIn).toBe(true);
    expect(authRes.stdout.length).toBe(0);

    // Unrelated stderr mentioning bare "oauth" (such as authMethods metadata) is not misclassified as notSignedIn,
    // while explicit "oauth token" / "re-authenticate" failures still map to notSignedIn.
    const benignOauth = await fixture(`
      const rl = require('node:readline').createInterface({ input: process.stdin });
      rl.on('line', line => {
        const msg = JSON.parse(line);
        process.stderr.write('debug: authMethods includes oauth-personal\\n');
        console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: 'internal server error' } }));
      });
    `);
    const benignRes = await invoke(benignOauth);
    expect(benignRes.receipt.failure).toBe('protocol-error');
    expect(benignRes.notSignedIn).toBeUndefined();

    const expiredToken = await fixture(`
      const rl = require('node:readline').createInterface({ input: process.stdin });
      rl.on('line', line => {
        const msg = JSON.parse(line);
        console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: 'OAuth token expired, please re-authenticate' } }));
      });
    `);
    const expiredRes = await invoke(expiredToken);
    expect(expiredRes.receipt.failure).toBe('protocol-error');
    expect(expiredRes.notSignedIn).toBe(true);
  });

  it.each([
    ['RESOURCE_EXHAUSTED: quota exceeded for model group', true],
    ['You have reached your usage limit for this model', true],
    ['rate limit exceeded', false],
    ['Quota exceeded for requests per minute', false],
    ['RESOURCE_EXHAUSTED', false],
    ['Quota exceeded, try again in 30s', false],
  ] as const)('tells a used-up quota from a rate limit: %s', async (message, quota) => {
    const failing = await fixture(`
      const rl = require('node:readline').createInterface({ input: process.stdin });
      rl.on('line', line => {
        const msg = JSON.parse(line);
        console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: ${JSON.stringify(message)} } }));
      });
    `);
    const result = await invoke(failing);
    expect(result.receipt.failure).toBe('protocol-error');
    expect(result.usageLimited).toBe(true);
    expect(result.quotaExhausted).toBe(quota ? true : undefined);
  });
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

  it('reuses one warm ACP server across sequential and concurrent turns, routes updates strictly by sessionId, closes each session, and shuts down cleanly', async () => {
    const executable = await fixture(`
      const rl = require('node:readline').createInterface({ input: process.stdin });
      let nextSess = 0;
      const closedSessions = [];
      const historyBySession = new Map();
      const pendingPrompts = [];
      rl.on('line', line => {
        const msg = JSON.parse(line);
        if (msg.method === 'initialize') {
          console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } }));
        } else if (msg.method === 'session/new') {
          const sid = 'warm-sess-' + (++nextSess);
          historyBySession.set(sid, []);
          console.log(JSON.stringify({
            jsonrpc: '2.0', id: msg.id,
            result: {
              sessionId: sid,
              configOptions: [{ id: 'thought_level', currentValue: 'low', options: [{ value: 'low' }, { value: 'medium' }] }],
            },
          }));
        } else if (msg.method === 'session/set_model') {
          console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: {} }));
        } else if (msg.method === 'session/close') {
          closedSessions.push(msg.params.sessionId);
          historyBySession.delete(msg.params.sessionId);
          console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: {} }));
        } else if (msg.method === 'session/prompt') {
          const sid = msg.params.sessionId;
          const promptText = msg.params.prompt[0].text;
          const priorTurns = historyBySession.get(sid).length;
          historyBySession.get(sid).push(promptText);
          const payload = JSON.stringify({
            proposal: {
              kind: 'finish',
              outcome: 'partial',
              summary: JSON.stringify({ pid: process.pid, sid, promptText, priorTurns, closedSoFar: closedSessions.length }),
              unmet: ['none'],
            },
          });
          if (promptText.startsWith('concurrent-')) {
            pendingPrompts.push({ id: msg.id, sid, payload });
            if (pendingPrompts.length === 2) {
              const [a, b] = pendingPrompts.splice(0, 2);
              // Interleave chunks from both concurrent sessions to prove strict sessionId routing.
              console.log(JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: a.sid, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: a.payload.slice(0, 25) } } } }));
              console.log(JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: b.sid, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: b.payload.slice(0, 25) } } } }));
              console.log(JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: a.sid, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: a.payload.slice(25) } } } }));
              console.log(JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: b.sid, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: b.payload.slice(25) } } } }));
              console.log(JSON.stringify({ jsonrpc: '2.0', id: b.id, result: { stopReason: 'end_turn', usage: { inputTokens: 100, outputTokens: 20 } } }));
              console.log(JSON.stringify({ jsonrpc: '2.0', id: a.id, result: { stopReason: 'end_turn', usage: { inputTokens: 100, outputTokens: 20 } } }));
            }
          } else {
            console.log(JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: sid, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: payload } } } }));
            console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn', usage: { inputTokens: 100, outputTokens: 20 } } }));
          }
        }
      });
    `);

    const runner = createAgyAcpWarmRunner();
    const run = (text: string) => runner.runTurn({
      executable,
      model: 'gemini-4-neon-low',
      effort: 'low',
      systemAppend: 'no tools',
      promptBlocks: [{ type: 'text', text }],
      deadline: performance.now() + 8000,
    }, new AbortController().signal);

    try {
      const turn1 = await run('turn-1');
      const [turn2, turn3] = await Promise.all([run('concurrent-A'), run('concurrent-B')]);
      const turn4 = await run('turn-4');

      const results = [turn1, turn2, turn3, turn4];
      const pids = new Set(results.map(r => r.receipt.pid));
      expect(pids.size).toBe(1);
      const warmPid = turn1.receipt.pid!;
      expect(warmPid).toBeGreaterThan(0);

      const parsed = results.map(r => {
        expect(r.receipt).toMatchObject({ failure: null, exitCode: 0, groupAbsent: true, workspaceRemoved: true });
        const admitted = admitAgyStream(r.stdout, sampleRequest, 64_000, 8192, r.expectedIds);
        expect(admitted.error).toBeNull();
        expect(admitted.proposal?.kind).toBe('finish');
        return JSON.parse((admitted.proposal as { summary: string }).summary) as {
          pid: number; sid: string; promptText: string; priorTurns: number; closedSoFar: number;
        };
      });

      expect(parsed.map(p => p.promptText)).toEqual(['turn-1', 'concurrent-A', 'concurrent-B', 'turn-4']);
      expect(new Set(parsed.map(p => p.sid)).size).toBe(4);
      expect(parsed.every(p => p.priorTurns === 0)).toBe(true);
      // Turn 4 sees that all 3 earlier sessions were explicitly closed.
      expect(parsed[3]!.closedSoFar).toBe(3);

      await runner.close();
      expect(() => process.kill(-warmPid, 0)).toThrow();
    } finally {
      await runner.close().catch(() => undefined);
    }
  }, 15_000);

  it('sends session/cancel during an active prompt and respawns after a protocol error', async () => {
    const executable = await fixture(`
      const rl = require('node:readline').createInterface({ input: process.stdin });
      let nextSess = 0;
      const cancelled = [];
      let activePrompt = null;
      rl.on('line', line => {
        const msg = JSON.parse(line);
        if (msg.method === 'initialize') {
          console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } }));
        } else if (msg.method === 'session/new') {
          console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 's-' + (++nextSess), configOptions: [] } }));
        } else if (msg.method === 'session/set_model') {
          console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: {} }));
        } else if (msg.method === 'session/cancel') {
          cancelled.push(msg.params.sessionId);
          if (activePrompt && activePrompt.sid === msg.params.sessionId) {
            console.log(JSON.stringify({ jsonrpc: '2.0', id: activePrompt.id, result: { stopReason: 'cancelled', usage: { inputTokens: 1, outputTokens: 0 } } }));
            activePrompt = null;
          }
        } else if (msg.method === 'session/close') {
          console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: {} }));
        } else if (msg.method === 'session/prompt') {
          const mode = msg.params.prompt[0].text;
          if (mode === 'hang-abort') {
            activePrompt = { id: msg.id, sid: msg.params.sessionId };
            require('node:fs').writeFileSync(__filename + '.prompt-entered', '');
          } else if (mode === 'proto-error') {
            console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: 'internal failure' } }));
          } else {
            const payload = JSON.stringify({ proposal: { kind: 'finish', outcome: 'partial', summary: JSON.stringify({ pid: process.pid, cancelled }), unmet: ['none'] } });
            console.log(JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: msg.params.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: payload } } } }));
            console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn', usage: { inputTokens: 10, outputTokens: 10 } } }));
          }
        }
      });
    `);

    const runner = createAgyAcpWarmRunner();
    try {
      // 1. Abort an active prompt -> session/cancel + session/close keep the warm server healthy (same pid).
      const abortCtrl = new AbortController();
      const activeTurn = runner.runTurn({
        executable,
        model: 'gemini-4-neon-low',
        effort: 'low',
        systemAppend: 'no tools',
        promptBlocks: [{ type: 'text', text: 'hang-abort' }],
        deadline: performance.now() + 8000,
      }, abortCtrl.signal);
      const [aborted] = await Promise.all([
        activeTurn,
        vi.waitFor(() => stat(`${executable.path}.prompt-entered`), { timeout: 6000 }).finally(() => abortCtrl.abort()),
      ]);
      expect(aborted.receipt).toMatchObject({ failure: 'aborted', workspaceRemoved: true, groupAbsent: true });
      const pidBeforeError = aborted.receipt.pid!;
      expect(pidBeforeError).toBeGreaterThan(0);

      const afterAbort = await runner.runTurn({
        executable,
        model: 'gemini-4-neon-low',
        effort: 'low',
        systemAppend: 'no tools',
        promptBlocks: [{ type: 'text', text: 'ok' }],
        deadline: performance.now() + 8000,
      }, new AbortController().signal);
      expect(afterAbort.receipt.pid).toBe(pidBeforeError);
      const afterAbortAdmitted = admitAgyStream(afterAbort.stdout, sampleRequest, 64_000, 8192, afterAbort.expectedIds);
      const summaryAfterAbort = JSON.parse((afterAbortAdmitted.proposal as { summary: string }).summary) as { pid: number; cancelled: string[] };
      expect(summaryAfterAbort.cancelled).toEqual(['s-1']);

      // 2. Protocol error tears down the warm server and the next turn respawns a fresh pid.
      const errored = await runner.runTurn({
        executable,
        model: 'gemini-4-neon-low',
        effort: 'low',
        systemAppend: 'no tools',
        promptBlocks: [{ type: 'text', text: 'proto-error' }],
        deadline: performance.now() + 8000,
      }, new AbortController().signal);
      expect(errored.receipt).toMatchObject({ failure: 'protocol-error', groupAbsent: true, workspaceRemoved: true });

      const respawned = await runner.runTurn({
        executable,
        model: 'gemini-4-neon-low',
        effort: 'low',
        systemAppend: 'no tools',
        promptBlocks: [{ type: 'text', text: 'ok' }],
        deadline: performance.now() + 8000,
      }, new AbortController().signal);
      expect(respawned.receipt).toMatchObject({ failure: null, exitCode: 0, groupAbsent: true, workspaceRemoved: true });
      expect(respawned.receipt.pid).not.toBe(pidBeforeError);
    } finally {
      await runner.close();
    }
  }, 15_000);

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
  }, 15_000);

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
  }, 15_000);

  it('returns within 50 ms of the final result frame on both warm-server and single-turn paths without waiting for teardown', async () => {
    const warmExecutable = await fixture(`
      const rl = require('node:readline').createInterface({ input: process.stdin });
      // Keep the warm server resident even if idle; runTurn must return without waiting for process exit.
      const keepAlive = setInterval(() => {}, 1000);
      let nextSess = 0;
      rl.on('close', () => clearInterval(keepAlive));
      rl.on('line', line => {
        const msg = JSON.parse(line);
        if (msg.method === 'initialize') {
          console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } }));
        } else if (msg.method === 'session/new') {
          console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'fast-' + (++nextSess), configOptions: [] } }));
        } else if (msg.method === 'session/set_model' || msg.method === 'session/close') {
          console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: {} }));
        } else if (msg.method === 'session/prompt') {
          const emittedAt = Date.now();
          const payload = JSON.stringify({ proposal: { kind: 'finish', outcome: 'partial', summary: String(emittedAt), unmet: ['none'] } });
          console.log(JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: msg.params.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: payload } } } }));
          console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn', usage: { inputTokens: 10, outputTokens: 5 } } }));
        }
      });
    `);

    const runner = createAgyAcpWarmRunner();
    try {
      // Warm up turn 1, then measure turn 2 post-final-frame latency on the resident warm server.
      await runner.runTurn({
        executable: warmExecutable,
        model: 'gemini-4-neon-low',
        effort: 'low',
        systemAppend: 'no tools',
        promptBlocks: [{ type: 'text', text: 'warmup' }],
        deadline: performance.now() + 8000,
      }, new AbortController().signal);

      const warmRes = await runner.runTurn({
        executable: warmExecutable,
        model: 'gemini-4-neon-low',
        effort: 'low',
        systemAppend: 'no tools',
        promptBlocks: [{ type: 'text', text: 'measure' }],
        deadline: performance.now() + 8000,
      }, new AbortController().signal);
      const warmReturnedAt = Date.now();
      expect(warmRes.receipt).toMatchObject({ failure: null, exitCode: 0, groupAbsent: true, workspaceRemoved: true });
      const warmAdmitted = admitAgyStream(warmRes.stdout, sampleRequest, 64_000, 8192, warmRes.expectedIds);
      expect(warmAdmitted.error).toBeNull();
      const warmEmittedAt = Number((warmAdmitted.proposal as { summary: string }).summary);
      expect(warmReturnedAt - warmEmittedAt).toBeLessThan(50);

      // Warm server process is still alive after runTurn returns and is reaped cleanly on runner.close().
      const warmPid = warmRes.receipt.pid!;
      expect(() => process.kill(-warmPid, 0)).not.toThrow();
      await runner.close();
      expect(() => process.kill(-warmPid, 0)).toThrow();
    } finally {
      await runner.close().catch(() => undefined);
    }

    // Single-turn runAgyCliProcess also wakes immediately on the child's close event (< 50 ms from final frame).
    const singleRes = await invoke(warmExecutable, { model: 'gemini-4-neon-low', effort: 'low' });
    const singleReturnedAt = Date.now();
    expect(singleRes.receipt).toMatchObject({ failure: null, exitCode: 0, groupAbsent: true, workspaceRemoved: true });
    const singleAdmitted = admitAgyStream(singleRes.stdout, sampleRequest, 64_000, 8192);
    expect(singleAdmitted.error).toBeNull();
    const singleEmittedAt = Number((singleAdmitted.proposal as { summary: string }).summary);
    expect(singleReturnedAt - singleEmittedAt).toBeLessThan(50);
  }, 15_000);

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
  }, 15_000);

  it('reuses one warm ACP session per sessionKey, sends continuationPromptBlocks only on matching sessionId, isolates keys, and evicts via closeSession or error', async () => {
    const executable = await fixture(`
      const rl = require('node:readline').createInterface({ input: process.stdin });
      let nextSess = 0;
      let setModelCount = 0;
      const closedSessions = [];
      const historyBySession = new Map();
      rl.on('line', line => {
        const msg = JSON.parse(line);
        if (msg.method === 'initialize') {
          console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } }));
        } else if (msg.method === 'session/new') {
          const sid = 'keyed-sess-' + (++nextSess);
          historyBySession.set(sid, []);
          console.log(JSON.stringify({
            jsonrpc: '2.0', id: msg.id,
            result: { sessionId: sid, configOptions: [{ id: 'thought_level', currentValue: 'low', options: [{ value: 'low' }, { value: 'medium' }] }] },
          }));
        } else if (msg.method === 'session/set_model') {
          setModelCount += 1;
          console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: {} }));
        } else if (msg.method === 'session/close') {
          closedSessions.push(msg.params.sessionId);
          historyBySession.delete(msg.params.sessionId);
          console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: {} }));
        } else if (msg.method === 'session/prompt') {
          const sid = msg.params.sessionId;
          const promptText = msg.params.prompt.map(b => b.text ?? '[img]').join('|');
          const history = historyBySession.get(sid);
          const priorTurns = history.length;
          history.push(promptText);
          if (promptText === 'trigger-error') {
            console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: 'boom' } }));
            return;
          }
          const payload = JSON.stringify({
            proposal: {
              kind: 'finish',
              outcome: 'partial',
              summary: JSON.stringify({ sid, promptText, priorTurns, nextSess, setModelCount, closedSessions: [...closedSessions] }),
              unmet: ['none'],
            },
          });
          const usage = priorTurns > 0
            ? { inputTokens: 200, outputTokens: 20, cachedReadTokens: 20000, cachedWriteTokens: 0, totalTokens: 20220 }
            : { inputTokens: 20000, outputTokens: 20, cachedReadTokens: 0, cachedWriteTokens: 0, totalTokens: 20020 };
          console.log(JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: sid, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: payload } } } }));
          console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn', usage } }));
        }
      });
    `);

    const runner = createAgyAcpWarmRunner();
    const parse = (res: Awaited<ReturnType<typeof runner.runTurn>>) => {
      expect(res.receipt).toMatchObject({ failure: null, exitCode: 0, groupAbsent: true, workspaceRemoved: true });
      const admitted = admitAgyStream(res.stdout, sampleRequest, 1_048_576, 65_536, res.expectedIds);
      expect(admitted.error).toBeNull();
      return {
        summary: JSON.parse((admitted.proposal as { summary: string }).summary) as {
          sid: string; promptText: string; priorTurns: number; nextSess: number; setModelCount: number; closedSessions: string[];
        },
        usage: admitted.usage!,
      };
    };

    try {
      // Turn 1: cold session for planner key.
      const t1 = await runner.runTurn({
        executable, model: 'gemini-4-carbon-low', effort: 'low', systemAppend: 'planner',
        sessionKey: 'planner:task-1',
        promptBlocks: [{ type: 'text', text: 'full-turn-1' }],
        deadline: performance.now() + 8000,
      }, new AbortController().signal);
      expect(t1.sessionId).toBe('keyed-sess-1');
      expect(t1.sessionReused).toBeUndefined();
      const p1 = parse(t1);
      expect(p1.summary).toMatchObject({ sid: 'keyed-sess-1', promptText: 'full-turn-1', priorTurns: 0, nextSess: 1, setModelCount: 1, closedSessions: [] });
      expect(p1.usage).toMatchObject({ inputTokens: 20000, cachedInputTokens: 0 });

      // Turn 2: same key + matching expectedSessionId reuses keyed-sess-1 without session/new or session/set_model and sends continuationPromptBlocks.
      const t2 = await runner.runTurn({
        executable, model: 'gemini-4-carbon-low', effort: 'low', systemAppend: 'planner',
        sessionKey: 'planner:task-1',
        expectedSessionId: 'keyed-sess-1',
        promptBlocks: [{ type: 'text', text: 'full-turn-2' }],
        continuationPromptBlocks: [{ type: 'text', text: 'delta-turn-2' }],
        deadline: performance.now() + 8000,
      }, new AbortController().signal);
      expect(t2.sessionId).toBe('keyed-sess-1');
      expect(t2.sessionReused).toBe(true);
      const p2 = parse(t2);
      expect(p2.summary).toMatchObject({ sid: 'keyed-sess-1', promptText: 'delta-turn-2', priorTurns: 1, nextSess: 1, setModelCount: 1, closedSessions: [] });
      expect(p2.usage).toMatchObject({ inputTokens: 20200, cachedInputTokens: 20000 });

      // Turn 3: mismatched expectedSessionId falls back to full promptBlocks even on a warm session.
      const t3 = await runner.runTurn({
        executable, model: 'gemini-4-carbon-low', effort: 'low', systemAppend: 'planner',
        sessionKey: 'planner:task-1',
        expectedSessionId: 'stale-sess-id',
        promptBlocks: [{ type: 'text', text: 'full-turn-3' }],
        continuationPromptBlocks: [{ type: 'text', text: 'delta-turn-3' }],
        deadline: performance.now() + 8000,
      }, new AbortController().signal);
      expect(t3.sessionReused).toBe(true);
      expect(parse(t3).summary).toMatchObject({ sid: 'keyed-sess-1', promptText: 'full-turn-3', priorTurns: 2, nextSess: 1 });

      // Different sessionKey gets its own isolated session.
      const c1 = await runner.runTurn({
        executable, model: 'gemini-4-carbon-low', effort: 'low', systemAppend: 'critic',
        sessionKey: 'critic:task-1:cand-1',
        promptBlocks: [{ type: 'text', text: 'critic-full-1' }],
        deadline: performance.now() + 8000,
      }, new AbortController().signal);
      expect(c1.sessionId).toBe('keyed-sess-2');
      expect(c1.sessionReused).toBeUndefined();
      expect(parse(c1).summary).toMatchObject({ sid: 'keyed-sess-2', priorTurns: 0, nextSess: 2 });

      // closeSession closes only the named key; next turn on that key opens a fresh session with full promptBlocks.
      await runner.closeSession!('planner:task-1');
      const t4 = await runner.runTurn({
        executable, model: 'gemini-4-carbon-low', effort: 'low', systemAppend: 'planner',
        sessionKey: 'planner:task-1',
        expectedSessionId: 'keyed-sess-1',
        promptBlocks: [{ type: 'text', text: 'full-turn-4' }],
        continuationPromptBlocks: [{ type: 'text', text: 'delta-turn-4' }],
        deadline: performance.now() + 8000,
      }, new AbortController().signal);
      expect(t4.sessionId).toBe('keyed-sess-3');
      expect(t4.sessionReused).toBeUndefined();
      expect(parse(t4).summary).toMatchObject({ sid: 'keyed-sess-3', promptText: 'full-turn-4', priorTurns: 0, closedSessions: ['keyed-sess-1'] });
    } finally {
      await runner.close();
    }
  }, 15_000);
});
