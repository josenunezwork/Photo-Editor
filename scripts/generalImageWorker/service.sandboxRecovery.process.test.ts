import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, expect, it } from 'vitest';
import { GENERAL_IMAGE_ENGINE_PROBLEM_HEADER } from '@/lib/automation/generalImage/engineProblem';
import { GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { GeneralImageDockerRunner, type GeneralImageSpawn } from './dockerRunner';
import { createGeneralImageWorkerService, type GeneralImageWorkerService } from './service';

const image = 'sha256:' + 'a'.repeat(64);
let service: GeneralImageWorkerService | null = null;
let directory = '';
const listeners: Array<ReturnType<typeof createServer>> = [];
afterEach(async () => {
  await service?.close().catch(() => undefined); service = null;
  for (const listener of listeners.splice(0)) await new Promise(resolve => listener.close(resolve));
  if (existsSync(directory)) await rm(directory, { recursive: true });
});

/** Docker answers every command at once, but `rm` never removes the one container. */
const spawn: GeneralImageSpawn = (_command, args) => {
  const child = new EventEmitter() as ReturnType<GeneralImageSpawn>;
  child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.stderr = new PassThrough();
  child.kill = () => true;
  const verb = args[2];
  const output = verb === 'info' ? JSON.stringify({ OSType: 'linux', MemoryLimit: true, PidsLimit: true, CpuCfsQuota: true })
    : verb === 'image' ? image : verb === 'create' ? 'b'.repeat(64) : verb === 'container' ? '[{}]'
      : verb === 'ps' && args.at(-1)!.startsWith('id=') ? 'b'.repeat(64) : '';
  queueMicrotask(() => { child.stdout.emit('data', Buffer.from(output)); child.emit('close', 0); });
  return child;
};

it('keeps answering while the sandbox recovers, refuses sandbox work, and never says the unproved Stop worked', async () => {
  directory = await mkdtemp(join(tmpdir(), 'sandbox-recovery-'));
  const listener = createServer(); listeners.push(listener);
  await new Promise<void>(resolve => listener.listen(join(directory, 'docker.sock'), resolve));
  const probe = createServer();
  await new Promise<void>(resolve => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address() as { port: number };
  await new Promise(resolve => probe.close(resolve));
  const runner = new GeneralImageDockerRunner({ spawn, dockerSocket: join(directory, 'docker.sock') });
  const origin = 'http://127.0.0.1:38481';
  service = createGeneralImageWorkerService({ origin, port, token: 'a'.repeat(64), runner, backend: {
    status: async () => ({ ...candidateFixtureStatus, imageService: null }),
    propose: async () => { throw new Error('No provider calls'); },
    imageEdit: async () => { throw new Error('No provider calls'); },
  } });
  await service.listen();
  const call = (path: string, body?: unknown) => fetch(`http://127.0.0.1:${port}/v1/${path}`, { method: body ? 'POST' : 'GET',
    headers: { Origin: origin, Authorization: `Bearer ${'a'.repeat(64)}`, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });

  await expect(runner.experiment({ version: GENERAL_IMAGE_PROTOCOL, taskId: 'unproved', intentEpoch: 0, program: 'def edit(images, context): pass',
    assets: [{ id: 'source', role: 'source', name: 'Photo', width: 1, height: 1, rgbaBase64: 'AAAAAA==' }] }, new AbortController().signal)).rejects.toThrow('remained');

  expect((await call('cancel', { taskId: 'other' })).status).toBe(200);
  expect((await call('cancel', { taskId: 'unproved' })).status).toBe(502);
  const status = await call('status');
  expect(status.status).toBe(200);
  expect(status.headers.get(GENERAL_IMAGE_ENGINE_PROBLEM_HEADER)).toBe('sandbox-recovering;checked');
  expect((await call('cancel', { taskId: 'another' })).status).toBe(200);
  await expect(runner.available()).resolves.toBe(false);
  // Shutdown still reports what was never proved.
  await expect(service.close()).rejects.toThrow('reconciliation');
  service = null;
});
