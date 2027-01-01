import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { balanceFiles, DEFAULT_PROCESS_SHARDS, durationLines, estimateSourceShard, loadAwareProcessShards, loadUnitDurations, planProcessShards, planUnitShards, retainUnitDurations, shardCapacity, shardStepAfter, validateUnitReport } from './gate-unit-shards.mjs';
import { readDurations, SLOW_UNIT_FILES, slowestTimes } from './gate/slowUnitFiles.mjs';
import { listFiles, runSteps } from './gate.mjs';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

it('sizes source pools and process controllers together, retaining the serial route on small hosts', () => {
  expect(shardCapacity(18, 64 * 1024 ** 3, 6)).toEqual({ source: 2, process: 8, parallel: true, sourceWorkers: 6 });
  expect(shardCapacity(8, 16 * 1024 ** 3, 6).parallel).toBe(false);
  expect(shardCapacity(12, 32 * 1024 ** 3, 6)).toEqual({ source: 1, process: 8, parallel: true, sourceWorkers: 6 });
  expect(shardCapacity(10, 32 * 1024 ** 3, 6)).toEqual({ source: 1, process: 8, parallel: true, sourceWorkers: 6 });
  expect(shardCapacity(30, 96 * 1024 ** 3, 6)).toEqual({ source: 2, process: 10, parallel: true, sourceWorkers: 6 });
  expect(shardCapacity(30, 48 * 1024 ** 3, 6).process).toBe(DEFAULT_PROCESS_SHARDS);
});

it('takes an explicit process controller count and refuses a malformed one', () => {
  expect(shardCapacity(18, 64 * 1024 ** 3, 6, '4')).toEqual({ source: 2, process: 4, parallel: true, sourceWorkers: 6 });
  expect(shardCapacity(18, 64 * 1024 ** 3, 6, ' ')).toEqual({ source: 2, process: DEFAULT_PROCESS_SHARDS, parallel: true, sourceWorkers: 6 });
  for (const value of ['0', '-1', '2.5', 'eight', '33']) expect(() => shardCapacity(18, 64 * 1024 ** 3, 6, value)).toThrow('GATE_PROCESS_SHARDS');
  expect(shardCapacity(8, 16 * 1024 ** 3, 6, '8')).toEqual({ source: 1, process: 1, parallel: false });
});

it('gives three cores of the remaining host to each process controller, between three and the configured count', () => {
  expect(loadAwareProcessShards(8, 18, 0)).toBe(6);
  expect(loadAwareProcessShards(8, 18, 6)).toBe(4);
  expect(loadAwareProcessShards(8, 18, 40)).toBe(3);
  expect(loadAwareProcessShards(2, 18, 40)).toBe(2);
});

it('packs process files longest recorded duration first across eight controllers', () => {
  const durations: Record<string, number> = { a: 333, b: 300, c: 200, d: 150, e: 120, f: 100, g: 90, h: 80, i: 70, j: 60, k: 30, l: 10 };
  const shards = balanceFiles(Object.keys(durations), 8, durations);
  expect(shards).toHaveLength(8);
  expect(shards.flat().sort()).toEqual(Object.keys(durations).sort());
  const loads = shards.map(files => files.reduce((sum, file) => sum + durations[file], 0));
  expect(Math.max(...loads)).toBe(333);
});

it('balances without omitting or duplicating a selected file', () => {
  expect(balanceFiles(['a', 'b', 'c', 'd'], 2, { a: 9, b: 7, c: 3, d: 1 })).toEqual([['a', 'd'], ['b', 'c']]);
  expect(balanceFiles([], 4)).toEqual([]);
  expect(() => balanceFiles(['a'], 0)).toThrow('shard count');
});

