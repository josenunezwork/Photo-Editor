#!/usr/bin/env node
// @ts-check
// The `scope` job of .github/workflows/push-checks.yml: which commit this push is compared with, and whether the hosted
// database proof has to run. Standard library only: it runs before the dependencies are installed.
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** Files the hosted database job reads: its schema, functions and tests, the packages it installs, and the job itself. */
const HOSTED_DATABASE_PATHS = [/^supabase\//u, /^package(?:-lock)?\.json$/u, /^\.github\//u, /^scripts\/ci\/pushScope\.mjs$/u];

/** @param {readonly string[]} changed */
export function needsHostedDatabase(changed) {
  return changed.some(file => HOSTED_DATABASE_PATHS.some(path => path.test(file)));
}

/**
 * The commit to compare with. The last green run comes first: pushes dropped from the queue, and pushes whose tests
 * failed, stay in the range until a run passes with them in it. The commit before this push serves until a first green
 * run exists. No usable base is an error, never an empty range.
 * @param {{ lastGreen: string | null, before: string | undefined, isAncestor: (sha: string) => boolean }} input
 */
export function comparisonBase({ lastGreen, before, isAncestor }) {
  for (const candidate of [lastGreen, before]) {
    if (candidate && /^[0-9a-f]{40}$/u.test(candidate) && !/^0+$/u.test(candidate) && isAncestor(candidate)) return candidate;
  }
  throw new Error('No commit to compare this push with: no green Push checks run and no previous commit in its history.');
}

function main() {
  const run = (/** @type {string} */ command, /** @type {string[]} */ args) => execFileSync(command, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  // A failing query stops the job: guessing a base would quietly drop the pushes in between.
  const lastGreen = run('gh', ['run', 'list', '--workflow', 'push-checks.yml', '--branch', 'main', '--status', 'success', '--limit', '1',
    '--json', 'headSha', '--jq', '.[0].headSha // ""']).trim() || null;
  const isAncestor = (/** @type {string} */ sha) => {
    try { run('git', ['merge-base', '--is-ancestor', sha, 'HEAD']); return true; } catch { return false; }
  };
  // A manual run has no "before"; its parent commit stands in.
  const before = process.env.PUSH_BEFORE || run('git', ['rev-parse', 'HEAD^']).trim();
  const base = comparisonBase({ lastGreen, before, isAncestor });
  const changed = run('git', ['diff', '--name-only', '--no-renames', '-z', base, 'HEAD', '--']).split('\0').filter(Boolean);
  const hosted = needsHostedDatabase(changed);
  console.log(`base=${base} (${base === lastGreen ? 'last green Push checks run' : 'commit before this push'}); ${changed.length} changed files; hosted database ${hosted ? 'runs' : 'not needed'}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `base=${base}\nhosted=${hosted}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
