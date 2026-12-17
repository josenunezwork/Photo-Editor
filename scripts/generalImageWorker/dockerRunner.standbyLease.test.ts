import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import { GeneralImageDockerRunner, type GeneralImageSpawn } from './dockerRunner';

vi.mock('node:fs/promises', async original => ({ ...await original<typeof import('node:fs/promises')>(), stat: vi.fn(async () => ({ isSocket: () => true })) }));

const image = 'sha256:' + 'a'.repeat(64);
const input = (taskId: string, program = 'def edit(images, context): pass') => ({ version: GENERAL_IMAGE_PROTOCOL, taskId, intentEpoch: 0, program,
  assets: [{ id: 'source', role: 'source' as const, name: 'Photo', width: 1, height: 1, rgbaBase64: 'AAAAAA==' }] });

/** A Docker CLI stand-in that runs framed containers and records which container served each frame. */
function fakeDocker(options: { memTotal?: number; failCreates?: number } = {}) {
  let failCreates = options.failCreates ?? 0;
  const calls: string[][] = [];
  const served: string[] = [];
  /** Create commands issued (including failed ones) when each frame was served. */
  const createsAtServe: number[] = [];
  const containers = new Map<string, { args: string[]; attached?: ReturnType<GeneralImageSpawn> }>();
  let creates = 0;
  const finish = (child: ReturnType<GeneralImageSpawn>, output = '', code = 0) => { child.stdout.emit('data', Buffer.from(output)); child.emit('close', code); };
  const spawn: GeneralImageSpawn = (_command, args) => {
    const child = new EventEmitter() as ReturnType<GeneralImageSpawn>;
    const stdout = new PassThrough();
    child.stdin = new PassThrough(); child.stdout = stdout; child.stderr = new PassThrough();
    child.kill = () => { stdout.end(); queueMicrotask(() => child.emit('close', null)); return true; };
    calls.push([...args]);
    const command = args.slice(2).join(' ');
    queueMicrotask(() => {
      const id = args.at(-1)!;
      const active = containers.get(id);
      if (command.startsWith('info ')) finish(child, JSON.stringify({ OSType: 'linux', MemoryLimit: true, PidsLimit: true, CpuCfsQuota: true, NCPU: 4, MemTotal: options.memTotal }));
      else if (command.startsWith('image inspect ')) finish(child, image);
      else if (command.startsWith('create ') && failCreates > 0) { failCreates--; finish(child, '', 1); }
      else if (command.startsWith('create ')) {
        const next = (++creates).toString(16).padStart(64, '0');
        containers.set(next, { args: [...args] });
        finish(child, next);
      } else if (command.startsWith('container inspect') && active) {
        const at = (flag: string) => active.args[active.args.indexOf(flag) + 1]!;
        const memory = Number(at('--memory'));
        finish(child, JSON.stringify([{ Image: image, Config: { User: '65534:65534', Entrypoint: ['python'], Cmd: active.args.slice(active.args.indexOf(image) + 1) },
          NetworkSettings: { Networks: {} }, Mounts: [],
          HostConfig: { NetworkMode: 'none', ReadonlyRootfs: true, PidsLimit: 32, Memory: memory, MemorySwap: memory, NanoCpus: Number(at('--cpus')) * 1e9, Privileged: false,
            CapDrop: ['ALL'], CapAdd: [], Binds: [], Devices: [], SecurityOpt: ['no-new-privileges', 'seccomp=builtin'], PidMode: '', IpcMode: 'private', UTSMode: '',
            Tmpfs: { '/tmp': 'rw,noexec,nosuid,size=67108864' } } }]));
      } else if (command.startsWith('start ') && active) {
        active.attached = child;
        let pending = Buffer.alloc(0);
        child.stdin.on('data', (chunk: Buffer) => {
          pending = Buffer.concat([pending, chunk]);
          if (pending.length < 4) return;
          const headerLength = pending.readUInt32BE();
          if (pending.length < 4 + headerLength) return;
          const header = JSON.parse(pending.subarray(4, 4 + headerLength).toString()) as { assets: Array<{ width: number; height: number }> };
          const end = 4 + headerLength + header.assets.reduce((size, asset) => size + asset.width * asset.height * 4, 0);
          if (pending.length < end) return;
          pending = pending.subarray(end);
          served.push(id);
          createsAtServe.push(calls.filter(call => call[2] === 'create').length);
          stdout.write(JSON.stringify({ outcome: { kind: 'candidate', pixels: { width: 1, height: 1, rgbaBase64: 'AAAAAA==' }, report: { summary: 'ok', measurements: {} } }, peakMemoryBytes: 42 }) + '\n');
        });
        child.stdin.on('end', () => { stdout.end(); child.emit('close', 0); });
        stdout.write('gimpshop-binary-v1\n');
      } else if (command.startsWith('rm ')) {
        containers.delete(id);
        finish(child);
        active?.attached?.kill();
      } else if (command.startsWith('ps ')) finish(child, id.startsWith('id=') && containers.has(id.slice(3)) ? id.slice(3) : '');
      else finish(child, '', 1);
    });
    return child;
  };
  const createdIds = () => Array.from({ length: creates }, (_, at) => (at + 1).toString(16).padStart(64, '0'));
  return { spawn, calls, served, createsAtServe, containers, createdIds, creates: () => calls.filter(call => call[2] === 'create') };
}
const frame = (runner: GeneralImageDockerRunner, taskId: string, program?: string) => {
  const { signal } = new AbortController();
  return runner.withLayerSourceSession(taskId, signal, run => run(input(taskId, program), signal));
};
const settle = async (fake?: boolean) => { for (let at = 0; at < 50; at++) await (fake ? vi.advanceTimersByTimeAsync(0) : new Promise(resolve => setTimeout(resolve, 0))); };

