import { expect, it, vi } from 'vitest';

import { withCullDecodeSlot } from './cullDecodeQueue';

function deferred() {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>(settle => { resolve = settle; });
  return { promise, resolve };
}

it('keeps two native decodes admitted and drops cancelled prefetches before they can decode', async () => {
  const first = deferred();
  const second = deferred();
  const firstStarted = vi.fn(() => first.promise);
  const secondStarted = vi.fn(() => second.promise);
  const cancelledDecode = vi.fn(async () => undefined);
  const nextDecode = vi.fn(async () => undefined);
  const pendingFirst = withCullDecodeSlot(undefined, firstStarted);
  const pendingSecond = withCullDecodeSlot(undefined, secondStarted);
  const controller = new AbortController();
  const cancelled = withCullDecodeSlot(controller.signal, cancelledDecode);
  const cancelledResult = expect(cancelled).rejects.toMatchObject({ name: 'AbortError' });
  const next = withCullDecodeSlot(undefined, nextDecode);
  await Promise.resolve();
  expect(firstStarted).toHaveBeenCalledTimes(1);
  expect(secondStarted).toHaveBeenCalledTimes(1);
  expect(cancelledDecode).not.toHaveBeenCalled();
  expect(nextDecode).not.toHaveBeenCalled();
  controller.abort();
  await cancelledResult;
  first.resolve();
  await pendingFirst;
  await next;
  expect(nextDecode).toHaveBeenCalledTimes(1);
  expect(cancelledDecode).not.toHaveBeenCalled();
  second.resolve();
  await pendingSecond;
});

it('releases a failed decoder slot and refuses an already-aborted read', async () => {
  await expect(withCullDecodeSlot(undefined, async () => { throw new Error('decode failed'); })).rejects.toThrow('decode failed');
  const decode = vi.fn(async () => 'pixels');
  const controller = new AbortController();
  controller.abort();
  await expect(withCullDecodeSlot(controller.signal, decode)).rejects.toMatchObject({ name: 'AbortError' });
  expect(decode).not.toHaveBeenCalled();
  await expect(withCullDecodeSlot(undefined, decode)).resolves.toBe('pixels');
});
