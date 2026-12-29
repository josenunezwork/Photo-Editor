import { writeSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { sayWhenStopped } from './releaseStop';

vi.mock('node:fs', async original => ({ ...await original<typeof import('node:fs')>(), writeSync: vi.fn() }));

it('says once that finished photos are kept, and leaves the end of the process to the others that listen', () => {
  const kill = vi.spyOn(process, 'kill').mockReturnValue(true), other = vi.fn();
  process.on('SIGINT', other);
  const before = process.listenerCount('SIGINT');
  try {
    sayWhenStopped(() => ({ stage: 'Method', done: 220, count: 300 }));
    process.emit('SIGINT');
    process.emit('SIGINT');
    expect(vi.mocked(writeSync).mock.calls).toEqual([[2, expect.stringMatching(/Finished photos are saved[^]*Method had finished 220 of 300/u)]]);
    expect([kill.mock.calls.length, other.mock.calls.length, process.listenerCount('SIGINT')]).toEqual([0, 2, before]);
  } finally { process.off('SIGINT', other); kill.mockRestore(); }
});
