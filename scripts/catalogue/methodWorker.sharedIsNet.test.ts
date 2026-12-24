import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SALIENT_OBJECT_SIZE } from '@/lib/segmentation/salientObjectModel';
import { openSharedObjectModel, shareObjectModels, SHARED_OBJECT_MODEL_UNAVAILABLE, type SharedObjectModelChild } from './sharedObjectModel';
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

it('loads a second model for a group only when allowed to and only when its requests keep waiting', async () => {
  const { fork, started } = fakeChildren();
  const models = shareObjectModels(4, () => openSharedObjectModel({ fork }));
  const worker = models.forWorker(0), other = models.forWorker(1);
  const pairs = async (count: number) => {
    for (let i = 0; i < count; i++) expect((await Promise.all([worker.run('object', input(0.5)), other.run('object', input(0.25))])).map(output => output[0])).toEqual([0.5, 0.25]);
  };
  try {
    await pairs(8);
    expect(started).toHaveLength(1);
    models.spare();
    await pairs(1);
    expect(started).toHaveLength(1);
    await pairs(3);
    expect(started).toHaveLength(2);
    expect(started[1]!.seen).toHaveLength(3);
  } finally { await models.close(); }
  expect(started.map(({ child }) => child.connected)).toEqual([false, false]);
});
