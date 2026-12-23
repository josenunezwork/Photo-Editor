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
  const containers = new Map<string, { name: string; memory: number; command: string[]; labels: string[] }>();
  const state = { stallCreates: 0, removalWorks: true, down: false, memTotal: 0, imagePresent: true, holdStart: false, holdCall: 0, landLate: [] as Array<() => void>, held: [] as Array<() => void>, heldCall: null as (() => void) | null };
  let made = 0;
  const spawn: GeneralImageSpawn = (_command, args) => {
    const child = new EventEmitter() as ReturnType<GeneralImageSpawn>;
    child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.stderr = new PassThrough();
    child.kill = () => { queueMicrotask(() => child.emit('close', null)); return true; };
    calls.push([...args]);
    const verb = args[2]!, id = args.at(-1)!;
    const finish = (output = '', code = 0) => { child.stdout.emit('data', Buffer.from(output)); child.emit('close', code); };
    const answer = () => {
      if (state.down) { finish('', 1); return; }
      if (verb === 'info') finish(JSON.stringify({ OSType: 'linux', MemoryLimit: true, PidsLimit: true, CpuCfsQuota: true, MemTotal: state.memTotal }));
      else if (verb === 'image') finish(state.imagePresent ? image : '', state.imagePresent ? 0 : 1);
      else if (verb === 'create') {
        const created = (++made).toString(16).padStart(64, '0');
        const land = () => { containers.set(created, { name: args[args.indexOf('--name') + 1]!, memory: Number(args[args.indexOf('--memory') + 1]), command: args.slice(args.indexOf(image) + 1),
          labels: args.filter((_, index) => args[index - 1] === '--label') }); };
        if (state.stallCreates > 0) { state.stallCreates--; state.landLate.push(land); return; }
        land(); finish(created);
      } else if (verb === 'container') {
        const { memory, command } = containers.get(id)!;
        finish(JSON.stringify([{ Image: image, Config: { User: '65534:65534', Entrypoint: ['python'], Cmd: command }, NetworkSettings: { Networks: {} }, Mounts: [],
          HostConfig: { NetworkMode: 'none', ReadonlyRootfs: true, PidsLimit: 32, Memory: memory, MemorySwap: memory, NanoCpus: 1000000000, Privileged: false, CapDrop: ['ALL'], SecurityOpt: ['no-new-privileges', 'seccomp=builtin'], PidMode: '', IpcMode: 'private', UTSMode: '', Tmpfs: { '/tmp': 'rw,noexec,nosuid,size=67108864' } } }]));
      } else if (verb === 'start' && containers.get(id)?.command[0] === '-u') {
        // A framed container greets, then answers its one frame when the test says so.
        child.stdin.on('end', () => { child.stdout.push(null); child.emit('close', 0); });
        child.stdin.on('data', () => { /* The frame's bytes are not read. */ });
        child.stdout.push('gimpshop-binary-v1\n');
        state.held.push(() => child.stdout.push(`{"outcome":${candidate},"peakMemoryBytes":42}\n`));
      } else if (verb === 'start') {
        if (state.holdStart) state.held.push(() => finish(candidate)); else finish(candidate);
      } else if (verb === 'rm') { if (state.removalWorks) containers.delete(id); finish('', state.removalWorks ? 0 : 1); }
      else if (id.startsWith('label=')) finish([...containers].filter(([, entry]) => entry.labels.includes(id.slice(6))).map(([key]) => key).join('\n'));
      else if (id.startsWith('id=')) finish(containers.has(id.slice(3)) ? id.slice(3) : '');
      else finish([...containers].filter(([, entry]) => id === `name=^/${entry.name}$`).map(([key]) => key).join('\n'));
    };
    const held = calls.length === state.holdCall;
    queueMicrotask(() => { if (held) state.heldCall = answer; else answer(); });
    return child;
  };
  return { spawn, state, containers, total: () => calls.length, count: (verb: string) => calls.filter(call => call[2] === verb).length };
}
const run = (runner: GeneralImageDockerRunner, taskId = 'task') => runner.experiment(input(taskId), new AbortController().signal);
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
async function stallOneCreate(fake: ReturnType<typeof daemon>, runner: GeneralImageDockerRunner, creates = 1) {
  fake.state.stallCreates = creates;
  const slow = run(runner);
  await pass(10_001);
  await expect(slow).resolves.toMatchObject({ kind: 'refused', diagnostic: { code: 'runtime-unavailable' } });
}

