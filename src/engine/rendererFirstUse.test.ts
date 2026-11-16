import { expect, it, vi } from 'vitest';
import { rendererFirstUse } from './rendererFirstUse';

it('does no work before first use, shares concurrent loads and initializes before resolving', async () => {
  let ready = false;
  let release!: (value: object) => void;
  const module = {};
  const load = vi.fn(() => new Promise<object>(resolve => { release = resolve; }));
  const initialize = vi.fn(value => { expect(value).toBe(module); ready = true; });
  const renderer = rendererFirstUse(load, initialize, () => ready);
  expect(load).not.toHaveBeenCalled();
  const first = renderer.ensure(), second = renderer.ensure();
  expect(first).toBe(second);
  expect(initialize).not.toHaveBeenCalled();
  release(module);
  await first;
  expect(ready).toBe(true);
  await renderer.ensure();
  expect(load).toHaveBeenCalledOnce();
  expect(initialize).toHaveBeenCalledOnce();
  expect(renderer.peek()).toBe(module);
});

it('retries a failed fetch and retains loaded code when construction must retry', async () => {
  let ready = false;
  const module = {};
  const load = vi.fn().mockRejectedValueOnce(new Error('fetch')).mockResolvedValue(module);
  const initialize = vi.fn().mockImplementationOnce(() => { throw new Error('context'); }).mockImplementation(() => { ready = true; });
  const renderer = rendererFirstUse(load, initialize, () => ready);
  await expect(renderer.ensure()).rejects.toThrow('fetch');
  expect(renderer.peek()).toBeUndefined();
  await expect(renderer.ensure()).rejects.toThrow('context');
  await renderer.ensure();
  expect(ready).toBe(true);
  expect(load).toHaveBeenCalledTimes(2);
  expect(initialize).toHaveBeenCalledTimes(2);
});