it('uses actual pool metadata, preserves the exact union and retains socket/browser tests together', () => {
  const inventory = [
    { file: 'src/a.test.ts', projectName: 'isolated-source' },
    { file: 'src/b.test.ts', projectName: 'isolated-source' },
    { file: 'src/a.browser.test.ts', projectName: 'independent-browsers' },
    { file: 'scripts/a.test.ts', projectName: 'process-boundaries:scripts/a.test.ts' },
    { file: 'scripts/b.test.ts', projectName: 'process-boundaries:scripts/b.test.ts' },
    { file: 'scripts/generalImageWorker/service.delivery.process.test.ts', projectName: 'process-boundaries:service' },
  ];
  const selected = inventory.map(row => row.file);
  const plan = planUnitShards(inventory, selected, { source: 2, process: 2, parallel: true }, file => file === 'scripts/b.test.ts' ? 'chromium.launch()' : '');
  expect(plan.flatMap(shard => shard.files).sort()).toEqual(selected.sort());
  expect(plan.find(shard => shard.id === 'browsers')?.files).toEqual(['scripts/b.test.ts', 'scripts/generalImageWorker/service.delivery.process.test.ts', 'src/a.browser.test.ts']);
  expect(plan.filter(shard => shard.id.startsWith('source')).every(shard => shard.files.every(file => file.startsWith('src/')))).toBe(true);
  expect(() => planUnitShards(inventory.slice(1), selected, { source: 2, process: 2, parallel: true }, () => '')).toThrow('exactly once');
  expect(() => planUnitShards([...inventory, inventory[0]], selected, { source: 2, process: 2, parallel: true }, () => '')).toThrow('exactly once');
});

it('retains one complete command for unknown pool metadata and small machines', () => {
  const selected = ['a', 'b'];
  expect(planUnitShards(selected.map(file => ({ file })), selected, { source: 2, process: 2, parallel: true }, () => '')).toEqual([{ id: 'all', files: selected, browser: true }]);
  expect(planUnitShards(selected.map(file => ({ file, projectName: 'isolated-source' })), selected, { source: 1, process: 1, parallel: false }, () => '')).toHaveLength(1);
});

it('refuses missing, failed, duplicate, unexpected and incomplete child reports', () => {
  const root = mkdtempSync(resolve(tmpdir(), 'gate-report-')); roots.push(root);
  const report = resolve(root, 'report.json');
  const write = (files: string[], success = true) => writeFileSync(report, JSON.stringify({ success, testResults: files.map(name => ({ name: resolve(root, name), status: 'passed', assertionResults: [] })) }));
  expect(() => validateUnitReport(report, ['a', 'b'], root)).toThrow();
  write(['a', 'b']); expect(() => validateUnitReport(report, ['b', 'a'], root)).not.toThrow();
  for (const files of [['a'], ['a', 'a'], ['a', 'b', 'c']]) {
    write(files); expect(() => validateUnitReport(report, ['a', 'b'], root)).toThrow('file union');
  }
  writeFileSync(report, JSON.stringify({ success: true, testResults: [{ name: resolve(root, 'a'), status: 'passed', assertionResults: [{ status: 'pending' }] }] }));
  expect(() => validateUnitReport(report, ['a'], root)).toThrow('successfully');
  write(['a', 'b'], false); expect(() => validateUnitReport(report, ['a', 'b'], root)).toThrow('successfully');
});

it('rejects an empty selected corpus', () => {
  expect(() => planUnitShards([], [], { source: 1, process: 1, parallel: false }, () => '')).toThrow('Empty');
});

const landing = () => {
  const durations: Record<string, number> = {};
  const processes: string[] = [];
  for (let index = 0; index < 60; index++) {
    const file = `scripts/p${String(index).padStart(2, '0')}.test.ts`;
    processes.push(file);
    durations[file] = 1000 * (10 + ((index * 37) % 101));
  }
  const sources = [
    { id: 'source-1', files: Array.from({ length: 24 }, (_, index) => `src/s1-${index}.test.ts`) },
    { id: 'source-2', files: Array.from({ length: 24 }, (_, index) => `src/s2-${index}.test.ts`) },
  ];
  for (const file of sources[0].files) durations[file] = 95_000;
  for (const file of sources[1].files) durations[file] = 105_000;
  return { durations, processes, sources };
};
const load = (files: string[], durations: Record<string, number>) => files.reduce((sum, file) => sum + durations[file], 0);

