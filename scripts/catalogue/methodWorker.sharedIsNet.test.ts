import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { localMethodFixture } from '@/test/localMethodFixture';
import { SALIENT_OBJECT_MODEL, SALIENT_OBJECT_SIZE, salientObjectProbability } from '@/lib/segmentation/salientObjectModel';
import { localModelCacheDirectory, openLocalObjectModel } from '../marketplaceBatch/localObjectModel';
import { openCatalogueSubjectSupport } from './localMethod';
import { methodRunSharesObjectModel } from './methodRun';
import { methodSubjectAdmission } from './methodSubjectAdmission';
import { createMethodWorker, serveMethodWorker, type executeMethodWork, type MethodWorkResult, type MethodWorkerChild, type MethodWorkerParent } from './methodWorker';
import {
  openSharedObjectModel, serveSharedObjectModel, shareObjectModels, SHARED_OBJECT_MODEL_UNAVAILABLE,
  type SharedObjectModelChild, type SharedObjectModelParent,
} from './sharedObjectModel';

const objectModelCached = existsSync(join(localModelCacheDirectory(), SALIENT_OBJECT_MODEL.fileName));
const INPUT_LENGTH = 3 * SALIENT_OBJECT_SIZE * SALIENT_OBJECT_SIZE;
const OUTPUT_LENGTH = SALIENT_OBJECT_SIZE * SALIENT_OBJECT_SIZE;

const roots: string[] = [];
beforeEach(async () => {
  const root = await mkdtemp(join(tmpdir(), 'method-shared-isnet-')); roots.push(root);
  // No SAM 3.1 runtime, and an empty model cache whose download is refused: a worker that compiles its own object
  // model fails visibly instead of loading one.
  vi.stubEnv('GIMPSHOP_ENGINE_SETTINGS', join(root, 'missing-engine.json'));
  vi.stubEnv('GIMPSHOP_LOCAL_OBJECT_MODEL', 'on');
});
afterEach(async () => {
  vi.unstubAllEnvs(); vi.unstubAllGlobals();
  await Promise.all(roots.splice(0).map(path => rm(path, { recursive: true, force: true })));
});

/** A synthetic product scene: a warm disc on a graded noisy backdrop. */
function scene(width: number, height: number, seed: number) {
  const rgba = new Uint8Array(width * height * 4);
  let s = seed;
  const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4, inside = Math.hypot(x - width / 2, y - height / 2) < Math.min(width, height) * 0.3;
    const bg = 140 + 80 * (x / width) + 20 * (rnd() - 0.5);
    rgba[i] = inside ? 230 : bg; rgba[i + 1] = inside ? 200 : bg * 0.92; rgba[i + 2] = inside ? 150 : bg * 0.85; rgba[i + 3] = 255;
  }
  return { width, height, rgba };
}

/** A stand-in shared child: answers each input with a plane derived from it, dies on input[0] = -1, hangs on -2. */
function fakeChildren() {
  const started: { child: SharedObjectModelChild; seen: number[] }[] = [];
  const fork = (): SharedObjectModelChild => {
    const events = new EventEmitter();
    let connected = true, exited = false;
    const exit = () => { if (exited) return; exited = true; connected = false; setImmediate(() => events.emit('exit')); };
    const seen: number[] = [];
    const child: SharedObjectModelChild = {
      get connected() { return connected; },
      send(message, callback) {
        callback(null);
        const head = message.input[0]!;
        seen.push(head);
        if (head === -1) { exit(); return true; }
        if (head === -2) return true;
        setTimeout(() => {
          if (!connected) return;
          const output = new Float32Array(OUTPUT_LENGTH).fill(head);
          events.emit('message', structuredClone({ kind: 'ran', id: message.id, output }));
        }, 5);
        return true;
      },
      disconnect: exit,
      kill: () => { exit(); return true; },
      on: (event: string, listener: (...args: unknown[]) => void) => events.on(event, listener),
      once: (event: string, listener: (...args: unknown[]) => void) => events.once(event, listener),
    } as SharedObjectModelChild;
    started.push({ child, seen });
    return child;
  };
  return { fork, started };
}
const input = (head: number) => { const a = new Float32Array(INPUT_LENGTH); a[0] = head; return a; };

