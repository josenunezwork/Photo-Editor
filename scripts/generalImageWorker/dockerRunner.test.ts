import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';

import { describe, expect, it, vi } from 'vitest';

import { GeneralImageDockerRunner, GENERAL_IMAGE_DOCKER_LIMITS, type GeneralImageSpawn } from './dockerRunner';

function child(): ReturnType<GeneralImageSpawn> {
  const process = new EventEmitter() as ReturnType<GeneralImageSpawn>;
  process.stdin = new PassThrough(); process.stdout = new PassThrough(); process.stderr = new PassThrough(); process.kill = () => true;
  return process;
}

describe('GeneralImageDockerRunner', () => {
  it('uses a fixed no-network, non-root, resource-bounded Docker invocation', async () => {
    const calls: Array<readonly string[]> = []; const image = 'sha256:' + 'a'.repeat(64); const container = 'b'.repeat(64);
    const runner = new GeneralImageDockerRunner({ dockerSocket: '/tmp/docker.sock', spawn: (_command, arguments_) => {
      calls.push(arguments_); const process = child(); const command = arguments_.join(' ');
      queueMicrotask(() => {
        if (command.includes('image inspect')) (process.stdout as PassThrough).end(image + '\n');
        else if (command.includes(' create ')) (process.stdout as PassThrough).end(container + '\n');
        else if (command.includes('container inspect') && !command.includes('rm')) (process.stdout as PassThrough).end(JSON.stringify([{ Image: image, Config: { User: '65534:65534' }, HostConfig: { NetworkMode: 'none', ReadonlyRootfs: true, PidsLimit: 32, Memory: 536870912, MemorySwap: 536870912, NanoCpus: 1000000000, Privileged: false, CapDrop: ['ALL'], CapAdd: [], Binds: [], Devices: [], SecurityOpt: ['no-new-privileges', 'seccomp=builtin'] } }]));
        else if (command.includes(' start ')) (process.stdout as PassThrough).end(JSON.stringify({ pixels: { width: 1, height: 1, rgbaBase64: 'AAAAAA==' }, summary: 'ok', measurements: {} }));
        else (process.stdout as PassThrough).end(); process.emit('close', command.includes('container inspect') && command.endsWith(container) && calls.filter(call => call.join(' ').includes('container inspect')).length > 1 ? 1 : 0);
      }); return process;
    } });
    (runner as unknown as { resolvedImage: string }).resolvedImage = image;
    vi.spyOn(runner, 'available').mockResolvedValue(true);
    const task = runner.experiment({ version: 'general-image-v1', taskId: 'task', program: 'def edit(images, context): pass', assets: [] }, new AbortController().signal);
    await expect(task).resolves.toMatchObject({ summary: 'ok' });
    expect(calls.find(call => call.includes('create'))).toEqual(expect.arrayContaining(['--host', 'unix:///tmp/docker.sock', 'create', '--pull', 'never', '--network', 'none', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--pids-limit', String(GENERAL_IMAGE_DOCKER_LIMITS.pids), '--user', '65534:65534', image]));
  });
});
