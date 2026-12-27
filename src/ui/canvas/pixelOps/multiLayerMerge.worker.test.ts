import { readFile } from 'node:fs/promises';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fuseExposures } from '@/lib/pixelOps/exposureFusion';
import {
  FILTERS2_WASM_SHA256,
  filters2WasmCallCount,
  resetFilters2WasmForTests,
} from '@/lib/pixelOps/filters2Wasm';
import { focusStack } from '@/lib/pixelOps/focusStack';
import type { RgbaImage } from '@/lib/pixelOps/rgbaImage';

import type { MultiLayerMergeJobIdentity } from './multiLayerMergeWorkerProtocol';

interface Posted {
  readonly message: Record<string, unknown>;
  readonly transfer: readonly Transferable[];
}

const WASM_URL = new URL('../../../../native/filters2-wasm/filters2.wasm', import.meta.url);

const posted: Posted[] = [];
let deliver: (data: unknown) => void = () => {
  throw new Error('multiLayerMerge.worker registered no message listener');
};

const scope = globalThis as unknown as Record<string, unknown>;
let originalAdd: unknown;
let originalPost: unknown;

function identity(overrides: Partial<MultiLayerMergeJobIdentity> = {}): MultiLayerMergeJobIdentity {
  return { requestId: 1, generation: 0, documentId: 'doc-merge', revision: 7, ...overrides };
}

function syntheticFrames(width: number, height: number, count: number, withAlphaHole = false): RgbaImage[] {
  const frames: RgbaImage[] = [];
  for (let k = 0; k < count; k += 1) {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const idx = (y * width + x) * 4;
        const wave = Math.sin((x + k * 7) * 0.35) * Math.cos((y + k * 5) * 0.25);
        const sharp = k === 1 && ((x + y) & 1) === 0 ? 45 : 0;
        data[idx] = Math.max(0, Math.min(255, Math.round(60 + k * 55 + wave * 40 + sharp)));
        data[idx + 1] = Math.max(0, Math.min(255, Math.round(90 + k * 30 - wave * 35 + sharp)));
        data[idx + 2] = Math.max(0, Math.min(255, Math.round(140 - k * 25 + wave * 30)));
        data[idx + 3] = withAlphaHole && k === 0 && x < 4 && y < 4 ? 0 : 255;
      }
    }
    frames.push({ width, height, data });
  }
  return frames;
}

function makeRequest(
  kind: string,
  frames: readonly RgbaImage[],
  id: MultiLayerMergeJobIdentity = identity(),
) {
  return {
    kind,
    identity: id,
    width: frames[0]!.width,
    height: frames[0]!.height,
    inputs: frames.map((frame) => frame.data.slice().buffer),
  };
}

