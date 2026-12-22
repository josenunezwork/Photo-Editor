#!/usr/bin/env node
// @ts-check
// `Push checks`: runs the unit tests a range of commits can reach, through the same gate script as the CI shards.
// The selection is the repository's own: the static reference graph of `test:fast` with a higher limit, the
// script-group graph and the mandatory guards of `npm run gate`. It can miss a test, which is why ci.yml still runs the
// whole corpus twice a day and a release never rests on this run.
//
//   node scripts/ci/relatedTests.mjs --base <commit> [--shard=N/M] [--dry-run]
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { TEST_GROUPS, scriptGroupSelection, selectUnitFiles, unitFallback } from '../gate.mjs';
import { scanSourceFiles, selectFastTests } from '../gate/testFast.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/**
 * Tests a popular module reaches through many others are thinned by the graph itself (its hub limits); this caps what
 * is left. It never drops a changed test, a contract test or a test named after a changed file.
 */
export const RELATED_FILE_LIMIT = 300;

/** Every landing rewrites these; the mandatory guards and the static checks read them. */
const LANDING_PINS = new Set(['scripts/featureProjects/workingSet/editor-source.json', 'scripts/bundle-baseline.json']);

/**
 * @param {{ changed: string[], files?: string[], root?: string }} input
 * @returns {{ selected: string[], notes: string[] }}
 */
export function planRelatedTests({ changed, files = scanSourceFiles(ROOT), root = ROOT }) {
  const units = files.filter(file => /\.test\.tsx?$/.test(file));
  /** @type {string[]} */
  const notes = [];
  const whole = unitFallback({}, changed);
  if (whole) notes.push(`${whole}: only the next full CI run covers everything this can affect.`);
  const editor = selectFastTests({ root, changed, files, includePhotoTests: true, totalLimit: RELATED_FILE_LIMIT });
  if (editor.cappedFrom) notes.push(`${editor.cappedFrom} related test files, capped at ${editor.selected.length}; the next full CI run covers the rest.`);
  // The engine worker and pipeline groups (about 500 slow files) start from their own source paths only. Shared editor
  // code reaches nearly all of them, so following it here would run them on every push; CI covers that route.
  const groups = TEST_GROUPS.filter(group => !group.always);
  const owned = changed.filter(file => !LANDING_PINS.has(file) && groups.some(group => group.sourcePaths.some(path => file.startsWith(path))));
  const scripts = scriptGroupSelection(groups.map(group => group.id), files.filter(file => file.startsWith('scripts/')), owned, null, root).selected;
  return { selected: selectUnitFiles([...editor.selected, ...scripts], units, changed), notes };
}

function main() {
  const argv = process.argv.slice(2);
  const base = argv[argv.indexOf('--base') + 1];
  if (!argv.includes('--base') || !base || !/^[0-9a-f]{40}$/u.test(base)) throw new Error('Usage: relatedTests.mjs --base <40-character commit> [--shard=N/M] [--dry-run]');
  const changed = execFileSync('git', ['diff', '--name-only', '--no-renames', '-z', base, 'HEAD', '--'],
    { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\0').filter(Boolean);
  const { selected, notes } = planRelatedTests({ changed });
  // The unit gate starts its child through a shell, so a name with shell characters must not reach it.
  const odd = selected.find(file => !/^[\w@./+-]+$/u.test(file) || !existsSync(resolve(ROOT, file)));
  if (odd) throw new Error(`Refusing to pass this test path to the shell: ${odd}`);
  for (const note of notes) console.log(`::warning::${note}`);
  console.log(`${changed.length} changed files since ${base}: ${selected.length} test files`);
  for (const file of selected) console.log(`  ${file}`);
  if (argv.includes('--dry-run')) return;
  const child = spawnSync('npm', ['run', 'test:ci', '--', ...argv.filter(arg => /^--shard=\d+\/\d+$/u.test(arg)), ...selected], { cwd: ROOT, stdio: 'inherit' });
  process.exitCode = child.status ?? 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