it('estimates a source shard as its pool-parallel sum, never shorter than its longest file', () => {
  expect(estimateSourceShard(['a', 'b', 'c'], { a: 600, b: 600, c: 600 }, 6)).toBe(600);
  expect(estimateSourceShard(['a', 'b', 'c', 'd'], { a: 300, b: 300, c: 300, d: 300 }, 2)).toBe(600);
  expect(estimateSourceShard(['a', 'b'], {}, 1)).toBe(2);
});

it('starts the controllers beyond the load-aware count only after a source shard, and ends them together', () => {
  const { durations, processes, sources } = landing();
  const today = planProcessShards(processes, { process: 3 }, sources, durations);
  expect(today.map(shard => shard.id)).toEqual(['process-1', 'process-2', 'process-3']);
  expect(today.every(shard => shard.after === undefined)).toBe(true);
  const plan = planProcessShards(processes, { process: 3, configuredProcess: 8, sourceWorkers: 6 }, sources, durations);
  expect(plan.map(shard => shard.id)).toEqual(['process-1', 'process-2', 'process-3', 'process-4', 'process-5', 'process-6', 'process-7', 'process-8']);
  expect(plan.slice(0, 3).every(shard => shard.after === undefined)).toBe(true);
  expect(plan.slice(3).map(shard => shard.after)).toEqual([['source-1'], ['source-2'], ['source-1'], ['source-2'], ['source-1']]);
  expect(plan.flatMap(shard => shard.files).sort()).toEqual([...processes].sort());
  const starts: Record<string, number> = { 'source-1': 380_000, 'source-2': 420_000 };
  const ends = plan.map(shard => (shard.after ? starts[shard.after[0]] : 0) + load(shard.files, durations));
  const todayEnd = Math.max(...today.map(shard => load(shard.files, durations)));
  console.log(`PLAN_PROCESS_SHARDS today=${(todayEnd / 1000).toFixed(0)}s two-phase=${(Math.max(...ends) / 1000).toFixed(0)}s spread=${((Math.max(...ends) - Math.min(...ends)) / 1000).toFixed(0)}s`);
  expect(Math.max(...ends)).toBeLessThan(todayEnd * 0.75);
  expect(Math.max(...ends) - Math.min(...ends)).toBeLessThanOrEqual(Math.max(...processes.map(file => durations[file])));
});

it('keeps the single-phase plan without a load-aware reduction or a source shard to wait for', () => {
  const { durations, processes, sources } = landing();
  const single = balanceFiles(processes, 8, durations);
  expect(planProcessShards(processes, { process: 8, configuredProcess: 8, sourceWorkers: 6 }, sources, durations).map(shard => shard.files)).toEqual(single);
  expect(planProcessShards(processes, { process: 3, configuredProcess: 8, sourceWorkers: 6 }, [], durations).map(shard => shard.files)).toEqual(balanceFiles(processes, 3, durations));
  expect(planProcessShards(processes, { process: 3, configuredProcess: 8 }, [], durations).every(shard => !shard.after)).toBe(true);
});