async function waitForPosted(count: number): Promise<void> {
  for (let i = 0; i < 60 && posted.length < count; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

function installScope(): void {
  posted.length = 0;
  originalAdd = scope.addEventListener;
  originalPost = scope.postMessage;
  scope.addEventListener = (type: string, listener: (event: unknown) => void) => {
    if (type === 'message') {
      deliver = (data: unknown) => { listener({ data }); };
    }
  };
  scope.postMessage = (message: unknown, transfer: readonly Transferable[] = []) => {
    posted.push({ message: message as Record<string, unknown>, transfer });
  };
}

beforeEach(async () => {
  installScope();
  vi.resetModules();
  resetFilters2WasmForTests();
  await import('./multiLayerMerge.worker');
});

afterEach(() => {
  if (originalAdd === undefined) delete scope.addEventListener; else scope.addEventListener = originalAdd;
  if (originalPost === undefined) delete scope.postMessage; else scope.postMessage = originalPost;
  resetFilters2WasmForTests();
  vi.doUnmock('@/lib/pixelOps/exposureFusion');
});

describe('multiLayerMerge.worker', () => {
  it.each(['exposure-fusion', 'focus-stack'] as const)(
    'runs %s bit-identically to the main-thread kernel and transfers the output buffer zero-copy',
    async (kind) => {
      const frames = syntheticFrames(24, 18, 3, true);
      const mine = identity({ requestId: 19, generation: 2, documentId: 'doc-parity', revision: 11 });
      deliver(makeRequest(kind, frames, mine));
      await waitForPosted(1);

      expect(posted).toHaveLength(1);
      const reply = posted[0]!;
      expect(reply.message.kind).toBe('ok');
      expect(reply.message.identity).toEqual(mine);
      expect(reply.message.width).toBe(24);
      expect(reply.message.height).toBe(18);
      expect(reply.transfer).toEqual([reply.message.pixels]);

      const workerPixels = new Uint8ClampedArray(reply.message.pixels as ArrayBuffer);
      const reference = kind === 'exposure-fusion' ? fuseExposures(frames) : focusStack(frames);
      expect(workerPixels).toEqual(reference.data);
    },
  );

  it('preloads filters2.wasm asynchronously before the first merge so WASM latches instead of JS', async () => {
    const wasmBytes = new Uint8Array(await readFile(WASM_URL));
    vi.resetModules();
    posted.length = 0;
    const filters2 = await import('@/lib/pixelOps/filters2Wasm');
    // Async-only source models a browser fetch (sync Node load is disabled when sourceOverride is set).
    filters2.resetFilters2WasmForTests(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      return wasmBytes;
    }, FILTERS2_WASM_SHA256);
    await import('./multiLayerMerge.worker');

    const frames = syntheticFrames(16, 16, 2);
    deliver(makeRequest('focus-stack', frames, identity({ requestId: 1 })));
    // Still waiting on the async preload, so no reply yet.
    expect(posted).toHaveLength(0);

    await waitForPosted(1);
    expect(posted).toHaveLength(1);
    expect(posted[0]!.message.kind).toBe('ok');
    expect(filters2.filters2WasmCallCount()).toBeGreaterThan(0);

    // Second request after preload settles runs synchronously.
    deliver(makeRequest('exposure-fusion', frames, identity({ requestId: 2 })));
    expect(posted).toHaveLength(2);
    expect(posted[1]!.message.kind).toBe('ok');
  });

  it('preserves arrival order when a second request arrives while filters2.wasm preload is pending', async () => {
    const wasmBytes = new Uint8Array(await readFile(WASM_URL));
    vi.resetModules();
    posted.length = 0;
    const filters2 = await import('@/lib/pixelOps/filters2Wasm');
    filters2.resetFilters2WasmForTests(async () => {
      await new Promise((resolve) => setTimeout(resolve, 15));
      return wasmBytes;
    }, FILTERS2_WASM_SHA256);
    await import('./multiLayerMerge.worker');

    const frames = syntheticFrames(8, 8, 2);
    deliver(makeRequest('exposure-fusion', frames, identity({ requestId: 10 })));
    deliver(makeRequest('focus-stack', frames, identity({ requestId: 11 })));
    await waitForPosted(2);

    expect(posted.map((entry) => (entry.message.identity as MultiLayerMergeJobIdentity).requestId)).toEqual([10, 11]);
    expect(posted.every((entry) => entry.message.kind === 'ok')).toBe(true);
  });

  it('falls back cleanly to the JS reference when filters2.wasm is unavailable', async () => {
    vi.resetModules();
    posted.length = 0;
    const filters2 = await import('@/lib/pixelOps/filters2Wasm');
    filters2.resetFilters2WasmForTests(async () => {
      throw new Error('wasm disabled');
    }, FILTERS2_WASM_SHA256);
    await import('./multiLayerMerge.worker');

    const frames = syntheticFrames(12, 10, 2);
    deliver(makeRequest('exposure-fusion', frames));
    await waitForPosted(1);

    expect(posted).toHaveLength(1);
    expect(posted[0]!.message.kind).toBe('ok');
    expect(filters2.filters2WasmCallCount()).toBe(0);
    // Reference also runs JS because the module is unavailable in this module instance.
    const { fuseExposures: fuseJs } = await import('@/lib/pixelOps/exposureFusion');
    expect(new Uint8ClampedArray(posted[0]!.message.pixels as ArrayBuffer)).toEqual(fuseJs(frames).data);
  });

  it('answers closed failure reasons for unknown operations and out-of-range input counts', () => {
    const frames = syntheticFrames(4, 4, 2);
    deliver(makeRequest('not-a-merge', frames, identity({ requestId: 3 })));
    deliver({
      kind: 'exposure-fusion',
      identity: identity({ requestId: 4 }),
      width: 4,
      height: 4,
      inputs: [new ArrayBuffer(4 * 4 * 4)],
    });
    deliver({
      kind: 'focus-stack',
      identity: identity({ requestId: 5 }),
      width: 4,
      height: 4,
      inputs: Array.from({ length: 9 }, () => new ArrayBuffer(4 * 4 * 4)),
    });

    expect(posted.map((entry) => entry.message)).toEqual([
      { kind: 'failed', identity: identity({ requestId: 3 }), reason: 'unknown-operation' },
      { kind: 'failed', identity: identity({ requestId: 4 }), reason: 'bad-request' },
      { kind: 'failed', identity: identity({ requestId: 5 }), reason: 'bad-request' },
    ]);
    expect(posted.every((entry) => entry.transfer.length === 0)).toBe(true);
    expect(filters2WasmCallCount()).toBe(0);
  });

  it('stays silent on malformed envelopes rather than replying to nonexistent jobs', () => {
    deliver(null);
    deliver('bad');
    deliver({ kind: 'exposure-fusion' });
    deliver({ kind: 'exposure-fusion', identity: identity(), width: 0, height: 4, inputs: [] });
    deliver({
      kind: 'exposure-fusion',
      identity: identity(),
      width: 4,
      height: 4,
      inputs: [new ArrayBuffer(4 * 4 * 4), new ArrayBuffer(3)],
    });

    expect(posted).toEqual([]);
  });

  it('survives a kernel fault without reflecting its message', async () => {
    vi.resetModules();
    posted.length = 0;
    vi.doMock('@/lib/pixelOps/exposureFusion', () => ({
      fuseExposures: () => { throw new Error('secret internal detail'); },
    }));
    await import('./multiLayerMerge.worker');

    deliver(makeRequest('exposure-fusion', syntheticFrames(4, 4, 2)));
    await waitForPosted(1);

    expect(posted).toHaveLength(1);
    expect(posted[0]!.message).toEqual({
      kind: 'failed',
      identity: identity(),
      reason: 'kernel-threw',
    });
    expect(JSON.stringify(posted[0]!.message)).not.toContain('secret internal detail');
  });

  it('refuses to post pixels when a kernel returns mismatched dimensions', async () => {
    vi.resetModules();
    posted.length = 0;
    vi.doMock('@/lib/pixelOps/exposureFusion', () => ({
      fuseExposures: () => ({ width: 2, height: 2, data: new Uint8ClampedArray(2 * 2 * 4) }),
    }));
    await import('./multiLayerMerge.worker');

    deliver(makeRequest('exposure-fusion', syntheticFrames(4, 4, 2)));
    await waitForPosted(1);

    expect(posted).toHaveLength(1);
    expect(posted[0]!.message).toEqual({
      kind: 'failed',
      identity: identity(),
      reason: 'bad-output',
    });
    expect(posted[0]!.transfer).toEqual([]);
  });

  it('admits 9 and 12 shots for less-noise and rejects 3 or 13 shots', async () => {
    deliver(makeRequest('less-noise', syntheticFrames(8, 8, 9), identity({ requestId: 30 })));
    deliver(makeRequest('less-noise', syntheticFrames(8, 8, 12), identity({ requestId: 31 })));
    await waitForPosted(2);

    deliver(makeRequest('less-noise', syntheticFrames(8, 8, 3), identity({ requestId: 32 })));
    deliver(makeRequest('less-noise', syntheticFrames(8, 8, 13), identity({ requestId: 33 })));
    await waitForPosted(4);

    expect(posted.map((entry) => ({
      id: (entry.message.identity as MultiLayerMergeJobIdentity).requestId,
      kind: entry.message.kind,
      reason: entry.message.reason,
    }))).toEqual([
      { id: 30, kind: 'ok', reason: undefined },
      { id: 31, kind: 'ok', reason: undefined },
      { id: 32, kind: 'failed', reason: 'bad-request' },
      { id: 33, kind: 'failed', reason: 'bad-request' },
    ]);
  });
});
