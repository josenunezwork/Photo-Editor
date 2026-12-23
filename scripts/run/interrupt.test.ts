import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
import { onInterrupt } from './interrupt';

it('stops on the first Ctrl+C, takes the copy npm sends for the same press, ends on the second, and lets go afterwards', () => {
  const exit = vi.fn(), stop = vi.fn();
  const host = Object.assign(new EventEmitter(), { exit });
  let time = 1000;
  const release = onInterrupt(stop, host as unknown as Parameters<typeof onInterrupt>[1], () => time);
  host.emit('SIGINT');
  time += 20;
  host.emit('SIGINT');
  expect(stop).toHaveBeenCalledTimes(1);
  expect(exit).not.toHaveBeenCalled();
  time += 1000;
  host.emit('SIGINT');
  expect(stop).toHaveBeenCalledTimes(1);
  expect(exit).toHaveBeenCalledExactlyOnceWith(130);
  release();
  expect(host.listenerCount('SIGINT')).toBe(0);
});
