// @ts-check
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, relative } from 'node:path';
import { readDurations, SLOW_FILE_MS, SLOW_UNIT_FILES } from './gate/slowUnitFiles.mjs';

/** Default process-boundary controllers. Each runs its files one at a time and used 0.95-1.7 cores over 25
 * landings, so eight of them still leave headroom on the qualified 18-core host. */
export const DEFAULT_PROCESS_SHARDS = 8;

/** Two more where cores and memory allow. Each holds 1.4-2.7 GB, and with ten only the longest single file sets the end of
 * the process files, so still more controllers would only take cores from the source pools. */
const LARGE_HOST_PROCESS_SHARDS = 10;

/** Starting one file's process costs about this much on a busy host; the recorded durations leave it out. */
const PROCESS_START_MS = 2000;

/** A lander on a loaded host runs fewer process controllers: three cores per controller of what the load leaves,
 * never below three nor above the configured count. 2026-12-06: 8 controllers at load 40-100 timed out tests that
 * pass alone. @param {number} configured @param {number} cores @param {number} load1 one-minute load average
 */
export function loadAwareProcessShards(configured, cores, load1) {
  return Math.min(configured, Math.max(3, Math.floor((cores - load1) / 3)));
}

/** Size independent controllers without multiplying the qualified source pool in every shard.
 * @param {number} cores @param {number} memory @param {number} sourceWorkers
 * @param {string | undefined} [processOverride] GATE_PROCESS_SHARDS: an explicit process controller count
 */
export function shardCapacity(cores, memory, sourceWorkers, processOverride = undefined) {
  if (!Number.isSafeInteger(sourceWorkers) || sourceWorkers < 1) throw new Error('Invalid qualified source-worker count.');
  const override = processOverride?.trim() ? Number(processOverride) : undefined;
  if (override !== undefined && (!Number.isSafeInteger(override) || override < 1 || override > 32)) throw new Error('GATE_PROCESS_SHARDS must be an integer from 1 to 32.');
  if (cores < sourceWorkers + 4 || memory < 24 * 1024 ** 3) return { source: 1, process: 1, parallel: false };
  const source = Math.max(1, Math.min(2, Math.floor((cores - 4) / sourceWorkers), Math.floor(memory / (24 * 1024 ** 3))));
  return { source, process: override ?? Math.max(1, Math.min(cores >= 24 && memory >= 64 * 1024 ** 3 ? LARGE_HOST_PROCESS_SHARDS : DEFAULT_PROCESS_SHARDS, cores - 2)), parallel: true, sourceWorkers };
}

/** A file's weight: its recorded duration in ms plus `startMs`. A file nobody has timed weighs as much as a file can
 * without being listed as slow, or one when nothing is recorded. A flat 1 ms beside recorded files would pile every
 * unrecorded file onto the lightest controller, whose Vitest process then runs out of heap (2026-12-22: two controllers of
 * about 400 files each).
 * @param {Record<string, number>} durations @param {number} [startMs] @returns {(file: string) => number} */
function fileWeights(durations, startMs = 0) {
  const usable = (/** @type {number} */ value) => Number.isFinite(value) && value > 0;
  const guess = Object.values(durations).some(usable) ? SLOW_FILE_MS + startMs : 1;
  return file => usable(durations[file]) ? durations[file] + startMs : guess;
}

/** Longest file first onto the bin that will be free soonest.
 * @param {string[]} files @param {number} count @param {Record<string, number>} durations
 * @param {number[]} [starts] when each bin can begin (ms, same scale as durations); absent means at once. A bin that
 * starts late takes only what still lets it end with the others, so it may stay empty: empty bins are returned empty,
 * in place, when starts are given.
 * @param {number} [startMs] what starting one file costs beside its recorded duration
 */
export function balanceFiles(files, count, durations = {}, starts = undefined, startMs = 0) {
  if (!Number.isSafeInteger(count) || count < 1) throw new Error('Invalid unit shard count.');
  const weight = fileWeights(durations, startMs);
  const bins = Array.from({ length: starts ? count : Math.min(count, files.length) }, (_, index) => ({ files: /** @type {string[]} */ ([]), weight: starts?.[index] ?? 0 }));
  for (const file of [...files].sort((a, b) => weight(b) - weight(a) || a.localeCompare(b))) {
    const bin = bins.reduce((a, b) => a.weight <= b.weight ? a : b);
    bin.files.push(file);
    bin.weight += weight(file);
  }
  return bins.map(bin => bin.files.sort());
}

const LOCAL_DURATIONS = '.artifacts/gate/unit-durations.json';

/** Timing hints affect placement only; stale or absent data never affect selection. This checkout's own record wins over
 * the committed list of slow files, which a fresh checkout starts from. Vitest's own results cache is not a stand-in for a
 * missing file: it holds whichever few files last ran there.
 * @param {string} root
 * @returns {Record<string, number>}
 */
export function loadUnitDurations(root) {
  return { ...readDurations(resolve(root, SLOW_UNIT_FILES)), ...readDurations(resolve(root, LOCAL_DURATIONS)) };
}

