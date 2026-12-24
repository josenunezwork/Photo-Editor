#!/usr/bin/env node
// @ts-check
//   node scripts/gate/merge-branch.mjs <branch> [...]     merges each into the branch checked out here, in that order
// When only the pin files (landingPins.mjs) conflict, takes main's copy of them and commits the merge.
// Exit 0: every branch is merged. Exit 1: a merge stopped; one with conflicts stays open and its files are named.
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LANDING_PINS } from './landingPins.mjs';

/** @param {string[]} args */
function tryGit(...args) {
  const child = spawnSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return { ok: child.status === 0, output: child.stdout ?? '', said: `${child.stdout ?? ''}${child.stderr ?? ''}`.trim() };
}
/** @param {string[]} args */
function git(...args) {
  const { ok, output, said } = tryGit(...args);
  if (!ok) throw new Error(`git ${args[0]}: ${said}`);
  return output;
}

/** @param {string} root @param {string} branch @returns {string | null} why it stopped, or null once merged */
function mergeBranch(root, branch) {
  const merge = tryGit('merge', '--no-edit', branch);
  if (merge.ok) return null;
  const conflicts = git('-C', root, 'diff', '--name-only', '--diff-filter=U', '-z').split('\0').filter(Boolean);
  if (!conflicts.length) return merge.said;
  const settled = conflicts.filter(file => LANDING_PINS.has(file));
  const byHand = conflicts.filter(file => !LANDING_PINS.has(file));
  for (const file of settled) {
    // Not our copy: merging main into an old branch would bring that branch's old file back.
    const main = tryGit('show', `origin/main:${file}`);
    if (!main.ok) { byHand.push(`${file} (origin/main has none)`); continue; }
    writeFileSync(join(root, file), main.output);
    git('-C', root, 'add', '--', file);
  }
  if (byHand.length) return `these files conflict, and the merge is left open:\n${byHand.map(file => `    ${file}`).join('\n')}\n  Resolve them, git add them, then git commit --no-edit`;
  // Without strip, a commit that opens no editor keeps git's "# Conflicts:" lines in its message.
  git('commit', '--no-edit', '--cleanup=strip');
  console.log(`${branch}: took main's copy of ${settled.join(' and ')}.`);
  return null;
}

const branches = process.argv.slice(2);
if (!branches.length || branches.some(name => name.startsWith('-'))) {
  console.error('Usage: node scripts/gate/merge-branch.mjs <branch> [...]');
  process.exit(2);
}
if (tryGit('rev-parse', '-q', '--verify', 'MERGE_HEAD').ok) {
  console.error('A merge is already open here. Finish it first: git commit --no-edit');
  process.exit(1);
}
const root = git('rev-parse', '--show-toplevel').trim();
for (const [at, branch] of branches.entries()) {
  const stopped = mergeBranch(root, branch);
  if (stopped !== null) {
    const left = branches.slice(at + 1);
    console.error(`STOP ${branch}: ${stopped}${left.length ? `\n  Not merged yet: ${left.join(', ')}` : ''}`);
    process.exit(1);
  }
  console.log(`MERGED ${branch} (${git('rev-parse', '--short', 'HEAD').trim()})`);
}
