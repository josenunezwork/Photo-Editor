import { chmod, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import {
  agyContinuationBlocks,
  agySessionReuseKey,
  createAgyCliGeneralImageProviderBackend,
  createAgyCliRoutingPolicy,
  resolveAgySessionReuse,
  type AgyCliTurnDiagnostic,
  type AgySessionReuseMode,
} from './agyCliProvider';
import { verifyAgyExecutable, type VerifiedClaudeExecutable } from './agyCliProcess';

// Only the executable check is stubbed; the real warm ACP runner drives a fake `agy acp --stdio` server.
vi.mock('./agyCliProcess', async importOriginal => {
  const actual = await importOriginal<typeof import('./agyCliProcess')>();
  return { ...actual, verifyAgyExecutable: vi.fn() };
});

interface PromptLog { readonly sid: string; readonly priorTurns: number; readonly blocks: number; readonly images: number; readonly texts: readonly string[] }
interface ServerLog { readonly news: number; readonly closes: readonly string[]; readonly prompts: readonly PromptLog[] }

const roots: string[] = [];
async function fakeAgy(): Promise<{ executable: VerifiedClaudeExecutable; log: () => Promise<ServerLog> }> {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'gia-agy-session-'));
  roots.push(root);
  const logPath = join(root, 'log.json');
  const path = join(root, 'fake-agy');
  // Replies: a goal containing BADJSON answers with prose until the session has seen a retry note; TOOLCALL attempts a
  // tool; SLOW waits 300 ms so concurrent turns overlap. Every prompt is logged with the session's prior turn count.
  await writeFile(path, `#!${process.execPath}
const { writeFileSync } = require('node:fs');
const rl = require('node:readline').createInterface({ input: process.stdin });
let news = 0; const closes = []; const prompts = []; const history = new Map();
const save = () => writeFileSync(${JSON.stringify(logPath)}, JSON.stringify({ news, closes, prompts }));
save();
const send = value => console.log(JSON.stringify(value));
rl.on('line', line => {
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } });
  else if (msg.method === 'session/new') { news += 1; const sid = 'sess-' + news; history.set(sid, []); save(); send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: sid } }); }
  else if (msg.method === 'session/set_model') send({ jsonrpc: '2.0', id: msg.id, result: {} });
  else if (msg.method === 'session/close') { closes.push(msg.params.sessionId); save(); send({ jsonrpc: '2.0', id: msg.id, result: {} }); }
  else if (msg.method === 'session/prompt') {
    const sid = msg.params.sessionId;
    const blocks = msg.params.prompt;
    const texts = blocks.filter(b => b.type === 'text').map(b => b.text);
    const seen = history.get(sid);
    const all = [...seen, ...texts].join('\\n');
    prompts.push({ sid, priorTurns: seen.length, blocks: blocks.length, images: blocks.filter(b => b.type === 'image').length, texts });
    seen.push(texts.join('\\n'));
    save();
    const reply = () => {
      if (all.includes('TOOLCALL')) send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: sid, update: { sessionUpdate: 'tool_call', name: 'run_command' } } });
      const prose = all.includes('BADJSON') && prompts.filter(p => p.sid === sid).length === 1;
      const text = prose ? 'Sure, here is my plan in words.' : JSON.stringify({ proposal: { kind: 'finish', outcome: 'partial', summary: 'Need more evidence.', unmet: ['chair detail'] } });
      send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: sid, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } } });
      const usage = seen.length > 1
        ? { inputTokens: 400, outputTokens: 20, cachedReadTokens: 20000, cachedWriteTokens: 0, totalTokens: 20420 }
        : { inputTokens: 20000, outputTokens: 20, cachedReadTokens: 0, cachedWriteTokens: 0, totalTokens: 20020 };
      send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn', usage } });
    };
    if (all.includes('SLOW')) setTimeout(reply, 300); else reply();
  }
});
`);
  await chmod(path, 0o700);
  const s = await stat(path);
  const executable = { path, requestedPath: path, identity: [s.dev, s.ino, s.size, s.mtimeMs, s.ctimeMs, s.mode].join(':') };
  return { executable, log: async () => JSON.parse(await readFile(logPath, 'utf8')) as ServerLog };
}

