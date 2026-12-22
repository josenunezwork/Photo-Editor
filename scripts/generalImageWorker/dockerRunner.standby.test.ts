import { spawn as nodeSpawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import { GeneralImageDockerRunner, LAYER_SOURCE_STANDBY_IDLE_MS, type GeneralImageSpawn } from './dockerRunner';
import { withWorkerRequestReceipt, workerRequestId } from './requestReceipt';

vi.mock('node:fs/promises', async original => ({ ...await original<typeof import('node:fs/promises')>(), stat: vi.fn(async () => ({ isSocket: () => true })) }));
afterEach(() => vi.useRealTimers());

const image = 'sha256:' + 'a'.repeat(64);
const input = (taskId: string, program = 'def edit(images, context): pass') => ({ version: GENERAL_IMAGE_PROTOCOL, taskId, intentEpoch: 0, program,
  assets: [{ id: 'source', role: 'source' as const, name: 'Photo', width: 1, height: 1, rgbaBase64: 'AAAAAA==' }] });

/** A Docker CLI stand-in that runs framed containers and records which container served each frame. */
function fakeDocker(options: { memTotal?: number } = {}) {
  const calls: string[][] = [];
  const served: string[] = [];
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
  const createdIds = () => calls.filter(call => call[2] === 'create').map((_, at) => (at + 1).toString(16).padStart(64, '0'));
  return { spawn, calls, served, containers, createdIds, creates: () => calls.filter(call => call[2] === 'create') };
}
const frame = (runner: GeneralImageDockerRunner, taskId: string, program?: string) => {
  const { signal } = new AbortController();
  return runner.withLayerSourceSession(taskId, signal, run => run(input(taskId, program), signal));
};
const settle = async (fake?: boolean) => { for (let at = 0; at < 50; at++) await (fake ? vi.advanceTimersByTimeAsync(0) : new Promise(resolve => setTimeout(resolve, 0))); };
const withoutIdentity = (args: string[]) => args.filter((arg, at) => !(args[at - 1] === '--name' || arg.startsWith('GIMPSHOP_REQUEST_ID=') || (arg === '--env' && args[at + 1]?.startsWith('GIMPSHOP_REQUEST_ID=')))).filter(arg => !arg.startsWith('gimpshop-general-image-') && !arg.startsWith('gimpshop.general-image-runner='));

describe('standby layer-source container', () => {
  it('is off unless the runner asks for it', async () => {
    const fake = fakeDocker();
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn });
    await frame(runner, 'a');
    await settle();
    expect(fake.creates()).toHaveLength(1);
    expect(runner.standbyStats()).toEqual({ ready: false, started: 0, leased: 0, expired: 0, mismatched: 0, heavySkipped: 0 });
    await runner.drain();
  });

  it('serves the next task\'s first frame from a never-used container and never re-leases a used one', async () => {
    const fake = fakeDocker();
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn, layerSourceStandby: true });
    // The standby started at initialisation serves task a; its replacement starts when a's session ends.
    await frame(runner, 'a');
    await settle();
    expect(runner.standbyStats()).toMatchObject({ ready: true, started: 2, leased: 1 });
    const [first, standby] = fake.createdIds();
    expect(fake.served).toEqual([first]);
    expect(fake.creates()).toHaveLength(2);
    await frame(runner, 'b');
    // Task b's first frame ran in the standby, not in task a's parked container, and with no new create on its path.
    expect(fake.served).toEqual([first, standby]);
    await settle();
    expect(runner.standbyStats()).toMatchObject({ ready: true, started: 3, leased: 2 });
    const replacement = fake.createdIds()[2];
    // Each task keeps its own container; the replacement standby has served nothing.
    await frame(runner, 'a');
    await frame(runner, 'b');
    expect(fake.served).toEqual([first, standby, first, standby]);
    await frame(runner, 'c');
    expect(fake.served.at(-1)).toBe(replacement);
    expect(new Set(fake.served.slice(0, 4))).not.toContain(replacement);
    await runner.drain();
    expect(fake.containers.size).toBe(0);
  });

  it('creates the standby with exactly the cold container\'s confinement, without a request id, and verifies it', async () => {
    // The standby now starts at initialisation, so the cold container comes from the same daemon with the standby off.
    const coldFake = fakeDocker();
    const coldRunner = new GeneralImageDockerRunner({ spawn: coldFake.spawn });
    await withWorkerRequestReceipt(workerRequestId('e1111111-1111-4111-8111-111111111111'), async () => { await frame(coldRunner, 'a'); await settle(); }, () => 200);
    const fake = fakeDocker();
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn, layerSourceStandby: true });
    await withWorkerRequestReceipt(workerRequestId('e1111111-1111-4111-8111-111111111111'), async () => { await frame(runner, 'a'); await settle(); }, () => 200);
    const [cold] = coldFake.creates();
    const [standby, replacement] = fake.creates();
    expect(fake.served).toEqual([fake.createdIds()[0]]);
    expect(cold!.some(arg => arg.startsWith('GIMPSHOP_REQUEST_ID='))).toBe(true);
    for (const made of [standby!, replacement!]) {
      expect(made.some(arg => arg.startsWith('GIMPSHOP_REQUEST_ID='))).toBe(false);
      expect(withoutIdentity(made)).toEqual(withoutIdentity(cold!));
      expect(withoutIdentity(made)).toEqual(expect.arrayContaining(['--network', 'none', '--read-only', '--memory', '536870912', '--cpus', '1']));
    }
    for (const standbyId of fake.createdIds().slice(0, 2)) {
      expect(fake.calls.filter(call => call[2] === 'container' && call[3] === 'inspect' && call.at(-1) === standbyId)).toHaveLength(1);
    }
    await coldRunner.drain();
    await runner.drain();
  });

  it('leaves the standby for an ordinary task when a frame needs the heavy memory limit', async () => {
    const fake = fakeDocker({ memTotal: 8 * 1024 ** 3 });
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn, layerSourceStandby: true });
    await frame(runner, 'a');
    await settle();
    const standby = fake.createdIds()[1];
    await frame(runner, 'heavy', 'def edit(images, context):\n    inpaint_local_region\n');
    expect(fake.served.at(-1)).not.toBe(standby);
    expect(fake.creates().at(-1)).toEqual(expect.arrayContaining(['--memory', String(1024 ** 3)]));
    // Task a leased the initialisation standby; the heavy frame leased nothing and is counted as passing the standby over.
    expect(runner.standbyStats()).toMatchObject({ ready: true, leased: 1, mismatched: 0, heavySkipped: 1 });
    await frame(runner, 'b');
    expect(fake.served.at(-1)).toBe(standby);
    await runner.drain();
  });

  it('removes an unleased standby after its idle window', async () => {
    vi.useFakeTimers();
    const fake = fakeDocker();
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn, layerSourceStandby: true, layerSourceIdleMs: 600_000 });
    await frame(runner, 'a');
    await settle(true);
    const standby = fake.createdIds()[1]!;
    await vi.advanceTimersByTimeAsync(LAYER_SOURCE_STANDBY_IDLE_MS - 1);
    expect(fake.containers.has(standby)).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    await settle(true);
    expect(fake.containers.has(standby)).toBe(false);
    expect(runner.standbyStats()).toMatchObject({ ready: false, expired: 1 });
    await runner.drain();
  });

  it('drain removes the standby, including one still starting', async () => {
    const fake = fakeDocker();
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn, layerSourceStandby: true });
    await frame(runner, 'a');
    // The standby start is in flight here: create was issued in the same turn as the cold greeting.
    await runner.drain();
    await settle();
    expect(fake.containers.size).toBe(0);
    expect(runner.standbyStats().ready).toBe(false);
    await frame(runner, 'b');
    await settle();
    expect(runner.standbyStats().ready).toBe(true);
    await runner.drain();
    expect(fake.containers.size).toBe(0);
  });

  it('keeps a task\'s parked container for the configured idle window', async () => {
    vi.useFakeTimers();
    const fake = fakeDocker();
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn, layerSourceIdleMs: 120_000 });
    await frame(runner, 'a');
    await vi.advanceTimersByTimeAsync(119_999);
    expect(fake.containers.size).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    await settle(true);
    expect(fake.containers.size).toBe(0);
    for (const bad of [0, 999, 600_001, 1.5]) expect(() => new GeneralImageDockerRunner({ layerSourceIdleMs: bad })).toThrow('idle');
  });
});