describe('sandbox recovery after an uncertain cleanup', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('works again a minute after one slow create, without a restart', async () => {
    const fake = daemon(); const onReconciled = vi.fn(); const onRecovered = vi.fn();
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn, onReconciled, onRecovered });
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
    expect(onReconciled).toHaveBeenCalledTimes(1);
    expect(onRecovered).toHaveBeenCalledTimes(1);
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
    const fake = daemon(); fake.state.removalWorks = false; const onRecovered = vi.fn();
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn, onRecovered });
    await expect(run(runner)).rejects.toThrow('remained');
    for (let minutes = 0; minutes < 60; minutes++) {
      await pass(60_000);
      await expect(runner.available()).resolves.toBe(false);
      await expect(run(runner)).resolves.toMatchObject({ kind: 'refused' });
    }
    expect(runner.quarantineState()).toBe('blocked');
    expect(fake.count('create')).toBe(1);
    expect(onRecovered).not.toHaveBeenCalled();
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
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn, onRecovered: () => { if (fail) throw new Error('locked'); } });
    await stallOneCreate(fake, runner);
    fail = true;
    await pass(80_000);
    expect(runner.quarantineState()).toBe('blocked');
  });

  it('waits for a job that is still running and never removes its container from under it', async () => {
    const fake = daemon();
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn });
    const { signal } = new AbortController();
    // A layer-source frame may run for 90 s, so it is still going when the check starts 60 s after the slow create.
    const live = runner.withLayerSourceSession('live', signal, frame => frame(input('live'), signal));
    // A frame that ends while the sandbox is refused is not used, but its container is left alone until then.
    const refused = expect(live).rejects.toThrow('unavailable');
    await pass(1);
    expect(fake.state.held).toHaveLength(1);
    await stallOneCreate(fake, runner);
    const removals = fake.count('rm');
    await pass(70_000);
    expect(fake.containers.size).toBe(1);
    expect(fake.count('rm')).toBe(removals);
    await expect(runner.available()).resolves.toBe(false);
    fake.state.held[0]!();
    await pass(1_000);
    await refused;
    await pass(11_000);
    await expect(runner.available()).resolves.toBe(true);
  });

  it('recovers when only the background standby was slow, with no request in progress', async () => {
    const fake = daemon(); fake.state.stallCreates = 1;
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn, layerSourceStandby: true });
    await expect(runner.available()).resolves.toBe(true);
    await pass(10_001);
    await expect(runner.available()).resolves.toBe(false);
    await pass(75_000);
    await expect(run(runner)).resolves.toMatchObject({ kind: 'candidate' });
  });

  it('shutdown ends the wait at once, still reports the uncertainty and starts no container', async () => {
    const fake = daemon();
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn, layerSourceStandby: true });
    // The background standby's create stalls beside the request's.
    await stallOneCreate(fake, runner, 2);
    await pass(62_000);
    const creates = fake.count('create');
    const drained = expect(runner.drain()).rejects.toThrow('reconciliation');
    await pass(1);
    await drained;
    expect(fake.count('create')).toBe(creates);
    await expect(runner.available()).resolves.toBe(false);
  });

  it('never wakes again after shutdown: no command, no container, no returned slot', async () => {
    const fake = daemon(); const onRecovered = vi.fn();
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn, layerSourceStandby: true, onRecovered });
    await stallOneCreate(fake, runner, 2);
    await expect(runner.drain()).rejects.toThrow('reconciliation');
    const commands = fake.total();
    await pass(900_000);
    expect(fake.total()).toBe(commands);
    expect(fake.containers.size).toBe(0);
    expect(onRecovered).not.toHaveBeenCalled();
    await expect(runner.available()).resolves.toBe(false);
  });

  it('removes only its own containers when it recovers beside another engine of the same namespace', async () => {
    const fake = daemon(); fake.state.holdStart = true;
    const slow = new GeneralImageDockerRunner({ spawn: fake.spawn });
    const other = new GeneralImageDockerRunner({ spawn: fake.spawn });
    await slow.available(); await other.available();
    await stallOneCreate(fake, slow);
    // The other engine's program (30 s at most) is running while the check looks for what the slow create left.
    await pass(55_000);
    const live = run(other, 'live');
    await pass(1);
    fake.state.landLate[0]!();
    expect(fake.containers.size).toBe(2);
    await pass(28_000);
    await expect(slow.available()).resolves.toBe(true);
    expect(fake.containers.size).toBe(1);
    fake.state.held[0]!();
    await expect(live).resolves.toMatchObject({ kind: 'candidate' });
  });

  // One late container makes the check run every kind of command: daemon, image, list, remove, prove, list again, daemon, image.
  it.each([1, 2, 3, 4, 5, 6, 7, 8])('stops at once when shutdown begins during command %i of a check', async step => {
    const fake = daemon(); const onRecovered = vi.fn();
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn, onRecovered });
    await stallOneCreate(fake, runner);
    fake.state.landLate[0]!();
    fake.state.holdCall = fake.total() + step;
    for (let second = 0; second < 200 && !fake.state.heldCall; second++) await pass(1_000);
    expect(fake.state.heldCall).not.toBeNull();
    const commands = fake.total();
    const drained = expect(runner.drain()).rejects.toThrow('reconciliation');
    fake.state.heldCall!();
    await pass(1);
    await drained;
    await pass(400_000);
    expect(fake.total()).toBe(commands);
    // No later check is waiting either.
    expect(vi.getTimerCount()).toBe(0);
    expect(onRecovered).not.toHaveBeenCalled();
    await expect(runner.available()).resolves.toBe(false);
  });

  it('stays off when Docker comes back without the image, and opens once the image is there', async () => {
    const fake = daemon();
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn });
    await stallOneCreate(fake, runner);
    fake.state.imagePresent = false;
    await pass(100_000);
    await expect(runner.available()).resolves.toBe(false);
    expect(runner.quarantineState()).toBe('blocked');
    fake.state.imagePresent = true;
    await pass(150_000);
    await expect(runner.available()).resolves.toBe(true);
  });

  it('checks again when the person sends after Docker is back, and says so in the same answer', async () => {
    const fake = daemon();
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn });
    await stallOneCreate(fake, runner);
    fake.state.down = true;
    // The second check fails 190 s in, so the next one by the clock is 240 s away.
    await pass(200_000);
    expect(runner.quarantineState()).toBe('blocked');
    fake.state.down = false;
    await expect(runner.available()).resolves.toBe(false);
    expect(runner.quarantineState()).toBe('recovering');
    await pass(11_000);
    await expect(runner.available()).resolves.toBe(true);
  });

  it('does not let repeated sends hammer a Docker that is down', async () => {
    const fake = daemon();
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn });
    await stallOneCreate(fake, runner);
    fake.state.down = true;
    await pass(100_000);
    const before = fake.total();
    for (let send = 0; send < 50; send++) { await expect(runner.available()).resolves.toBe(false); await pass(200); }
    expect(runner.quarantineState()).toBe('blocked');
    expect(fake.total() - before).toBeGreaterThan(0);
    expect(fake.total() - before).toBeLessThanOrEqual(2);
  });

  it('answers a send within a few seconds when Docker hangs during that check', async () => {
    const fake = daemon();
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn });
    await stallOneCreate(fake, runner);
    fake.state.down = true;
    await pass(100_000);
    fake.state.holdCall = fake.total() + 1;
    let answer: boolean | null = null;
    void runner.available().then(value => { answer = value; });
    await pass(1);
    expect(fake.state.heldCall).not.toBeNull();
    await pass(4_000);
    expect(answer).toBe(false);
    expect(runner.quarantineState()).toBe('blocked');
  });

  it('keeps every pause short when slow steps repeat but each check succeeds', async () => {
    const fake = daemon();
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn });
    const waits: number[] = [];
    for (let round = 0; round < 4; round++) {
      await stallOneCreate(fake, runner);
      let seconds = 0;
      while (runner.quarantineState() !== null) {
        expect(runner.quarantineState()).toBe('recovering');
        await pass(1_000); seconds++;
      }
      waits.push(seconds);
    }
    expect(Math.max(...waits)).toBeLessThanOrEqual(120);
  });
});

