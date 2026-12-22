import { createHash } from 'node:crypto';
import { chmod, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { createAgyAcpWarmRunner, verifyAgyExecutable, type VerifiedClaudeExecutable } from './agyCliProcess';
import { createAgyCliGeneralImageProviderBackend, createAgyCliRoutingPolicy } from './agyCliProvider';
import { createGeneralImageHybridBackend } from './hybridBackend';
import { createGeneralImageMixedBackend } from './mixedBackend';

// A stand-in `agy` that really runs: it logs every start and every frame it receives, and never reaches a network.
const roots: string[] = [];
const closers: (() => Promise<void> | undefined)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close()?.catch(() => undefined);
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

const policy = createAgyCliRoutingPolicy();
const request = (taskId = 'task-1'): GeneralImageModelRequest => ({
  version: GENERAL_IMAGE_PROTOCOL, taskId, intentEpoch: 0, role: 'planner', routingPolicyId: policy.policyId,
  routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 210_000, planAllowed: true, goal: 'Recolor the chair',
  assets: [{ id: 'source', name: 'source', role: 'source', width: 1, height: 1 }], journal: [], previews: [], feedback: '',
  shareEvidence: false, remainingInspections: 4, observations: [], userDirections: [], previousProgram: null, remainingExperiments: 8,
  imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Recolor the chair.', status: 'open' }], step: 1,
});
const signal = () => new AbortController().signal;
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

async function fakeAgy(options: Readonly<{ refuseFirstSessions?: number; initializeDelayMs?: number }> = {}) {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'gia-agy-updated-'));
  roots.push(root);
  const path = join(root, 'agy'), log = join(root, 'log');
  await writeFile(log, '');
  const body = `#!${process.execPath}
const fs = require('node:fs');
if (process.argv.includes('--version')) { fs.appendFileSync(${JSON.stringify(log)}, 'version\\n'); console.log('1.0.0'); process.exit(0); }
fs.appendFileSync(${JSON.stringify(log)}, 'start ' + process.pid + '\\n');
const out = value => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...value }) + '\\n');
const answer = JSON.stringify({ proposal: { kind: 'finish', outcome: 'partial', summary: 'Need more evidence.', unmet: ['chair detail'] } });
let sessions = 0;
const lines = require('node:readline').createInterface({ input: process.stdin });
lines.on('line', line => {
  fs.appendFileSync(${JSON.stringify(log)}, line + '\\n');
  const m = JSON.parse(line);
  if (m.method === 'initialize') setTimeout(() => out({ id: m.id, result: { protocolVersion: 1 } }), ${options.initializeDelayMs ?? 0});
  else if (m.method === 'session/new') {
    const opened = fs.readFileSync(${JSON.stringify(log)}, 'utf8').split('\\n').filter(entry => entry.includes('"session/new"')).length;
    if (opened <= ${options.refuseFirstSessions ?? 0}) out({ id: m.id, error: { code: -32000, message: 'not now' } });
    else out({ id: m.id, result: { sessionId: 's' + (++sessions) } });
  }
  else if (m.method === 'session/prompt') {
    out({ method: 'session/update', params: { sessionId: m.params.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: answer } } } });
    out({ id: m.id, result: { stopReason: 'end_turn', usage: { inputTokens: 60, outputTokens: 10, cachedReadTokens: 0, cachedWriteTokens: 0, totalTokens: 70 } } });
  } else if (m.id !== undefined) out({ id: m.id, result: {} });
});
lines.on('close', () => process.exit(0));
`;
  /** Replaces the file the way an installer does: a new file renamed over the old one. */
  const install = async (text: string) => { await writeFile(`${path}.new`, text); await chmod(`${path}.new`, 0o700); await rename(`${path}.new`, path); };
  await install(body);
  const profile = { version: 'fixture', versionLine: '1.0.0', bytes: Buffer.byteLength(body), sha256: createHash('sha256').update(body).digest('hex') };
  const entries = async () => (await readFile(log, 'utf8')).split('\n').filter(Boolean);
  return {
    path, profile, body, install,
    clearLog: () => writeFile(log, ''),
    starts: async () => (await entries()).filter(entry => entry.startsWith('start ')).map(entry => Number(entry.slice(6))),
    versions: async () => (await entries()).filter(entry => entry === 'version').length,
    frames: async () => (await entries()).filter(entry => entry.startsWith('{')).map(entry => JSON.parse(entry) as { method: string; params?: Record<string, unknown> }),
    prompts: async () => (await entries()).filter(entry => entry.includes('"method":"session/prompt"')).length,
  };
}
type Fake = Awaited<ReturnType<typeof fakeAgy>>;

