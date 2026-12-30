/**
 * Repository side of docs:check privacy and dependency policy checks: reads
 * tracked files via `git ls-files` (never a directory walk, so local photo
 * folders are never listed), then applies the pure checks in references.ts and
 * dependencyPolicy.ts.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { dependencyPolicyFailures, parseDependencyPolicy } from './dependencyPolicy';
import { privacyBacklogFailures, privacyHits } from './references';

export const PRIVACY_BACKLOG_PATH = 'scripts/docs-check/privacy-backlog.json';
export const DEPENDENCY_POLICY_PATH = 'scripts/dependency-policy.json';

const HELD_OUT_PATH = /heldout|holdout|(?:^|\/)tests\/fixtures\/photos(?:\/|$)/iu;

function refuseHeldOut(path: string): void {
  if (HELD_OUT_PATH.test(path)) {
    throw new Error(`docs-check refuses a held-out or photo path: ${path}`);
  }
}

export function trackedFiles(root: string): string[] {
  const output = execFileSync(
    'git',
    ['ls-files', '-z', '--cached', '--', '.', ':(exclude)tests/fixtures/photos/**'],
    { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 },
  );
  return output.split('\0').filter((path) => path && existsSync(resolve(root, path)));
}

function readText(root: string, path: string): string {
  refuseHeldOut(path);
  return readFileSync(resolve(root, path), 'utf8');
}

export function linkCheckedFiles(markdownFiles: readonly string[], tracked: readonly string[]): string[] {
  const agents = tracked.filter((path) => /^\.claude\/agents\/[^/]+\.md$/u.test(path));
  return [...new Set([...markdownFiles, ...agents])].filter((path) => !HELD_OUT_PATH.test(path)).sort();
}

export const PRIVACY_TEXT_EXTENSIONS = /\.(?:md|markdown|mdx|txt|json|jsonc|jsonl|ndjson|ts|tsx|mts|cts|js|jsx|mjs|cjs|py|ya?ml|toml|ini|sh|bash|zsh|html?|css|csv|tsv|svg|xml|sql|glsl|frag|vert|wgsl|env|example|lock|log|snap)$/iu;

export function privacyCheckedFiles(tracked: readonly string[]): string[] {
  return tracked.filter((path) =>
    (PRIVACY_TEXT_EXTENSIONS.test(path) || path.startsWith('automation-agent-kit/')) && !HELD_OUT_PATH.test(path));
}

export function collectPrivacyHits(root: string, tracked: readonly string[]): Map<string, string[]> {
  const hits = new Map<string, string[]>();
  for (const file of privacyCheckedFiles(tracked)) {
    let regular = false;
    try { regular = lstatSync(resolve(root, file)).isFile(); } catch { regular = false; }
    if (!regular) continue;
    const found = privacyHits(file, readText(root, file));
    if (found.length > 0) hits.set(file, found);
  }
  return hits;
}

export interface InstructionDocSummary {
  privacyFiles: number;
  privacyBacklogLines: number;
  dependencies: number;
}

export function runInstructionDocChecks(root: string, tracked: readonly string[] = trackedFiles(root)): InstructionDocSummary {
  const errors: string[] = [];

  const privacyFiles = privacyCheckedFiles(tracked);
  const privacyBacklog = JSON.parse(readText(root, PRIVACY_BACKLOG_PATH)) as Record<string, number>;
  const privacyFailures = privacyBacklogFailures(collectPrivacyHits(root, tracked), privacyBacklog);
  if (privacyFailures.length > 0) {
    errors.push(
      `Private paths in tracked text files or the agent kit (the repository is public). `
      + `The backlog ${PRIVACY_BACKLOG_PATH} may only shrink:`,
      ...privacyFailures,
    );
  }

  const headPackage = JSON.parse(readText(root, 'package.json')) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
    optionalDependencies?: Record<string, string>;
    peerDependencies?: Record<string, string>;
  };
  const policy = parseDependencyPolicy(readText(root, DEPENDENCY_POLICY_PATH));
  const dependencyFailures = dependencyPolicyFailures(headPackage, policy);
  if (dependencyFailures.length > 0) {
    errors.push(`Dependency policy (${DEPENDENCY_POLICY_PATH}):`, ...dependencyFailures);
  }

  if (errors.length > 0) throw new Error(errors.join('\n'));
  return {
    privacyFiles: privacyFiles.length,
    privacyBacklogLines: Object.values(privacyBacklog).reduce((sum, count) => sum + count, 0),
    dependencies: Object.keys(policy.allowed).length,
  };
}
