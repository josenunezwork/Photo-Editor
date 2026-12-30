#!/usr/bin/env node
// @ts-check
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { TEST_GROUPS, scriptGroupSelection, selectUnitFiles, unitFallback } from '../gate.mjs';
import { scanSourceFiles, selectFastTests } from '../gate/testFast.mjs';
import { LANDING_PINS } from '../gate/landingPins.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

export const RELATED_FILE_LIMIT = 300;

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
  // Excludes always-groups on purpose: shared editor code reaches ~500 slow worker/pipeline tests that would otherwise run on every push.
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
  // The unit gate launches its child through a shell, so file paths with shell characters must be rejected here.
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