/** Docker verbs in call order, with the per-call container name and id stripped, so two runs compare byte for byte. */
const verbs = (calls: string[][]) => calls.map(call => {
  const args = call.slice(2);
  const target = /^[a-f0-9]{64}$/.test(call.at(-1)!) ? ` ${call.at(-1)!.replace(/^0+/, '#')}` : '';
  const memory = args[0] === 'create' ? ` memory=${args[args.indexOf('--memory') + 1]}` : '';
  return `${args.slice(0, args[0] === 'image' || args[0] === 'container' ? 2 : 1).join(' ')}${target}${memory}`;
});
const heavy = 'def edit(images, context):\n    inpaint_local_region\n';

describe('standby started at initialisation', () => {
  it('serves run X\'s first standard-limit frame from the standby, with no create on the frame\'s path', async () => {
    const fake = fakeDocker();
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn, layerSourceStandby: true, layerSourceIdleMs: 120_000 });
    expect(await runner.available()).toBe(true);
    await settle();
    expect(runner.standbyStats()).toMatchObject({ ready: true, started: 1, leased: 0 });
    const [standby] = fake.createdIds();
    expect(fake.creates()).toHaveLength(1);
    await frame(runner, 'x');
    expect(fake.served).toEqual([standby]);
    // The replacement starts only after run X's session ended; nothing was created while its frame ran.
    expect(runner.standbyStats()).toMatchObject({ leased: 1, heavySkipped: 0 });
    await settle();
    expect(fake.creates()).toHaveLength(2);
    expect(runner.standbyStats()).toMatchObject({ ready: true, started: 2, leased: 1 });
    // Run X keeps its own container; the replacement is fresh.
    await frame(runner, 'x');
    expect(fake.served).toEqual([standby, standby]);
    await runner.drain();
    expect(fake.containers.size).toBe(0);
  });

  it('a first frame issued while the standby is still starting waits for it: one create in total before it is served', async () => {
    const fake = fakeDocker();
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn, layerSourceStandby: true, layerSourceIdleMs: 120_000 });
    expect(await runner.available()).toBe(true);
    expect(runner.standbyStats().ready).toBe(false);
    const served = frame(runner, 'x');
    await served;
    expect(fake.served).toEqual([fake.createdIds()[0]]);
    expect(fake.createsAtServe).toEqual([1]);
    expect(runner.standbyStats()).toMatchObject({ started: 1, leased: 1 });
    await runner.drain();
    expect(fake.containers.size).toBe(0);
  });

  it('a frame with no prior available() call leases the standby its own initialisation started', async () => {
    const fake = fakeDocker();
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn, layerSourceStandby: true });
    await frame(runner, 'x');
    expect(fake.served).toEqual([fake.createdIds()[0]]);
    expect(fake.createsAtServe).toEqual([1]);
    expect(runner.standbyStats()).toMatchObject({ leased: 1 });
    await runner.drain();
  });

  it('first frames that wait on a starting standby still respect maxConcurrentJobs', async () => {
    const fake = fakeDocker();
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn, layerSourceStandby: true, maxConcurrentJobs: 1 });
    expect(await runner.available()).toBe(true);
    const outcomes = await Promise.allSettled([frame(runner, 'a'), frame(runner, 'b')]);
    expect(outcomes.filter(outcome => outcome.status === 'fulfilled')).toHaveLength(1);
    // Only the standby was ever created: the second waiter was refused instead of cold-creating past the cap.
    expect(fake.createsAtServe).toEqual([1]);
    await runner.drain();
    expect(fake.containers.size).toBe(0);
  });

  it('a heavy first frame cold-starts, leaves the standby ready and counts heavySkipped', async () => {
    const fake = fakeDocker({ memTotal: 8 * 1024 ** 3 });
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn, layerSourceStandby: true, layerSourceIdleMs: 120_000 });
    await runner.available();
    await settle();
    const [standby] = fake.createdIds();
    await frame(runner, 'x', heavy);
    expect(fake.served).toEqual([fake.createdIds()[1]]);
    expect(fake.served).not.toContain(standby);
    expect(fake.creates()[1]).toEqual(expect.arrayContaining(['--memory', String(1024 ** 3)]));
    await settle();
    expect(runner.standbyStats()).toEqual({ ready: true, started: 1, leased: 0, expired: 0, mismatched: 0, heavySkipped: 1 });
    await frame(runner, 'y');
    expect(fake.served.at(-1)).toBe(standby);
    await runner.drain();
  });

  it('a heavy first frame does not wait for a standby that is still starting', async () => {
    const fake = fakeDocker({ memTotal: 8 * 1024 ** 3 });
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn, layerSourceStandby: true });
    await runner.available();
    await frame(runner, 'x', heavy);
    // The standby's create was issued first; the heavy frame created its own container and never took the standby.
    expect(fake.creates()[1]).toEqual(expect.arrayContaining(['--memory', String(1024 ** 3)]));
    expect(fake.served).toEqual([fake.createdIds()[1]]);
    await settle();
    expect(runner.standbyStats()).toMatchObject({ ready: true, leased: 0, heavySkipped: 1 });
    await runner.drain();
  });

  it('a standby whose start fails leaves the frame cold and correct', async () => {
    const fake = fakeDocker({ failCreates: 1 });
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn, layerSourceStandby: true });
    expect(await runner.available()).toBe(true);
    const outcome = await frame(runner, 'x');
    expect(outcome).toMatchObject({ kind: 'candidate' });
    // The failed standby create, then the frame's own cold create.
    expect(fake.createsAtServe).toEqual([2]);
    expect(fake.served).toEqual([fake.createdIds()[0]]);
    expect(runner.standbyStats()).toMatchObject({ started: 0, leased: 0 });
    await settle();
    // The cold standard-limit session still starts a replacement standby when it ends.
    expect(runner.standbyStats()).toMatchObject({ ready: true, started: 1 });
    await runner.drain();
    expect(fake.containers.size).toBe(0);
  });

  it('with the standby off, the create/serve sequence is the one main produced', async () => {
    const fake = fakeDocker({ memTotal: 8 * 1024 ** 3 });
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn, layerSourceIdleMs: 120_000 });
    expect(await runner.available()).toBe(true);
    await settle();
    await frame(runner, 'a');
    await frame(runner, 'b');
    await frame(runner, 'a', heavy);
    await frame(runner, 'a');
    await settle();
    expect(runner.standbyStats()).toMatchObject({ ready: false, started: 0, leased: 0 });
    expect({ verbs: verbs(fake.calls), served: fake.served }).toMatchInlineSnapshot(`
      {
        "served": [
          "0000000000000000000000000000000000000000000000000000000000000001",
          "0000000000000000000000000000000000000000000000000000000000000002",
          "0000000000000000000000000000000000000000000000000000000000000003",
          "0000000000000000000000000000000000000000000000000000000000000001",
        ],
        "verbs": [
          "info",
          "image inspect",
          "ps",
          "create memory=536870912",
          "container inspect #1",
          "start #1",
          "create memory=536870912",
          "container inspect #2",
          "start #2",
          "create memory=1073741824",
          "container inspect #3",
          "start #3",
        ],
      }
    `);
    await runner.drain();
  });
});