it('starts no child until the first request, then serves every request on that one child', async () => {
  const { fork, started } = fakeChildren();
  const shared = openSharedObjectModel({ fork });
  try {
    expect(shared.starts).toBe(0);
    const outputs = await Promise.all([0.1, 0.2, 0.3, 0.4].map(head => shared.run('object', input(head))));
    expect(outputs.map(output => output[0])).toEqual([0.1, 0.2, 0.3, 0.4].map(head => Math.fround(head)));
    expect(shared.starts).toBe(1);
    expect(started[0]!.seen).toEqual([0.1, 0.2, 0.3, 0.4].map(head => Math.fround(head)));
  } finally { await shared.close(); }
});

it('fails the photos waiting on a dead child, restarts it once, then fails cleanly without a third child', async () => {
  const { fork, started } = fakeChildren();
  const shared = openSharedObjectModel({ fork });
  try {
    const dying = shared.run('object', input(-1));
    const queued = shared.run('object', input(0.5));
    await expect(dying).rejects.toThrow(SHARED_OBJECT_MODEL_UNAVAILABLE);
    await expect(queued).rejects.toThrow(SHARED_OBJECT_MODEL_UNAVAILABLE);
    expect((await shared.run('object', input(0.25)))[0]).toBe(0.25);
    expect(shared.starts).toBe(2);
    await expect(shared.run('object', input(-1))).rejects.toThrow(SHARED_OBJECT_MODEL_UNAVAILABLE);
    await expect(shared.run('object', input(0.75))).rejects.toThrow(SHARED_OBJECT_MODEL_UNAVAILABLE);
    expect(shared.starts).toBe(2);
    expect(started).toHaveLength(2);
  } finally { await shared.close(); }
});

it('stops a hung child at its timeout instead of hanging the run', async () => {
  const { fork, started } = fakeChildren();
  const shared = openSharedObjectModel({ fork, loadTimeoutMs: 50, runTimeoutMs: 50 });
  try {
    const at = Date.now();
    await expect(shared.run('object', input(-2))).rejects.toThrow(SHARED_OBJECT_MODEL_UNAVAILABLE);
    expect(Date.now() - at).toBeLessThan(2_000);
    expect(started[0]!.child.connected).toBe(false);
    expect((await shared.run('object', input(0.5)))[0]).toBe(0.5);
  } finally { await shared.close(); }
});

it('stops every group\'s child when the run closes, one child per group of workers', async () => {
  const { fork, started } = fakeChildren();
  const models = shareObjectModels(4, () => openSharedObjectModel({ fork }));
  const ports = Array.from({ length: 8 }, (_, index) => models.forWorker(index));
  expect(new Set(ports).size).toBe(2);
  expect(ports[3]).toBe(ports[0]); expect(ports[4]).not.toBe(ports[0]);
  await Promise.all(ports.map((port, index) => port.run('object', input(index / 10))));
  expect(started).toHaveLength(2);
  await models.close();
  expect(started.every(({ child }) => !child.connected)).toBe(true);
  await expect(ports[0]!.run('object', input(0.1))).rejects.toThrow(SHARED_OBJECT_MODEL_UNAVAILABLE);
});

it('shares only a forked run of more than one worker that has an object model', () => {
  expect(methodRunSharesObjectModel({ workers: 1, inProcess: false, objectModel: true, env: {} })).toBe(false);
  expect(methodRunSharesObjectModel({ workers: 4, inProcess: false, objectModel: true, env: {} })).toBe(true);
  expect(methodRunSharesObjectModel({ workers: 4, inProcess: true, objectModel: true, env: {} })).toBe(false);
  expect(methodRunSharesObjectModel({ workers: 4, inProcess: false, objectModel: false, env: {} })).toBe(false);
  expect(methodRunSharesObjectModel({ workers: 4, inProcess: false, objectModel: true, env: { GIMPSHOP_SHARED_OBJECT_MODEL: 'off' } })).toBe(false);
});

