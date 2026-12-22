import { fork } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { forkReleasePersonReader, RELEASE_PERSON_WORKER_EXITS, runReleasePersonPool,
  type ReleasePersonReader, type ReleasePersonReading } from './releasePersonCheck';

const reading = (source: string): ReleasePersonReading =>
  source.startsWith('p') ? { verdict: 'person', personShare: source.length / 100 } : { verdict: 'clear' };

function fakeReaders(fail?: string) {
  const state = { opened: 0, closed: 0, inFlight: 0, maxInFlight: 0, reads: 0 };
  const open = (): ReleasePersonReader => {
    state.opened++;
    return {
      async read(source) {
        state.reads++; state.inFlight++; state.maxInFlight = Math.max(state.maxInFlight, state.inFlight);
        // Later photos finish first, so the map order cannot come from completion order.
        await new Promise(resolve => setTimeout(resolve, 20 - source.length));
        state.inFlight--;
        if (source === fail) throw new Error('reader crashed\n at stack');
        return reading(source);
      },
      async close() { state.closed++; },
    };
  };
  return { state, open };
}

describe('release person check pool', () => {
  const sources = ['a.jpg', 'pb.jpg', 'c.jpeg', 'pdd.png', 'e.jpg', 'fffff.jpg', 'pg.webp'];

  it('reads every photo on up to the given workers and returns the serial result in source order', async () => {
    const serial = fakeReaders();
    const one = await runReleasePersonPool(sources, 1, serial.open);
    expect(serial.state).toMatchObject({ opened: 1, closed: 1, maxInFlight: 1, reads: sources.length });
    const parallel = fakeReaders();
    const many = await runReleasePersonPool(sources, 3, parallel.open);
    expect(parallel.state).toMatchObject({ opened: 3, closed: 3, maxInFlight: 3, reads: sources.length });
    expect([...many.keys()]).toEqual(sources);
    expect([...many.entries()]).toEqual([...one.entries()]);
    // Each photo carries its own reading, not a neighbour's.
    expect([...many.entries()]).toEqual(sources.map(source => [source, reading(source)]));
  });

  it('holds a photo whose reader failed as unavailable and keeps reading the rest', async () => {
    const failing = fakeReaders('pdd.png');
    const readings = await runReleasePersonPool(sources, 3, failing.open);
    expect(readings.get('pdd.png')).toEqual({ verdict: 'unavailable', error: 'reader crashed' });
    expect(readings.get('pg.webp')).toEqual(reading('pg.webp'));
    expect(failing.state).toMatchObject({ reads: sources.length, closed: 3 });
  });

  it('stops starting a worker that keeps exiting without an answer', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'release-person-crash-'));
    const crash = join(dir, 'crash.mjs');
    await writeFile(crash, "process.on('message', () => process.exit(1));\n");
    let starts = 0;
    const reader = forkReleasePersonReader(dir, null, () => { starts++; return fork(crash, [], { serialization: 'advanced' }); });
    try {
      for (let photo = 0; photo < 5; photo++) {
        expect(await reader.read(photo + '.jpg')).toEqual({ verdict: 'unavailable', error: 'person-check-worker-exited' });
      }
      expect(starts).toBe(RELEASE_PERSON_WORKER_EXITS);
    } finally {
      await reader.close();
      await rm(dir, { recursive: true, force: true });
    }
  }, 30_000);
});
