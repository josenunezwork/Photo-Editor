import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGeneralImageWorkerClient } from '@/lib/automation/generalImage/client';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageLayerSourceRequest } from '@/lib/automation/generalImage/layerSourceProtocol';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageExperimentRequest } from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { WorkerComputePool } from './computePool';
import { executeWorkerLayerSource } from './layerSourceExecutor';
import type { NativeLamaInpainter, NativeLamaTileResult } from './lamaNativeRunner';
import { GENERAL_IMAGE_INPAINT_HELPER_REVISION, GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, qualifiedGeneralImagePythonTools } from './pythonToolContext';
import { TEST_ORIGIN, TEST_TOKEN, freePort, originalFetch } from './service.layerSource.process.harness';
import { createGeneralImageWorkerService, type GeneralImageComputeRunner, type GeneralImageWorkerService } from './service';

/**
 * A native LaMa request does not queue behind the Docker slot: it opens the sandbox session only when a tile falls back
 * (service.ts /v1/layer-source). Every other kind, and LaMa without the native runner, still waits for the slot.
 */
const SANDBOX_FILL = 25;
const NATIVE_FILL = 77;
const WAIT_MS = 1_500;

let service: GeneralImageWorkerService | null = null;
let pool: WorkerComputePool | null = null;
afterEach(async () => {
  globalThis.fetch = originalFetch;
  await service?.close();
  service = null;
  pool?.close();
  pool = null;
});

function photo(width: number, height: number, mask: (x: number, y: number) => boolean) {
  const pixels = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) pixels.set([200, 180, 160, 255], i * 4);
  const alpha = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (mask(x, y)) alpha[y * width + x] = 255;
  return { crop: encodeGeneralImagePixels(width, height, pixels)!, alpha8Base64: Buffer.from(alpha).toString('base64') };
}

/** Two LaMa tiles (720 px wide), so one can be native and one can fall back. */
const lamaRequest = (taskId: string): Extract<GeneralImageLayerSourceRequest, { kind: 'lama' }> => ({
  version: GENERAL_IMAGE_PROTOCOL, taskId, kind: 'lama', ...photo(720, 180, (x, y) => x >= 50 && x < 670 && y >= 40 && y < 150),
});

function stubRunner() {
  let sessions = 0;
  const experiment = vi.fn<GeneralImageComputeRunner['experiment']>(async (req: GeneralImageExperimentRequest) => {
    const source = req.assets.find(a => a.role === 'source')!;
    const out = decodeGeneralImagePixels(source)!;
    for (let i = 0; i < out.length; i += 4) out.fill(SANDBOX_FILL, i, i + 3);
    return { kind: 'candidate', pixels: encodeGeneralImagePixels(source.width, source.height, out)!, report: { summary: 'ok', measurements: { donorApplied: 1, donorVerified: 1, donorPhaseChecked: 1 } } };
  });
  const runner: GeneralImageComputeRunner = {
    qualifiedPythonTools: () => qualifiedGeneralImagePythonTools({
      imageId: `sha256:${'a'.repeat(64)}`, revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, inpaintRegion: GENERAL_IMAGE_INPAINT_HELPER_REVISION,
    }),
    experiment, available: async () => true, cancel: async () => {},
    async withLayerSourceSession(_taskId, _signal, work) { sessions += 1; return await work(experiment); },
  };
  return { runner, experiment, sessions: () => sessions };
}

function nativeStub(answer: (call: number, rgba: Uint8Array, signal: AbortSignal) => Promise<NativeLamaTileResult> | NativeLamaTileResult) {
  let calls = 0;
  const native: NativeLamaInpainter & { warmup(): Promise<void>; close(): Promise<void> } = {
    inpaintTile: async (rgba, _mask, _width, _height, signal) => answer(++calls, rgba, signal),
    warmup: async () => {}, close: async () => {},
  };
  return { native, calls: () => calls };
}

const paint = (rgba: Uint8Array): NativeLamaTileResult => {
  const out = rgba.slice();
  for (let i = 0; i < out.length; i += 4) out.fill(NATIVE_FILL, i, i + 3);
  return { kind: 'pixels', rgba: out, elapsedMs: 5 };
};

