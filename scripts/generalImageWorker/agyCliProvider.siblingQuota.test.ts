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

it('D: a sibling turn that was mid-reply when another turn met the 429 is not marked "no model turn ran"', async () => {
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
          // Turn 1: the model is running and streaming its reply.
          for (let i = 0; i < 20; i += 1) out({ method: 'session/update', params: { sessionId: msg.params.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '{"proposal": {"kind": "finish", ' } } } });
        } else {
          out({ id: msg.id, error: { code: 429, message: 'RESOURCE_EXHAUSTED: Individual quota reached for gemini-4-hydrogen-low. Resets in 71h.' } });
        }
      } else if (msg.id !== undefined) out({ id: msg.id, result: {} });
    });
  `);
  await chmod(path, 0o700);
  const s = await stat(path);
  vi.mocked(verifyAgyExecutable).mockResolvedValue({ path, requestedPath: path, identity: [s.dev, s.ino, s.size, s.mtimeMs, s.ctimeMs, s.mode].join(':') });
  const started = 0;
  let firstStreaming!: () => void;
  const streaming = new Promise<void>(resolve => { firstStreaming = resolve; });
  const backend = createAgyCliGeneralImageProviderBackend({ executablePath: path, workerId: 'worker', turnTimeoutMs: 20_000 });
  try {
    const signal = new AbortController().signal;
    const first = backend.propose(request('task-1'), signal).then(() => null, error => error as unknown);
    setTimeout(firstStreaming, 1500); // let turn 1 reach its prompt and stream
    await streaming;
    const second = backend.propose(request('task-2'), signal).then(() => null, error => error as unknown);
    const [a, b] = await Promise.all([first, second]);
    void started;
    expect(b).toBeInstanceOf(GeneralImageModelTurnError);
    expect((b as GeneralImageModelTurnError).refusalCause).toBe('provider-quota');
    expect(a).toBeInstanceOf(GeneralImageModelTurnError);
    const sibling = a as GeneralImageModelTurnError;
    console.log('sibling:', sibling.reason, sibling.refusalCause, sibling.detail, 'second:', (b as GeneralImageModelTurnError).detail);
    // Turn 1 was dispatched and its model was replying: plannerReplay must keep its hold.
    expect(sibling.detail?.endsWith(AGY_REFUSED_BEFORE_ANY_TURN) ?? false).toBe(false);
  } finally {
    await backend.close?.();
  }
}, 40_000);