it('answers the child side one input at a time and exits when the parent goes', async () => {
  const toChild = new EventEmitter(), answers: unknown[] = [];
  let exits = 0, closes = 0, running = 0, most = 0;
  const parent: SharedObjectModelParent = {
    connected: true,
    send: (message, callback) => { answers.push(message); callback(null); return true; },
    on: (event, listener) => toChild.on(event, listener),
    once: (event, listener) => toChild.once(event, listener),
  };
  serveSharedObjectModel(parent, { exit: () => { exits++; }, runner: {
    run: async (_model, input) => { running++; most = Math.max(most, running); await new Promise(resolve => setTimeout(resolve, 5)); running--;
      if (input[0] === -1) throw new Error('compile failed'); return new Float32Array(2).fill(input[0]!); },
    close: () => { closes++; },
  } });
  toChild.emit('message', { kind: 'run', id: 1, model: 'object', input: new Float32Array([0.5]) });
  toChild.emit('message', { kind: 'run', id: 2, model: 'people', input: new Float32Array([-1]) });
  await vi.waitFor(() => expect(answers).toHaveLength(2));
  expect(answers).toEqual([{ kind: 'ran', id: 1, output: new Float32Array([0.5, 0.5]) }, { kind: 'failed', id: 2, reason: 'compile failed' }]);
  expect(most).toBe(1);
  toChild.emit('disconnect');
  expect([exits, closes]).toEqual([1, 1]);
});

/** Stands in for the photo work: opens the worker's real subject support and asks its object model for one scene. */
const askObject: typeof executeMethodWork = async (work, _decoder, subjectSupport) => {
  const support = await subjectSupport!();
  const [width, height, seed] = new TextDecoder().decode(work.bytes).split(',').map(Number) as [number, number, number];
  let answer: string;
  if (!support.objectModel) answer = 'no-object-model';
  else {
    try { answer = createHash('sha256').update((await support.objectModel.segmentObject(scene(width, height, seed))).alpha).digest('hex'); }
    catch (error) { answer = 'error:' + (error as Error).message; }
  }
  return { status: 'checks-passed', receipt: { answer, isNet: methodSubjectAdmission(support).isNet.enabled }, outputs: [] } as unknown as MethodWorkResult;
};

/** An in-process worker joined to its parent by two emitters; messages are cloned as IPC would. */
function inProcessFork(): () => MethodWorkerChild {
  return () => {
    const toParent = new EventEmitter(), toWorker = new EventEmitter();
    let connected = true;
    const kill = () => { if (!connected) return; connected = false; toWorker.emit('disconnect'); toParent.emit('disconnect'); toParent.emit('exit'); };
    const parent: MethodWorkerParent = {
      get connected() { return connected; },
      send(message, callback) { const copy = structuredClone(message); setImmediate(() => { if (connected) toParent.emit('message', copy); }); callback(null); return true; },
      disconnect: kill,
      on: (event, listener) => toWorker.on(event, listener),
      once: (event, listener) => toWorker.once(event, listener),
    };
    serveMethodWorker(parent, { execute: askObject, exit: () => undefined });
    return {
      get connected() { return connected; },
      pid: 1,
      send(message, callback) {
        if (!connected) { callback(new Error('channel closed')); return false; }
        const copy = structuredClone(message); setImmediate(() => { if (connected) toWorker.emit('message', copy); }); callback(null); return true;
      },
      disconnect: kill,
      on: (event: string, listener: (...args: unknown[]) => void) => toParent.on(event, listener),
      once: (event: string, listener: (...args: unknown[]) => void) => toParent.once(event, listener),
    } as MethodWorkerChild;
  };
}