describe('shutdown during start-up', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  const leftover = 'f'.repeat(64);
  const crashed = (fake: ReturnType<typeof daemon>) => fake.containers.set(leftover, { name: 'crashed', memory: 1, command: [], labels: ['gimpshop.general-image-worker=1'] });

  // The start-up check with one crashed container: daemon, image, list, remove, prove.
  it.each([1, 2, 3, 4, 5])('waits for start-up command %i, then sends no other', async step => {
    const fake = daemon(); crashed(fake); fake.state.holdCall = step; const onReconciled = vi.fn();
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn, layerSourceStandby: true, onReconciled });
    const ready = runner.available();
    await pass(1);
    expect(fake.state.heldCall).not.toBeNull();
    let drained = false;
    const drain = runner.drain().then(() => { drained = true; });
    await pass(1_000);
    // The service frees the port once this settles, so a command already sent must have ended first.
    expect(drained).toBe(false);
    fake.state.heldCall!();
    await drain;
    await expect(ready).resolves.toBe(false);
    await pass(400_000);
    expect(fake.total()).toBe(step);
    expect(onReconciled).not.toHaveBeenCalled();
  });

  it('still ends when Docker never answers', async () => {
    const fake = daemon(); fake.state.holdCall = 1;
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn });
    const ready = runner.available();
    await pass(1);
    let drained = false;
    void runner.drain().then(() => { drained = true; });
    await pass(9_000);
    expect(drained).toBe(false);
    await pass(1_100);
    expect(drained).toBe(true);
    await expect(ready).resolves.toBe(false);
    expect(fake.total()).toBe(1);
  });

  it('never sweeps the namespace once it has shut down, even if it is used again', async () => {
    const fake = daemon(); crashed(fake);
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn });
    await runner.drain();
    await expect(run(runner)).resolves.toMatchObject({ kind: 'candidate' });
    expect([...fake.containers.keys()]).toEqual([leftover]);
  });

  it('gets its standby back when it is used again after a shutdown during start-up, and the next shutdown removes it', async () => {
    const fake = daemon();
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn, layerSourceStandby: true });
    const ready = runner.available();
    await runner.drain();
    await expect(ready).resolves.toBe(false);
    expect(fake.containers.size).toBe(0);
    const { signal } = new AbortController();
    const session = runner.withLayerSourceSession('again', signal, frame => frame(input('again'), signal));
    await pass(1);
    fake.state.held[0]!();
    await expect(session).resolves.toMatchObject({ kind: 'candidate' });
    await pass(1);
    expect(runner.standbyStats().ready).toBe(true);
    await runner.drain();
    expect(fake.containers.size).toBe(0);
  });
});

