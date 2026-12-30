/**
 * Privacy checks for tracked text files and the generated agent kit (docs:check).
 *
 * Pure functions: the caller supplies file text so tests run on synthetic input
 * with no repository walk.
 */

export const PLACEHOLDER_HOME_NAMES = ['alice', 'dev', 'example', 'person', 'shop', 'test', 'SENTINEL', 'owner', 'private'] as const;
const PLACEHOLDER_HOME = /^(?:alice|dev|example|person|shop|test|SENTINEL|(?:owner|private)(?:-[\w-]+)?)(?![\w.-])/u;
const HOME_PATH = /\/Users\/(?=[\w.-])/gu;

const ENCODED_HOME_PATH = /(?<![A-Za-z0-9])-Users-([A-Za-z0-9._]+)-/gu;
const PLACEHOLDER_ENCODED_HOME = /^(?:alice|dev|example|person|shop|test|SENTINEL|USER|(?:owner|private)(?:-[\w-]+)?)$/u;

function hasHomePath(line: string): boolean {
  for (const match of line.matchAll(HOME_PATH)) {
    if (!PLACEHOLDER_HOME.test(line.slice(match.index + match[0].length))) return true;
  }
  for (const match of line.matchAll(ENCODED_HOME_PATH)) {
    if (!PLACEHOLDER_ENCODED_HOME.test(match[1] ?? '')) return true;
  }
  return false;
}

export const PRIVACY_PATTERNS: readonly { test: (line: string) => boolean }[] = [
  { test: hasHomePath },
  /\.config\/ai-keys/u,
];

export function privacyHits(file: string, text: string): string[] {
  if (!PRIVACY_PATTERNS.some((pattern) => pattern.test(text))) return [];
  const hits: string[] = [];
  text.split('\n').forEach((line, index) => {
    if (PRIVACY_PATTERNS.some((pattern) => pattern.test(line))) hits.push(`${file}:${(index + 1).toString()}`);
  });
  return hits;
}

export const PRIVACY_ZERO_PREFIXES = ['automation-agent-kit/', '.claude/', 'AGENTS.md', 'CLAUDE.md', 'README.md'] as const;

export function privacyBacklogFailures(
  hitsByFile: ReadonlyMap<string, readonly string[]>,
  backlog: Readonly<Record<string, number>>,
): string[] {
  const failures: string[] = [];
  for (const [file, hits] of [...hitsByFile].sort(([a], [b]) => a.localeCompare(b))) {
    if (hits.length === 0) continue;
    const zero = PRIVACY_ZERO_PREFIXES.some((prefix) => file.startsWith(prefix));
    const allowed = zero ? 0 : (backlog[file] ?? 0);
    if (hits.length > allowed) {
      failures.push(
        `  - ${file}: ${hits.length.toString()} line(s) with a home path or private key-wrapper location, `
        + `${allowed.toString()} recorded: ${hits.join(', ')}. Describe it generically `
        + '("run the provider through your own key wrapper"; a placeholder for the path).',
      );
    }
  }
  for (const [file, allowed] of Object.entries(backlog).sort(([a], [b]) => a.localeCompare(b))) {
    if (PRIVACY_ZERO_PREFIXES.some((prefix) => file.startsWith(prefix))) {
      failures.push(`  - ${file}: may not be in the privacy backlog. Remove the entry and the leak.`);
      continue;
    }
    const found = hitsByFile.get(file)?.length ?? 0;
    if (found < allowed) {
      failures.push(
        `  - ${file}: ${allowed.toString()} recorded and ${found.toString()} remain. `
        + `Lower the privacy backlog entry to ${found.toString()} (delete it at zero) in the same commit.`,
      );
    }
  }
  return failures;
}