// Real Docker: the isolation and teardown claims only mean something against the real daemon and bootstrap.
const socket = process.env.GIMPSHOP_DOCKER_SOCKET ?? join(homedir(), '.colima/gimpshop-image-agent/docker.sock');
const realImage = process.env.GIMPSHOP_WARM_TEST_IMAGE ?? 'gimpshop/general-image-worker:experimental-toolkit-v4-lama';
const docker = (args: readonly string[]) => new Promise<string>((resolve, reject) => {
  const child = nodeSpawn('docker', ['--host', `unix://${socket}`, ...args], { stdio: ['ignore', 'pipe', 'ignore'] });
  let out = '';
  child.stdout.on('data', chunk => { out += String(chunk); });
  child.once('close', code => code === 0 ? resolve(out) : reject(new Error(`docker ${args[0]} ${code}`)));
});

describe.skipIf(!existsSync(socket))('standby layer-source container on real Docker', () => {
  const namespace = 'standby-test';
  const labelled = async () => (await docker(['ps', '--all', '--quiet', '--no-trunc', '--filter', `label=gimpshop.general-image-worker=${namespace}`])).trim().split('\n').filter(Boolean);
  const make = () => new GeneralImageDockerRunner({ dockerSocket: socket, image: realImage, namespace, layerSourceCpus: 2, layerSourceStandby: true });
  const probe = [
    'import os',
    'def edit(images, context):',
    '    seen = 1 if os.path.exists("/tmp/standby-leak.txt") else 0',
    '    with open("/tmp/standby-leak.txt", "w") as handle: handle.write("x")',
    '    return {"kind": "observation", "summary": "probe", "measurements": {"tmpSeen": seen, "host": int(os.uname().nodename[:9], 16)}}',
  ].join('\n');
  const observe = async (runner: GeneralImageDockerRunner, taskId: string) => {
    const { signal } = new AbortController();
    const outcome = await runner.withLayerSourceSession(taskId, signal, run => run(input(taskId, probe), signal)) as { report?: { measurements: { tmpSeen: number; host: number } } };
    if (!outcome.report) throw new Error(JSON.stringify(outcome));
    return outcome.report.measurements;
  };
  const ready = async (runner: GeneralImageDockerRunner) => { for (let at = 0; at < 200 && !runner.standbyStats().ready; at++) await new Promise(resolve => setTimeout(resolve, 50)); };

  it('starts the standby with a cold container\'s exact host configuration and serves one task only', async () => {
    const runner = make();
    if (!await runner.available()) return;
    // Two first frames at once: one leases the standby started at initialisation, the other cold-starts.
    const [a, a2] = await Promise.all([observe(runner, 'standby-a'), observe(runner, 'standby-a2')]);
    expect(runner.standbyStats()).toMatchObject({ leased: 1 });
    await ready(runner);
    const ids = await labelled();
    expect(ids).toHaveLength(3);
    const inspected = JSON.parse(await docker(['container', 'inspect', ...ids])) as Array<{ Id: string; HostConfig: Record<string, unknown>; Config: Record<string, unknown> & { Env: string[] } }>;
    const of = (host: number) => inspected.find(entry => entry.Id.startsWith(host.toString(16).padStart(9, '0')))!;
    const used = [of(a.host), of(a2.host)];
    const standby = inspected.find(entry => !used.includes(entry))!;
    expect(used.every(Boolean)).toBe(true);
    const config = (entry: typeof standby) => ({ ...entry.Config, Hostname: null, Env: entry.Config.Env.filter(value => !value.startsWith('GIMPSHOP_REQUEST_ID=')).sort() });
    // One of the two used containers was cold-created, so the standby matches a cold container exactly.
    for (const entry of used) {
      expect(standby.HostConfig).toEqual(entry.HostConfig);
      expect(config(standby)).toEqual(config(entry));
    }
    expect(standby.HostConfig).toMatchObject({ NetworkMode: 'none', ReadonlyRootfs: true, Memory: 536870912, NanoCpus: 2_000_000_000, PidsLimit: 32 });
    const b = await observe(runner, 'standby-b');
    expect(b.tmpSeen).toBe(0);
    expect(standby.Id.startsWith(b.host.toString(16).padStart(9, '0'))).toBe(true);
    expect([a.host, a2.host]).not.toContain(b.host);
    await ready(runner);
    // Task a gets its own container back; the fresh standby is neither a's nor b's.
    expect((await observe(runner, 'standby-a')).host).toBe(a.host);
    const c = await observe(runner, 'standby-c');
    expect([a.host, a2.host, b.host]).not.toContain(c.host);
    expect(c.tmpSeen).toBe(0);
    await runner.drain();
    expect(await labelled()).toEqual([]);
  }, 120_000);

  it('a runner that dies without draining leaves its standby for the next start\'s reconcile', async () => {
    const abandoned = make();
    if (!await abandoned.available()) return;
    await observe(abandoned, 'standby-crash');
    await ready(abandoned);
    const left = await labelled();
    expect(left).toHaveLength(2);
    const next = make();
    expect(await next.available()).toBe(true);
    // The reconcile removed both; the next runner's own standby may already be starting.
    expect((await labelled()).filter(id => left.includes(id))).toEqual([]);
    await next.drain();
    await abandoned.drain().catch(() => undefined);
  }, 120_000);
});