async function start(runner: GeneralImageComputeRunner, native?: NativeLamaInpainter & { warmup(): Promise<void>; close(): Promise<void> }) {
  pool = new WorkerComputePool({ slots: 1 });
  const port = await freePort();
  service = createGeneralImageWorkerService({
    origin: TEST_ORIGIN, port, token: TEST_TOKEN, computePool: pool,
    backend: { status: async () => candidateFixtureStatus, propose: vi.fn(), imageEdit: vi.fn() },
    runner, ...(native ? { lamaNative: native } : {}),
  });
  await service.listen();
  // The client pairs on the fixed worker port 48732; route it to this test's listener.
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = (typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url).replace('http://127.0.0.1:48732', `http://127.0.0.1:${port}`);
    const headers = new Headers(init?.headers);
    if (!headers.has('Origin')) headers.set('Origin', TEST_ORIGIN);
    return originalFetch(url, { ...init, headers });
  }) as typeof fetch;
  const worker = createGeneralImageWorkerClient(`http://127.0.0.1:48732#${TEST_TOKEN}`);
  return { worker, pool };
}

/** Holds the one Docker slot until released, as a running sandbox job would. */
async function holdDockerSlot(computePool: WorkerComputePool) {
  let release!: () => void;
  const released = new Promise<void>(resolve => { release = resolve; });
  let entered!: () => void;
  const inside = new Promise<void>(resolve => { entered = resolve; });
  const held = computePool.run('docker', new AbortController().signal, async () => { entered(); await released; });
  await inside;
  return async () => { release(); await held; };
}

const settledWithin = async <T>(promise: Promise<T>, ms: number): Promise<{ done: true; value: T } | { done: false }> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<{ done: false }>(resolve => { timer = setTimeout(() => resolve({ done: false }), ms); });
  try { return await Promise.race([promise.then(value => ({ done: true as const, value })), timeout]); }
  finally { clearTimeout(timer); }
};

const pixelsOf = (result: Awaited<ReturnType<typeof executeWorkerLayerSource>>) => {
  expect(result.kind).toBe('pixels');
  return result.kind === 'pixels' ? Buffer.from(result.pixels.rgbaBase64, 'base64') : Buffer.alloc(0);
};

