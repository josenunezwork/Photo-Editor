#!/usr/bin/env node
// @ts-check
import { spawnSync } from 'node:child_process';
import { LANDING_PINS } from './landingPins.mjs';

const BASE = 'origin/main';

/** @param {string[]} args */
function git(...args) {
  const child = spawnSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (child.status !== 0 && !(args[0] === 'merge-tree' && child.status === 1)) throw new Error(`git ${args[0]}: ${child.stderr.trim()}`);
  return child.stdout;
}
const files = (/** @type {string} */ out) => out.split('\0').filter(file => file && !LANDING_PINS.has(file));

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
    // git merge-tree --write-tree --name-only outputs the merged tree OID as its first entry, so .slice(1) drops it before reading conflicted paths.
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
