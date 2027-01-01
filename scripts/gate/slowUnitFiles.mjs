// @ts-check
// The slowest unit test files with their times, so that a fresh checkout packs its shards as well as one that has run
// the gate before. Written from the gate's own records, never by hand:
//   node scripts/gate/slowUnitFiles.mjs <unit-durations.json>...
// A file that is missing here still runs; it only gets a guess (fileWeights in gate-unit-shards.mjs).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SLOW_UNIT_FILES = 'scripts/gate/slowUnitFiles.json';
/** A file below this many ms is left out, which is also the guess for a file nobody has timed. */
export const SLOW_FILE_MS = 3000;

/** Milliseconds by file. Unreadable or odd entries are left out: timing never decides what runs.
 * @param {string} path @returns {Record<string, number>} */
export function readDurations(path) {
  try {
    const value = JSON.parse(readFileSync(path, 'utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter(([, ms]) => typeof ms === 'number' && Number.isFinite(ms) && ms > 0));
  } catch { return {}; }
}

/** The slowest time each slow file took in any of the records, without files that are gone.
 * @param {Record<string, number>[]} records @param {(file: string) => boolean} exists @returns {Record<string, number>} */
export function slowestTimes(records, exists) {
  /** @type {Record<string, number>} */
  const slowest = {};
  for (const record of records) for (const [file, ms] of Object.entries(record)) slowest[file] = Math.max(slowest[file] ?? 0, ms);
  return Object.fromEntries(Object.entries(slowest)
    .filter(([file, ms]) => ms >= SLOW_FILE_MS && exists(file))
    .map(([file, ms]) => /** @type {[string, number]} */ ([file, Math.round(ms / 1000) * 1000]))
    .sort(([a], [b]) => a < b ? -1 : 1));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  const times = slowestTimes(process.argv.slice(2).map(readDurations), file => existsSync(resolve(root, file)));
  if (!Object.keys(times).length) {
    console.error('usage: node scripts/gate/slowUnitFiles.mjs <unit-durations.json>... (no slow file found in them)');
    process.exitCode = 1;
  } else {
    writeFileSync(resolve(root, SLOW_UNIT_FILES), `${JSON.stringify(times, null, 1)}\n`);
    console.log(`${SLOW_UNIT_FILES}: ${Object.keys(times).length} files`);
  }
}
