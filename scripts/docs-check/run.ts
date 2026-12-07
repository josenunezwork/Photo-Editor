/**
 * Repository side of the instruction-doc checks: reads tracked files via
 * `git ls-files` (never a directory walk, so local photo folders are never
 * listed), then applies the pure checks in references.ts, packageScripts.ts
 * and dependencyPolicy.ts. Called by scripts/check-docs.ts.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

import { dependencyPolicyFailures, parseDependencyPolicy } from './dependencyPolicy';
import { parseScriptAllowances, readBaseScripts, scriptAdditivity } from './packageScripts';
import {
  type ReferenceBacklog,
  type ReferenceCheckInput,
  privacyBacklogFailures,
  privacyHits,
  referenceBacklogFailures,
  referenceViolations,
} from './references';

export const STALE_REFERENCE_BACKLOG_PATH = 'scripts/docs-check/stale-reference-backlog.json';
export const PRIVACY_BACKLOG_PATH = 'scripts/docs-check/privacy-backlog.json';
export const PACKAGE_SCRIPT_ALLOWANCES_PATH = 'scripts/docs-check/package-script-allowances.json';
export const DEPENDENCY_POLICY_PATH = 'scripts/dependency-policy.json';
/** Checked for repo paths only: the spec index is large and historical in places. */
export const PATHS_ONLY_FILES = ['.codex/README.md'] as const;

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
  // A tracked file renamed or deleted in the working tree (the lander renumbers draft ADRs
  // before the gate runs) is still in the index; read only what exists on disk.
  return output.split('\0').filter((path) => path && existsSync(resolve(root, path)));
}

function readText(root: string, path: string): string {
  refuseHeldOut(path);
  return readFileSync(resolve(root, path), 'utf8');
}

export interface InstructionDocInputs {
  root: string;
  tracked: readonly string[];
  /** Markdown checked for anchors, paths and npm scripts. */
  referenceFiles: readonly string[];
}

/** The checked Markdown set: the link checker's files plus `.claude/agents/*.md`. */
export function referenceCheckedFiles(markdownFiles: readonly string[], tracked: readonly string[]): string[] {
  const agents = tracked.filter((path) => /^\.claude\/agents\/[^/]+\.md$/u.test(path));
  return [...new Set([...markdownFiles, ...agents])].filter((path) => !HELD_OUT_PATH.test(path)).sort();
}

export function collectReferenceViolations({ root, tracked, referenceFiles }: InstructionDocInputs) {
  const trackedSet = new Set(tracked);
  const packageJson = JSON.parse(readText(root, 'package.json')) as { scripts?: Record<string, string> };
  const markdownCache = new Map<string, string>();
  const readMarkdown = (path: string): string | undefined => {
    if (!trackedSet.has(path)) return undefined;
    if (!markdownCache.has(path)) markdownCache.set(path, readText(root, path));
    return markdownCache.get(path);
  };
  const inputs: ReferenceCheckInput[] = [
    ...referenceFiles.map((file) => ({ file, markdown: readMarkdown(file) ?? readText(root, file) })),
    ...PATHS_ONLY_FILES.filter((file) => trackedSet.has(file))
      .map((file) => ({ file, markdown: readText(root, file), pathsOnly: true })),
  ];
  const checkedFiles = inputs.map(({ file }) => file);
  // A file added in the working tree but not yet committed counts: stat that one named path, never list a folder.
  const pathExists = {
    has: (path: string): boolean => trackedSet.has(path) || (() => {
      // Held-out and photo paths are never opened or judged.
      if (HELD_OUT_PATH.test(path)) return true;
      try {
        return statSync(resolve(root, path)).isFile();
      } catch {
        return false;
      }
    })(),
  };
  const violations = referenceViolations(inputs, {
    trackedFiles: pathExists,
    scripts: new Set(Object.keys(packageJson.scripts ?? {})),
    readMarkdown,
  });
  return { violations, checkedFiles };
}

/** Text the privacy scan reads: documents, data, code and configuration (the repository is public). */
export const PRIVACY_TEXT_EXTENSIONS = /\.(?:md|markdown|mdx|txt|json|jsonc|jsonl|ndjson|ts|tsx|mts|cts|js|jsx|mjs|cjs|py|ya?ml|toml|ini|sh|bash|zsh|html?|css|csv|tsv|svg|xml|sql|glsl|frag|vert|wgsl|env|example|lock|log|snap)$/iu;

