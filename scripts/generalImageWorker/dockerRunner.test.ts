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
    const calls: Array<readonly string[]> = []; const process = child();
    const runner = new GeneralImageDockerRunner({ dockerSocket: '/tmp/docker.sock', spawn: (_command, arguments_) => { calls.push(arguments_); return process; } });
    vi.spyOn(runner, 'available').mockResolvedValue(true);
    const task = runner.experiment({ version: 'general-image-v1', taskId: 'task', program: 'def edit(images, context): pass', assets: [] }, new AbortController().signal);
    await new Promise(resolve => setTimeout(resolve, 0));
    (process.stdout as PassThrough).end(JSON.stringify({ pixels: { width: 1, height: 1, rgbaBase64: 'AAAAAA==' }, summary: 'ok', measurements: {} })); process.emit('close', 0);
    await expect(task).resolves.toMatchObject({ summary: 'ok' });
    expect(calls[0]).toEqual(expect.arrayContaining(['--host', 'unix:///tmp/docker.sock', 'run', '--pull', 'never', '--network', 'none', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--pids-limit', String(GENERAL_IMAGE_DOCKER_LIMITS.pids), '--user', '65534:65534']));
  });
});