it('splits process files evenly by count, and says so, when no durations file exists', () => {
  const root = mkdtempSync(resolve(tmpdir(), 'gate-durations-')); roots.push(root);
  const cache = resolve(root, 'node_modules/.vite/vitest/da39a3ee5e6b4b0d3255bfef95601890afd80709');
  mkdirSync(cache, { recursive: true });
  writeFileSync(resolve(cache, 'results.json'), JSON.stringify({ results: [[':scripts/p000.test.ts', { duration: 90_000 }]] }));
  const durations = loadUnitDurations(root);
  expect(durations).toEqual({});
  expect(durationLines(durations)).toEqual([expect.stringContaining('evenly by count')]);
  const inventory = [
    ...Array.from({ length: 1200 }, (_, index) => ({ file: `src/s${index}.test.ts`, projectName: 'isolated-source' })),
    ...Array.from({ length: 805 }, (_, index) => `scripts/p${String(index).padStart(3, '0')}.test.ts`).map(file => ({ file, projectName: `process-boundaries:${file}` })),
  ];
  const selected = inventory.map(row => row.file);
  for (const capacity of [{ source: 2, process: 8, parallel: true, sourceWorkers: 6 }, { source: 2, process: 3, configuredProcess: 8, parallel: true, sourceWorkers: 6 }]) {
    const plan = planUnitShards(inventory, selected, capacity, () => '', durations);
    const counts = plan.filter(shard => shard.id.startsWith('process-')).map(shard => shard.files.length);
    expect(counts).toHaveLength(8);
    expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
    expect(plan.flatMap(shard => shard.files).sort()).toEqual([...selected].sort());
  }
});

it('weighs a file without a recorded duration as one just below the slow ones, so a partial record does not pile files up', () => {
  const files = Array.from({ length: 800 }, (_, index) => `p${String(index).padStart(3, '0')}`);
  const durations = Object.fromEntries(files.slice(0, 40).map((file, index) => [file, 1000 + index * 100]));
  const counts = balanceFiles(files, 8, durations).map(group => group.length);
  expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(10);
  expect(durationLines(durations)).toEqual([]);
});

it('drops a late controller that nothing is left for rather than planning an empty shard', () => {
  expect(balanceFiles(['a', 'b'], 3, { a: 10, b: 10 }, [0, 0, 50])).toEqual([['a'], ['b'], []]);
  const plan = planProcessShards(['a', 'b'], { process: 2, configuredProcess: 4, sourceWorkers: 1 }, [{ id: 'source-1', files: ['s'] }], { a: 10, b: 10, s: 50 });
  expect(plan).toEqual([{ id: 'process-1', files: ['a'], browser: false }, { id: 'process-2', files: ['b'], browser: false }]);
});

it('plans late controllers after the source shards they wait for, which the gate scheduler then honours', async () => {
  const { durations, processes, sources } = landing();
  const inventory = [
    ...sources.flatMap(shard => shard.files).map(file => ({ file, projectName: 'isolated-source' })),
    ...processes.map(file => ({ file, projectName: `process-boundaries:${file}` })),
  ];
  const selected = inventory.map(row => row.file);
  const plan = planUnitShards(inventory, selected, { source: 2, process: 3, parallel: true, configuredProcess: 8, sourceWorkers: 6 }, () => '', durations);
  expect(plan.flatMap(shard => shard.files).sort()).toEqual([...selected].sort());
  const ids = plan.map(shard => shard.id);
  for (const [index, shard] of plan.entries()) for (const dependency of shard.after ?? []) expect(ids.indexOf(dependency)).toBeLessThan(index);
  expect(plan.filter(shard => shard.after?.length)).toHaveLength(5);
  const events: string[] = [];
  const steps = plan.map(shard => ({ name: `unit:${shard.id}`, command: 'fixture', args: [], env: {}, overlapGroup: 'landing', after: shardStepAfter(shard) }));
  const result = await runSteps(steps, false, async step => {
    events.push(`start:${step.name}`);
    await new Promise(done => setTimeout(done, step.name.startsWith('unit:source') ? 20 : 1));
    events.push(`end:${step.name}`);
    return { code: 0, output: '' };
  });
  expect(result.results.every(row => row.code === 0)).toBe(true);
  for (const shard of plan) for (const dependency of shard.after ?? []) {
    expect(events.indexOf(`start:unit:${shard.id}`)).toBeGreaterThan(events.indexOf(`end:unit:${dependency}`));
  }
  expect(events.slice(0, 5)).toEqual(['start:unit:source-1', 'start:unit:source-2', 'start:unit:process-1', 'start:unit:process-2', 'start:unit:process-3']);
});

