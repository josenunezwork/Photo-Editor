import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { SAM31_CHECKPOINT_SHA256, SAM31_MODEL_ID, SAM31_VERSION, type Sam31Request } from '@/lib/segmentation/sam31Protocol';
const hashCalls = vi.hoisted(() => ({ count: 0 }));
vi.mock('node:crypto', async importOriginal => {
  const actual = await importOriginal<typeof import('node:crypto')>();
  return { ...actual, createHash: ((...args: Parameters<typeof actual.createHash>) => { hashCalls.count += 1; return actual.createHash(...args); }) as typeof actual.createHash };
});
import { createHash } from 'node:crypto';
import { Sam31Runner, type Sam31Spawn } from './sam31Runner';

function setup() {
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), killed: false, kill() { return true; } });
  const spawn = vi.fn<Sam31Spawn>(() => child as never);
  const runner = new Sam31Runner({ python: '/trusted/python', checkpoint: '/trusted/model.pt', codeRoot: '/trusted/code', spawn, verifyRuntime: async () => undefined });
  child.stdout.write(JSON.stringify({ kind: 'ready', version: SAM31_VERSION, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', capabilities: ['interactive', 'text'] }) + '\n');
  return { child, runner };
}
function req(id: string, rgba: Buffer, sha?: string): Sam31Request {
  return { version: SAM31_VERSION, requestId: id, source: { width: 1, height: 1, rgbaBase64: rgba.toString('base64'), sha256: sha ?? createHash('sha256').update(rgba).digest('hex') }, mode: 'text', text: 'cat' };
}
const turn = () => new Promise(r => setTimeout(r, 0));

describe('Sam31Runner verified source cache', () => {
  it('hashes a repeated source once and rehashes after change, bad sha, or child exit', async () => {
    const { child, runner } = setup();
    const internals = runner as unknown as { verifySourceDigest(s: Sam31Request['source'], f: string): void; verifiedSource: unknown; stop(e: Error): Promise<void> };
    const spy = vi.spyOn(internals, 'verifySourceDigest');
    const a = req('a', Buffer.from([1, 2, 3, 255]));
    internals.verifySourceDigest(a.source, 'x'); expect(internals.verifiedSource).toBe(a.source);
    const b = req('b', Buffer.from([9, 9, 9, 255])); const badSha = req('c', Buffer.from([9, 9, 9, 255]), 'a'.repeat(64));
    const before = hashCalls.count;
    internals.verifySourceDigest({ ...a.source }, 'x'); // equal bytes: no hash
    expect(hashCalls.count).toBe(before);
    internals.verifySourceDigest(b.source, 'x'); expect(hashCalls.count).toBe(before + 1); expect(internals.verifiedSource).toBe(b.source);
    expect(() => internals.verifySourceDigest(badSha.source, 'bad')).toThrow('bad');
    expect(internals.verifiedSource).toBe(b.source); // a failed check never replaces the cache
    await internals.stop(new Error('x')).catch(() => undefined);
    expect(internals.verifiedSource).toBeNull();
    expect(spy).toHaveBeenCalled(); void child;
  });
  it('segment rejects a bad digest even right after a verified source with the same bytes', async () => {
    const { runner } = setup(); const rgba = Buffer.from([1, 2, 3, 255]);
    const internals = runner as unknown as { verifySourceDigest(s: Sam31Request['source'], f: string): void };
    internals.verifySourceDigest(req('a', rgba).source, 'x');
    await expect(runner.segment(req('b', rgba, 'b'.repeat(64)), new AbortController().signal)).rejects.toThrow('sam31-source-digest');
    await turn();
  });
});