const policy = createAgyCliRoutingPolicy();
const preview = (seed: string) => ({ assetId: 'source', role: 'source' as const, width: 1, height: 1, dataUrl: `data:image/png;base64,${Buffer.from(seed).toString('base64')}` });
function request(taskId: string, goal = 'Recolor the chair', seed = taskId): GeneralImageModelRequest {
  return {
    version: GENERAL_IMAGE_PROTOCOL,
    taskId,
    intentEpoch: 0,
    role: 'planner',
    routingPolicyId: policy.policyId,
    routing: { route: 'routine', reason: 'routine' },
    maxModelCostMicros: 210_000,
    planAllowed: true,
    goal,
    assets: [{ id: 'source', name: 'source', role: 'source', width: 1, height: 1 }],
    journal: [],
    previews: [preview(seed)],
    feedback: '',
    shareEvidence: true,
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
}
const repair = (value: GeneralImageModelRequest, feedback: string, step = 2): GeneralImageModelRequest =>
  ({ ...value, routing: { route: 'repair', reason: 'candidate-revision' }, planAllowed: false, step, feedback });
const critic = (value: GeneralImageModelRequest): GeneralImageModelRequest =>
  ({ ...value, role: 'critic', routing: { route: 'critic', reason: 'critic' } }) as GeneralImageModelRequest;
const signal = () => new AbortController().signal;

let fixture: Awaited<ReturnType<typeof fakeAgy>>;
let diagnostics: AgyCliTurnDiagnostic[];
const backend = (sessionReuse?: AgySessionReuseMode) => createAgyCliGeneralImageProviderBackend({
  executablePath: fixture.executable.path,
  workerId: 'worker',
  onDiagnostic: value => { diagnostics.push(value); },
  ...(sessionReuse ? { sessionReuse } : {}),
});

beforeEach(async () => {
  fixture = await fakeAgy();
  diagnostics = [];
  vi.mocked(verifyAgyExecutable).mockResolvedValue(fixture.executable);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

describe('agy opt-in (task, role) session reuse', () => {
  it('resolves the mode from the option, else exactly GIA_AGY_SESSION_REUSE=task-role, else off', () => {
    expect(resolveAgySessionReuse(undefined, {})).toBe('off');
    expect(resolveAgySessionReuse(undefined, { GIA_AGY_SESSION_REUSE: 'task-role' })).toBe('task-role');
    expect(resolveAgySessionReuse(undefined, { GIA_AGY_SESSION_REUSE: '1' })).toBe('off');
    expect(resolveAgySessionReuse('off', { GIA_AGY_SESSION_REUSE: 'task-role' })).toBe('off');
    expect(() => resolveAgySessionReuse('on' as AgySessionReuseMode, {})).toThrow();
  });

  it('keys by task, intent epoch, role, model, effort and system text', () => {
    const base = request('task-1');
    const key = agySessionReuseKey(base, 'm', 'low', 'sys');
    expect(agySessionReuseKey(repair(base, 'x'), 'm', 'low', 'sys')).toBe(key);
    for (const other of [
      agySessionReuseKey(request('task-2'), 'm', 'low', 'sys'),
      agySessionReuseKey({ ...base, intentEpoch: 1 }, 'm', 'low', 'sys'),
      agySessionReuseKey(critic(base), 'm', 'low', 'sys'),
      agySessionReuseKey(base, 'm2', 'low', 'sys'),
      agySessionReuseKey(base, 'm', 'medium', 'sys'),
      agySessionReuseKey(base, 'm', 'low', 'sys2'),
    ]) expect(other).not.toBe(key);
  });

  it('sends only the suffix after the common block prefix, and nothing when nothing is shared or new', () => {
    const t = (text: string) => ({ type: 'text' as const, text });
    const img = { type: 'image' as const, mimeType: 'image/png' as const, data: 'YWJj' };
    expect(agyContinuationBlocks([t('a'), img, t('b')], [t('a'), img, t('c')])).toEqual([t('c')]);
    expect(agyContinuationBlocks([t('a')], [t('z'), t('c')])).toBeNull();
    expect(agyContinuationBlocks([t('a'), t('b')], [t('a')])).toBeNull();
    expect(agyContinuationBlocks([t('a'), img], [t('a'), { ...img, data: 'ZGVm' }])).toEqual([{ ...img, data: 'ZGVm' }]);
  });

  it('default off: every turn opens and closes its own session (stateless, as main)', async () => {
    const provider = backend();
    try {
      const first = request('task-1');
      await provider.propose(first, signal());
      await provider.propose(repair(first, 'Clean the rim.'), signal());
    } finally { await provider.close?.(); }
    const log = await fixture.log();
    expect(log.news).toBe(2);
    expect(log.closes).toEqual(['sess-1', 'sess-2']);
    expect(log.prompts.map(p => p.priorTurns)).toEqual([0, 0]);
    expect(diagnostics.map(d => [d.sessionKeyed, d.sessionReused, d.continuationSent])).toEqual([[false, false, false], [false, false, false]]);
  });

  it('task-role: a repair turn reuses the planner session and sends only what changed; tasks and roles never share', async () => {
    const provider = backend('task-role');
    try {
      const first = request('task-1');
      await provider.propose(first, signal());
      await provider.propose(repair(first, 'Clean the rim.'), signal());
      await provider.propose(request('task-2'), signal());
      // The fake answers every role with a planner finish, which the critic contract refuses; only its session matters here.
      await expect(provider.propose(critic(first), signal())).rejects.toBeDefined();
      await provider.propose(repair(first, 'Clean the rim again.', 3), signal());
    } finally { await provider.close?.(); }
    const log = await fixture.log();
    const [p1, p2, other] = log.prompts;
    const review = log.prompts.find(p => p.sid === 'sess-3');
    const p3 = log.prompts[log.prompts.length - 1];
    // Turn 1 cold with the full prompt and the photo; turn 2 same session, prior history, no photo resent.
    expect(p1).toMatchObject({ sid: 'sess-1', priorTurns: 0, images: 1 });
    expect(p2).toMatchObject({ sid: 'sess-1', priorTurns: 1, images: 0 });
    expect(p2!.blocks).toBeLessThan(p1!.blocks);
    expect(p2!.texts.join('\n')).toContain('Clean the rim.');
    // Another task opens its own session with its own photo, never task-1's history.
    expect(other).toMatchObject({ sid: 'sess-2', priorTurns: 0, images: 1 });
    // The critic of the same task does not join the planner session.
    expect(review).toMatchObject({ sid: 'sess-3', priorTurns: 0, images: 1 });
    // The next repair turn of task-1 continues sess-1 again.
    expect(p3).toMatchObject({ sid: 'sess-1', priorTurns: 2, images: 0 });
    expect(log.news).toBe(3);
    // The refused critic turn closed its own session.
    expect(log.closes).toEqual(['sess-3']);
    expect(diagnostics.map(d => [d.taskId, d.sessionKeyed, d.sessionReused, d.continuationSent])).toEqual([
      ['task-1', true, false, false],
      ['task-1', true, true, true],
      ['task-2', true, false, false],
      ['task-1', true, false, false],
      ['task-1', true, true, true],
    ]);
    expect(diagnostics[1]!.usage).toMatchObject({ cachedInputTokens: 20000 });
  });

  it('an invalid-JSON retry in a reused session sends only the retry note', async () => {
    const provider = backend('task-role');
    try {
      await provider.propose(request('task-1', 'Recolor the chair BADJSON'), signal());
    } finally { await provider.close?.(); }
    const log = await fixture.log();
    expect(log.news).toBe(1);
    expect(log.prompts).toHaveLength(2);
    expect(log.prompts[1]).toMatchObject({ sid: 'sess-1', priorTurns: 1, images: 0, blocks: 1 });
    expect(diagnostics[0]).toMatchObject({ invalidJson: 1, sessionReused: true, continuationSent: true, delivery: 'pending' });
  });

  it('a tool attempt closes the key\'s session, so the next turn starts fresh', async () => {
    const provider = backend('task-role');
    try {
      const first = request('task-1');
      await provider.propose(first, signal());
      await expect(provider.propose(repair(first, 'TOOLCALL'), signal())).rejects.toMatchObject({ detail: 'agy-cli:tool-refused' });
      await provider.propose(repair(first, 'Clean the rim.', 3), signal());
    } finally { await provider.close?.(); }
    const log = await fixture.log();
    expect(log.prompts[1]).toMatchObject({ sid: 'sess-1', priorTurns: 1, images: 0 });
    expect(log.closes).toEqual(['sess-1']);
    // The next repair turn opens a new session with the full prompt and photo, never the poisoned history.
    expect(log.prompts[2]).toMatchObject({ sid: 'sess-2', priorTurns: 0, images: 1 });
  });

  it('concurrent turns of one key never share: the second runs stateless', async () => {
    const provider = backend('task-role');
    try {
      const first = request('task-1', 'Recolor the chair SLOW');
      await Promise.all([provider.propose(first, signal()), provider.propose(repair(first, 'Other.'), signal())]);
    } finally { await provider.close?.(); }
    const log = await fixture.log();
    expect(log.news).toBe(2);
    expect(log.prompts.map(p => p.priorTurns)).toEqual([0, 0]);
    expect(diagnostics.map(d => d.sessionKeyed).sort()).toEqual([false, true]);
  });
});
