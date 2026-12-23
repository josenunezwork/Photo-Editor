import { createHash } from 'node:crypto';
import { renameSync } from 'node:fs';
import { chmod, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';

// Steps no timer can hit reliably: just before a server process is started, and while a turn's own folder is made.
const hooks = vi.hoisted(() => ({ beforeSpawn: null as null | (() => void), afterChmod: null as null | ((path: string) => Promise<void>) }));
vi.mock('node:child_process', async original => {
  const real = await original<typeof import('node:child_process')>();
  return { ...real, spawn: (file: string, args: string[], options: object) => { if (args.includes('acp')) hooks.beforeSpawn?.(); return real.spawn(file, args, options); } };
});
vi.mock('node:fs/promises', async original => {
  const real = await original<typeof import('node:fs/promises')>();
  return { ...real, chmod: async (path: string, mode: number) => { await real.chmod(path, mode); await hooks.afterChmod?.(String(path)); } };
});
import { AgyCliCleanupUncertainError, createAgyAcpWarmRunner, verifyAgyExecutable } from './agyCliProcess';
import { createAgyCliGeneralImageProviderBackend, createAgyCliRoutingPolicy } from './agyCliProvider';

const roots: string[] = [];
const closers: (() => Promise<void> | undefined)[] = [];
afterEach(async () => {
  hooks.beforeSpawn = null; hooks.afterChmod = null;
  for (const close of closers.splice(0)) await close()?.catch(() => undefined);
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

const CONCURRENT = 8;
const policy = createAgyCliRoutingPolicy({ maxConcurrentModelCalls: CONCURRENT });
const request = (taskId: string, userDirections: readonly string[] = []): GeneralImageModelRequest => ({
  version: GENERAL_IMAGE_PROTOCOL, taskId, intentEpoch: 0, role: 'planner', routingPolicyId: policy.policyId,
  routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 210_000, planAllowed: true, goal: `Goal <${taskId}>`,
  assets: [{ id: 'source', name: 'source', role: 'source', width: 1, height: 1 }], journal: [], previews: [], feedback: '',
  shareEvidence: false, remainingInspections: 4, observations: [], userDirections, previousProgram: null, remainingExperiments: 8,
  imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Recolor the chair.', status: 'open' }], step: 1,
});
const signal = () => new AbortController().signal;
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

interface Entry { readonly t: 'start' | 'frame'; readonly pid: number; readonly build: string; readonly beside?: readonly number[]; readonly lost?: boolean; readonly method?: string; readonly goals?: readonly string[] }

/**
 * A stand-in `agy` that really runs. Every start records which earlier processes are still there. A `lose` file makes the
 * next process remove its own folder, so its cleanup can never be proved; a `refuse` file refuses the next warm-up session,
 * told from a turn's by its folder.
 */
async function fakeAgy(options: Readonly<{ initializeDelayMs?: number; warmDelayMs?: number; closeDelayMs?: number; promptDelayMs?: number; keepsSessions?: boolean }> = {}) {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'gia-agy-life-'));
  roots.push(root);
  const path = join(root, 'agy'), log = join(root, 'log'), lose = join(root, 'lose'), refuse = join(root, 'refuse');
  await writeFile(log, '');
  const source = (build: string) => `#!${process.execPath}
const fs = require('node:fs');
if (process.argv.includes('--version')) { console.log('1.0.0'); process.exit(0); }
const LOG = ${JSON.stringify(log)}, build = ${JSON.stringify(build)}, home = process.cwd();
const write = entry => fs.appendFileSync(LOG, JSON.stringify({ pid: process.pid, build, ...entry }) + '\\n');
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const take = file => { try { fs.unlinkSync(file); return true; } catch { return false; } };
const beside = fs.readFileSync(LOG, 'utf8').split('\\n').filter(Boolean).map(line => JSON.parse(line)).filter(entry => entry.t === 'start' && alive(entry.pid)).map(entry => entry.pid);
const lost = take(${JSON.stringify(lose)});
if (lost) { fs.rmdirSync(home); }
write({ t: 'start', beside, lost });
const out = value => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...value }) + '\\n');
const answer = JSON.stringify({ proposal: { kind: 'finish', outcome: 'partial', summary: 'Need more evidence.', unmet: ['chair detail'] } });
let sessions = 0, turns = 0;
const lines = require('node:readline').createInterface({ input: process.stdin });
lines.on('line', line => {
  const m = JSON.parse(line);
  write({ t: 'frame', method: m.method, goals: line.match(/Goal <[^>]*>/g) ?? [] });
  if (m.method === 'initialize') setTimeout(() => out({ id: m.id, result: { protocolVersion: 1 } }), ${options.initializeDelayMs ?? 0});
  else if (m.method === 'session/new') {
    if (m.params.cwd === home) setTimeout(() => take(${JSON.stringify(refuse)}) ? out({ id: m.id, error: { code: -32000, message: 'not now' } }) : out({ id: m.id, result: { sessionId: 's' + (++sessions) } }), ${options.warmDelayMs ?? 0});
    else out({ id: m.id, result: { sessionId: 's' + (++sessions) } });
  }
  // With keepsSessions a session never closes and the second answer cannot be used, so the engine has to end the process.
  else if (m.method === 'session/close' && ${options.keepsSessions ?? false}) out({ id: m.id, error: { code: -32000, message: 'not closed' } });
  else if (m.method === 'session/prompt') setTimeout(() => {
    const text = ${options.keepsSessions ?? false} && (turns += 1) > 1 ? 'no answer' : answer;
    out({ method: 'session/update', params: { sessionId: m.params.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } } });
    out({ id: m.id, result: { stopReason: 'end_turn', usage: { inputTokens: 60, outputTokens: 10, cachedReadTokens: 0, cachedWriteTokens: 0, totalTokens: 70 } } });
  }, ${options.promptDelayMs ?? 0});
  else if (m.id !== undefined) out({ id: m.id, result: {} });
});
lines.on('close', () => setTimeout(() => process.exit(0), ${options.closeDelayMs ?? 0}));
`;
  const approved = source('approved'), other = source('other');
  let copies = 0;
  const place = async (text: string) => { const next = `${path}.${String(copies += 1)}`; await writeFile(next, text); await chmod(next, 0o700); return next; };
  const install = async (text: string) => { await rename(await place(text), path); };
  await install(approved);
  const profile = { version: 'fixture', versionLine: '1.0.0', bytes: Buffer.byteLength(approved), sha256: createHash('sha256').update(approved).digest('hex') };
  const entries = async () => (await readFile(log, 'utf8')).split('\n').filter(Boolean).map(line => JSON.parse(line) as Entry);
  return {
    path, profile, entries,
    reinstall: () => install(approved), swap: () => install(other),
    /** A swap ready to happen in one synchronous step. */
    swapNow: async () => { const next = await place(other); return () => renameSync(next, path); },
    loseNext: () => writeFile(lose, ''), refuseNext: () => writeFile(refuse, ''),
    starts: async (build?: string) => (await entries()).filter(entry => entry.t === 'start' && (build === undefined || entry.build === build)),
    prompts: async () => (await entries()).filter(entry => entry.method === 'session/prompt'),
  };
}
type Fake = Awaited<ReturnType<typeof fakeAgy>>;
function engine(agy: Fake, haltCooldownMs = 60_000, sessionReuse?: 'task-role') {
  const backend = createAgyCliGeneralImageProviderBackend({ executablePath: agy.path, workerId: 'worker', executableProfile: agy.profile, maxConcurrentModelCalls: CONCURRENT, haltCooldownMs, ...(sessionReuse ? { sessionReuse } : {}) });
  closers.push(() => backend.close?.());
  return backend;
}
const outcome = (pending: Promise<unknown>) => pending.then(() => 'ok', (error: unknown) => error instanceof Error ? error : new Error(String(error)));

describe('one owner starts, replaces, cleans up and closes the planner process', () => {
  it('a request that arrives while a failed warm-up is cleaned up starts nothing beside it, and stops when that cleanup is not proved', async () => {
    const agy = await fakeAgy({ warmDelayMs: 80, closeDelayMs: 200 });
    await agy.loseNext(); await agy.refuseNext();
    const backend = engine(agy);
    const warming = backend.warmup!();
    await expect.poll(async () => (await agy.entries()).some(entry => entry.method === 'session/new'), { timeout: 5000 }).toBe(true);
    await sleep(140);
    expect(await outcome(backend.propose(request('late'), signal()))).toBeInstanceOf(Error);
    await warming;
    expect(await agy.starts()).toHaveLength(1);
    expect(await agy.prompts()).toEqual([]);
    expect(await backend.status(signal())).toMatchObject({ providerReady: false, providerState: { kind: 'halted' } });
  });

  it('closing during that cleanup waits for the process and reports it', async () => {
    for (const through of ['runner', 'engine'] as const) {
      const agy = await fakeAgy({ warmDelayMs: 80, closeDelayMs: 200 });
      await agy.loseNext(); await agy.refuseNext();
      const runner = createAgyAcpWarmRunner(), backend = engine(agy);
      const warming = through === 'engine' ? backend.warmup!()
        : runner.warmup!(await verifyAgyExecutable(agy.path, signal(), performance.now() + 5000, agy.profile), signal(), performance.now() + 10_000).catch(() => undefined);
      await expect.poll(async () => (await agy.entries()).some(entry => entry.method === 'session/new'), { timeout: 5000 }).toBe(true);
      await sleep(140);
      const closed = await outcome(through === 'engine' ? backend.close!() : runner.close());
      const [started] = await agy.starts();
      expect(alive(started!.pid)).toBe(false);
      expect(closed).toBeInstanceOf(AgyCliCleanupUncertainError);
      // Asked again, it still says so.
      expect(await outcome(through === 'engine' ? backend.close!() : runner.close())).toBeInstanceOf(AgyCliCleanupUncertainError);
      await warming;
    }
  });

  it('a build swapped in at the very moment of the start is stopped without being sent a frame, and never used once the approved one is back', async () => {
    const agy = await fakeAgy();
    const backend = engine(agy);
    const swap = await agy.swapNow();
    hooks.beforeSpawn = () => { hooks.beforeSpawn = null; swap(); };
    expect(await outcome(backend.propose(request('a'), signal()))).toBeInstanceOf(Error);
    expect((await agy.entries()).filter(entry => entry.build === 'other' && entry.t === 'frame')).toEqual([]);
    expect((await backend.status(signal())).providerReady).toBe(false);
    await agy.reinstall();
    expect(await outcome(backend.propose(request('b'), signal()))).toBe('ok');
    expect(await agy.starts('approved')).toHaveLength(1);
    expect((await agy.prompts()).map(entry => entry.build)).toEqual(['approved']);
    for (const started of await agy.starts('other')) expect(alive(started.pid)).toBe(false);
  });

  it('a request already past every check starts nothing after another reports an unproved cleanup', async () => {
    const agy = await fakeAgy();
    await agy.loseNext();
    const backend = engine(agy);
    await backend.propose(request('first'), signal());
    const [first] = await agy.starts();
    process.kill(first!.pid, 'SIGKILL');
    await expect.poll(() => alive(first!.pid)).toBe(false);
    let turns = 0; let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    hooks.afterChmod = async path => { if (path.includes('gia-agy-turn-') && (turns += 1) === 2) await held; };
    const pending = [outcome(backend.propose(request('a'), signal())), outcome(backend.propose(request('b'), signal()))];
    expect(await Promise.race(pending)).toBeInstanceOf(Error);
    expect((await backend.status(signal())).providerState).toMatchObject({ kind: 'halted' });
    release();
    for (const result of await Promise.all(pending)) expect(result).toBeInstanceOf(Error);
    expect(await agy.starts()).toHaveLength(1);
  });

  it('says it stopped, not ready, when the process it ends after a session that would not close is not proved gone', async () => {
    const agy = await fakeAgy({ keepsSessions: true });
    await agy.loseNext();
    const backend = engine(agy, 1_000, 'task-role');
    await backend.propose(request('a'), signal());
    expect(await outcome(backend.propose(request('a', ['Make it darker.']), signal()))).toBeInstanceOf(Error);
    expect(await backend.status(signal())).toMatchObject({ providerReady: false, providerState: { kind: 'halted' } });
    expect(await outcome(backend.propose(request('b'), signal()))).toBeInstanceOf(Error);
    await sleep(1_100);
    expect(await backend.status(signal())).toMatchObject({ providerReady: true });
    expect(await outcome(backend.propose(request('b'), signal()))).toBe('ok');
  });

  it('a warm-up refused while a request is answered does not cut that request off', async () => {
    const agy = await fakeAgy({ warmDelayMs: 500, promptDelayMs: 900 });
    await agy.refuseNext();
    const backend = engine(agy), warming = backend.warmup!();
    expect(await outcome(backend.propose(request('a'), signal()))).toBe('ok');
    await warming;
    expect(await agy.prompts()).toHaveLength(1);
    expect(await agy.starts()).toHaveLength(1);
  });

  it('works again after the cooling-off, once the old process is gone', async () => {
    const agy = await fakeAgy();
    await agy.loseNext();
    const backend = engine(agy, 1_000);
    await backend.propose(request('first'), signal());
    process.kill((await agy.starts())[0]!.pid, 'SIGKILL');
    await expect.poll(async () => alive((await agy.starts())[0]!.pid)).toBe(false);
    expect(await outcome(backend.propose(request('a'), signal()))).toBeInstanceOf(Error);
    await sleep(1_100);
    expect(await outcome(backend.propose(request('b'), signal()))).toBe('ok');
    expect(await agy.starts()).toHaveLength(2);
  });

  // The rules hold for any order of events, so the orders are generated; a failure names its seed and steps.
  const random = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296; };
  const runOrder = async (seed: number) => {
    const next = random(seed), pick = (limit: number) => Math.floor(next() * limit);
    const agy = await fakeAgy({ initializeDelayMs: pick(60), warmDelayMs: pick(80), closeDelayMs: pick(120), promptDelayMs: pick(80) });
    const backend = engine(agy);
    const steps: string[] = [], pending: Promise<unknown>[] = [];
    let sent = 0;
    // Two in ten orders open with steps that wait for each other, so that on a slow machine too some order has a second
    // process, two answered requests and an unproved cleanup. Everywhere else the order is left to the clock.
    if (seed % 10 === 1) {
      await agy.refuseNext(); await backend.warmup!();
      for (const name of ['first', 'second']) await backend.propose(request(`${String(seed)}-${name}`), signal());
      steps.push('refused warm-up, two requests');
    } else if (seed % 10 === 2) {
      await agy.loseNext(); await agy.refuseNext(); await backend.warmup!();
      steps.push('refused warm-up that is not proved gone');
    }
    if (pick(3) === 0) { await agy.loseNext(); steps.push('lose'); }
    if (pick(2) === 0) { await agy.refuseNext(); steps.push('refuse'); }
    const act: Record<string, () => unknown> = {
      request: () => { pending.push(outcome(backend.propose(request(`${String(seed)}-${String(sent += 1)}`), signal()))); },
      warmup: () => { pending.push(outcome(backend.warmup!())); },
      reinstall: agy.reinstall, swap: agy.swap, lose: agy.loseNext,
    };
    const names = ['request', 'request', 'request', 'warmup', 'warmup', 'reinstall', 'swap', 'reinstall', 'lose'];
    for (let count = 7 + pick(6); count > 0; count -= 1) {
      const name = names[pick(names.length)]!;
      steps.push(name); await act[name]!();
      await sleep(pick(3) === 0 ? 150 + pick(200) : pick(60));
    }
    steps.push('close');
    const closed = await outcome(backend.close!());
    await Promise.all(pending);
    const entries = await agy.entries(), starts = entries.filter(entry => entry.t === 'start'), told = `seed ${String(seed)}: ${steps.join(' ')}`;
    // Never two processes, and none left after close.
    expect(starts.filter(entry => entry.beside!.length > 0), told).toEqual([]);
    expect(starts.filter(entry => alive(entry.pid)), told).toEqual([]);
    // No start after a process whose cleanup cannot be proved.
    const lostAt = starts.findIndex(entry => entry.lost);
    if (lostAt >= 0) expect(starts, told).toHaveLength(lostAt + 1);
    // No request sent twice, and none to a build that was not approved.
    const prompts = entries.filter(entry => entry.method === 'session/prompt'), goals = prompts.flatMap(entry => [...new Set(entry.goals)]);
    expect(goals, told).toHaveLength(prompts.length);
    expect(new Set(goals).size, told).toBe(goals.length);
    expect(prompts.filter(entry => entry.build !== 'approved'), told).toEqual([]);
    // Close says so exactly when a cleanup was not proved.
    expect(closed instanceof AgyCliCleanupUncertainError, told).toBe(lostAt >= 0);
    return { starts: starts.length, lost: lostAt >= 0, prompts: prompts.length };
  };
  it('in 40 generated orders of request, warm-up failure, reinstall, swap, failed cleanup and close', async () => {
    const seen: Awaited<ReturnType<typeof runOrder>>[] = [];
    for (let seed = 1; seed <= 40; seed += 5) seen.push(...await Promise.all([0, 1, 2, 3, 4].map(offset => runOrder(seed + offset))));
    // The orders really reach the cases the rules are about.
    expect(seen.some(order => order.lost)).toBe(true);
    expect(seen.some(order => order.starts > 1)).toBe(true);
    expect(seen.some(order => order.prompts > 1)).toBe(true);
  }, 90_000);
});