/** The one line the gate prints when it plans without recorded durations. @param {Record<string, number>} durations */
export const durationLines = durations => Object.keys(durations).length ? []
  : [`UNIT_DURATIONS none recorded in ${LOCAL_DURATIONS} or ${SLOW_UNIT_FILES}; splitting files evenly by count`];

/** @param {string} root @param {string[]} reports */
export function retainUnitDurations(root, reports) {
  const durations = readDurations(resolve(root, LOCAL_DURATIONS));
  for (const report of reports) for (const row of JSON.parse(readFileSync(report, 'utf8')).testResults) durations[relative(root, row.name)] = Math.max(1, row.endTime - row.startTime);
  writeFileSync(resolve(root, LOCAL_DURATIONS), `${JSON.stringify(durations)}\n`);
}

/** Estimated wall of one source shard: its pool runs `workers` files at once, and no shorter than its longest file.
 * @param {string[]} files @param {Record<string, number>} durations @param {number} workers */
export function estimateSourceShard(files, durations, workers) {
  const weights = files.map(fileWeights(durations));
  return Math.max(0, ...weights, weights.reduce((sum, value) => sum + value, 0) / Math.max(1, workers));
}

/** Two-phase process controllers. `process` controllers start at once; under the lander's load-aware sizing the rest
 * of the configured count (`configuredProcess - process`) start as the source shards finish and free their cores:
 * each later controller names one source shard in `after`, earliest-ending shard first, round robin. Files are then
 * packed longest first onto the controller expected to be free soonest, so every controller ends near the same time.
 * Without a load-aware reduction, or without a source shard to wait for, this is today's single-phase plan.
 * Without recorded durations the start estimates mean nothing, so every controller gets the same number of files.
 * @param {string[]} files @param {{process: number, configuredProcess?: number, sourceWorkers?: number}} capacity
 * @param {{id: string, files: string[]}[]} sources @param {Record<string, number>} durations
 * @returns {{id: string, files: string[], browser: false, after?: string[]}[]}
 */
export function planProcessShards(files, capacity, sources, durations = {}) {
  const deferred = sources.length ? Math.max(0, (capacity.configuredProcess ?? capacity.process) - capacity.process) : 0;
  if (!deferred) return balanceFiles(files, capacity.process, durations, undefined, PROCESS_START_MS).map((group, index) => ({ id: `process-${index + 1}`, files: group, browser: false }));
  const ends = sources
    .map(shard => ({ id: shard.id, end: estimateSourceShard(shard.files, durations, capacity.sourceWorkers ?? 1) }))
    .sort((a, b) => a.end - b.end || a.id.localeCompare(b.id));
  const waits = Array.from({ length: deferred }, (_, index) => ends[index % ends.length]);
  const timed = Object.keys(durations).length > 0;
  const starts = [...Array.from({ length: capacity.process }, () => 0), ...waits.map(wait => timed ? wait.end : 0)];
  return balanceFiles(files, capacity.process + deferred, durations, starts, PROCESS_START_MS)
    .map((group, index) => ({ id: `process-${index + 1}`, files: group, browser: /** @type {false} */ (false), ...(index >= capacity.process ? { after: [waits[index - capacity.process].id] } : {}) }))
    .filter(shard => shard.files.length);
}

/** Gate step names a shard waits for (gate.mjs names a shard's step `unit:<id>`).
 * @param {{after?: string[]}} shard */
export const shardStepAfter = shard => (shard.after ?? []).map(id => `unit:${id}`);

/** Unknown routing retains the original serial command rather than guessing a pool.
 * @param {{file: string, projectName?: string}[]} inventory @param {string[]} selected
 * @param {{source: number, process: number, parallel: boolean, configuredProcess?: number, sourceWorkers?: number}} capacity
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
  const sourceRows = rows.filter(row => row.projectName === 'isolated-source').map(row => row.file);
  const boundary = rows.filter(row => row.projectName?.startsWith('process-boundaries:'));
  // Socket reservation tests and browser-owning scripts retain a single ordered controller.
  // They must not race one another while CPU-only forks use the remaining cores.
  const isBrowser = (/** @type {string} */ file) => /^scripts\/generalImageWorker\/service(?:\.|\/)/.test(file)
    || /(?:chromium\.launch|startModuleBrowser|from\s*['"](?:@playwright\/test|playwright)['"])/.test(source(file));
  const browsers = rows.filter(row => row.projectName === 'independent-browsers').map(row => row.file);
  const processes = [];
  for (const row of boundary) (isBrowser(row.file) ? browsers : processes).push(row.file);
  const sourceShards = balanceFiles(sourceRows, capacity.source, durations).map((files, index) => ({ id: `source-${index + 1}`, files, browser: false }));
  /** @type {{id: string, files: string[], browser: boolean, after?: string[]}[]} */
  const shards = [
    ...sourceShards,
    ...planProcessShards(processes, capacity, sourceShards, durations),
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
