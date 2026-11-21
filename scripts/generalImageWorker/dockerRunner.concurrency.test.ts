import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import { GeneralImageDockerRunner, type GeneralImageSpawn } from './dockerRunner';

vi.mock('node:fs/promises', () => ({ stat: vi.fn(async () => ({ isSocket: () => true })) }));

const IMAGE = `sha256:${'a'.repeat(64)}`;
const makeInput = (label: string) => ({
  version: GENERAL_IMAGE_PROTOCOL,
  taskId: 'task-parallel',
  intentEpoch: 0,
  program: `def edit(images, context):\n    return {"pixels": images["source"], "summary": "${label}", "measurements": {}}`,
  assets: [{ id: 'source', role: 'source' as const, name: 'Photo', width: 1, height: 1, rgbaBase64: 'AAAAAA==' }],
});

const containerConfig = () => ({
  Image: IMAGE,
  Config: { User: '65534:65534', Entrypoint: ['python'], Cmd: ['/opt/gimpshop/bootstrap.py'] },
  NetworkSettings: { Networks: {} },
  Mounts: [],
  HostConfig: {
    NetworkMode: 'none',
    ReadonlyRootfs: true,
    PidsLimit: 32,
    Memory: 536_870_912,
    MemorySwap: 536_870_912,
    NanoCpus: 1_000_000_000,
    Privileged: false,
    CapDrop: ['ALL'],
    CapAdd: [],
    Binds: [],
    Devices: [],
    SecurityOpt: ['no-new-privileges', 'seccomp=builtin'],
    PidMode: '',
    IpcMode: 'private',
    UTSMode: '',
    Tmpfs: { '/tmp': 'rw,noexec,nosuid,size=67108864' },
  },
});

describe('GeneralImageDockerRunner bounded parallel pool', () => {
  it('runs up to 3 isolated containers concurrently with identical limits and refuses a 4th while full', async () => {
    let nextId = 0;
    let activeStarts = 0;
    let peakStarts = 0;
    const heldStarts: Array<() => void> = [];
    const finish = (child: ReturnType<GeneralImageSpawn>, output = '', code = 0) => {
      child.stdout.emit('data', Buffer.from(output));
      child.emit('close', code);
    };
    const spawn: GeneralImageSpawn = (_command, args) => {
      const child = new EventEmitter() as ReturnType<GeneralImageSpawn>;
      child.stdin = new PassThrough();
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      child.kill = () => { queueMicrotask(() => child.emit('close', null)); return true; };
      const cmd = args.slice(2).join(' ');
      queueMicrotask(() => {
        if (cmd.startsWith('info ')) finish(child, JSON.stringify({ OSType: 'linux', MemoryLimit: true, PidsLimit: true, CpuCfsQuota: true }));
        else if (cmd.startsWith('image inspect ')) finish(child, IMAGE);
        else if (cmd.startsWith('create ')) finish(child, String(++nextId).padStart(64, '0'));
        else if (cmd.startsWith('container inspect')) finish(child, JSON.stringify([containerConfig()]));
        else if (cmd.startsWith('start ')) {
          activeStarts += 1;
          peakStarts = Math.max(peakStarts, activeStarts);
          heldStarts.push(() => {
            activeStarts -= 1;
            finish(child, JSON.stringify({ kind: 'candidate', pixels: { width: 1, height: 1, rgbaBase64: 'AAAAAA==' }, report: { summary: 'ok', measurements: {} } }), 0);
          });
        } else if (cmd.startsWith('rm ')) finish(child, '', 0);
        else if (cmd.startsWith('ps ')) finish(child, '', 0);
        else finish(child, '', 1);
      });
      return child;
    };

    const runner = new GeneralImageDockerRunner({ spawn, maxConcurrentJobs: 3 });
    const p1 = runner.experiment(makeInput('a'), new AbortController().signal);
    const p2 = runner.experiment(makeInput('b'), new AbortController().signal);
    const p3 = runner.experiment(makeInput('c'), new AbortController().signal);

    await vi.waitFor(() => expect(heldStarts).toHaveLength(3));
    expect(peakStarts).toBe(3);

    // A 4th concurrent job exceeds maxConcurrentJobs and is refused immediately.
    await expect(runner.experiment(makeInput('d'), new AbortController().signal)).rejects.toThrow(/unavailable/);

    // Release all 3 containers cleanly.
    for (const release of heldStarts) release();
    const outcomes = await Promise.all([p1, p2, p3]);
    expect(outcomes.every(outcome => outcome.kind === 'candidate')).toBe(true);
  });

  it('cancels all concurrent containers belonging to a taskId on cancel(taskId)', async () => {
    let nextId = 0;
    const startedChildren: Array<ReturnType<GeneralImageSpawn>> = [];
    const removed: string[] = [];
    const finish = (child: ReturnType<GeneralImageSpawn>, output = '', code = 0) => {
      child.stdout.emit('data', Buffer.from(output));
      child.emit('close', code);
    };
    const spawn: GeneralImageSpawn = (_command, args) => {
      const child = new EventEmitter() as ReturnType<GeneralImageSpawn>;
      child.stdin = new PassThrough();
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      child.kill = () => { queueMicrotask(() => child.emit('close', null)); return true; };
      const cmd = args.slice(2).join(' ');
      queueMicrotask(() => {
        if (cmd.startsWith('info ')) finish(child, JSON.stringify({ OSType: 'linux', MemoryLimit: true, PidsLimit: true, CpuCfsQuota: true }));
        else if (cmd.startsWith('image inspect ')) finish(child, IMAGE);
        else if (cmd.startsWith('create ')) finish(child, String(++nextId).padStart(64, '0'));
        else if (cmd.startsWith('container inspect')) finish(child, JSON.stringify([containerConfig()]));
        else if (cmd.startsWith('start ')) {
          startedChildren.push(child);
        } else if (cmd.startsWith('rm ')) {
          removed.push(args.at(-1)!);
          finish(child, '', 0);
          for (const started of startedChildren) finish(started, '', 137);
        } else if (cmd.startsWith('ps ')) finish(child, '', 0);
        else finish(child, '', 1);
      });
      return child;
    };

    const runner = new GeneralImageDockerRunner({ spawn, maxConcurrentJobs: 3 });
    const p1 = runner.experiment(makeInput('a'), new AbortController().signal).catch(error => error as Error);
    const p2 = runner.experiment(makeInput('b'), new AbortController().signal).catch(error => error as Error);
    await vi.waitFor(() => expect(startedChildren).toHaveLength(2));

    await runner.cancel('task-parallel');
    const [e1, e2] = await Promise.all([p1, p2]);
    expect(e1).toMatchObject({ name: 'GeneralImageExperimentCancelledError' });
    expect(e2).toMatchObject({ name: 'GeneralImageExperimentCancelledError' });
    expect(removed.length).toBeGreaterThanOrEqual(2);
  });
});
