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
          served.push(id); if (pending.length === 0 && JSON.stringify(header).includes('HANG')) return;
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
const settle = async () => { for (let at = 0; at < 50; at++) await new Promise(resolve => setTimeout(resolve, 0)); };

describe('drain vs an in-flight layer-source session', () => {
  it('leaves no standby container behind once drain() has resolved', async () => {
    const fake = fakeDocker();
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn, layerSourceStandby: true });
    await runner.available();
    await settle();
    expect(runner.standbyStats().ready).toBe(true);
    const { signal } = new AbortController();
    const session = runner.withLayerSourceSession('a', signal, run => run(input('a', 'def edit(images, context):\n    pass # HANG\n'), signal)).catch(() => 'failed');
    await settle();
    expect(runner.standbyStats().leased).toBe(1);
    await runner.drain();
    await session;
    await settle();
    // The engine worker exits right after drain: whatever is left here outlives the engine.
    expect({ ready: runner.standbyStats().ready, containers: fake.containers.size, creates: fake.creates().length }).toEqual({ ready: false, containers: 0, creates: 1 });
  });
});

describe('drain vs work that starts or finishes around it', () => {
  it('a session that starts while drain runs does not replenish the standby after drain resolves', async () => {
    const fake = fakeDocker();
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn, layerSourceStandby: true });
    await runner.available();
    // The first standby is still starting, so drain is waiting on it when the session begins.
    const drained = runner.drain();
    const controller = new AbortController();
    const session = runner.withLayerSourceSession('b', controller.signal, run => run(input('b'), controller.signal));
    await drained;
    expect(((await session) as { kind: string }).kind).toBe('candidate');
    await settle();
    // The session's own parked container is not a standby; only it may remain.
    expect({ ready: runner.standbyStats().ready, started: runner.standbyStats().started, extra: fake.containers.size - runner.idleStats().current })
      .toEqual({ ready: false, started: 0, extra: 0 });
  });

  it('drain during an in-flight initialize leaves no standby container', async () => {
    const fake = fakeDocker();
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn, layerSourceStandby: true });
    const ready = runner.available();
    await runner.drain();
    await ready;
    await settle();
    expect({ ready: runner.standbyStats().ready, containers: fake.containers.size, creates: fake.creates().length }).toEqual({ ready: false, containers: 0, creates: 0 });
  });

  it('a session that begins after drain has resolved still replenishes the standby', async () => {
    const fake = fakeDocker();
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn, layerSourceStandby: true });
    const ready = runner.available();
    await runner.drain();
    await ready;
    await settle();
    const controller = new AbortController();
    expect(((await runner.withLayerSourceSession('c', controller.signal, run => run(input('c'), controller.signal))) as { kind: string }).kind).toBe('candidate');
    await settle();
    expect(runner.standbyStats().ready).toBe(true);
    await runner.drain();
    await settle();
    expect(fake.containers.size).toBe(0);
  });
});
