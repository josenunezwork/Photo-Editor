import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import { GeneralImageDockerRunner, type GeneralImageSpawn } from './dockerRunner';

vi.mock('node:fs/promises', () => ({ stat: vi.fn(async () => ({ isSocket: () => true })) }));
const image = 'sha256:' + 'a'.repeat(64);
const input = (taskId: string) => ({ version: GENERAL_IMAGE_PROTOCOL, taskId, intentEpoch: 0, program: 'def edit(images, context): pass',
  assets: [{ id: 'source', role: 'source' as const, name: 'Photo', width: 1, height: 1, rgbaBase64: 'AAAAAA==' }] });
const candidate = JSON.stringify({ kind: 'candidate', pixels: { width: 1, height: 1, rgbaBase64: 'AAAAAA==' }, report: { summary: 'ok', measurements: {} } });

/** A daemon with real container state. A create whose CLI is killed lands later, when the test says so. */
function daemon() {
  const calls: string[][] = [];
  const containers = new Map<string, { name: string; memory: number }>();
  const state = { stallCreates: 0, removalWorks: true, down: false, holdStart: false, landLate: [] as Array<() => void>, held: [] as Array<() => void> };
  let made = 0;
  const spawn: GeneralImageSpawn = (_command, args) => {
    const child = new EventEmitter() as ReturnType<GeneralImageSpawn>;
    child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.stderr = new PassThrough();
    child.kill = () => { queueMicrotask(() => child.emit('close', null)); return true; };
    calls.push([...args]);
    const verb = args[2]!, id = args.at(-1)!;
    const finish = (output = '', code = 0) => { child.stdout.emit('data', Buffer.from(output)); child.emit('close', code); };
    queueMicrotask(() => {
      if (state.down) { finish('', 1); return; }
      if (verb === 'info') finish(JSON.stringify({ OSType: 'linux', MemoryLimit: true, PidsLimit: true, CpuCfsQuota: true }));
      else if (verb === 'image') finish(image);
      else if (verb === 'create') {
        const created = (++made).toString(16).padStart(64, '0');
        const land = () => { containers.set(created, { name: args[args.indexOf('--name') + 1]!, memory: Number(args[args.indexOf('--memory') + 1]) }); };
        if (state.stallCreates > 0) { state.stallCreates--; state.landLate.push(land); return; }
        land(); finish(created);
      } else if (verb === 'container') {
        const { memory } = containers.get(id)!;
        finish(JSON.stringify([{ Image: image, Config: { User: '65534:65534', Entrypoint: ['python'], Cmd: ['/opt/gimpshop/bootstrap.py'] }, NetworkSettings: { Networks: {} }, Mounts: [],
          HostConfig: { NetworkMode: 'none', ReadonlyRootfs: true, PidsLimit: 32, Memory: memory, MemorySwap: memory, NanoCpus: 1000000000, Privileged: false, CapDrop: ['ALL'], SecurityOpt: ['no-new-privileges', 'seccomp=builtin'], PidMode: '', IpcMode: 'private', UTSMode: '', Tmpfs: { '/tmp': 'rw,noexec,nosuid,size=67108864' } } }]));
      } else if (verb === 'start') {
        if (state.holdStart) state.held.push(() => finish(candidate)); else finish(candidate);
      } else if (verb === 'rm') { if (state.removalWorks) containers.delete(id); finish('', state.removalWorks ? 0 : 1); }
      else if (id.startsWith('label=')) finish([...containers.keys()].join('\n'));
      else if (id.startsWith('id=')) finish(containers.has(id.slice(3)) ? id.slice(3) : '');
      else finish([...containers].filter(([, entry]) => id === `name=^/${entry.name}$`).map(([key]) => key).join('\n'));
    });
    return child;
  };
  return { spawn, state, containers, count: (verb: string) => calls.filter(call => call[2] === verb).length };
}
const run = (runner: GeneralImageDockerRunner, taskId = 'task') => runner.experiment(input(taskId), new AbortController().signal);
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
async function stallOneCreate(fake: ReturnType<typeof daemon>, runner: GeneralImageDockerRunner) {
  fake.state.stallCreates = 1;
  const slow = run(runner);
  await pass(10_001);
  await expect(slow).resolves.toMatchObject({ kind: 'refused', diagnostic: { code: 'runtime-unavailable' } });
}