/** Every tracked text file plus all generated agent-kit text. */
export function privacyCheckedFiles(tracked: readonly string[]): string[] {
  return tracked.filter((path) =>
    (PRIVACY_TEXT_EXTENSIONS.test(path) || path.startsWith('automation-agent-kit/')) && !HELD_OUT_PATH.test(path));
}

export function collectPrivacyHits(root: string, tracked: readonly string[]): Map<string, string[]> {
  const hits = new Map<string, string[]>();
  for (const file of privacyCheckedFiles(tracked)) {
    // A tracked symlink or a file deleted in the working tree has no text of its own to leak.
    let regular = false;
    try { regular = lstatSync(resolve(root, file)).isFile(); } catch { regular = false; }
    if (!regular) continue;
    const found = privacyHits(file, readText(root, file));
    if (found.length > 0) hits.set(file, found);
  }
  return hits;
}

export interface InstructionDocSummary {
  referenceFiles: number;
  staleBacklog: number;
  privacyFiles: number;
  privacyBacklogLines: number;
  scriptsBase: string;
  dependencies: number;
  notices: string[];
}

/** Runs items 7, 4 and 11; throws one error listing every failure. */
export function runInstructionDocChecks(root: string, markdownFiles: readonly string[]): InstructionDocSummary {
  const tracked = trackedFiles(root);
  const referenceFiles = referenceCheckedFiles(markdownFiles, tracked);
  const errors: string[] = [];
  const notices: string[] = [];

  const { violations, checkedFiles } = collectReferenceViolations({ root, tracked, referenceFiles });
  const staleBacklog = JSON.parse(readText(root, STALE_REFERENCE_BACKLOG_PATH)) as ReferenceBacklog;
  const staleFailures = referenceBacklogFailures(violations, staleBacklog, checkedFiles);
  if (staleFailures.length > 0) {
    errors.push(
      `Stale references in instruction Markdown (anchors, backticked repo paths, npm run names). `
      + `The backlog ${STALE_REFERENCE_BACKLOG_PATH} may only shrink:`,
      ...staleFailures,
    );
  }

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
    scripts?: Record<string, string>;
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
    optionalDependencies?: Record<string, string>;
    peerDependencies?: Record<string, string>;
  };
  const base = readBaseScripts(root);
  let scriptsBase: string;
  if (base.status === 'ok') {
    scriptsBase = `${base.ref}@${base.commit.slice(0, 12)}`;
    const allowances = parseScriptAllowances(readText(root, PACKAGE_SCRIPT_ALLOWANCES_PATH));
    const { failures, consumed } = scriptAdditivity(base.scripts, headPackage.scripts ?? {}, allowances);
    if (failures.length > 0) {
      errors.push(
        `package.json scripts are additive: every script at the merge base (${scriptsBase}) must keep its exact value. `
        + 'Docs, CI, the fleet and credential-absence tests reach scripts by name. For a deliberate change add '
        + `{script, from, to, reason} to ${PACKAGE_SCRIPT_ALLOWANCES_PATH}:`,
        ...failures,
      );
    }
    for (const entry of consumed) {
      notices.push(`Package-script allowance for "${entry.script}" matches no change against ${scriptsBase}; delete it once landed.`);
    }
  } else {
    scriptsBase = `skipped (${base.reason})`;
    notices.push(`Package-script additivity skipped: ${base.reason}.`);
  }

  const policy = parseDependencyPolicy(readText(root, DEPENDENCY_POLICY_PATH));
  const dependencyFailures = dependencyPolicyFailures(headPackage, policy);
  if (dependencyFailures.length > 0) {
    errors.push(`Dependency policy (${DEPENDENCY_POLICY_PATH}):`, ...dependencyFailures);
  }

  if (errors.length > 0) throw new Error(errors.join('\n'));
  return {
    referenceFiles: checkedFiles.length,
    staleBacklog: Object.values(staleBacklog).reduce((sum, keys) => sum + keys.length, 0),
    privacyFiles: privacyFiles.length,
    privacyBacklogLines: Object.values(privacyBacklog).reduce((sum, count) => sum + count, 0),
    scriptsBase,
    dependencies: Object.keys(policy.allowed).length,
    notices,
  };
}
