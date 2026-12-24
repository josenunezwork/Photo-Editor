import { createHash } from 'node:crypto';
import { spawn, type ChildProcess, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

/**
 * Every SAM 3.1 child the runner starts, and how its stand-in program answers. `received` holds the nouns a child has
 * read; `overlapped` is set if a child starts while an earlier one still runs; `holdStart` keeps the next child from
 * reporting ready.
 */
const sam = vi.hoisted(() => ({ children: [] as number[], seen: [] as string[], received: [] as string[],
  processes: [] as ChildProcess[], overlapped: false, holdStart: false }));
/** Lets the children answer the "held" requests they have read. */
const answerHeld = () => { for (const child of sam.processes) if (child.connected) child.send('answer', () => undefined); };
vi.mock('../generalImageWorker/sam31Runner', async importOriginal => {
  const actual = await importOriginal<typeof import('../generalImageWorker/sam31Runner')>();
  const { SAM31_VERSION, SAM31_MODEL_ID, SAM31_CHECKPOINT_SHA256 } = await import('@/lib/segmentation/sam31Protocol');
  const hello = { kind: 'ready', version: SAM31_VERSION, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256,
    backend: 'mps', capabilities: ['interactive', 'text'] };
  // A Node stand-in for sam31Native.py: answers each line after a short delay, answers "held" only when told to over
  // its IPC channel, and dies on a request named "crash".
  const program = `
    if (process.argv[1] !== 'hold-start') console.log(JSON.stringify(${JSON.stringify(hello)}));
    const held = [];
    process.on('message', () => { for (const answer of held.splice(0)) answer(); });
    require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
      const r = JSON.parse(line), source = r.source.sourceRef ?? r.source;
      if (r.text === 'crash') process.exit(3);
      const answer = () => console.log(JSON.stringify({ version: r.version, requestId: r.requestId, sourceSha256: source.sha256,
        width: source.width, height: source.height, modelId: ${JSON.stringify(SAM31_MODEL_ID)},
        checkpointSha256: ${JSON.stringify(SAM31_CHECKPOINT_SHA256)}, backend: 'mps', mode: r.mode,
        masks: [{ alpha8Base64: '/w==', score: 0.5, scoreKind: 'detector-confidence' }], detectedCount: 1, hasMore: false,
        elapsedMs: { encode: 1, decode: 1 } }));
      if (r.text === 'held') held.push(answer); else setTimeout(answer, 20);
      process.send(r.text);
    });
  `;
  const start = () => {
    if (sam.processes.some(child => child.exitCode === null && child.signalCode === null)) sam.overlapped = true;
    const child = spawn(process.execPath, ['-e', program, ...(sam.holdStart ? ['hold-start'] : [])], { stdio: ['pipe', 'pipe', 'pipe', 'ipc'] });
    sam.holdStart = false;
    sam.processes.push(child);
    child.on('message', noun => sam.received.push(noun as string));
    return child as ChildProcess as ChildProcessWithoutNullStreams;
  };
  class Sam31Runner extends actual.Sam31Runner {
    constructor(options: ConstructorParameters<typeof actual.Sam31Runner>[0]) {
      super({ ...options, verifyRuntime: async () => undefined, spawn: start,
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
  createMethodWorker, serveMethodWorker, shareMethodSegmenter, type executeMethodWork, type MethodWorkResult,
  type MethodWorkerChild, type MethodWorkerParent,
} from './methodWorker';

/** Waits on the child process itself, which a busy machine may start slowly. */
const WAIT = { timeout: 10_000, interval: 5 };

const roots: string[] = [];
beforeEach(async () => {
  sam.children.length = 0; sam.seen.length = 0; sam.received.length = 0; sam.processes.length = 0;
  sam.overlapped = false; sam.holdStart = false;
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

/** The run's shared port, naming each request in `arrived` as it joins the queue. */
function recordArrivals(arrived: string[]) {
  return (port: MethodSamPort) => {
    const shared = shareMethodSegmenter(port);
    return { ...shared, segment: (...args: Parameters<typeof shared.segment>) => {
      if (args[0].mode === 'text') arrived.push(args[0].text);
      return shared.segment(...args);
    } };
  };
}

it('answers photos in arrival order, one request at a time, each worker with its own answer', async () => {
  const arrived: string[] = [];
  const run = await openRun(4, true, recordArrivals(arrived));
  try {
    // Worker 0's photo arrives first; the others wait behind it rather than reaching the busy runner, then run
    // in the order they arrived. A photo's follow-up request keeps the child, which still holds that photo's encoding.
    const first = run.run(0, 'held,a2');
    await vi.waitFor(() => expect(sam.received).toEqual(['held']), WAIT);
    const second = run.run(1, 'b1,b2');
    await vi.waitFor(() => expect(arrived).toContain('b1'), WAIT);
    const third = run.run(2, 'c1');
    await vi.waitFor(() => expect(arrived).toContain('c1'), WAIT);
    const fourth = run.run(3, 'd1');
    await vi.waitFor(() => expect(arrived).toContain('d1'), WAIT);
    expect(sam.seen).toEqual(['held']);
    answerHeld();
    expect(await first).toEqual({ answers: ['method-held', 'method-a2'], sam31: true });
    expect(await second).toEqual({ answers: ['method-b1', 'method-b2'], sam31: true });
    expect(await third).toEqual({ answers: ['method-c1'], sam31: true });
    expect(await fourth).toEqual({ answers: ['method-d1'], sam31: true });
    expect(sam.seen).toEqual(['held', 'a2', 'b1', 'b2', 'c1', 'd1']);
    expect(sam.children).toHaveLength(1);
  } finally { await run.close(); }
});

it('drops a killed worker\'s requests, running or queued, without stalling the queue or crossing answers', async () => {
  const arrived: string[] = [];
  const run = await openRun(4, true, recordArrivals(arrived));
  try {
    // Killed while its request runs: the child has read it, so the runner cancels it, keeps the child and drains the
    // stale answer itself. The child answers only once told to, however slowly either process is scheduled.
    const doomed = run.run(0, 'held,never');
    await vi.waitFor(() => expect(sam.received).toEqual(['held']), WAIT);
    const waiting = run.run(1, 'c1');
    await vi.waitFor(() => expect(arrived).toEqual(['held', 'c1']), WAIT);
    run.killers[0]!();
    await expect(doomed).rejects.toThrow('method-worker-exited');
    answerHeld();
    expect(await waiting).toEqual({ answers: ['method-c1'], sam31: true });
    // Killed while its request waits in the parent's queue: the request leaves the queue and never reaches SAM 3.1.
    const ahead = run.run(2, 'held,d2');
    await vi.waitFor(() => expect(sam.received).toEqual(['held', 'c1', 'held']), WAIT);
    const queued = run.run(3, 'queued');
    await vi.waitFor(() => expect(arrived).toContain('queued'), WAIT);
    const after = run.run(1, 'c2'); // behind "queued", so its answer proves that request's turn has passed
    await vi.waitFor(() => expect(arrived).toContain('c2'), WAIT);
    run.killers[3]!();
    await expect(queued).rejects.toThrow('method-worker-exited');
    answerHeld();
    expect(await ahead).toEqual({ answers: ['method-held', 'method-d2'], sam31: true });
    expect(await after).toEqual({ answers: ['method-c2'], sam31: true });
    expect(sam.seen).not.toContain('never');
    expect(sam.seen).not.toContain('queued');
    expect(sam.children).toHaveLength(1);
  } finally { await run.close(); }
});

it('replaces a child whose worker is killed while it still starts, and never runs two at once', async () => {
  const arrived: string[] = [];
  const run = await openRun(2, true, recordArrivals(arrived));
  try {
    // A child that is not serving yet is stopped with its request; the next request starts another after it has exited.
    sam.holdStart = true;
    const doomed = run.run(0, 'never');
    await vi.waitFor(() => expect(sam.children).toHaveLength(1), WAIT);
    const waiting = run.run(1, 'g1');
    await vi.waitFor(() => expect(arrived).toEqual(['never', 'g1']), WAIT);
    run.killers[0]!();
    await expect(doomed).rejects.toThrow('method-worker-exited');
    expect(await waiting).toEqual({ answers: ['method-g1'], sam31: true });
    await vi.waitFor(() => expect(sam.received).toEqual(['g1']), WAIT);
    expect(sam.children).toHaveLength(2);
    expect(sam.overlapped).toBe(false);
  } finally { await run.close(); }
});

it('gives every waiting worker the error when the shared child fails', async () => {
  const run = await openRun(3, true);
  try {
    const crashing = run.run(0, 'crash');
    await vi.waitFor(() => expect(sam.seen).toEqual(['crash']), WAIT);
    const waiters = [run.run(1, 'e1'), run.run(2, 'f1')];
    const [crashed, ...rest] = await Promise.all([crashing, ...waiters]);
    // The request in flight gets the runner's own error, as a worker's own child gives it today; the waiting requests
    // reach the runner in turn and are answered by its replacement, as a worker's next request is today.
    expect(crashed!.answers).toEqual(['error:sam31-child-closed']);
    expect(rest.map(result => result!.answers)).toEqual([['method-e1'], ['method-f1']]);
    expect(sam.children).toHaveLength(2);
    expect(sam.overlapped).toBe(false);
  } finally { await run.close(); }
});
