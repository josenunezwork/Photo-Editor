import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

/** Every SAM 3.1 child the runner starts, and how its stand-in program answers. */
const sam = vi.hoisted(() => ({ children: [] as number[], seen: [] as string[] }));
vi.mock('../generalImageWorker/sam31Runner', async importOriginal => {
  const actual = await importOriginal<typeof import('../generalImageWorker/sam31Runner')>();
  const { SAM31_VERSION, SAM31_MODEL_ID, SAM31_CHECKPOINT_SHA256 } = await import('@/lib/segmentation/sam31Protocol');
  const hello = { kind: 'ready', version: SAM31_VERSION, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256,
    backend: 'mps', capabilities: ['interactive', 'text'] };
  // A Node stand-in for sam31Native.py: answers each line after a short delay and dies on a request named "crash".
  const program = `
    console.log(JSON.stringify(${JSON.stringify(hello)}));
    require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
      const r = JSON.parse(line), source = r.source.sourceRef ?? r.source;
      if (r.text === 'crash') process.exit(3);
      setTimeout(() => console.log(JSON.stringify({ version: r.version, requestId: r.requestId, sourceSha256: source.sha256,
        width: source.width, height: source.height, modelId: ${JSON.stringify(SAM31_MODEL_ID)},
        checkpointSha256: ${JSON.stringify(SAM31_CHECKPOINT_SHA256)}, backend: 'mps', mode: r.mode,
        masks: [{ alpha8Base64: '/w==', score: 0.5, scoreKind: 'detector-confidence' }], detectedCount: 1, hasMore: false,
        elapsedMs: { encode: 1, decode: 1 } })), r.text === 'slow' ? 300 : 20);
    });
  `;
  class Sam31Runner extends actual.Sam31Runner {
    constructor(options: ConstructorParameters<typeof actual.Sam31Runner>[0]) {
      super({ ...options, verifyRuntime: async () => undefined, spawn: () => spawn(process.execPath, ['-e', program]),
        onChildStarted: pid => sam.children.push(pid) });
    }
    override async segment(...args: Parameters<InstanceType<typeof actual.Sam31Runner>['segment']>) {
      const [request, signal] = args;
      sam.seen.push(request.mode === 'text' ? request.text : request.requestId);
      return super.segment(request, signal);
    }
  }
  return { ...actual, Sam31Runner };
});

import { localMethodFixture } from '@/test/localMethodFixture';
import { METHOD_SAM_VERSION, type MethodSamRequest } from '@/lib/automation/generalImage/methodSamProtocol';
import type { MethodSamPort } from '@/lib/automation/generalImage/methodLocalSam';
import { openCatalogueSubjectSupport } from './localMethod';
import { methodSubjectAdmission } from './methodSubjectAdmission';
import {
  createMethodWorker, serveMethodWorker, shareMethodSegmenter, shareMethodSegmenters, type executeMethodWork, type MethodWorkResult,
  type MethodWorkerChild, type MethodWorkerParent,
} from './methodWorker';

