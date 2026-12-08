import { createServer } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGeneralImageWorkerClient } from '@/lib/automation/generalImage/client';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageExperimentRequest } from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { executeWorkerLayerSource } from './layerSourceExecutor';
import type { NativeLamaInpainter, NativeLamaTileResult } from './lamaNativeRunner';
import { GENERAL_IMAGE_INPAINT_HELPER_REVISION, GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, qualifiedGeneralImagePythonTools } from './pythonToolContext';
import { createGeneralImageWorkerService, type GeneralImageComputeRunner, type GeneralImageWorkerService } from './service';

const SANDBOX_FILL = 25;
const NATIVE_FILL = 77;

function fixture(width: number, height: number, mask: (x: number, y: number) => boolean) {
  const pixels = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) pixels.set([200, 180, 160, 255], i * 4);
  const alpha = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (mask(x, y)) alpha[y * width + x] = 255;
  const request = {
    version: GENERAL_IMAGE_PROTOCOL, taskId: 'native-lama', kind: 'lama',
    crop: encodeGeneralImagePixels(width, height, pixels)!, alpha8Base64: Buffer.from(alpha).toString('base64'),
  } as const;
  const experiment = vi.fn<GeneralImageComputeRunner['experiment']>(async (req: GeneralImageExperimentRequest) => {
    const source = req.assets.find(a => a.role === 'source')!;
    const out = decodeGeneralImagePixels(source)!;
    for (let i = 0; i < out.length; i += 4) out.fill(SANDBOX_FILL, i, i + 3);
    return { kind: 'candidate', pixels: encodeGeneralImagePixels(source.width, source.height, out)!, report: { summary: 'ok', measurements: {} } };
  });
  const runner: GeneralImageComputeRunner = {
    qualifiedPythonTools: () => qualifiedGeneralImagePythonTools({
      imageId: `sha256:${'a'.repeat(64)}`, revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, inpaintRegion: GENERAL_IMAGE_INPAINT_HELPER_REVISION,
    }),
    experiment, available: async () => true, cancel: async () => {},
  };
  return { request, runner, experiment, alpha };
}

function nativeStub(answer: (rgba: Uint8Array, mask: Uint8Array) => NativeLamaTileResult) {
  const calls: Array<{ width: number; height: number; mask: Uint8Array }> = [];
  const native: NativeLamaInpainter & { warmup(): Promise<void>; close(): Promise<void> } = {
    inpaintTile: vi.fn(async (rgba: Uint8Array, mask: Uint8Array, width: number, height: number) => {
      calls.push({ width, height, mask: mask.slice() });
      return answer(rgba, mask);
    }),
    warmup: async () => {}, close: async () => {},
  };
  return { native, calls };
}

const paint = (rgba: Uint8Array): NativeLamaTileResult => {
  const out = rgba.slice();
  for (let i = 0; i < out.length; i += 4) out.fill(NATIVE_FILL, i, i + 3);
  return { kind: 'pixels', rgba: out, elapsedMs: 5 };
};

