// @ts-check
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, relative } from 'node:path';

/** Size independent controllers without multiplying the qualified source pool in every shard.
 * @param {number} cores @param {number} memory @param {number} sourceWorkers
 */
export function shardCapacity(cores, memory, sourceWorkers) {
  if (!Number.isSafeInteger(sourceWorkers) || sourceWorkers < 1) throw new Error('Invalid qualified source-worker count.');
  if (cores < sourceWorkers + 4 || memory < 24 * 1024 ** 3) return { source: 1, process: 1, parallel: false };
  const source = Math.max(1, Math.min(2, Math.floor((cores - 4) / sourceWorkers), Math.floor(memory / (24 * 1024 ** 3))));
  return { source, process: Math.max(1, Math.min(6, cores - source * sourceWorkers - 2)), parallel: true };
}

/** @param {string[]} files @param {number} count @param {Record<string, number>} durations */
export function balanceFiles(files, count, durations = {}) {
  if (!Number.isSafeInteger(count) || count < 1) throw new Error('Invalid unit shard count.');
  const weight = (/** @type {string} */ file) => Number.isFinite(durations[file]) && durations[file] > 0 ? durations[file] : 1;
  const bins = Array.from({ length: Math.min(count, files.length) }, () => ({ files: /** @type {string[]} */ ([]), weight: 0 }));
  for (const file of [...files].sort((a, b) => weight(b) - weight(a) || a.localeCompare(b))) {
    const bin = bins.reduce((a, b) => a.weight <= b.weight ? a : b);
    bin.files.push(file);
    bin.weight += weight(file);
  }
  return bins.map(bin => bin.files.sort());
}

/** Timing hints affect placement only; stale or absent data never affect selection.
 * @param {string} root
 * @returns {Record<string, number>}
 */
export function loadUnitDurations(root) {
  try {
    const value = JSON.parse(readFileSync(resolve(root, '.artifacts/gate/unit-durations.json'), 'utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter(([, duration]) => typeof duration === 'number' && Number.isFinite(duration) && duration > 0));
  }
  catch {
    try {
      const cache = JSON.parse(readFileSync(resolve(root, 'node_modules/.vite/vitest/da39a3ee5e6b4b0d3255bfef95601890afd80709/results.json'), 'utf8'));
      return Object.fromEntries(cache.results.map((/** @type {[string, {duration: number}]} */ [key, value]) => [key.split(':').at(-1), value.duration]));
    } catch { return {}; }
  }
}

/** @param {string} root @param {string[]} reports */
export function retainUnitDurations(root, reports) {
  const durations = loadUnitDurations(root);
  for (const report of reports) for (const row of JSON.parse(readFileSync(report, 'utf8')).testResults) durations[relative(root, row.name)] = Math.max(1, row.endTime - row.startTime);
  writeFileSync(resolve(root, '.artifacts/gate/unit-durations.json'), `${JSON.stringify(durations)}\n`);
}

/** Unknown routing retains the original serial command rather than guessing a pool.
 * @param {{file: string, projectName?: string}[]} inventory @param {string[]} selected
 * @param {{source: number, process: number, parallel: boolean}} capacity
 * @param {(file: string) => string} source @param {Record<string, number>} [durations]
 */
export function planUnitShards(inventory, selected, capacity, source, durations = {}) {
  if (!selected.length) throw new Error('Empty selected unit corpus.');
  const wanted = new Set(selected);
  if (wanted.size !== selected.length) throw new Error('Duplicate selected unit file.');
  const rows = inventory.filter(row => wanted.has(row.file));
  if (rows.length !== selected.length || new Set(rows.map(row => row.file)).size !== selected.length) throw new Error('Unit inventory does not cover the selection exactly once.');
  if (!capacity.parallel || rows.some(row => row.projectName !== 'isolated-source' && row.projectName !== 'independent-browsers' && !row.projectName?.startsWith('process-boundaries:'))) {
    return [{ id: 'all', files: [...selected].sort(), browser: true }];
  }
  const ordinary = rows.filter(row => row.projectName === 'isolated-source').map(row => row.file);
  const boundary = rows.filter(row => row.projectName?.startsWith('process-boundaries:'));
  // Socket reservation tests and browser-owning scripts retain a single ordered controller.
  // They must not race one another while CPU-only forks use the remaining cores.
  const isBrowser = (/** @type {string} */ file) => /^scripts\/generalImageWorker\/service(?:\.|\/)/.test(file)
    || /(?:chromium\.launch|startModuleBrowser|from\s*['"](?:@playwright\/test|playwright)['"])/.test(source(file));
  const browsers = rows.filter(row => row.projectName === 'independent-browsers').map(row => row.file);
  const processes = [];
  for (const row of boundary) (isBrowser(row.file) ? browsers : processes).push(row.file);
  const shards = [
    ...balanceFiles(ordinary, capacity.source, durations).map((files, index) => ({ id: `source-${index + 1}`, files, browser: false })),
    ...balanceFiles(processes, capacity.process, durations).map((files, index) => ({ id: `process-${index + 1}`, files, browser: false })),
    ...(browsers.length ? [{ id: 'browsers', files: browsers.sort(), browser: true }] : []),
  ];
  const actual = shards.flatMap(shard => shard.files).sort();
  if (JSON.stringify(actual) !== JSON.stringify([...selected].sort())) throw new Error('Unit shards changed the selected file union.');
  return shards;
}

/** A successful child exit cannot stand in for a missing, duplicate or incomplete report.
 * @param {string} report @param {string[]} expected @param {string} root
 */
export function validateUnitReport(report, expected, root) {
  const value = JSON.parse(readFileSync(report, 'utf8'));
  if (value.success !== true || !Array.isArray(value.testResults)
    || value.testResults.some((/** @type {{status: string, assertionResults: {status: string}[]}} */ row) => row.status !== 'passed' || !Array.isArray(row.assertionResults)
      || row.assertionResults.some(result => !['passed', 'skipped', 'todo'].includes(result.status)))) throw new Error('Unit report did not complete successfully.');
  const actual = value.testResults.map((/** @type {{name: string}} */ row) => relative(root, resolve(root, row.name))).sort();
  if (JSON.stringify(actual) !== JSON.stringify([...expected].sort())) throw new Error('Unit report changed the selected file union.');
}
