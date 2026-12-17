import { fork } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { forkReleasePersonReader, releasePersonWorkerCount, RELEASE_PERSON_MAX_WORKERS, RELEASE_PERSON_WORKER_EXITS, runReleasePersonPool,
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

  it('opens no more readers than photos, and at least one', async () => {
    const wide = fakeReaders();
    await runReleasePersonPool(sources.slice(0, 2), 8, wide.open);
    expect(wide.state).toMatchObject({ opened: 2, closed: 2, reads: 2 });
    const zero = fakeReaders();
    expect(await runReleasePersonPool([], 4, zero.open)).toEqual(new Map());
    expect(zero.state.opened).toBe(0);
  });

  it('holds a photo whose reader failed as unavailable and keeps reading the rest', async () => {
    const failing = fakeReaders('pdd.png');
    const readings = await runReleasePersonPool(sources, 3, failing.open);
    expect(readings.get('pdd.png')).toEqual({ verdict: 'unavailable', error: 'reader crashed' });
    expect(readings.get('pg.webp')).toEqual(reading('pg.webp'));
    expect(failing.state).toMatchObject({ reads: sources.length, closed: 3 });
  });

  it('reads in a worker process and answers unavailable for a photo it cannot read', async () => {
    const input = await mkdtemp(join(tmpdir(), 'release-person-fork-'));
    const reader = forkReleasePersonReader(input, null);
    try {
      const first = await reader.read('missing.jpg');
      expect(first.verdict).toBe('unavailable');
      // The message names the photo, so a missing model file cannot stand in for it.
      expect(first.error).toMatch(/ENOENT|no such file/i);
      expect(first.error).toContain('missing.jpg');
      expect((await reader.read('also-missing.jpg')).verdict).toBe('unavailable');
    } finally {
      await reader.close();
      await rm(input, { recursive: true, force: true });
    }
  }, 120_000);

  it('caps the workers at the ceiling, at the photos, and at what free memory holds', () => {
    const GIB = 1024 ** 3;
    expect(releasePersonWorkerCount(8, 165, 64 * GIB)).toBe(RELEASE_PERSON_MAX_WORKERS);
    expect(releasePersonWorkerCount(2, 165, 64 * GIB)).toBe(2);
    expect(releasePersonWorkerCount(8, 3, 64 * GIB)).toBe(3);
    // One 5.25 GiB shared child until a second one and its four 1.75 GiB workers fit: (25 - 1) / 12.25 = 1, (26 - 1) = 2.
    expect(releasePersonWorkerCount(8, 165, 25 * GIB)).toBe(4);
    expect(releasePersonWorkerCount(8, 165, 26 * GIB)).toBe(8);
    expect(releasePersonWorkerCount(8, 165, 16 * GIB)).toBe(4);
    expect(releasePersonWorkerCount(8, 165, 12 * GIB)).toBe(3);
    expect(releasePersonWorkerCount(8, 165, 8 * GIB)).toBe(1);
    expect(releasePersonWorkerCount(8, 165, 1 * GIB)).toBe(1);
    expect(releasePersonWorkerCount(8, 0, 64 * GIB)).toBe(1);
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