describe('native LaMa tiles', () => {
  it('serves every tile natively, writes only the matte and records the runner', async () => {
    const { request, runner, experiment, alpha } = fixture(720, 180, (x, y) => x >= 50 && x < 670 && y >= 40 && y < 150);
    const { native, calls } = nativeStub(paint);
    const result = await executeWorkerLayerSource(request, runner, new AbortController().signal, { nativeLama: native });
    expect(result.kind).toBe('pixels');
    if (result.kind !== 'pixels') return;
    expect(experiment).not.toHaveBeenCalled();
    expect(calls).toHaveLength(2);
    expect(result.measurements).toMatchObject({ lamaTiles: 2, lamaNativeTiles: 2 });
    expect(result.measurements.lamaNativeFallbacks).toBeUndefined();
    const out = decodeGeneralImagePixels(result.pixels)!;
    for (let i = 0; i < alpha.length; i++) expect(out[i * 4]).toBe(alpha[i] ? NATIVE_FILL : 200);
  });

  it('sends the native child the same tile and mask the sandbox would get', async () => {
    const { request, runner, experiment } = fixture(720, 180, (x, y) => x >= 50 && x < 670 && y >= 40 && y < 150);
    await executeWorkerLayerSource(request, runner, new AbortController().signal);
    const sandboxTiles = experiment.mock.calls.map(([req]) => {
      const mask = decodeGeneralImagePixels(req.assets.find(a => a.role === 'mask')!)!;
      return { width: req.assets[0]!.width, height: req.assets[0]!.height, mask: Uint8Array.from({ length: mask.length / 4 }, (_, i) => mask[i * 4 + 3]!) };
    });
    const { native, calls } = nativeStub(paint);
    await executeWorkerLayerSource(request, fixture(720, 180, () => false).runner, new AbortController().signal, { nativeLama: native });
    expect(calls.map(c => [c.width, c.height])).toEqual(sandboxTiles.map(t => [t.width, t.height]));
    calls.forEach((call, i) => expect(Buffer.from(call.mask).equals(Buffer.from(sandboxTiles[i]!.mask))).toBe(true));
  });

  it('falls back to the sandbox per tile when the native child is unavailable', async () => {
    const { request, runner, experiment } = fixture(720, 180, (x, y) => x >= 50 && x < 670 && y >= 40 && y < 150);
    let first = true;
    const { native } = nativeStub(rgba => {
      if (first) { first = false; return { kind: 'unavailable', reason: 'Native LaMa child-closed.' }; }
      return paint(rgba);
    });
    const result = await executeWorkerLayerSource(request, runner, new AbortController().signal, { nativeLama: native });
    expect(result.kind).toBe('pixels');
    expect(experiment).toHaveBeenCalledTimes(1);
    if (result.kind === 'pixels') expect(result.measurements).toMatchObject({ lamaTiles: 2, lamaNativeTiles: 1, lamaNativeFallbacks: 1 });
  });

  it('keeps the sandbox refusal text when the native crop has no context', async () => {
    const { request, runner, experiment } = fixture(64, 64, (x, y) => x > 8 && y > 8 && x < 40 && y < 40);
    const { native } = nativeStub(() => ({ kind: 'refused', reason: 'LaMa requires visible context outside the region' }));
    const result = await executeWorkerLayerSource(request, runner, new AbortController().signal, { nativeLama: native });
    expect(result).toMatchObject({ kind: 'refused', reason: 'LaMa requires visible unmasked context around the target mask.' });
    expect(experiment).not.toHaveBeenCalled();
  });

  it('adds no measurement when the sandbox runs every tile (output unchanged without the option)', async () => {
    const { request, runner } = fixture(720, 180, (x, y) => x >= 50 && x < 670 && y >= 40 && y < 150);
    const result = await executeWorkerLayerSource(request, runner, new AbortController().signal);
    expect(result.kind === 'pixels' && Object.keys(result.measurements).sort()).toEqual(['inpaintPixels', 'lamaTiles']);
  });
});

let service: GeneralImageWorkerService | null = null;
const originalFetch = globalThis.fetch;
afterEach(async () => {
  globalThis.fetch = originalFetch;
  await service?.close();
  service = null;
});

async function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => typeof address === 'object' && address ? resolvePort(address.port) : reject(new Error('no port')));
    });
  });
}

describe('native LaMa reachability through the worker service', () => {
  it.each([true, false])('a /v1/layer-source inpaint:lama request reaches the configured native runner (configured=%s)', async configured => {
    const { request, runner, experiment } = fixture(96, 96, (x, y) => x >= 30 && x < 60 && y >= 30 && y < 60);
    const { native, calls } = nativeStub(paint);
    const port = await freePort();
    const origin = 'http://127.0.0.1:6309', token = 'e'.repeat(64);
    service = createGeneralImageWorkerService({
      origin, port, token,
      backend: { status: async () => candidateFixtureStatus, propose: vi.fn(), imageEdit: vi.fn() },
      runner, ...(configured ? { lamaNative: native } : {}),
    });
    await service.listen();
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = (typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url).replace('http://127.0.0.1:48732', `http://127.0.0.1:${port}`);
      const headers = new Headers(init?.headers);
      if (!headers.has('Origin')) headers.set('Origin', origin);
      return originalFetch(url, { ...init, headers });
    }) as typeof fetch;
    const worker = createGeneralImageWorkerClient(`http://127.0.0.1:48732#${token}`);
    const result = await worker.runLayerSource!(request, new AbortController().signal);
    expect(result.kind).toBe('pixels');
    expect(calls.length).toBe(configured ? 1 : 0);
    expect(experiment).toHaveBeenCalledTimes(configured ? 0 : 1);
    if (result.kind === 'pixels') {
      expect(result.measurements.lamaNativeTiles).toBe(configured ? 1 : undefined);
      expect(decodeGeneralImagePixels(result.pixels)![(45 * 96 + 45) * 4]).toBe(configured ? NATIVE_FILL : SANDBOX_FILL);
    }
  });
});
