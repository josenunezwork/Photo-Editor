import { expect, it, vi } from 'vitest';
import { Compositor } from './Compositor';

function harness() {
  let done = false;
  const gl = {
    SYNC_GPU_COMMANDS_COMPLETE: 1, ALREADY_SIGNALED: 2, CONDITION_SATISFIED: 3, WAIT_FAILED: 4, TIMEOUT_EXPIRED: 5,
    fenceSync: vi.fn(() => ({})), flush: vi.fn(), deleteSync: vi.fn(), readPixels: vi.fn(), isContextLost: () => false,
    clientWaitSync: vi.fn(() => (done ? 3 : 5)),
  };
  const compositor = Object.assign(Object.create(Compositor.prototype), { gl, disposed: false }) as Compositor;
  return { compositor, gl, finish: () => { done = true; } };
}

it('waits for the drawn frame without a blocking wait or a readback, then frees its fence', async () => {
  const { compositor, gl, finish } = harness();
  const settled = vi.fn();
  const waiting = compositor.whenGpuIdle().then(settled);
  await new Promise(resolve => setTimeout(resolve, 10));
  expect(settled).not.toHaveBeenCalled();
  finish();
  await waiting;
  expect(gl.clientWaitSync.mock.calls.every(call => (call as unknown[])[2] === 0)).toBe(true);
  expect(gl.readPixels).not.toHaveBeenCalled();
  expect(gl.deleteSync).toHaveBeenCalledOnce();
});

it('resolves and frees its fence when the caller gives up, and sets none once cancelled', async () => {
  const { compositor, gl } = harness();
  const controller = new AbortController();
  const waiting = compositor.whenGpuIdle(controller.signal);
  controller.abort();
  await waiting;
  expect(gl.deleteSync).toHaveBeenCalledOnce();
  await compositor.whenGpuIdle(controller.signal);
  expect(gl.fenceSync).toHaveBeenCalledOnce();
});
