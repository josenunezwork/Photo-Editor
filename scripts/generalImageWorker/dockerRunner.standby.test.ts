import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import { GeneralImageDockerRunner, type GeneralImageSpawn } from './dockerRunner';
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
});

// Real Docker: the isolation and teardown claims only mean something against the real daemon and bootstrap.
