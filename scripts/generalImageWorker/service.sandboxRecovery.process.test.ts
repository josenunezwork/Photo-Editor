import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, expect, it } from 'vitest';
import { GENERAL_IMAGE_ENGINE_PROBLEM_HEADER, type GeneralImageEngineProblem } from '@/lib/automation/generalImage/engineProblem';
import { GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { GENERAL_IMAGE_TEST_POLICY as policy } from '@/test/generalImageModelFixture';
import { WorkerComputeCleanupUncertainError, WorkerComputePool } from './computePool';
import { GeneralImageDockerRunner, type GeneralImageSpawn } from './dockerRunner';
import { SamCleanupUncertainError } from './samCleanup';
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

async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>(resolve => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address() as { port: number };
  await new Promise(resolve => probe.close(resolve));
  return port;
}

it.each([['recovering', 'sandbox-recovering;checked'], ['blocked', 'sandbox-down;checked']] as const)(
  'refuses a new task before any model call while the sandbox is %s, and serves it afterwards', async (paused, header) => {
    const port = await freePort(); const origin = 'http://127.0.0.1:38481';
    let state: 'recovering' | 'blocked' | null = paused; let calls = 0; let providerReady = true; let engineProblem: GeneralImageEngineProblem | undefined;
    service = createGeneralImageWorkerService({ origin, port, token: 'a'.repeat(64),
      runner: { available: async () => state === null, quarantineState: () => state, cancel: async () => {}, experiment: async () => { throw new Error('No sandbox run'); } },
      backend: {
        status: async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'fixture', runtime: 'ready', provider: policy.plannerProvider, model: policy.routine.model, providerReady, modelRouting: policy, imageService: null, ...(engineProblem ? { engineProblem } : {}) }),
        propose: async () => { calls++; throw new Error('The fake model has no answer'); },
        imageEdit: async () => { throw new Error('No image calls'); },
      } });
    await service.listen();
    const turn = (taskId: string) => fetch(`http://127.0.0.1:${port}/v1/turn`, { method: 'POST',
      headers: { Origin: origin, Authorization: `Bearer ${'a'.repeat(64)}`, 'Content-Type': 'application/json' }, body: JSON.stringify({
        version: GENERAL_IMAGE_PROTOCOL, taskId, intentEpoch: 0, role: 'planner', routingPolicyId: policy.policyId, routing: { route: 'routine', reason: 'routine' },
        maxModelCostMicros: 500_000, planAllowed: true, goal: 'Restore color', assets: [{ id: 'source', name: 'Photo', role: 'source', width: 1, height: 1 }],
        journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: true, remainingExperiments: 8, remainingInspections: 4, observations: [], userDirections: [],
        imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Restore color', status: 'open' }], step: 1 }) });
    state = null;
    await turn('running');
    expect(calls).toBe(1);
    state = paused;
    const refused = await turn('new');
    expect(refused.status).toBe(503);
    expect(await refused.json()).toEqual({ code: 'model-provider-unavailable' });
    expect(refused.headers.get(GENERAL_IMAGE_ENGINE_PROBLEM_HEADER)).toBe(header);
    expect(calls).toBe(1);
    // A planner that cannot serve is the reason given, never the pause: waiting would not cure it.
    providerReady = false;
    const planner = await turn('new');
    expect(planner.status).toBe(503);
    expect(planner.headers.get(GENERAL_IMAGE_ENGINE_PROBLEM_HEADER) ?? '').not.toContain('sandbox');
    // A changed or missing tool is named, on the refusal and on the status alike.
    for (const kind of ['cli-missing', 'cli-updated', 'cli-not-accepted'] as const) {
      engineProblem = { kind, tool: 'agy-cli' };
      const status = await fetch(`http://127.0.0.1:${port}/v1/status`, { headers: { Origin: origin, Authorization: `Bearer ${'a'.repeat(64)}` } });
      for (const answer of [await turn('new'), status]) expect(answer.headers.get(GENERAL_IMAGE_ENGINE_PROBLEM_HEADER)).toBe(`${kind};tool=agy-cli;checked`);
    }
    engineProblem = undefined;
    expect(calls).toBe(1);
    providerReady = true;
    // The refusal left nothing behind: the same request is admitted once the sandbox works again.
    state = null;
    await turn('new');
    expect(calls).toBe(2);
  });

it('holds its port until its last run has drained, so a replacement cannot sweep containers from under it', async () => {
  const port = await freePort(); const origin = 'http://127.0.0.1:38481';
  let draining = false; let drained!: () => void;
  const engine = (drain: () => Promise<void>) => createGeneralImageWorkerService({ origin, port, token: 'a'.repeat(64),
    runner: { available: async () => true, cancel: async () => {}, experiment: async () => { throw new Error('No sandbox run'); }, drain },
    backend: { status: async () => ({ ...candidateFixtureStatus, imageService: null }), propose: async () => { throw new Error('No model calls'); }, imageEdit: async () => { throw new Error('No image calls'); } } });
  const old = engine(() => { draining = true; return new Promise(resolve => { drained = resolve; }); });
  await old.listen();
  const closing = old.close();
  await expect.poll(() => draining).toBe(true);
  // The launcher sweeps only after `listen` succeeds (general-image-worker.ts).
  await expect(engine(async () => {}).listen()).rejects.toMatchObject({ code: 'EADDRINUSE' });
  drained();
  await closing;
  service = engine(async () => {});
  await service.listen();
});

it('returns only this worker\'s own uncertain container slots after a recovery', async () => {
  const live = new AbortController().signal;
  directory = await mkdtemp(join(tmpdir(), 'sandbox-slots-'));
  const open = () => new WorkerComputePool({ slots: 4, namespace: 'same', database: join(directory, 'pool.sqlite') });
  const own = open(); const other = open();
  const uncertain = (pool: WorkerComputePool) => expect(pool.run('docker', live, () => { throw new WorkerComputeCleanupUncertainError('still running'); })).rejects.toThrow();
  await uncertain(own); await uncertain(other);
  await expect(own.run('sam', live, () => { throw new SamCleanupUncertainError(); })).rejects.toThrow();
  let finish!: () => void;
  const running = own.run('docker', live, () => new Promise<void>(resolve => { finish = resolve; }));
  expect(own.status()).toMatchObject({ inUse: 4, unreconciled: 3 });
  own.reclaimRecoveredDocker();
  expect(own.status()).toMatchObject({ inUse: 3, unreconciled: 2 });
  finish();
  await running;
});
