import { spawn as nodeSpawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { EventEmitter } from 'node:events';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import { GeneralImageDockerRunner, layerSourceCpuShare, MAX_LAYER_SOURCE_CPUS, type GeneralImageSpawn } from './dockerRunner';

const input = (taskId: string, program: string) => ({ version: GENERAL_IMAGE_PROTOCOL, taskId, intentEpoch: 0, program,
  assets: [{ id: 'source', role: 'source' as const, name: 'Photo', width: 1, height: 1, rgbaBase64: 'AAAAAA==' }] });

describe('layer-source CPU share', () => {
  it('splits the daemon CPUs across the warm pool between 1 and 4', () => {
    expect(layerSourceCpuShare(4, 3)).toBe(1);
    expect(layerSourceCpuShare(8, 2)).toBe(4);
    expect(layerSourceCpuShare(18, 1)).toBe(MAX_LAYER_SOURCE_CPUS);
    expect(layerSourceCpuShare(6, 3)).toBe(2);
    expect(layerSourceCpuShare(undefined, 3)).toBe(1);
    expect(layerSourceCpuShare(0, 3)).toBe(1);
    expect(() => new GeneralImageDockerRunner({ layerSourceCpus: 5 })).toThrow('CPU');
    expect(() => new GeneralImageDockerRunner({ layerSourceCpus: 0 })).toThrow('CPU');
  });

  it('gives trusted framed containers the CPU share and keeps one-shot program containers at one CPU', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'warm-cpu-'));
    const fakeSocket = join(directory, 'docker.sock');
    const server = createServer();
    await new Promise<void>(resolve => server.listen(fakeSocket, resolve));
    const creates: string[][] = [];
    const spawn: GeneralImageSpawn = (_command, args) => {
      const child = new EventEmitter() as ReturnType<GeneralImageSpawn>;
      child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.stderr = new PassThrough();
      child.kill = () => true;
      const command = args.slice(2).join(' ');
      queueMicrotask(() => {
        const reply = command.startsWith('info ') ? JSON.stringify({ OSType: 'linux', MemoryLimit: true, PidsLimit: true, CpuCfsQuota: true, NCPU: 8 })
          : command.startsWith('image inspect ') ? 'sha256:' + 'a'.repeat(64) : '';
        if (command.startsWith('create ')) creates.push([...args]);
        child.stdout.emit('data', Buffer.from(reply));
        // Creation fails with an explicit CLI error, so the arguments are recorded and nothing runs.
        child.emit('close', command.startsWith('create ') ? 1 : 0);
      });
      return child;
    };
    const runner = new GeneralImageDockerRunner({ spawn, dockerSocket: fakeSocket, maxConcurrentJobs: 2 });
    const { signal } = new AbortController();
    await expect(runner.withLayerSourceSession('task', signal, run => run(input('task', 'def edit(images, context): pass'), signal))).rejects.toThrow();
    await runner.experiment(input('task', 'def edit(images, context): pass'), signal);
    const value = (args: string[], flag: string) => args[args.indexOf(flag) + 1];
    const envs = (args: string[]) => args.filter((arg, at) => args[at - 1] === '--env' && arg.includes('_THREADS='));
    expect(creates).toHaveLength(2);
    expect(value(creates[0]!, '--cpus')).toBe('4');
    expect(envs(creates[0]!)).toEqual(['OPENBLAS_NUM_THREADS=4', 'OMP_NUM_THREADS=4', 'MKL_NUM_THREADS=4', 'NUMEXPR_NUM_THREADS=4']);
    expect(value(creates[1]!, '--cpus')).toBe('1');
    expect(envs(creates[1]!)).toEqual(['OPENBLAS_NUM_THREADS=1', 'OMP_NUM_THREADS=1', 'MKL_NUM_THREADS=1', 'NUMEXPR_NUM_THREADS=1']);
    expect(runner.layerSourceStats().cpus).toBe(4);
    await new Promise(resolve => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
});

// Real Docker: the warm pool's isolation claims only mean something against the real bootstrap.
const socket = process.env.GIMPSHOP_DOCKER_SOCKET ?? join(homedir(), '.colima/gimpshop-image-agent/docker.sock');
const image = process.env.GIMPSHOP_WARM_TEST_IMAGE ?? 'gimpshop/general-image-worker:experimental-toolkit-v4-lama';
const docker = (args: readonly string[]) => new Promise<string>((resolve, reject) => {
  const child = nodeSpawn('docker', ['--host', `unix://${socket}`, ...args], { stdio: ['ignore', 'pipe', 'ignore'] });
  let out = '';
  child.stdout.on('data', chunk => { out += String(chunk); });
  child.once('close', code => code === 0 ? resolve(out) : reject(new Error(`docker ${args[0]} ${code}`)));
});

describe.skipIf(!existsSync(socket))('warm layer-source containers on real Docker', () => {
  const namespace = 'warm-test';
  const counting = () => {
    const counts = { create: 0 };
    const spawn: GeneralImageSpawn = (command, args) => {
      if (args[2] === 'create') counts.create++;
      return nodeSpawn(command, [...args], { stdio: 'pipe', env: { PATH: process.env.PATH, HOME: process.env.HOME, DOCKER_CONFIG: '/dev/null', LANG: 'C' } });
    };
    return { counts, runner: new GeneralImageDockerRunner({ dockerSocket: socket, image, namespace, spawn, layerSourceCpus: 2 }) };
  };
  const observe = (runner: GeneralImageDockerRunner, taskId: string, program: string) => {
    const { signal } = new AbortController();
    return runner.withLayerSourceSession(taskId, signal, run => run(input(taskId, program), signal));
  };
  const leaky = [
    'import os',
    'SEEN_BEFORE = 1 if "LEAKED_GLOBAL" in globals() else 0',
    'LEAKED_GLOBAL = 1',
    'def edit(images, context):',
    '    seen = 1 if os.path.exists("/tmp/leak.txt") else 0',
    '    with open("/tmp/leak.txt", "w") as handle: handle.write("x")',
    '    return {"kind": "observation", "summary": "probe", "measurements": {"tmpSeen": seen, "globalSeen": SEEN_BEFORE, "cpus": len(os.sched_getaffinity(0)), "threads": int(os.environ.get("OPENBLAS_NUM_THREADS", "0"))}}',
  ].join('\n');

  it('reuses one verified container across frames without leaking /tmp files or Python globals', async () => {
    const { counts, runner } = counting();
    if (!await runner.available()) return;
    const first = await observe(runner, 'warm-a', leaky);
    const second = await observe(runner, 'warm-a', leaky);
    expect(counts.create).toBe(1);
    expect(first).toMatchObject({ kind: 'observation', report: { measurements: { tmpSeen: 0, globalSeen: 0, threads: 2 } } });
    expect(second).toMatchObject({ kind: 'observation', report: { measurements: { tmpSeen: 0, globalSeen: 0 } } });
    const inspected = JSON.parse(await docker(['ps', '--all', '--no-trunc', '--format', '{{json .ID}}', '--filter', `label=gimpshop.general-image-worker=${namespace}`]).then(out => `[${out.trim().split('\n').join(',')}]`)) as string[];
    expect(inspected).toHaveLength(1);
    expect(await docker(['container', 'inspect', '--format', '{{.HostConfig.NanoCpus}} {{.HostConfig.Memory}} {{.HostConfig.NetworkMode}} {{.HostConfig.ReadonlyRootfs}}', inspected[0]!])).toBe('2000000000 536870912 none true\n');
    await runner.drain();
    expect((await docker(['ps', '--all', '--quiet', '--filter', `label=gimpshop.general-image-worker=${namespace}`])).trim()).toBe('');
  }, 120_000);

  it('cancelling one task removes only that task\'s warm container', async () => {
    const { counts, runner } = counting();
    if (!await runner.available()) return;
    await observe(runner, 'warm-b', leaky);
    await observe(runner, 'warm-c', leaky);
    expect(counts.create).toBe(2);
    await runner.cancel('warm-b');
    const left = (await docker(['ps', '--all', '--quiet', '--filter', `label=gimpshop.general-image-worker=${namespace}`])).trim().split('\n').filter(Boolean);
    expect(left).toHaveLength(1);
    await expect(observe(runner, 'warm-c', leaky)).resolves.toMatchObject({ kind: 'observation' });
    expect(counts.create).toBe(2);
    await runner.drain();
  }, 120_000);

  it('recycles a container whose memory peak passed three quarters of its limit', async () => {
    const { counts, runner } = counting();
    if (!await runner.available()) return;
    const heavy = [
      'import numpy as np',
      'def edit(images, context):',
      '    block = np.ones(420 * 1024 * 1024, dtype=np.uint8)',
      '    return {"kind": "observation", "summary": "heavy", "measurements": {"sum": float(block[::4096].sum())}}',
    ].join('\n');
    await expect(observe(runner, 'warm-d', heavy)).resolves.toMatchObject({ kind: 'observation' });
    await observe(runner, 'warm-d', leaky);
    expect(runner.layerSourceStats().memoryRecycles).toBe(1);
    expect(counts.create).toBe(2);
    await runner.drain();
  }, 120_000);
});
