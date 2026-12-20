import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { encodeNoiseProfile, measurePhotoNoise } from '@/lib/photoNoise';
import { mergeInsideSelection } from './wholeLayerFilterMerge';
import type { WholeLayerFilterJobIdentity } from './wholeLayerFilterWorkerProtocol';

/**
 * The worker entry, exercised through the exact surface a real Worker gives it: one `message`
 * listener on the global scope, and `postMessage` with a transfer list.
 *
 * What this file is for is the *boundary*, not the pixel math — the kernels have their own tests.
 * It asserts that the entry resolves a closed operation key against its own registry, echoes the
 * caller's identity untouched, transfers rather than copies, and answers a closed reason instead
 * of throwing when anything is wrong.
 */

interface Posted { message: Record<string, unknown>; transfer: readonly Transferable[] }

const posted: Posted[] = [];
let deliver: (data: unknown) => void = () => { throw new Error('the worker registered no listener'); };

// The worker entry talks to its global scope. Under Vitest that scope is Node's, which has
// neither `addEventListener` nor a worker-shaped `postMessage`, so they are installed rather than
// spied on — and removed again afterwards so no other file inherits them.
const scope = globalThis as unknown as Record<string, unknown>;
let originalAdd: unknown;
let originalPost: unknown;

function identity(overrides: Partial<WholeLayerFilterJobIdentity> = {}): WholeLayerFilterJobIdentity {
  return { requestId: 1, generation: 0, documentId: 'doc-a', layerId: 'layer-1', revision: 4, ...overrides };
}

function request(method: string, width = 4, height = 4, id = identity()) {
  return {
    kind: 'run',
    height,
    identity: id,
    method,
    params: {},
    pixels: new ArrayBuffer(width * height * 4),
    width,
  };
}

beforeEach(async () => {
  posted.length = 0;
  originalAdd = scope.addEventListener;
  originalPost = scope.postMessage;
  scope.addEventListener = (type: string, listener: (event: unknown) => void) => {
    if (type === 'message') deliver = (data: unknown) => { listener({ data }); };
  };
  scope.postMessage = (message: unknown, transfer: readonly Transferable[] = []) => {
    posted.push({ message: message as Record<string, unknown>, transfer });
  };

  vi.resetModules();
  await import('./wholeLayerFilter.worker');
});

afterEach(() => {
  if (originalAdd === undefined) delete scope.addEventListener; else scope.addEventListener = originalAdd;
  if (originalPost === undefined) delete scope.postMessage; else scope.postMessage = originalPost;
});

