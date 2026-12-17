import { describe, expect, it } from 'vitest';
import { samWorkerPlan } from './samWorkerPlan';
import { medianSpread, parseArm, parseBenchArgs, parsePsTable, parseTopBytes, parseTopTable, refuseHeldOut, treePeaks } from '../bench/samScale/measure';

const GIB = 1024 ** 3;
// A 1 MP Method worker (the release's 2 GiB floor) beside a 6.75 GiB shared child, four workers per child, ceiling 8.
const method = { perWorkerBytes: 2 * GIB, childBytes: 6.75 * GIB, ratio: 4, maxWorkers: 8 };

describe('samWorkerPlan', () => {
  it('fits as many children as memory allows, ratio workers each, up to the ceiling', () => {
    // (64 - 1) / (6.75 + 4 x 2) = 4 children would fit; the ceiling of 8 workers needs 2.
    expect(samWorkerPlan({ ...method, available: 64 * GIB, cores: 18 })).toEqual({ children: 2, workers: 8, perChild: 4 });
    expect(samWorkerPlan({ ...method, available: 64 * GIB, cores: 18, maxWorkers: 32 })).toEqual({ children: 4, workers: 16, perChild: 4 });
  });

  it('keeps one child and four workers at 16 GiB', () => {
    expect(samWorkerPlan({ ...method, available: 16 * GIB, cores: 18 })).toEqual({ children: 1, workers: 4, perChild: 4 });
  });

  it('gives one child and one worker at 9 GiB', () => {
    expect(samWorkerPlan({ ...method, available: 9 * GIB, cores: 18 })).toEqual({ children: 1, workers: 1, perChild: 4 });
    expect(samWorkerPlan({ ...method, available: 2 * GIB, cores: 18 })).toEqual({ children: 1, workers: 1, perChild: 4 });
  });

  it('lets cores bind', () => {
    expect(samWorkerPlan({ ...method, available: 64 * GIB, cores: 2 })).toEqual({ children: 1, workers: 2, perChild: 4 });
    expect(samWorkerPlan({ ...method, available: 64 * GIB, cores: 6 })).toEqual({ children: 2, workers: 6, perChild: 4 });
  });

  it('returns an explicit count as given', () => {
    expect(samWorkerPlan({ ...method, available: 2 * GIB, cores: 1, explicit: 12 })).toEqual({ children: 3, workers: 12, perChild: 4 });
    expect(samWorkerPlan({ ...method, available: 64 * GIB, cores: 18, explicit: 3 })).toEqual({ children: 1, workers: 3, perChild: 4 });
  });

  it('starts a child per worker at ratio 1', () => {
    // (32 - 1) / (6.75 + 2) = 3 children, one worker each.
    expect(samWorkerPlan({ ...method, ratio: 1, available: 32 * GIB, cores: 18 })).toEqual({ children: 3, workers: 3, perChild: 1 });
  });

  it('plans the person check from its own bytes', () => {
    const person = { perWorkerBytes: 1.75 * GIB, childBytes: 5.25 * GIB, ratio: 4, maxWorkers: 8 };
    expect(samWorkerPlan({ ...person, available: 64 * GIB, cores: 18 })).toEqual({ children: 2, workers: 8, perChild: 4 });
    expect(samWorkerPlan({ ...person, available: 10 * GIB, cores: 18 })).toEqual({ children: 1, workers: 2, perChild: 4 });
  });
});

// The w-samscale bench (scripts/bench/samScale/measure.ts) that measured the constants above.
describe('samScale bench', () => {
  it('parses arms and arguments', () => {
    expect(parseArm('8/2')).toEqual({ workers: 8, children: 2 });
    expect(() => parseArm('6/4')).toThrow(/divide/);
    expect(() => parseArm('8')).toThrow(/workers\/children/);
    const args = parseBenchArgs(['--mode', 'method', '--look', '/x/look.json', '--in', '/x/in', '--work', '/x/w', '--arms', '4/1,8/8', '--rounds', '2', '--encoder', 'off']);
    expect(args).toMatchObject({ mode: 'method', rounds: 2, encoder: 'off', look: '/x/look.json', arms: [{ workers: 4, children: 1 }, { workers: 8, children: 8 }] });
    expect(args.childBytes).toBe(5.25 * GIB);
    expect(parseBenchArgs(['--mode', 'person', '--method', '/x/m.json', '--in', '/x/in', '--work', '/x/w']).perWorkerBytes).toBe(1.75 * GIB);
    expect(() => parseBenchArgs(['--mode', 'method', '--in', '/x/in', '--work', '/x/w'])).toThrow(/--look is required/);
    expect(() => parseBenchArgs(['--rounds'])).toThrow(/needs a value/);
  });

  it('refuses held-out paths', () => {
    expect(() => refuseHeldOut('/a/holdout-fixtures/b')).toThrow(/held-out/);
    expect(() => refuseHeldOut('/a/HeldOut/b')).toThrow(/held-out/);
    expect(() => parseBenchArgs(['--look', '/l', '--in', '/p/heldout/x', '--work', '/w'])).toThrow(/held-out/);
    expect(refuseHeldOut('/a/in')).toBe('/a/in');
  });

  it('takes the median and spread', () => {
    expect(medianSpread([100, 110, 90])).toEqual({ median: 100, spread: 0.2 });
    expect(medianSpread([4, 2, 3, 1])).toEqual({ median: 2.5, spread: 1.2 });
    expect(() => medianSpread([])).toThrow();
  });

  it('sums the process tree and finds child and worker peaks on a fixed top table', () => {
    expect(parseTopBytes('6.5G')).toBe(6.5 * GIB);
    expect(parseTopBytes('512M+')).toBe(512 * 1024 ** 2);
    expect(parseTopBytes('n/a')).toBeUndefined();
    // time(10) -> npm(11) -> main node(12) -> workers 13, 14 (+ esbuild 15 under 13) and SAM child 16; 99 is outside.
    const first = parseTopTable(`Processes: 600 total
PID    PPID  MEM    COMMAND
10     1     1M     time
11     10    100M   npm
12     11    1G     node
13     12    1500M  node
14     12    1G     node
15     13    20M    esbuild
16     12    6G     Python
99     1     30G    node`);
    const second = parseTopTable(`PID PPID MEM COMMAND
10 1 1M time
11 10 100M npm
12 11 1G node
13 12 1G node
14 12 2G node
16 12 7G Python`);
    const peaks = treePeaks([first, second], 10);
    const mib = 1024 ** 2;
    expect(peaks.tree).toBe(Math.max(1 * mib + 100 * mib + GIB + 1500 * mib + GIB + 20 * mib + 6 * GIB, 1 * mib + 100 * mib + GIB + GIB + 2 * GIB + 7 * GIB));
    expect(peaks.child).toBe(7 * GIB);
    expect(peaks.worker).toBe(2 * GIB);
    expect(peaks.pids.sort((a, b) => a - b)).toEqual([10, 11, 12, 13, 14, 15, 16]);
  });

  it('reads ps RSS in KiB', () => {
    expect(parsePsTable(' 12 11 2048 node\n13 12 1024 /usr/bin/python3\n')).toEqual([
      { pid: 12, ppid: 11, bytes: 2 * 1024 ** 2, command: 'node' },
      { pid: 13, ppid: 12, bytes: 1024 ** 2, command: '/usr/bin/python3' },
    ]);
  });
});