describe('native LaMa outside the Docker slot', () => {
  it('completes a native lama request while the Docker slot is held, with no sandbox session', async () => {
    const { runner, experiment, sessions } = stubRunner();
    const { native, calls } = nativeStub((_call, rgba) => paint(rgba));
    const { worker, pool: computePool } = await start(runner, native);
    const release = await holdDockerSlot(computePool);
    const pending = worker.runLayerSource!(lamaRequest('native-held'), new AbortController().signal);
    try {
      const settled = await settledWithin(pending, WAIT_MS);
      expect(settled.done).toBe(true);
      if (!settled.done) return;
      const expected = await executeWorkerLayerSource(lamaRequest('native-held'), runner, new AbortController().signal, { nativeLama: nativeStub((_c, rgba) => paint(rgba)).native });
      expect(pixelsOf(settled.value).equals(pixelsOf(expected))).toBe(true);
      expect(settled.value.kind === 'pixels' && settled.value.measurements).toMatchObject({ lamaTiles: 2, lamaNativeTiles: 2 });
      expect(sessions()).toBe(0);
      expect(experiment).not.toHaveBeenCalled();
      expect(calls()).toBe(2);
    } finally {
      await release();
      await pending.catch(() => undefined);
    }
  });

  it.each([
    ['one tile', (call: number) => call === 2, 1],
    ['every tile', () => true, 2],
  ] as const)('opens the session once when %s falls back, with the same pixels as the session path', async (_label, fails, sandboxTiles) => {
    const answer = (call: number, rgba: Uint8Array): NativeLamaTileResult => fails(call) ? { kind: 'unavailable', reason: 'stub tile failure' } : paint(rgba);
    const { runner, experiment, sessions } = stubRunner();
    const { worker, pool: computePool } = await start(runner, nativeStub(answer).native);
    const release = await holdDockerSlot(computePool);
    const pending = worker.runLayerSource!(lamaRequest('native-fallback'), new AbortController().signal);
    // The fallback tile needs the slot, so the request waits for it like any sandbox work.
    expect((await settledWithin(pending, WAIT_MS)).done).toBe(false);
    await release();
    const result = await pending;
    expect(sessions()).toBe(1);
    expect(experiment).toHaveBeenCalledTimes(sandboxTiles);
    // main ran every tile inside one session whose experiment is the runner's; this is that path, in-process.
    const reference = stubRunner();
    const expected = await reference.runner.withLayerSourceSession!('native-fallback', new AbortController().signal,
      run => executeWorkerLayerSource(lamaRequest('native-fallback'), { ...reference.runner, experiment: run }, new AbortController().signal, { nativeLama: nativeStub(answer).native }));
    expect(pixelsOf(result).equals(pixelsOf(expected))).toBe(true);
    expect(result.kind === 'pixels' && result.measurements).toEqual(expected.kind === 'pixels' && expected.measurements);
  });

  it.each(['waiting for the slot', 'inside a native tile'] as const)('an aborted request %s releases what it took', async phase => {
    const { runner, sessions } = stubRunner();
    let tileStarted!: () => void;
    const inTile = new Promise<void>(resolve => { tileStarted = resolve; });
    let blocking = true;
    const { native } = nativeStub(async (_call, rgba, signal) => {
      if (!blocking) return paint(rgba);
      if (phase === 'waiting for the slot') return { kind: 'unavailable', reason: 'stub tile failure' };
      tileStarted();
      await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }));
      return { kind: 'unavailable', reason: 'Native LaMa tile cancelled.' };
    });
    const { worker, pool: computePool } = await start(runner, native);
    const release = await holdDockerSlot(computePool);
    const caller = new AbortController();
    const pending = worker.runLayerSource!(lamaRequest('native-abort'), caller.signal);
    if (phase === 'inside a native tile') await inTile;
    else await vi.waitFor(() => expect(computePool.status().queued).toBe(1), { timeout: 5_000, interval: 20 });
    caller.abort();
    await expect(pending).rejects.toThrow();
    await vi.waitFor(() => expect(computePool.status()).toMatchObject({ inUse: 1, queued: 0 }), { timeout: 5_000, interval: 20 });
    expect(sessions()).toBe(0);
    await release();
    expect(computePool.status()).toMatchObject({ inUse: 0, queued: 0 });
    // The task permit came back too: the same task runs again at once.
    blocking = false;
    const again = await settledWithin(worker.runLayerSource!(lamaRequest('native-abort'), new AbortController().signal), WAIT_MS * 2);
    expect(again.done && again.value.kind).toBe('pixels');
  });

  it.each(['donor', 'lama without the native runner'] as const)('a %s request still queues behind the held slot', async kind => {
    const { runner, experiment, sessions } = stubRunner();
    const { native, calls } = nativeStub((_call, rgba) => paint(rgba));
    const { worker, pool: computePool } = await start(runner, kind === 'donor' ? native : undefined);
    const release = await holdDockerSlot(computePool);
    const request: GeneralImageLayerSourceRequest = kind === 'donor'
      ? { version: GENERAL_IMAGE_PROTOCOL, taskId: 'donor-held', kind: 'donor', fullPhoto: photo(64, 64, () => false).crop,
          roi: { x: 20, y: 20, width: 8, height: 8 }, alpha8Base64: Buffer.alloc(64, 255).toString('base64') }
      : lamaRequest('lama-docker');
    const pending = worker.runLayerSource!(request, new AbortController().signal);
    expect((await settledWithin(pending, WAIT_MS)).done).toBe(false);
    expect(sessions()).toBe(0);
    await release();
    const result = await pending;
    expect(result.kind).toBe('pixels');
    expect(sessions()).toBe(1);
    expect(experiment).toHaveBeenCalled();
    expect(calls()).toBe(0);
  });
});
