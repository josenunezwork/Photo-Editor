import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { balanceFiles, DEFAULT_PROCESS_SHARDS, loadAwareProcessShards, planUnitShards, shardCapacity, validateUnitReport } from './gate-unit-shards.mjs';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

it('sizes source pools and process controllers together, retaining the serial route on small hosts', () => {
  expect(shardCapacity(18, 64 * 1024 ** 3, 6)).toEqual({ source: 2, process: 8, parallel: true });
  expect(shardCapacity(8, 16 * 1024 ** 3, 6).parallel).toBe(false);
  expect(shardCapacity(12, 32 * 1024 ** 3, 6)).toEqual({ source: 1, process: 8, parallel: true });
  expect(shardCapacity(10, 32 * 1024 ** 3, 6)).toEqual({ source: 1, process: 8, parallel: true });
});

it('takes an explicit process controller count and refuses a malformed one', () => {
  expect(shardCapacity(18, 64 * 1024 ** 3, 6, '4')).toEqual({ source: 2, process: 4, parallel: true });
  expect(shardCapacity(18, 64 * 1024 ** 3, 6, ' ')).toEqual({ source: 2, process: DEFAULT_PROCESS_SHARDS, parallel: true });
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
  // The longest file sets the floor; packing keeps every other controller at or below it.
  expect(Math.max(...loads)).toBe(333);
});

it('gives the real-catalogue parts one source shard of their own and keeps the exact union', () => {
  const parts = ['src/cat-1.test.ts', 'src/cat-2.test.ts', 'src/cat-3.test.ts', 'src/cat-4.test.ts'];
  const inventory = [...parts, 'src/a.test.ts', 'src/b.test.ts', 'src/c.test.ts'].map(file => ({ file, projectName: 'isolated-source' }));
  inventory.push({ file: 'scripts/p.test.ts', projectName: 'process-boundaries:scripts/p.test.ts' });
  const selected = inventory.map(row => row.file);
  const plan = planUnitShards(inventory, selected, { source: 2, process: 8, parallel: true }, () => '', { 'src/a.test.ts': 500 }, parts);
  expect(plan.find(shard => shard.id === 'source-catalogue')).toEqual({ id: 'source-catalogue', files: parts, browser: false });
  expect(plan.filter(shard => shard.id.startsWith('source-') && shard.id !== 'source-catalogue').flatMap(shard => shard.files).sort()).toEqual(['src/a.test.ts', 'src/b.test.ts', 'src/c.test.ts']);
  expect(plan.flatMap(shard => shard.files).sort()).toEqual([...selected].sort());
  // Unselected parts make no empty shard.
  expect(planUnitShards(inventory, ['src/a.test.ts'], { source: 2, process: 8, parallel: true }, () => '', {}, parts).map(shard => shard.id)).toEqual(['source-1']);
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