describe('sandbox recovery after an uncertain cleanup', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('works again a minute after one slow create, without a restart', async () => {
    const fake = daemon(); const onReconciled = vi.fn();
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn, onReconciled });
    await stallOneCreate(fake, runner);
    await expect(runner.available()).resolves.toBe(false);
    expect(runner.quarantineState()).toBe('recovering');
    // Another task has nothing uncertain of its own, so releasing or stopping it works; the slow one's Stop does not.
    await expect(runner.releaseTask('unrelated')).resolves.toBeUndefined();
    await expect(runner.cancel('unrelated')).resolves.toBeUndefined();
    await expect(runner.cancel('task')).rejects.toThrow('uncertain');
    await pass(59_000);
    await expect(run(runner)).resolves.toMatchObject({ kind: 'refused' });
    await pass(12_000);
    await expect(runner.available()).resolves.toBe(true);
    expect(runner.quarantineState()).toBeNull();
    expect(onReconciled).toHaveBeenCalledTimes(2);
    await expect(runner.cancel('task')).resolves.toBeUndefined();
    await expect(run(runner)).resolves.toMatchObject({ kind: 'candidate' });
    await expect(runner.drain()).resolves.toBeUndefined();
  });

  it('finds a create that lands inside the window, removes it and only then opens', async () => {
    const fake = daemon();
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn });
    await stallOneCreate(fake, runner);
    await pass(61_000);
    expect(fake.containers.size).toBe(0);
    fake.state.landLate[0]!();
    await pass(8_500);
    await expect(runner.available()).resolves.toBe(false);
    await pass(1_000);
    expect(fake.containers.size).toBe(0);
    await expect(runner.available()).resolves.toBe(false);
    await pass(11_000);
    await expect(runner.available()).resolves.toBe(true);
  });

  it('never opens while a container cannot be removed, and opens once it can', async () => {
    const fake = daemon(); fake.state.removalWorks = false; const onReconciled = vi.fn();
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn, onReconciled });
    await expect(run(runner)).rejects.toThrow('remained');
    for (let minutes = 0; minutes < 60; minutes++) {
      await pass(60_000);
      await expect(runner.available()).resolves.toBe(false);
      await expect(run(runner)).resolves.toMatchObject({ kind: 'refused' });
    }
    expect(runner.quarantineState()).toBe('blocked');
    expect(fake.count('create')).toBe(1);
    expect(onReconciled).toHaveBeenCalledTimes(1);
    await expect(runner.cancel('task')).rejects.toThrow('uncertain');
    fake.state.removalWorks = true;
    await pass(320_000);
    await expect(run(runner)).resolves.toMatchObject({ kind: 'candidate' });
  });

  it('stays off while Docker does not answer', async () => {
    const fake = daemon();
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn });
    await stallOneCreate(fake, runner);
    fake.state.down = true;
    await pass(100_000);
    expect(runner.quarantineState()).toBe('blocked');
    fake.state.down = false;
    await pass(130_000);
    await expect(runner.available()).resolves.toBe(true);
  });

  it('keeps the refusal when returning the compute slots fails', async () => {
    const fake = daemon(); let fail = false;
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn, onReconciled: () => { if (fail) throw new Error('locked'); } });
    await stallOneCreate(fake, runner);
    fail = true;
    await pass(80_000);
    expect(runner.quarantineState()).toBe('blocked');
  });

  it('waits for a job that is still running and never removes its container from under it', async () => {
    const fake = daemon(); fake.state.holdStart = true;
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn });
    // The live job starts at 45 s of recovery's 60 s cool-down through a session begun before it.
    const live = run(runner, 'live');
    await pass(1);
    fake.state.stallCreates = 1;
    const slow = run(runner);
    await pass(10_001);
    await slow;
    const removals = fake.count('rm');
    await pass(15_000);
    expect(fake.containers.size).toBe(1);
    expect(fake.count('rm')).toBe(removals);
    fake.state.held[0]!();
    await expect(live).resolves.toMatchObject({ kind: 'candidate' });
    await pass(60_000);
    await expect(runner.available()).resolves.toBe(true);
  });

  it('shutdown ends the wait at once, still reports the uncertainty and starts no container', async () => {
    const fake = daemon();
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn, layerSourceStandby: true });
    await stallOneCreate(fake, runner);
    await pass(62_000);
    const creates = fake.count('create');
    const drained = expect(runner.drain()).rejects.toThrow('reconciliation');
    await pass(1);
    await drained;
    expect(fake.count('create')).toBe(creates);
    await expect(runner.available()).resolves.toBe(false);
  });
});
