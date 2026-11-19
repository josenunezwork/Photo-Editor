import { GeneralImageServiceScheduler } from './serviceScheduler';
import { createServer } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IMAGE_PACKET_RASTERS_HEADER } from '@/lib/automation/generalImage/binaryTransport';
import { GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import { createGeneralImageWorkerService, type GeneralImageWorkerService, type Sam31WorkerRunner } from './service';

const origin = 'http://127.0.0.1:38481', token = 'a'.repeat(64);
const source = { id: 'source', name: 'Photo', role: 'source', width: 1, height: 1, rgbaBase64: 'AQID/w==' };
const body = { version: GENERAL_IMAGE_PROTOCOL, source };
const services: GeneralImageWorkerService[] = [];
const freePort = () => new Promise<number>((resolve, reject) => {
  const server = createServer(); server.once('error', reject);
  server.listen(0, '127.0.0.1', () => { const address = server.address(); if (!address || typeof address === 'string') return reject(Error('port')); server.close(() => resolve(address.port)); });
});
async function fixture() {
  const prewarmPhoto = vi.fn<NonNullable<Sam31WorkerRunner['prewarmPhoto']>>(async () => undefined);
  const warmup = vi.fn(async () => undefined);
  const port = await freePort();
  const backend = { status: vi.fn(), propose: vi.fn(), imageEdit: vi.fn() };
  const runner = { available: vi.fn(), experiment: vi.fn(), cancel: vi.fn() };
  const sam31 = { prewarmPhoto, warmup, status: vi.fn(), segment: vi.fn(), close: vi.fn(async () => undefined) };
  const service = createGeneralImageWorkerService({ port, origin, token, backend, runner, sam31 });
  services.push(service); await service.listen();
  const call = (value: unknown = body, authorization = `Bearer ${token}`) => fetch(`http://127.0.0.1:${port}/v1/sam/prewarm`, { method: 'POST', headers: { Origin: origin, Authorization: authorization, 'Content-Type': 'application/json' }, body: JSON.stringify(value) });
  return { call, prewarmPhoto, warmup, backend, runner, sam31, service };
}
afterEach(async () => { await Promise.all(services.splice(0).map(service => service.close())); vi.restoreAllMocks(); });

describe('photo warmup HTTP boundary', () => {
  it('warms only the selected source, without opening a task or spending a model call', async () => {
    const f = await fixture();
    const response = await f.call();
    expect(response.status).toBe(200);
    const json = await response.json() as { sourceSha256: string };
    expect(json).toMatchObject({ version: GENERAL_IMAGE_PROTOCOL, ready: true, width: 1, height: 1 });
    expect(response.headers.get(IMAGE_PACKET_RASTERS_HEADER)).toBe(json.sourceSha256);
    expect(f.prewarmPhoto).toHaveBeenCalledOnce();
    expect(f.prewarmPhoto.mock.calls[0]![0]).toMatchObject({ width: 1, height: 1, rgbaBase64: source.rgbaBase64, sha256: expect.stringMatching(/^[a-f0-9]{64}$/) });
    expect(f.warmup).toHaveBeenCalledOnce();
    expect(f.backend.propose).not.toHaveBeenCalled(); expect(f.backend.imageEdit).not.toHaveBeenCalled(); expect(f.runner.experiment).not.toHaveBeenCalled();
  });
  it('refuses unpaired, malformed, extra-authority and non-source inputs before warming', async () => {
    const f = await fixture();
    expect((await f.call(body, 'Bearer wrong')).status).toBe(403);
    for (const value of [{ ...body, command: 'edit' }, { ...body, source: { ...source, role: 'reference' } }, { ...body, source: { ...source, rgbaBase64: 'bad' } }, { ...body, version: 'general-image-v12' }]) {
      expect((await f.call(value)).status).toBe(400);
    }
    expect(f.prewarmPhoto).not.toHaveBeenCalled();
  });
  it('cancels active photo preparation on worker shutdown', async () => {
    const f = await fixture();
    let entered!: () => void, finish!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    f.prewarmPhoto.mockImplementationOnce(async (_source, _caller, shutdown) => {
      entered();
      await new Promise<void>((_resolve, reject) => { finish = () => reject(new Error('shutdown')); shutdown!.addEventListener('abort', finish, { once: true }); });
    });
    const response = f.call().catch(() => null); await started;
    const closing = f.service.close();
    try { await vi.waitFor(() => expect(f.prewarmPhoto.mock.calls[0]![2]!.aborted).toBe(true)); }
    finally { finish(); await closing; services.splice(services.indexOf(f.service), 1); await response; }
    expect(f.sam31.close).toHaveBeenCalledOnce();
  });
  it('serializes warmups under the single native permit', async () => {
    const acquire = vi.spyOn(GeneralImageServiceScheduler.prototype, 'acquireNative');
    const f = await fixture();
    let release!: () => void, entered!: () => void;
    const firstEntered = new Promise<void>(resolve => { entered = resolve; });
    f.prewarmPhoto.mockImplementationOnce(async () => { entered(); await new Promise<void>(resolve => { release = resolve; }); });
    const first = f.call(); await firstEntered;
    const second = f.call();
    try {
      await vi.waitFor(() => expect(acquire).toHaveBeenCalledTimes(3));
      expect(f.prewarmPhoto).toHaveBeenCalledTimes(1);
    } finally { release(); }
    const responses = await Promise.all([first, second]);
    expect(responses.map(response => response.status)).toEqual([200, 200]);
    expect(f.prewarmPhoto).toHaveBeenCalledTimes(2);
  });
});