describe('methodRunSamWorkers', () => {
  it('plans with the measured 5.25 GiB child and the 2 GiB worker floor', async () => {
    const { methodRunSamWorkers, SAM_METHOD_CHILD_BYTES, SAM_METHOD_WORKER_MIN_BYTES } = await import('./samWorkerPlan');
    expect(SAM_METHOD_CHILD_BYTES).toBe(5.25 * GIB);
    expect(SAM_METHOD_WORKER_MIN_BYTES).toBe(2 * GIB);
    // (64 - 1) / (5.25 + 4 x 2) = 4 children fit; the ceiling of 8 needs 2. The old 6.75 GiB reserve gave 4 at most.
    expect(methodRunSamWorkers({ available: 64 * GIB, cores: 18, largestSourcePixels: 1_000_000 })).toEqual({ children: 2, workers: 8, perChild: 4 });
    // 22 GiB: (21 - 5.25) / 2 = 7 workers fit beside one 5.25 GiB child, so 4; the 6.75 GiB child would also give 4.
    expect(methodRunSamWorkers({ available: 22 * GIB, cores: 18, largestSourcePixels: 1_000_000 }).workers).toBe(4);
    // 27.5 GiB: 26.5 / 13.25 = 2 children only with the measured child; 26.5 / 14.75 = 1 with the old one.
    expect(methodRunSamWorkers({ available: 27.5 * GIB, cores: 18, largestSourcePixels: 1_000_000 }).workers).toBe(8);
  });
});

describe('workers per shared SAM 3.1 child', () => {
  it('plans Method and the person check at 4 workers a child, at every machine size', async () => {
    const { methodRunSamWorkers, SAM_METHOD_WORKERS_PER_CHILD, SAM_PERSON_WORKERS_PER_CHILD } = await import('./samWorkerPlan');
    expect(SAM_METHOD_WORKERS_PER_CHILD).toBe(4);
    expect(SAM_PERSON_WORKERS_PER_CHILD).toBe(4);
    const plan = (gib: number, cores = 18) => methodRunSamWorkers({ available: gib * GIB, cores, largestSourcePixels: 1_000_000 });
    // (64 - 1) / (5.25 + 4 x 2) = 4 children fit; the ceiling of 8 workers needs 2.
    expect(plan(64)).toEqual({ children: 2, workers: 8, perChild: 4 });
    // 24 GiB: one child of 4. A ratio of 1 would start 3 workers on 3 children here (23 / 7.25), fewer workers.
    expect(plan(24)).toEqual({ children: 1, workers: 4, perChild: 4 });
    expect(samWorkerPlan({ available: 24 * GIB, cores: 18, perWorkerBytes: 2 * GIB, childBytes: 5.25 * GIB, ratio: 1, maxWorkers: 8 })).toEqual({ children: 3, workers: 3, perChild: 1 });
    expect(plan(16)).toEqual({ children: 1, workers: 4, perChild: 4 });
    // 9 GiB: (8 - 5.25) / 2 = 1 worker beside the child.
    expect(plan(9)).toEqual({ children: 1, workers: 1, perChild: 4 });
    expect(plan(64, 2)).toEqual({ children: 1, workers: 2, perChild: 4 });
  });

  it('groups Method workers onto children by the same number, explicit --jobs included', async () => {
    const { readFile } = await import('node:fs/promises');
    const source = await readFile(new URL('./methodRun.ts', import.meta.url), 'utf8');
    expect(source).toContain('shareMethodSegmenters(port, () => openCatalogueSubjectSupport({ method: options.method }), SAM_METHOD_WORKERS_PER_CHILD)');
    const { RELEASE_PERSON_WORKERS_PER_CHILD } = await import('./releasePersonCheck');
    const { SAM_PERSON_WORKERS_PER_CHILD } = await import('./samWorkerPlan');
    expect(RELEASE_PERSON_WORKERS_PER_CHILD).toBe(SAM_PERSON_WORKERS_PER_CHILD);
  });
});
