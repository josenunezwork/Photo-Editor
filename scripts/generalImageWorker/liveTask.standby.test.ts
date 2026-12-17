import { describe, expect, it, vi } from 'vitest';
import { GeneralImageDockerRunner, type GeneralImageSpawn } from './dockerRunner';
import { GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION } from './pythonToolContext';
import { closeLiveTask, LIVE_TASK_LAYER_SOURCE_IDLE_MS, liveTaskOptions, liveTaskRunnerOptions } from './liveTask';

const base = ['--allow-live', '--image', '/tmp/photo.png', '--goal', 'Ground the product.', '--out', '/tmp/run'];
const spawn: GeneralImageSpawn = () => { throw new Error('no Docker in this test'); };

describe('live task warm standby sandbox', () => {
  it('runs with the engine server standby values by default', () => {
    const options = liveTaskOptions(base);
    expect(options.layerSourceStandby).toBe(true);
    const runner = liveTaskRunnerOptions(options, {}, spawn);
    expect(runner).toMatchObject({ layerSourceStandby: true, layerSourceIdleMs: 120_000, dockerSocket: options.dockerSocket, spawn });
    expect(LIVE_TASK_LAYER_SOURCE_IDLE_MS).toBe(120_000);
    expect(runner).not.toHaveProperty('namespace');
    // The runner accepts what live-task passes (its constructor validates the idle window).
    expect(new GeneralImageDockerRunner(runner).standbyStats()).toEqual({ ready: false, started: 0, leased: 0, expired: 0, mismatched: 0, heavySkipped: 0 });
  });

  it('turns the standby off with --no-layer-source-standby, for the off arm of an A/B', () => {
    const options = liveTaskOptions([...base, '--no-layer-source-standby']);
    expect(options.layerSourceStandby).toBe(false);
    const runner = liveTaskRunnerOptions(options, {}, spawn);
    expect(runner).not.toHaveProperty('layerSourceStandby');
    expect(runner).not.toHaveProperty('layerSourceIdleMs');
  });

  it('keeps the toolkit image and the private-port namespace beside the standby', () => {
    const qualification = { imageId: 'sha256:' + 'a'.repeat(64), revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION };
    const runner = liveTaskRunnerOptions(liveTaskOptions([...base, '--port', '48800']), { image: 'worker:toolkit', pythonToolQualification: qualification }, spawn);
    expect(runner).toMatchObject({ image: 'worker:toolkit', pythonToolQualification: qualification, namespace: 'live-task-48800', layerSourceStandby: true });
  });

  it('drains the runner on teardown, so the standby is removed, even when closing the service fails', async () => {
    const order: string[] = [];
    const parts = () => ({
      service: { close: vi.fn(async () => { order.push('service'); }) },
      runner: { drain: vi.fn(async () => { order.push('drain'); }) },
      sam31: { close: vi.fn(async () => { order.push('sam'); throw new Error('sam'); }) },
      lamaNative: { close: vi.fn(async () => { order.push('lama'); }) },
    });
    const ok = parts();
    await closeLiveTask(ok);
    expect(ok.runner.drain).toHaveBeenCalledTimes(1);
    expect(order).toEqual(['service', 'drain', 'sam', 'lama']);

    const failing = parts();
    failing.service.close.mockRejectedValueOnce(new Error('listen socket'));
    await expect(closeLiveTask(failing)).rejects.toThrow('listen socket');
    expect(failing.runner.drain).toHaveBeenCalledTimes(1);

    const noOptional = { service: { close: vi.fn(async () => undefined) }, runner: { drain: vi.fn(async () => { throw new Error('reconcile'); }) } };
    await expect(closeLiveTask(noOptional)).rejects.toThrow('reconcile');
  });
});
