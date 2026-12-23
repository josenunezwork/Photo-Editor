import { afterEach, expect, it, vi } from 'vitest';
import { LiveRun } from './live';

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

it('stops on the first Ctrl+C, takes the copy npm sends for the same press, ends the process on the second, and lets go afterwards', async () => {
  vi.useFakeTimers({ toFake: ['performance'] });
  const exit = vi.spyOn(process, 'exit').mockImplementation((() => {}) as never), before = process.listenerCount('SIGINT');
  const live = new LiveRun(() => {});
  process.emit('SIGINT', 'SIGINT');
  vi.advanceTimersByTime(20);
  process.emit('SIGINT', 'SIGINT');
  expect([live.signal.aborted, exit.mock.calls]).toEqual([true, []]);
  vi.advanceTimersByTime(1000);
  process.emit('SIGINT', 'SIGINT');
  expect(exit.mock.calls).toEqual([[130]]);
  await live.end();
  expect(process.listenerCount('SIGINT')).toBe(before);
});
