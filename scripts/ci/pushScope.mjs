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
 * The commit to compare with. The nearest green run comes first: pushes dropped from the queue, and pushes whose tests
 * failed, stay in the range until a run passes with them in it. A green full CI run counts too: without it a long red
 * spell grows the range until its tests no longer fit the job's time limit, and then no push could turn green again.
 * The commit before this push serves until a first green run exists. No usable base is an error, never an empty range.
 * @param {{ greens: readonly string[], before: string | undefined, distance: (sha: string) => number | null }} input
 *   `distance`: commits from that one to this push, null when it is not in this push's history.
 */
export function comparisonBase({ greens, before, distance }) {
  const usable = (/** @type {readonly (string | undefined)[]} */ shas) => shas.flatMap(sha => {
    const away = sha && /^[0-9a-f]{40}$/u.test(sha) && !/^0+$/u.test(sha) ? distance(sha) : null;
    return sha && away !== null ? [{ sha, away }] : [];
  }).sort((a, b) => a.away - b.away)[0]?.sha;
  const base = usable(greens) ?? usable([before]);
  if (base) return base;
  throw new Error('No commit to compare this push with: no green run and no previous commit in its history.');
}

function main() {
  const run = (/** @type {string} */ command, /** @type {string[]} */ args) => execFileSync(command, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  // A failing query stops the job: guessing a base would quietly drop the pushes in between.
  const lastGreen = (/** @type {string[]} */ ...filter) => run('gh', ['run', 'list', ...filter, '--branch', 'main', '--status', 'success',
    '--limit', '1', '--json', 'headSha', '--jq', '.[0].headSha // ""']).trim();
  // Only scheduled CI runs: a pull-request run tests a merge commit, not the commit it names.
  const greens = [lastGreen('--workflow', 'push-checks.yml'), lastGreen('--workflow', 'ci.yml', '--event', 'schedule')].filter(Boolean);
  const distance = (/** @type {string} */ sha) => {
    try { run('git', ['merge-base', '--is-ancestor', sha, 'HEAD']); } catch { return null; }
    return Number(run('git', ['rev-list', '--count', `${sha}..HEAD`]));
  };
  // A manual run has no "before"; its parent commit stands in.
  const before = process.env.PUSH_BEFORE || run('git', ['rev-parse', 'HEAD^']).trim();
  const base = comparisonBase({ greens, before, distance });
  const changed = run('git', ['diff', '--name-only', '--no-renames', '-z', base, 'HEAD', '--']).split('\0').filter(Boolean);
  const hosted = needsHostedDatabase(changed);
  console.log(`base=${base} (${greens.includes(base) ? 'nearest green run' : 'commit before this push'}); ${changed.length} changed files; hosted database ${hosted ? 'runs' : 'not needed'}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `base=${base}\nhosted=${hosted}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
