import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { balanceFiles, planUnitShards, shardCapacity, validateUnitReport } from './gate-unit-shards.mjs';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

it('sizes source pools and process controllers together, retaining the serial route on small hosts', () => {
  expect(shardCapacity(18, 64 * 1024 ** 3, 6)).toEqual({ source: 2, process: 4, parallel: true });
  expect(shardCapacity(8, 16 * 1024 ** 3, 6).parallel).toBe(false);
  expect(shardCapacity(12, 32 * 1024 ** 3, 6)).toEqual({ source: 1, process: 4, parallel: true });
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