function engine(agy: Fake, onUnavailable?: (reason: string) => void) {
  const backend = createAgyCliGeneralImageProviderBackend({ executablePath: agy.path, workerId: 'worker', executableProfile: agy.profile, ...(onUnavailable ? { onUnavailable } : {}) });
  closers.push(() => backend.close?.());
  return backend;
}

describe('Antigravity is updated while the engine runs', () => {
  it('keeps working after a reinstall of the same build: verified again in full, one prompt per turn', async () => {
    const agy = await fakeAgy();
    const backend = engine(agy);
    await backend.propose(request(), signal());
    expect(await agy.versions()).toBe(1);
    const [first] = await agy.starts();
    await agy.install(agy.body);
    await expect(backend.propose(request('task-2'), signal())).resolves.toMatchObject({ proposal: { kind: 'finish' } });
    expect(await agy.prompts()).toBe(2);
    expect(await agy.versions()).toBe(2);
    expect(await agy.starts()).toHaveLength(2);
    expect(alive(first!)).toBe(false);
    expect((await backend.status(signal())).providerReady).toBe(true);
  });

  it('refuses a different build, says it was updated instead of ready, and never runs it or sends it a prompt', async () => {
    const agy = await fakeAgy();
    const reasons: string[] = [];
    const backend = engine(agy, reason => reasons.push(reason));
    await backend.propose(request(), signal());
    await agy.clearLog();
    // Same length, so only the digest can tell the two builds apart.
    await agy.install(agy.body.replace('Need more evidence.', 'Need more evidencE.'));
    const status = await backend.status(signal());
    expect(status).toMatchObject({ providerReady: false, engineProblem: { kind: 'cli-updated', tool: 'agy-cli' } });
    expect(JSON.stringify(status.engineProblem)).not.toContain(agy.path);
    await expect(backend.propose(request('task-2'), signal())).rejects.toMatchObject({ reason: 'provider-refused', receipt: null, problem: { kind: 'cli-updated' } });
    // A larger build is refused the same way.
    await agy.install(`${agy.body}\n// new`);
    expect((await backend.status(signal())).engineProblem).toEqual({ kind: 'cli-updated', tool: 'agy-cli' });
    expect(await agy.starts()).toEqual([]);
    expect(await agy.versions()).toBe(0);
    expect(await agy.prompts()).toBe(0);
    expect(reasons.length).toBeGreaterThan(0);
    // The approved build put back is accepted again, by the full check.
    await agy.install(agy.body);
    expect((await backend.status(signal())).providerReady).toBe(true);
    expect(await agy.versions()).toBe(1);
  });

  it('does not call a build it never accepted updated, and names a removed tool as missing', async () => {
    const agy = await fakeAgy();
    const wrongPin = createAgyCliGeneralImageProviderBackend({ executablePath: agy.path, workerId: 'worker', executableProfile: { ...agy.profile, bytes: 1 } });
    closers.push(() => wrongPin.close?.());
    const refused = await wrongPin.status(signal());
    expect(refused.providerReady).toBe(false);
    expect(refused).not.toHaveProperty('engineProblem');
    const backend = engine(agy);
    expect((await backend.status(signal())).providerReady).toBe(true);
    await rm(agy.path);
    expect(await backend.status(signal())).toMatchObject({ providerReady: false, engineProblem: { kind: 'cli-missing' } });
  });

  it('names the change as its own failure when the file changes between the check and the start, before any frame is sent', async () => {
    const agy = await fakeAgy();
    const runner = createAgyAcpWarmRunner();
    closers.push(() => runner.close());
    const stale = await verifyAgyExecutable(agy.path, signal(), performance.now() + 5000, agy.profile);
    await agy.install(agy.body);
    const result = await runner.runTurn({ executable: stale, model: 'gemini-4-hydrogen-low', effort: 'low', systemAppend: 'x', promptBlocks: [{ type: 'text', text: 'hello' }], deadline: performance.now() + 8000 }, signal());
    expect(result.receipt).toMatchObject({ failure: 'executable-changed', pid: null, groupAbsent: true, workspaceRemoved: true });
    expect(await agy.starts()).toEqual([]);
  });

  it('starts one replacement, not one per turn, when several turns meet the reinstalled build together', async () => {
    const agy = await fakeAgy({ initializeDelayMs: 50 });
    const runner = createAgyAcpWarmRunner();
    closers.push(() => runner.close());
    const turn = (executable: VerifiedClaudeExecutable) => runner.runTurn({ executable, model: 'gemini-4-hydrogen-low', effort: 'low', systemAppend: 'x', promptBlocks: [{ type: 'text', text: 'hello' }], deadline: performance.now() + 10_000 }, signal());
    const verify = () => verifyAgyExecutable(agy.path, signal(), performance.now() + 5000, agy.profile);
    await turn(await verify());
    await agy.install(agy.body);
    await agy.clearLog();
    const again = await verify();
    const results = await Promise.all([turn(again), turn(again), turn(again)]);
    expect(results.map(result => result.receipt.failure)).toEqual([null, null, null]);
    expect(await agy.starts()).toHaveLength(1);
  });
});

