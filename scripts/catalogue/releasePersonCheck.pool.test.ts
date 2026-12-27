import { fork } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { MethodSamPort } from '@/lib/automation/generalImage/methodLocalSam';
import { bytesToBase64 } from '@/lib/automation/generalImage/pixels';
import { forkReleasePersonReader, readReleasePerson, RELEASE_PERSON_WORKER_EXITS, runReleasePersonPool, samSeesPersonOrAnimal,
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

describe('an animal in the photo', () => {
  const SIZE = 64;
  const source = { width: SIZE, height: SIZE, rgba: new Uint8Array(SIZE * SIZE * 4).fill(255) };
  /** One detection over columns `x0` to `x1` of the top half. */
  const seen = (x0: number, x1: number, score = 0.9) => ({ score, alpha8Base64: bytesToBase64(Uint8Array.from({ length: SIZE * SIZE },
    (_, i) => i < SIZE * SIZE / 2 && i % SIZE >= x0 && i % SIZE < x1 ? 255 : 0)) });
  const sees = (byNoun: Record<string, ReturnType<typeof seen>[]>) =>
    samSeesPersonOrAnimal({ segment: async (request: { text?: string }) => ({ masks: byNoun[request.text ?? ''] ?? [] }) } as unknown as MethodSamPort, source);

  it.each(['toy', 'sculpture'])('is the product when it is wholly a %s', async noun => {
    expect(await sees({ animal: [seen(0, 32)], [noun]: [seen(0, 31)] })).toBe(false);
  });

  it.each([
    ['nothing else is seen', {}],
    ['the toy is unsure', { toy: [seen(0, 32, 0.4)] }],
    ['the toy covers part of it', { toy: [seen(0, 16)] }],
    ['a live pet is beside its toy', { animal: [seen(0, 32), seen(40, 60)], toy: [seen(0, 32)] }],
    ['there is a person too', { person: [seen(0, 32)], toy: [seen(0, 32)] }],
  ])('still holds the photo when %s', async (_, others) => {
    expect(await sees({ animal: [seen(0, 32)], ...others })).toBe(true);
  });
});

describe('something taken for a person, with no second model', () => {
  const SIZE = 100, thing = (x0: number) => Uint8Array.from({ length: SIZE * SIZE }, (_, i) => (i % SIZE >= x0 && i % SIZE < 60 && i > 20 * SIZE && i < 80 * SIZE ? 255 : 0));
  const source = { width: SIZE, height: SIZE, rgba: new Uint8Array(SIZE * SIZE * 4).fill(255) };
  /** `bodies`: hair and skin in the photo, then in the cut-out alone. */
  const verdict = async (x0: number, ...bodies: number[]) => (await readReleasePerson(source, {
    segmentPeople: async () => thing(x0), segmentObject: async () => ({ width: SIZE, height: SIZE, alpha: thing(x0) }), readBodyShare: async () => bodies.shift()! })).verdict;

  it('is a thing when it stands free and shows no hair and no skin', async () => {
    expect(await verdict(30, 0.02, 0.01)).toBe('set-aside');
  });

  it.each([['shows skin', 30, [0.4]], ['shows a face when it is read alone', 30, [0, 0.3]], ['runs out of the photo', 0, [0, 0]]] as const)('stays a person when it %s', async (_, x0, bodies) => {
    expect(await verdict(x0, ...bodies)).toBe('person');
  });
});