it('puts every test file of the repository in exactly one shard, packed by the committed times, with a file nobody has timed', () => {
  const root = resolve(import.meta.dirname, '..');
  const untimed = 'scripts/neverTimed.test.ts';
  const selected = [...listFiles(), ...listFiles(undefined, 'src'), ...listFiles(undefined, 'tests/unit'), untimed]
    .filter(file => /\.test\.tsx?$/.test(file) && !/\.heavy\.test\.tsx?$/.test(file));
  const inventory = selected.map(file => ({ file, projectName: file.startsWith('scripts/') ? `process-boundaries:${file}` : file.includes('.browser.test.') ? 'independent-browsers' : 'isolated-source' }));
  const durations = readDurations(resolve(root, SLOW_UNIT_FILES));
  expect(Object.keys(durations).length).toBeGreaterThan(100);
  expect(durations[untimed]).toBeUndefined();
  for (const capacity of [shardCapacity(30, 96 * 1024 ** 3, 6), { ...shardCapacity(30, 96 * 1024 ** 3, 6), process: 3, configuredProcess: 10 }]) {
    const plan = planUnitShards(inventory, selected, capacity, () => '', durations);
    const counted = new Map<string, number>();
    for (const file of plan.flatMap(shard => shard.files)) counted.set(file, (counted.get(file) ?? 0) + 1);
    expect([...counted.values()].every(count => count === 1)).toBe(true);
    expect([...counted.keys()].sort()).toEqual([...selected].sort());
    expect(counted.get(untimed)).toBe(1);
  }
  const processes = selected.filter(file => file.startsWith('scripts/'));
  const ends = planProcessShards(processes, { process: 10 }, [], durations).map(shard => shard.files.reduce((sum, file) => sum + (durations[file] ?? 3000) + 2000, 0));
  const longestFile = Math.max(...processes.map(file => durations[file] ?? 0)) + 2000;
  expect(Math.max(...ends)).toBeLessThanOrEqual(Math.max(longestFile, 1.1 * ends.reduce((sum, end) => sum + end, 0) / ends.length));
});

it('starts a fresh checkout from the committed times, prefers its own record and keeps the two apart', () => {
  const root = mkdtempSync(resolve(tmpdir(), 'gate-slow-files-')); roots.push(root);
  mkdirSync(resolve(root, 'scripts/gate'), { recursive: true });
  mkdirSync(resolve(root, '.artifacts/gate'), { recursive: true });
  writeFileSync(resolve(root, SLOW_UNIT_FILES), JSON.stringify({ a: 90_000, b: 50_000, odd: 'x' }));
  expect(loadUnitDurations(root)).toEqual({ a: 90_000, b: 50_000 });
  const report = resolve(root, 'report.json');
  writeFileSync(report, JSON.stringify({ testResults: [{ name: resolve(root, 'a'), startTime: 10, endTime: 20_010 }] }));
  retainUnitDurations(root, [report]);
  expect(JSON.parse(readFileSync(resolve(root, '.artifacts/gate/unit-durations.json'), 'utf8'))).toEqual({ a: 20_000 });
  expect(loadUnitDurations(root)).toEqual({ a: 20_000, b: 50_000 });
  writeFileSync(resolve(root, SLOW_UNIT_FILES), 'broken');
  expect(loadUnitDurations(root)).toEqual({ a: 20_000 });
});

it('records the slowest time of each slow file and forgets files that are gone', () => {
  expect(slowestTimes([{ b: 4_200, a: 9_000, quick: 900, gone: 60_000 }, { a: 11_600 }], file => file !== 'gone')).toEqual({ a: 12_000, b: 4_000 });
});