describe('the whole-layer filter worker entry', () => {
  it('runs a known operation and transfers the result buffer', () => {
    deliver(request('equalizeImage'));

    expect(posted).toHaveLength(1);
    const [reply] = posted;
    expect(reply.message.kind).toBe('ok');
    expect(reply.message.identity).toEqual(identity());
    expect(reply.message.width).toBe(4);
    expect(reply.message.height).toBe(4);
    // The reply's buffer must be the transferred one, not a copy left behind in the worker.
    expect(reply.transfer).toEqual([reply.message.pixels]);
    expect((reply.message.pixels as ArrayBuffer).byteLength).toBe(4 * 4 * 4);
  });

  it('echoes the caller identity byte for byte, inventing nothing', () => {
    const mine = identity({ requestId: 97, generation: 3, documentId: 'doc-z', layerId: 'layer-9', revision: 41 });
    deliver(request('equalizeImage', 2, 2, mine));

    expect(posted[0].message.identity).toEqual(mine);
  });

  it('answers a closed reason for an operation it does not have', () => {
    deliver(request('notAFilter'));

    expect(posted[0].message).toMatchObject({ kind: 'failed', reason: 'unknown-operation' });
    expect(posted[0].transfer).toEqual([]);
  });

  it('stays silent on a malformed message rather than replying to a job that does not exist', () => {
    deliver({ kind: 'run', method: 'equalizeImage' });
    deliver({ ...request('equalizeImage'), pixels: new ArrayBuffer(3) });
    deliver({ ...request('equalizeImage'), width: 0 });
    deliver('not an object');
    deliver(null);

    expect(posted).toEqual([]);
  });

  it('survives a kernel fault without reflecting its message', async () => {
    // A kernel that throws is induced deterministically rather than hunted for in a real filter:
    // what is under test is that the entry answers a CLOSED reason and keeps its message loop,
    // not which of the 22 happens to be fragile this month.
    vi.resetModules();
    vi.doMock('./wholeLayerFilterRegistry', () => ({
      workerFilterSpec: () => ({ process: () => { throw new Error('secret internal detail'); } }),
    }));
    await import('./wholeLayerFilter.worker');

    deliver(request('equalizeImage'));

    expect(posted).toHaveLength(1);
    expect(posted[0].message).toEqual({ kind: 'failed', identity: identity(), reason: 'kernel-threw' });
    expect(JSON.stringify(posted[0].message)).not.toContain('secret internal detail');
    vi.doUnmock('./wholeLayerFilterRegistry');
  });

  it('refuses to post pixels when a kernel returns the wrong dimensions', async () => {
    vi.resetModules();
    vi.doMock('./wholeLayerFilterRegistry', () => ({
      workerFilterSpec: () => ({ process: () => ({ width: 3, height: 3, data: new Uint8ClampedArray(3 * 3 * 4) }) }),
    }));
    await import('./wholeLayerFilter.worker');

    deliver(request('equalizeImage'));

    expect(posted[0].message).toEqual({ kind: 'failed', identity: identity(), reason: 'bad-output' });
    expect(posted[0].transfer).toEqual([]);
    vi.doUnmock('./wholeLayerFilterRegistry');
  });

  it('runs a match-color request and transfers the graded target buffer', async () => {
    const target = new Uint8ClampedArray([100, 100, 100, 255, 110, 110, 110, 255]);
    const reference = new Uint8ClampedArray([200, 120, 60, 255, 220, 140, 80, 255]);
    deliver({
      kind: 'match-color',
      identity: identity({ requestId: 7 }),
      width: 2,
      height: 1,
      pixels: target.buffer,
      referenceWidth: 2,
      referenceHeight: 1,
      referencePixels: reference.buffer,
    });
    // Match Color waits once for the filters WASM load (w-slicmatchwasm), so the reply arrives a few turns later.
    for (let i = 0; i < 20 && posted.length === 0; i += 1) await new Promise((r) => setTimeout(r, 0));

    expect(posted).toHaveLength(1);
    const [reply] = posted;
    expect(reply.message.kind).toBe('ok');
    expect(reply.message.identity).toEqual(identity({ requestId: 7 }));
    expect(reply.message.width).toBe(2);
    expect(reply.message.height).toBe(1);
    expect(reply.transfer).toEqual([reply.message.pixels]);
    const out = new Uint8ClampedArray(reply.message.pixels as ArrayBuffer);
    expect(out[0]).toBeGreaterThan(out[2]);
    expect(out[3]).toBe(255);
  });

  it('measures photo noise in the worker and transfers the original buffer back without copying', () => {
    const width = 24;
    const height = 24;
    const pixels = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < pixels.length; i += 4) {
      pixels[i] = (i * 13) & 255;
      pixels[i + 1] = (i * 29) & 255;
      pixels[i + 2] = (i * 47) & 255;
      pixels[i + 3] = 255;
    }
    const expectedNoise = encodeNoiseProfile(measurePhotoNoise({ width, height, data: pixels }));
    const buffer = pixels.buffer;

    deliver({
      kind: 'measure-noise',
      identity: identity({ requestId: 11 }),
      width,
      height,
      pixels: buffer,
    });

    expect(posted).toHaveLength(1);
    const [reply] = posted;
    expect(reply.message.kind).toBe('noise-ok');
    expect(reply.message.identity).toEqual(identity({ requestId: 11 }));
    expect(reply.message.noise).toBe(expectedNoise);
    expect(reply.message.pixels).toBe(buffer);
    expect(reply.transfer).toEqual([buffer]);
  });

  it('merges selection coverage inside the worker for single-worker run requests (solid and feathered)', () => {
    const width = 6;
    const height = 4;
    const src = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < src.length; i += 4) {
      src[i] = 40 + ((i >> 2) % 6) * 30;
      src[i + 1] = 80;
      src[i + 2] = 160;
      src[i + 3] = 255;
    }

    // Unclipped reference from the worker itself.
    deliver({
      kind: 'run',
      identity: identity({ requestId: 20 }),
      method: 'equalizeImage',
      params: {},
      width,
      height,
      pixels: src.slice().buffer,
    });
    const wholeOut = new Uint8ClampedArray(posted[0]!.message.pixels as ArrayBuffer);

    const rect = { x: 1, y: 1, w: 3, h: 2 };
    const mask = Uint8Array.from([0, 128, 255, 64, 192, 255]);
    const expectedSolid = mergeInsideSelection(src.slice(), wholeOut, width, { rect, bytes: null });
    const expectedFeathered = mergeInsideSelection(src.slice(), wholeOut, width, { rect, bytes: mask });

    deliver({
      kind: 'run',
      identity: identity({ requestId: 21 }),
      method: 'equalizeImage',
      params: {},
      width,
      height,
      pixels: src.slice().buffer,
      coverage: { rect, bytes: null },
    });
    deliver({
      kind: 'run',
      identity: identity({ requestId: 22 }),
      method: 'equalizeImage',
      params: {},
      width,
      height,
      pixels: src.slice().buffer,
      coverage: { rect, bytes: mask.slice().buffer },
    });

    expect(posted).toHaveLength(3);
    expect(new Uint8ClampedArray(posted[1]!.message.pixels as ArrayBuffer)).toEqual(expectedSolid);
    expect(new Uint8ClampedArray(posted[2]!.message.pixels as ArrayBuffer)).toEqual(expectedFeathered);

    // Out-of-bounds coverage stays silent as a malformed request.
    deliver({
      kind: 'run',
      identity: identity({ requestId: 23 }),
      method: 'equalizeImage',
      params: {},
      width,
      height,
      pixels: src.slice().buffer,
      coverage: { rect: { x: 4, y: 0, w: 4, h: 2 }, bytes: null },
    });
    expect(posted).toHaveLength(3);
  });
});
