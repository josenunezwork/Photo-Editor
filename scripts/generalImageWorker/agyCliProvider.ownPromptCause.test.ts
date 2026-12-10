import { chmod, mkdtemp, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, it, vi } from 'vitest';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { createAgyCliGeneralImageProviderBackend, createAgyCliRoutingPolicy } from './agyCliProvider';
import { AGY_REFUSED_BEFORE_ANY_TURN } from './agyCliProtocol';
import { verifyAgyExecutable } from './agyCliProcess';

// Only the executable check is mocked: the REAL warm ACP runner drives a fake agy.
vi.mock('./agyCliProcess', async importOriginal => ({ ...await importOriginal<typeof import('./agyCliProcess')>(), verifyAgyExecutable: vi.fn() }));

let root = '';
afterAll(async () => { if (root) await rm(root, { recursive: true, force: true }); });

const policy = createAgyCliRoutingPolicy();
const request = (taskId: string): GeneralImageModelRequest => ({
  version: GENERAL_IMAGE_PROTOCOL, taskId, intentEpoch: 0, role: 'planner', routingPolicyId: policy.policyId,
  routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 210_000, planAllowed: true, goal: 'Recolor the chair',
  assets: [{ id: 'source', name: 'source', role: 'source', width: 1, height: 1 }], journal: [], previews: [], feedback: '',
  shareEvidence: false, remainingInspections: 4, observations: [], userDirections: [], previousProgram: null,
  remainingExperiments: 8, imageServicesAllowed: false, maxImageCostMicros: 0,
  requirements: [{ id: 'req-1', text: 'Recolor the chair.', status: 'open' }], step: 1,
} as GeneralImageModelRequest);

it('E: an own-prompt internal error after a silent run, with an old rate-limit line in the server stderr, is not marked "no model turn ran"', async () => {
  root = await mkdtemp(join(await realpath(tmpdir()), 'zz-review-agy-'));
  const path = join(root, 'fake-agy');
  // Fake agy: turn 1's model streams reply text; when turn 2's prompt arrives it is answered with the 429 JSON-RPC error.
  await writeFile(path, `#!${process.execPath}
    const rl = require('node:readline').createInterface({ input: process.stdin });
    let n = 0; const prompts = [];
    const out = v => console.log(JSON.stringify({ jsonrpc: '2.0', ...v }));
    rl.on('line', line => {
      const msg = JSON.parse(line);
      if (msg.method === 'initialize') out({ id: msg.id, result: { protocolVersion: 1 } });
      else if (msg.method === 'session/new') out({ id: msg.id, result: { sessionId: 's-' + (++n), configOptions: [{ id: 'thought_level', currentValue: 'low', options: [{ value: 'low' }] }] } });
      else if (msg.method === 'session/prompt') {
        prompts.push(msg);
        if (prompts.length === 1) {
          // Turn 1: a per-minute limit is logged and retried inside agy, then the turn completes normally.
          process.stderr.write('warn: rate limit hit (per minute), retrying in 2s\\n');
          setTimeout(() => {
            out({ method: 'session/update', params: { sessionId: msg.params.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: JSON.stringify({ proposal: { kind: 'finish', outcome: 'partial', summary: 'Need more evidence.', unmet: ['chair detail'] } }) } } } });
            out({ id: msg.id, result: { stopReason: 'end_turn', usage: { inputTokens: 60, outputTokens: 10, cachedReadTokens: 0, cachedWriteTokens: 0, totalTokens: 70 } } });
          }, 200);
        } else {
          // Turn 2: the model works silently for a while, then agy answers the prompt with an internal error.
          setTimeout(() => out({ id: msg.id, error: { code: -32603, message: 'Internal error: stream closed by upstream after 4096 output tokens' } }), 1500);
        }
      } else if (msg.id !== undefined) out({ id: msg.id, result: {} });
    });
  `);
  await chmod(path, 0o700);
  const s = await stat(path);
  vi.mocked(verifyAgyExecutable).mockResolvedValue({ path, requestedPath: path, identity: [s.dev, s.ino, s.size, s.mtimeMs, s.ctimeMs, s.mode].join(':') });
  const backend = createAgyCliGeneralImageProviderBackend({ executablePath: path, workerId: 'worker', turnTimeoutMs: 20_000 });
  try {
    const signal = new AbortController().signal;
    await backend.propose(request('task-1'), signal).then(() => null, error => error as unknown);
    const b = await backend.propose(request('task-2'), signal).then(() => null, error => error as unknown);
    expect(b).toBeInstanceOf(GeneralImageModelTurnError);
    const second = b as GeneralImageModelTurnError;
    // The error is not a quota, rate-limit or sign-in refusal and says output tokens were produced: keep the hold.
    expect(second.detail?.endsWith(AGY_REFUSED_BEFORE_ANY_TURN) ?? false).toBe(false);
  } finally {
    await backend.close?.();
  }
}, 40_000);

/** A fake agy whose every prompt is answered with a quota JSON-RPC error, after a thought frame when `streamFirst`. */
async function quotaBackend(name: string, streamFirst: boolean) {
  const path = join(root, name);
  await writeFile(path, `#!${process.execPath}
    const rl = require('node:readline').createInterface({ input: process.stdin });
    let n = 0;
    const out = v => console.log(JSON.stringify({ jsonrpc: '2.0', ...v }));
    rl.on('line', line => {
      const msg = JSON.parse(line);
      if (msg.method === 'initialize') out({ id: msg.id, result: { protocolVersion: 1 } });
      else if (msg.method === 'session/new') out({ id: msg.id, result: { sessionId: 's-' + (++n), configOptions: [{ id: 'thought_level', currentValue: 'low', options: [{ value: 'low' }] }] } });
      else if (msg.method === 'session/prompt') {
        if (${String(streamFirst)}) out({ method: 'session/update', params: { sessionId: msg.params.sessionId, update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Looking at the chair.' } } } });
        setTimeout(() => out({ id: msg.id, error: { code: 429, message: 'RESOURCE_EXHAUSTED: You have exhausted your quota for this model.' } }), 100);
      } else if (msg.id !== undefined) out({ id: msg.id, result: {} });
    });
  `);
  await chmod(path, 0o700);
  const s = await stat(path);
  vi.mocked(verifyAgyExecutable).mockResolvedValue({ path, requestedPath: path, identity: [s.dev, s.ino, s.size, s.mtimeMs, s.ctimeMs, s.mode].join(':') });
  return createAgyCliGeneralImageProviderBackend({ executablePath: path, workerId: 'worker', turnTimeoutMs: 20_000 });
}

it.each([
  ['refused before any frame', false, true],
  ['refused after a thought frame (a model turn ran)', true, false],
])('F: a quota error on the turn\'s own prompt, %s: named provider-quota, marked "no model turn ran" only when nothing streamed', async (_label, streamFirst, marked) => {
  root ||= await mkdtemp(join(await realpath(tmpdir()), 'zz-review-agy-'));
  const backend = await quotaBackend(`fake-agy-quota-${String(streamFirst)}`, streamFirst);
  try {
    const error = await backend.propose(request('task-q'), new AbortController().signal).then(() => null, thrown => thrown as unknown);
    expect(error).toBeInstanceOf(GeneralImageModelTurnError);
    expect((error as GeneralImageModelTurnError).refusalCause).toBe('provider-quota');
    expect((error as GeneralImageModelTurnError).detail?.endsWith(AGY_REFUSED_BEFORE_ANY_TURN) ?? false).toBe(marked);
  } finally {
    await backend.close?.();
  }
}, 40_000);