const roots: string[] = [];
beforeEach(async () => {
  sam.children.length = 0; sam.seen.length = 0;
  const root = await mkdtemp(join(tmpdir(), 'method-shared-sam-')); roots.push(root);
  const settings = join(root, 'engine.json');
  await writeFile(settings, JSON.stringify({ 'sam31-python': '/trusted/python', 'sam31-checkpoint': '/trusted/model.pt', 'sam31-code-root': '/trusted/code' }));
  vi.stubEnv('GIMPSHOP_ENGINE_SETTINGS', settings);
  vi.stubEnv('GIMPSHOP_LOCAL_OBJECT_MODEL', 'off');
});
afterEach(async () => {
  vi.unstubAllEnvs();
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

/** One 1x1 photo per worker request set, so the queue can tell photos apart. */
function samRequest(text: string, photo: string): MethodSamRequest {
  const digest = createHash('sha256').update(photo).digest();
  const rgba = Buffer.from([digest[0]!, digest[1]!, digest[2]!, 255]);
  return { version: METHOD_SAM_VERSION, requestId: 'method-' + text, mode: 'text', text,
    source: { width: 1, height: 1, rgbaBase64: rgba.toString('base64'), sha256: createHash('sha256').update(rgba).digest('hex') } };
}

/**
 * Stands in for the photo work: opens the worker's real subject support, then asks SAM 3.1 once for each noun the
 * photo bytes name. The result carries the answers and the admission the worker saw.
 */
const askSam: typeof executeMethodWork = async (work, _decoder, subjectSupport) => {
  const support = await subjectSupport!();
  const nouns = new TextDecoder().decode(work.bytes).split(',');
  const answers: string[] = [];
  for (const noun of nouns) {
    if (!support.segmenter) { answers.push('no-sam'); continue; }
    try { answers.push((await support.segmenter.segment(samRequest(noun, nouns.join(',')), new AbortController().signal)).requestId); }
    catch (error) { answers.push('error:' + (error as Error).message); }
  }
  return { status: 'checks-passed', receipt: { answers, sam31: methodSubjectAdmission(support).sam31.enabled }, outputs: [] } as unknown as MethodWorkResult;
};

/** An in-process worker joined to its parent by two emitters; messages are cloned as IPC would. */
function inProcessFork(killers: (() => void)[]) {
  return (): MethodWorkerChild => {
    const toParent = new EventEmitter(), toWorker = new EventEmitter();
    let connected = true;
    const kill = () => {
      if (!connected) return;
      connected = false;
      toWorker.emit('disconnect');
      toParent.emit('disconnect');
      toParent.emit('exit');
    };
    killers.push(kill);
    const parent: MethodWorkerParent = {
      get connected() { return connected; },
      send(message, callback) {
        if (!connected) return false;
        const copy = structuredClone(message);
        setImmediate(() => { if (connected) toParent.emit('message', copy); });
        callback(null);
        return true;
      },
      disconnect: kill,
      on: (event, listener) => toWorker.on(event, listener),
      once: (event, listener) => toWorker.once(event, listener),
    };
    serveMethodWorker(parent, { execute: askSam, exit: () => undefined });
    return {
      get connected() { return connected; },
      pid: killers.length,
      send(message, callback) {
        if (!connected) { callback(new Error('channel closed')); return false; }
        const copy = structuredClone(message);
        setImmediate(() => { if (connected) toWorker.emit('message', copy); });
        callback(null);
        return true;
      },
      disconnect: kill,
      on: (event: string, listener: (...args: unknown[]) => void) => toParent.on(event, listener),
      once: (event: string, listener: (...args: unknown[]) => void) => toParent.once(event, listener),
    } as MethodWorkerChild;
  };
}

/** A run's workers as methodRun opens them: shared, the parent's support feeds one queue; otherwise each starts its own. */
async function openRun(workers: number, sharedSam: boolean, share = (port: MethodSamPort) => shareMethodSegmenter(port)) {
  const method = await localMethodFixture();
  const parent = await openCatalogueSubjectSupport({ method });
  const subjectAdmission = methodSubjectAdmission(parent.support);
  const killers: (() => void)[] = [];
  const port = parent.support.segmenter;
  const segmenter = sharedSam && port ? share(port) : undefined;
  const pool = Array.from({ length: workers }, () => createMethodWorker({ ...(segmenter ? { segmenter } : {}), fork: inProcessFork(killers) }));
  const context = { run: { method, parameters: {} }, subjectAdmission };
  const run = (worker: number, nouns: string) => pool[worker]!.execute({ bytes: new TextEncoder().encode(nouns) }, context)
    .then(result => result.receipt as unknown as { answers: string[]; sam31: boolean });
  return { run, killers, subjectAdmission, close: async () => { await Promise.all(pool.map(worker => worker.close())); await parent.close(); } };
}

it('starts one SAM 3.1 child for four workers that each need it (four without sharing)', async () => {
  for (const [sharedSam, children] of [[true, 1], [false, 4]] as const) {
    sam.children.length = 0;
    const run = await openRun(4, sharedSam);
    try {
      expect(sam.children).toHaveLength(0);
      const results = await Promise.all([0, 1, 2, 3].map(worker => run.run(worker, `w${worker}`)));
      expect(results).toEqual([0, 1, 2, 3].map(worker => ({ answers: [`method-w${worker}`], sam31: true })));
      expect(sam.children, `sharedSam=${sharedSam}`).toHaveLength(children);
    } finally { await run.close(); }
  }
});

it('answers photos in arrival order, one request at a time, each worker with its own answer', async () => {
  const run = await openRun(4, true);
  try {
    // Worker 0's slow photo arrives first; the others wait behind it rather than reaching the busy runner, then run
    // in the order they arrived. A photo's follow-up request keeps the child, which still holds that photo's encoding.
    const first = run.run(0, 'slow,a2');
    await vi.waitFor(() => expect(sam.seen).toEqual(['slow']));
    const second = run.run(1, 'b1,b2');
    await new Promise(resolve => setTimeout(resolve, 20));
    const third = run.run(2, 'c1');
    await new Promise(resolve => setTimeout(resolve, 20));
    const fourth = run.run(3, 'd1');
    expect(await first).toEqual({ answers: ['method-slow', 'method-a2'], sam31: true });
    expect(await second).toEqual({ answers: ['method-b1', 'method-b2'], sam31: true });
    expect(await third).toEqual({ answers: ['method-c1'], sam31: true });
    expect(await fourth).toEqual({ answers: ['method-d1'], sam31: true });
    expect(sam.seen).toEqual(['slow', 'a2', 'b1', 'b2', 'c1', 'd1']);
    expect(sam.children).toHaveLength(1);
  } finally { await run.close(); }
});

it('drops a killed worker\'s requests, running or queued, without stalling the queue or crossing answers', async () => {
  const run = await openRun(4, true);
  try {
    // Killed while its request runs: the runner cancels it and drains the stale answer itself.
    const doomed = run.run(0, 'slow,never');
    await vi.waitFor(() => expect(sam.seen).toEqual(['slow']));
    const waiting = run.run(1, 'c1');
    await new Promise(resolve => setTimeout(resolve, 30));
    run.killers[0]!();
    await expect(doomed).rejects.toThrow('method-worker-exited');
    expect(await waiting).toEqual({ answers: ['method-c1'], sam31: true });
    // Killed while its request waits in the parent's queue: the request leaves the queue and never reaches SAM 3.1.
    const ahead = run.run(2, 'slow,d2');
    await vi.waitFor(() => expect(sam.seen.filter(noun => noun === 'slow')).toHaveLength(2));
    const queued = run.run(3, 'queued');
    const after = run.run(1, 'c2');
    await new Promise(resolve => setTimeout(resolve, 30));
    run.killers[3]!();
    await expect(queued).rejects.toThrow('method-worker-exited');
    expect(await ahead).toEqual({ answers: ['method-slow', 'method-d2'], sam31: true });
    expect(await after).toEqual({ answers: ['method-c2'], sam31: true });
    expect(sam.seen).not.toContain('never');
    expect(sam.seen).not.toContain('queued');
    expect(sam.children).toHaveLength(1);
  } finally { await run.close(); }
});

it('gives every waiting worker the error when the shared child fails', async () => {
  const run = await openRun(3, true);
  try {
    const crashing = run.run(0, 'crash');
    await vi.waitFor(() => expect(sam.seen).toEqual(['crash']));
    const waiters = [run.run(1, 'e1'), run.run(2, 'f1')];
    const [crashed, ...rest] = await Promise.all([crashing, ...waiters]);
    // The request in flight gets the runner's own error, as a worker's own child gives it today; the waiting requests
    // reach the runner in turn and are answered by its replacement, as a worker's next request is today.
    expect(crashed!.answers).toEqual(['error:sam31-child-closed']);
    expect(rest.map(result => result!.answers)).toEqual([['method-e1'], ['method-f1']]);
    expect(sam.children).toHaveLength(2);
  } finally { await run.close(); }
});

it('spawns nothing without SAM settings, and parent and worker both read SAM 3.1 disabled', async () => {
  vi.stubEnv('GIMPSHOP_ENGINE_SETTINGS', join(roots[0]!, 'missing.json'));
  for (const sharedSam of [true, false]) {
    const run = await openRun(2, sharedSam);
    try {
      expect(run.subjectAdmission.sam31.enabled).toBe(false);
      expect(await run.run(0, 'g1')).toEqual({ answers: ['no-sam'], sam31: false });
      expect(await run.run(1, 'g2')).toEqual({ answers: ['no-sam'], sam31: false });
      expect(sam.children).toHaveLength(0);
    } finally { await run.close(); }
  }
});

it('keeps the shared admission equal to the parent\'s when SAM 3.1 is configured', async () => {
  const run = await openRun(1, true);
  try {
    expect(run.subjectAdmission.sam31.enabled).toBe(true);
    expect(await run.run(0, 'h1')).toEqual({ answers: ['method-h1'], sam31: true });
  } finally { await run.close(); }
});

it('gives each four workers their own shared child, so a fifth photo does not spend its SAM budget queued', async () => {
  // Each photo's SAM budget also runs while its request waits, so the fifth worker of an explicit 8-job run must not
  // wait behind four other photos. Its own request takes 50 ms against an 80 ms budget.
  const answer = (port: string) => ({ segment: (request: MethodSamRequest) => new Promise(resolve => setTimeout(
    () => resolve({ version: METHOD_SAM_VERSION, requestId: `${port}:${request.requestId}`, masks: [] }), 50)) }) as never;
  let opened = 0, closed = 0;
  const segmenters = shareMethodSegmenters(answer('first'), async () => {
    opened++;
    return { support: { segmenter: answer(`more${opened}`) }, close: async () => { closed++; } };
  });
  try {
    expect(segmenters.forWorker(3)).toBe(segmenters.forWorker(0));
    expect(segmenters.forWorker(4)).not.toBe(segmenters.forWorker(0));
    expect(opened).toBe(0);
    const firstFour = [0, 1, 2, 3].map(worker => segmenters.forWorker(worker).segment(samRequest(`w${worker}`, `p${worker}`), new AbortController().signal));
    const fifth = segmenters.forWorker(4).segment(samRequest('w4', 'p4'), AbortSignal.timeout(80));
    await expect(fifth).resolves.toMatchObject({ requestId: 'more1:method-w4' });
    expect((await Promise.all(firstFour)).map(response => response.requestId)).toEqual([0, 1, 2, 3].map(worker => `first:method-w${worker}`));
    expect(opened).toBe(1);
  } finally { await segmenters.close(); }
  expect(closed).toBe(1);
});

/** A SAM 3.1 stand-in that answers after `ms` and stops when its signal aborts, as the runner does. */
function slowPort(ms: number): MethodSamPort {
  return {
    segment: (request, signal) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => resolve({ version: METHOD_SAM_VERSION, requestId: request.requestId, masks: [] } as never), ms);
      signal.addEventListener('abort', () => { clearTimeout(timer); reject(new Error('sam31-cancelled')); }, { once: true });
    }),
  };
}
/** The signal methodLocalSam gives a photo's requests: its own budget clock unless the port times the budget. */
const photoSignal = (port: MethodSamPort, budgetMs: number) => port.timesBudget ? new AbortController().signal : AbortSignal.timeout(budgetMs);