describe('memory for a program on a large frame', () => {
  const GiB = 1024 ** 3;
  const large = (taskId: string) => ({ ...input(taskId), assets: [{ id: 'source', role: 'source' as const, name: 'Photo', width: 2000, height: 1000, rgbaBase64: Buffer.alloc(8_000_000).toString('base64') }] });
  const start = (fake: ReturnType<typeof daemon>, memTotal: number, maxConcurrentJobs = 20) => {
    fake.state.memTotal = memTotal;
    return new GeneralImageDockerRunner({ spawn: fake.spawn, maxConcurrentJobs });
  };
  const experiment = (runner: GeneralImageDockerRunner, request: ReturnType<typeof input>) => runner.experiment(request, new AbortController().signal);
  const limits = (fake: ReturnType<typeof daemon>) => [...fake.containers.values()].map(entry => entry.memory / GiB);

  it('gives one large program at a time 1 GiB on a 4 GiB machine, and the standard limit to everything else', async () => {
    const fake = daemon(); fake.state.holdStart = true;
    const runner = start(fake, 4_095_197_184);
    const jobs = [experiment(runner, large('a'))];
    await vi.waitFor(() => expect(fake.state.held).toHaveLength(1));
    jobs.push(experiment(runner, large('b')), experiment(runner, input('c')));
    await vi.waitFor(() => expect(fake.state.held).toHaveLength(3));
    expect(limits(fake).sort()).toEqual([0.5, 0.5, 1]);
    for (const finish of fake.state.held.splice(0)) finish();
    await Promise.all(jobs);
    const next = experiment(runner, large('d'));
    await vi.waitFor(() => expect(fake.state.held).toHaveLength(1));
    expect(limits(fake)).toEqual([1]);
    fake.state.held[0]!();
    await expect(next).resolves.toMatchObject({ kind: 'candidate' });
  });

  it('keeps the standard limit when the other containers leave no room, or the machine is small or unknown', async () => {
    const fake = daemon(); fake.state.holdStart = true;
    const runner = start(fake, 4_095_197_184);
    const jobs = Array.from({ length: 5 }, (_, index) => experiment(runner, input(`small-${index}`)));
    await vi.waitFor(() => expect(fake.state.held).toHaveLength(5));
    jobs.push(experiment(runner, large('big')));
    await vi.waitFor(() => expect(fake.state.held).toHaveLength(6));
    expect(limits(fake)).toEqual([0.5, 0.5, 0.5, 0.5, 0.5, 0.5]);
    for (const finish of fake.state.held.splice(0)) finish();
    await Promise.all(jobs);
    for (const memTotal of [GiB, 0]) {
      const small = daemon(); small.state.holdStart = true;
      const only = experiment(start(small, memTotal), large('only'));
      await vi.waitFor(() => expect(small.state.held).toHaveLength(1));
      expect(limits(small)).toEqual([0.5]);
      small.state.held[0]!();
      await only;
    }
  });

  it.each([['20 slots', 20, 4_095_197_184], ['one slot, where 1 GiB was always allowed', 1, 8 * GiB]])('reads the memory again when Docker comes back smaller: %s', async (_name, slots, before) => {
    vi.useFakeTimers();
    try {
      const fake = daemon();
      const runner = start(fake, before, slots);
      await stallOneCreate(fake, runner);
      fake.state.memTotal = GiB;
      await pass(80_000);
      await expect(runner.available()).resolves.toBe(true);
      fake.state.holdStart = true;
      const only = experiment(runner, large('only'));
      await pass(1);
      expect(limits(fake)).toEqual([0.5]);
      fake.state.held[0]!();
      await only;
    } finally { vi.useRealTimers(); }
  });
});