describe('warming up the planner before the first request', () => {
  it('starts agy and opens one empty session, sending no prompt, system text or image, and the first turn uses that process', async () => {
    const agy = await fakeAgy();
    const backend = engine(agy);
    await backend.warmup!();
    const frames = await agy.frames();
    expect(frames.map(frame => frame.method)).toEqual(['initialize', 'session/new', 'session/close']);
    expect(Object.keys(frames[1]!.params!).sort()).toEqual(['cwd', 'mcpServers']);
    expect(await agy.starts()).toHaveLength(1);
    await backend.propose(request(), signal());
    expect(await agy.starts()).toHaveLength(1);
    expect(await agy.prompts()).toBe(1);
  });

  it('shares its start with a turn that arrives meanwhile', async () => {
    const agy = await fakeAgy({ initializeDelayMs: 300 });
    const backend = engine(agy);
    const warming = backend.warmup!();
    await Promise.all([warming, backend.propose(request(), signal()), backend.propose(request('task-2'), signal())]);
    expect(await agy.starts()).toHaveLength(1);
    expect(await agy.prompts()).toBe(2);
  });

  it('fails silently and leaves the first turn to start agy itself', async () => {
    const agy = await fakeAgy({ refuseFirstSessions: 1 });
    const reasons: string[] = [];
    const backend = engine(agy, reason => reasons.push(reason));
    await expect(backend.warmup!()).resolves.toBeUndefined();
    const [warmed] = await agy.starts();
    expect(alive(warmed!)).toBe(false);
    expect(await backend.status(signal())).toMatchObject({ providerReady: true });
    await expect(backend.propose(request(), signal())).resolves.toMatchObject({ proposal: { kind: 'finish' } });
    expect(reasons).toEqual([]);
  });

  it('leaves no process behind when the engine closes during it', async () => {
    const agy = await fakeAgy({ initializeDelayMs: 5000 });
    const backend = engine(agy);
    const warming = backend.warmup!();
    await expect.poll(() => agy.starts(), { timeout: 5000 }).toHaveLength(1);
    await backend.close!();
    await warming;
    for (const pid of await agy.starts()) expect(alive(pid)).toBe(false);
    // Never a new start after close either.
    await expect(backend.propose(request(), signal())).rejects.toThrow();
    expect(await agy.starts()).toHaveLength(1);
  });

  it('is offered through the composed backends the launcher builds', async () => {
    const [planner, critic] = [await fakeAgy(), await fakeAgy()];
    const composed = createGeneralImageMixedBackend({
      planner: createGeneralImageHybridBackend({ planner: engine(planner), critic: engine(critic) }),
      imageService: { status: async () => { throw new Error('none'); }, imageEdit: async () => { throw new Error('none'); } },
    });
    await composed.warmup!();
    expect([await planner.starts(), await critic.starts()].map(list => list.length)).toEqual([1, 1]);
  });
});