it('does not spend a photo\'s SAM budget while it waits behind other photos for the shared child', async () => {
  // Three photos in one queue, 50 ms of SAM work each, an 80 ms budget: the third waits 100 ms before its turn.
  const shared = shareMethodSegmenter(slowPort(50), undefined, 80);
  const answers = ['first', 'second', 'third'].map(photo => shared.segment(samRequest(photo, photo), photoSignal(shared, 80)));
  expect((await Promise.all(answers)).map(response => response.requestId)).toEqual(['method-first', 'method-second', 'method-third']);
});

it('still cancels a photo whose own SAM 3.1 requests run past its budget', async () => {
  const shared = shareMethodSegmenter(slowPort(50), undefined, 80);
  const signal = photoSignal(shared, 80);
  await expect(shared.segment(samRequest('one', 'p'), signal)).resolves.toMatchObject({ requestId: 'method-one' });
  await expect(shared.segment(samRequest('two', 'p'), signal)).rejects.toThrow('sam31-cancelled');
});

it('gives two jobs on byte-identical photos their own SAM budgets, through the shared port', async () => {
  // Same bytes, same request id, a fresh signal per call (as the parent gives each IPC request): only the job differs.
  // 50 ms of SAM work each against an 80 ms budget, so the second job waits 50 ms behind the first.
  const shared = shareMethodSegmenter(slowPort(50), 0, 80);
  const [jobA, jobB] = [{}, {}];
  const answers = [jobA, jobB].map(job => shared.segment(samRequest('same', 'same-photo'), new AbortController().signal, job));
  await expect(Promise.all(answers)).resolves.toMatchObject([{ requestId: 'method-same' }, { requestId: 'method-same' }]);
  // One job's later requests still spend what is left of that job's budget.
  const job = {};
  await expect(shared.segment(samRequest('one', 'p'), new AbortController().signal, job)).resolves.toMatchObject({ requestId: 'method-one' });
  await expect(shared.segment(samRequest('two', 'p'), new AbortController().signal, job)).rejects.toThrow('sam31-cancelled');
});

it('gives two workers running byte-identical photos their own SAM budgets', async () => {
  const run = await openRun(2, true, () => shareMethodSegmenter(slowPort(50), 0, 80));
  try {
    const results = await Promise.all([run.run(0, 'dup'), run.run(1, 'dup')]);
    expect(results).toEqual([{ answers: ['method-dup'], sam31: true }, { answers: ['method-dup'], sam31: true }]);
    // Each worker's next photo is a new job with a new budget, even though the bytes repeat.
    expect(await run.run(0, 'dup')).toEqual({ answers: ['method-dup'], sam31: true });
    // One photo's requests still share its budget across IPC calls: 50 + 50 ms runs past 80 ms.
    expect(await run.run(1, 'one,two')).toEqual({ answers: ['method-one', 'error:sam31-cancelled'], sam31: true });
  } finally { await run.close(); }
});