it('runs a worker\'s object model on the group\'s shared model, and compiles its own without one (--jobs 1)', async () => {
  // A worker that compiles its own model reaches the (empty) cache and the refused download; a shared one never does.
  vi.stubEnv('GIMPSHOP_MODEL_CACHE', join(roots[0]!, 'models'));
  const downloads: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => { downloads.push(String(url)); return new Response(null, { status: 404 }); });
  const method = await localMethodFixture();
  const parentSupport = await openCatalogueSubjectSupport({ method });
  const subjectAdmission = methodSubjectAdmission(parentSupport.support);
  expect(subjectAdmission.isNet.enabled).toBe(true);
  const context = { run: { method, parameters: {} }, subjectAdmission };
  const inputs: Float32Array[] = [];
  const asked: string[] = [];
  const objectModel = { run: async (model: 'object' | 'people', input: Float32Array) => { asked.push(model); inputs.push(input); return new Float32Array(OUTPUT_LENGTH).fill(0.6); } };
  const shared = createMethodWorker({ objectModel, fork: inProcessFork() });
  const own = createMethodWorker({ fork: inProcessFork() });
  try {
    const sharedResult = (await shared.execute({ bytes: new TextEncoder().encode('64,48,3') }, context)).receipt as unknown as { answer: string; isNet: boolean };
    expect(asked).toEqual(['object']);
    expect(inputs[0]).toHaveLength(INPUT_LENGTH);
    const expected = createHash('sha256').update(salientObjectProbability(new Float32Array(OUTPUT_LENGTH).fill(0.6)).alpha).digest('hex');
    expect(sharedResult).toEqual({ answer: expected, isNet: true });
    expect(downloads).toEqual([]);
    const ownResult = (await own.execute({ bytes: new TextEncoder().encode('64,48,3') }, context)).receipt as unknown as { answer: string; isNet: boolean };
    expect(ownResult).toEqual({ answer: expect.stringMatching(/^error:.*could not be downloaded \(404\)/), isNet: true });
    expect(downloads).toEqual([SALIENT_OBJECT_MODEL.url]);
    expect(inputs).toHaveLength(1);
  } finally { await Promise.all([shared.close(), own.close(), parentSupport.close()]); }
});

it.skipIf(!objectModelCached)('gives the same mask from the shared child as from the worker\'s own session', async () => {
  const own = openLocalObjectModel();
  const shared = openSharedObjectModel();
  const viaShared = openLocalObjectModel({ runModel: (model, input) => shared.run(model, input) });
  try {
    for (const [width, height, seed] of [[640, 480, 1], [300, 400, 2]] as const) {
      const source = scene(width, height, seed);
      const mine = await own.segmentObject(source);
      const theirs = await viaShared.segmentObject(source);
      expect(theirs.width).toBe(mine.width);
      expect(Buffer.from(theirs.alpha).equals(Buffer.from(mine.alpha))).toBe(true);
    }
    expect(shared.starts).toBe(1);
  } finally { own.close(); viaShared.close(); await shared.close(); }
}, 120_000);

it('gives the same person mask from the shared child as from the worker\'s own person model', async () => {
  const own = openLocalObjectModel();
  const shared = openSharedObjectModel();
  const viaShared = openLocalObjectModel({ runModel: (model, input) => shared.run(model, input) });
  try {
    // A pale figure on a dark ground, so the person model has something to answer; null (no person) must match too.
    for (const [width, height, seed] of [[320, 480, 4], [256, 256, 5]] as const) {
      const source = scene(width, height, seed);
      const mine = await own.segmentPeople(source);
      const theirs = await viaShared.segmentPeople(source);
      expect(theirs === null ? null : Buffer.from(theirs).toString('base64')).toBe(mine === null ? null : Buffer.from(mine).toString('base64'));
    }
    expect(shared.starts).toBe(1);
  } finally { own.close(); viaShared.close(); await shared.close(); }
}, 120_000);
