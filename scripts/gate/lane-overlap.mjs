#!/usr/bin/env node
// @ts-check
//   node scripts/gate/lane-overlap.mjs <branch> <branch> [...]     every pair; origin/main is what each is compared with
// Says which files two branches both change and whether git can merge them, so lanes can share a large file by region.
// Exit 0: every pair merges cleanly. Exit 1: some pair conflicts. It changes nothing, and reads committed work only.
import { spawnSync } from 'node:child_process';

const BASE = 'origin/main';
/** The landing writes these again from the merged tree, so a conflict there is nobody's. */
const PINS = new Set(['scripts/bundle-baseline.json', 'scripts/featureProjects/workingSet/editor-source.json']);

/** @param {string[]} args */
function git(...args) {
  const child = spawnSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (child.status !== 0 && !(args[0] === 'merge-tree' && child.status === 1)) throw new Error(`git ${args[0]}: ${child.stderr.trim()}`);
  return child.stdout;
}
const files = (/** @type {string} */ out) => out.split('\0').filter(file => file && !PINS.has(file));

const branches = [...new Set(process.argv.slice(2))];
if (branches.length < 2 || branches.some(name => name.startsWith('-'))) {
  console.error('Usage: node scripts/gate/lane-overlap.mjs <branch> <branch> [...]');
  process.exit(2);
}
const started = performance.now();
const changed = new Map(branches.map(name => [name, new Set(files(git('diff', '--name-only', '--no-renames', '-z', `${BASE}...${name}`)))]));
let clashes = 0, apart = 0;
branches.forEach((one, at) => {
  for (const other of branches.slice(at + 1)) {
    const shared = [...changed.get(one) ?? []].filter(file => changed.get(other)?.has(file));
    // The first entry is the merged tree's id. A rename on one side can clash in a file the other side never named.
    const conflicts = files(git('merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', one, other)).slice(1);
    if (conflicts.length) clashes += 1;
    if (!shared.length && !conflicts.length) { apart += 1; continue; }
    console.log(`${conflicts.length ? 'CONFLICT' : 'CLEAN   '} ${one} + ${other}`);
    for (const file of new Set([...conflicts, ...shared])) console.log(`    ${conflicts.includes(file) ? 'conflicts' : 'merges   '} ${file}`);
  }
});
const pairs = branches.length * (branches.length - 1) / 2;
console.log(`${pairs} pair${pairs === 1 ? '' : 's'}: ${clashes} conflict, ${pairs - clashes - apart} share files and merge cleanly, ${apart} share no file (${((performance.now() - started) / 1000).toFixed(1)} s).`);
process.exitCode = clashes ? 1 : 0;
