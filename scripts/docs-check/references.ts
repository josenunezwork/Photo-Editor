/**
 * Stale-reference and privacy checks for instruction Markdown (docs:check).
 *
 * Pure functions: the caller supplies file text, the tracked-file list and the
 * package scripts, so the tests run on synthetic input with no repository walk.
 *
 * - Anchors: `[x](#frag)` and `[x](file.md#frag)` must name a heading (GitHub
 *   slug) or an explicit `id=`/`name=` anchor in the target Markdown.
 * - Paths: an inline-code span that is exactly a repo path under src/, scripts/,
 *   tests/ or docs/ with a source or Markdown extension must be a tracked file.
 * - npm scripts: `npm run <name>` must name a package.json script.
 * - Privacy: no absolute home paths and no private key-wrapper location in any
 *   tracked text file (Markdown, JSON, code, YAML, ...) or generated agent-kit
 *   text. Generic placeholder accounts that redaction tests and examples use
 *   (`/Users/dev`, `/Users/person`, ...) are not home paths.
 *
 * Today's stale references sit in a backlog that may only shrink; privacy has
 * its own per-file count backlog that may only shrink (see the ADR draft).
 */
import { posix } from 'node:path';

export type ReferenceKind = 'anchor' | 'path' | 'npm-run';

export interface ReferenceViolation {
  file: string;
  kind: ReferenceKind;
  /** Stable text recorded in the backlog, e.g. `path src/foo.ts`. */
  key: string;
}

/** Files whose `npm run` mentions are historical by design and are not checked. */
export const NPM_RUN_EXEMPT_PREFIXES = ['docs/plan/', 'docs/evidence/', '.codex/'] as const;
export const NPM_RUN_EXEMPT_FILES = ['CHANGELOG.md'] as const;

export function npmRunChecked(file: string): boolean {
  return !NPM_RUN_EXEMPT_FILES.includes(file as (typeof NPM_RUN_EXEMPT_FILES)[number])
    && !NPM_RUN_EXEMPT_PREFIXES.some((prefix) => file.startsWith(prefix));
}

/**
 * Dated records. They may name a document that was later retired (the 2026-12-06 playbook prune deleted several);
 * rewriting the record would falsify it. Their source-file citations are still checked.
 */
export const HISTORICAL_RECORD_PREFIXES = ['docs/plan/', 'docs/adr/', 'docs/evidence/', '.codex/'] as const;

export function retiredDocumentCitationAllowed(file: string, path: string): boolean {
  return path.startsWith('docs/') && path.endsWith('.md')
    && HISTORICAL_RECORD_PREFIXES.some((prefix) => file.startsWith(prefix));
}

export const REPO_PATH_PATTERN = /^(src|scripts|tests|docs)\/\S+\.(ts|tsx|mjs|md|json)$/u;
/** Placeholder or glob characters mark a pattern, not a concrete path. */
const PATH_PLACEHOLDER = /[*<>{}$…[\]|]/u;

/**
 * Placeholder account names after `/Users/` that are not anyone's home: the
 * hostile inputs of redaction tests and generic examples. `owner-…` and
 * `private-…` sentinels count too. Any other name is a home path.
 */
export const PLACEHOLDER_HOME_NAMES = ['alice', 'dev', 'example', 'person', 'shop', 'test', 'SENTINEL', 'owner', 'private'] as const;
const PLACEHOLDER_HOME = /^(?:alice|dev|example|person|shop|test|SENTINEL|(?:owner|private)(?:-[\w-]+)?)(?![\w.-])/u;
const HOME_PATH = /\/Users\/(?=[\w.-])/gu;

/**
 * The sandbox encodes a home folder as `-Users-<account>-` in its temp paths. `USER` is the neutral form the
 * scrub writes; the other placeholders are those of `PLACEHOLDER_HOME_NAMES`.
 */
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

/** Removes fenced code blocks, keeping line count so reports stay aligned. */
export function withoutFencedCode(markdown: string): string {
  const lines = markdown.split('\n');
  let fence: string | null = null;
  return lines.map((line) => {
    const marker = line.match(/^\s{0,3}(`{3,}|~{3,})/u)?.[1];
    if (fence === null && marker) {
      fence = marker[0]!.repeat(marker.length);
      return '';
    }
    if (fence !== null) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length) fence = null;
      return '';
    }
    return line;
  }).join('\n');
}

/** GitHub's heading slug (github-slugger): lowercase, drop punctuation, spaces to hyphens. */
export function githubSlug(heading: string): string {
  return heading
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '')
    .replace(/ /gu, '-');
}

function headingText(raw: string): string {
  return raw
    .replace(/\s+#+\s*$/u, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/gu, '$1')
    .replace(/<[^>]+>/gu, '')
    .trim();
}

/** Every anchor a Markdown file defines: heading slugs (with -1, -2 suffixes) and explicit ids. */
export function markdownAnchors(markdown: string): Set<string> {
  const anchors = new Set<string>();
  const seen = new Map<string, number>();
  const prose = withoutFencedCode(markdown);
  for (const match of prose.matchAll(/^\s{0,3}#{1,6}\s+(.+)$/gmu)) {
    const base = githubSlug(headingText(match[1] ?? ''));
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    anchors.add(count === 0 ? base : `${base}-${count.toString()}`);
  }
  for (const match of markdown.matchAll(/<[a-z][^>]*?\b(?:id|name)="([^"]+)"/giu)) {
    anchors.add(match[1]!);
  }
  return anchors;
}

export interface AnchorReference {
  /** Repository-relative Markdown file the anchor must exist in. */
  target: string;
  fragment: string;
}

/** `#fragment` links in prose that point into a Markdown file (same file or `*.md`). */
export function anchorReferences(file: string, markdown: string): AnchorReference[] {
  const references: AnchorReference[] = [];
  const prose = withoutFencedCode(markdown).replace(/`[^`\n]*`/gu, '');
  const pattern = /\]\((?:<([^>]+)>|([^\s)]+))(?:\s+(?:"[^"]*"|'[^']*'))?\)/gu;
  for (const match of prose.matchAll(pattern)) {
    const raw = (match[1] ?? match[2] ?? '').trim();
    const hashAt = raw.indexOf('#');
    if (hashAt < 0 || /^[a-z][a-z\d+.-]*:/iu.test(raw) || raw.startsWith('/')) continue;
    const pathPart = raw.slice(0, hashAt);
    const fragment = decodeURIComponent(raw.slice(hashAt + 1));
    if (!fragment) continue;
    if (pathPart && !pathPart.toLowerCase().endsWith('.md')) continue;
    const target = pathPart
      ? posix.normalize(posix.join(posix.dirname(file), decodeURIComponent(pathPart)))
      : file;
    references.push({ target, fragment });
  }
  return references;
}

/** Inline-code spans that are exactly a concrete repo path. */
export function backtickedRepoPaths(markdown: string): string[] {
  const paths = new Set<string>();
  for (const match of markdown.matchAll(/`([^`\n]+)`/gu)) {
    const candidate = match[1]!.trim();
    if (PATH_PLACEHOLDER.test(candidate)) continue;
    if (REPO_PATH_PATTERN.test(candidate)) paths.add(candidate);
  }
  return [...paths].sort();
}

/** Script names after `npm run`, prose and code blocks alike. */
export function npmRunNames(markdown: string): string[] {
  const names = new Set<string>();
  for (const match of markdown.matchAll(/\bnpm run ([A-Za-z0-9][\w:.-]*)/gu)) {
    names.add(match[1]!.replace(/[.:,;-]+$/u, ''));
  }
  return [...names].sort();
}

export interface ReferenceCheckInput {
  file: string;
  markdown: string;
  /** Only path references are checked (e.g. `.codex/README.md`). */
  pathsOnly?: boolean;
}

export interface ReferenceContext {
  /** Tracked files; the runner also accepts a not-yet-committed file that exists at that exact path. */
  trackedFiles: Pick<ReadonlySet<string>, 'has'>;
  scripts: ReadonlySet<string>;
  /** Markdown text by repository path, for anchor targets; missing means unreadable. */
  readMarkdown: (path: string) => string | undefined;
}

export function referenceViolations(
  inputs: readonly ReferenceCheckInput[],
  context: ReferenceContext,
): ReferenceViolation[] {
  const anchorCache = new Map<string, Set<string> | null>();
  const anchorsOf = (path: string): Set<string> | null => {
    if (!anchorCache.has(path)) {
      const text = context.readMarkdown(path);
      anchorCache.set(path, text === undefined ? null : markdownAnchors(text));
    }
    return anchorCache.get(path)!;
  };

  const violations: ReferenceViolation[] = [];
  for (const { file, markdown, pathsOnly = false } of inputs) {
    const seen = new Set<string>();
    const add = (kind: ReferenceKind, key: string): void => {
      if (seen.has(key)) return;
      seen.add(key);
      violations.push({ file, kind, key });
    };
    for (const path of backtickedRepoPaths(markdown)) {
      if (!context.trackedFiles.has(path) && !retiredDocumentCitationAllowed(file, path)) add('path', `path ${path}`);
    }
    if (pathsOnly) continue;
    for (const { target, fragment } of anchorReferences(file, markdown)) {
      // A missing target file is the link checker's failure; only judge anchors in files that exist.
      const anchors = anchorsOf(target);
      if (anchors && !anchors.has(fragment) && !anchors.has(fragment.toLowerCase())) {
        add('anchor', `anchor ${target === file ? '' : target}#${fragment}`);
      }
    }
    if (npmRunChecked(file)) {
      for (const name of npmRunNames(markdown)) {
        if (!context.scripts.has(name)) add('npm-run', `npm-run ${name}`);
      }
    }
  }
  return violations;
}

/** Backlog of stale references that exist today: file → exact keys. It may only shrink. */
export type ReferenceBacklog = Readonly<Record<string, readonly string[]>>;

export function referenceBacklogFailures(
  violations: readonly ReferenceViolation[],
  backlog: ReferenceBacklog,
  checkedFiles: readonly string[],
): string[] {
  const found = new Map<string, Set<string>>();
  for (const { file, key } of violations) {
    if (!found.has(file)) found.set(file, new Set());
    found.get(file)!.add(key);
  }
  const failures: string[] = [];
  for (const [file, keys] of [...found].sort(([a], [b]) => a.localeCompare(b))) {
    const allowed = new Set(backlog[file] ?? []);
    const added = [...keys].filter((key) => !allowed.has(key)).sort();
    if (added.length > 0) failures.push(`  - ${file}: new stale reference(s): ${added.join('; ')}`);
  }
  for (const [file, keys] of Object.entries(backlog).sort(([a], [b]) => a.localeCompare(b))) {
    if (!checkedFiles.includes(file)) {
      failures.push(`  - ${file}: in the backlog but no longer a checked file. Delete the entry.`);
      continue;
    }
    const present = found.get(file) ?? new Set<string>();
    const fixed = keys.filter((key) => !present.has(key));
    if (fixed.length > 0) {
      failures.push(`  - ${file}: fixed, so remove from the backlog: ${fixed.join('; ')}`);
    }
  }
  return failures;
}

/** Lines that contain a privacy pattern, as `file:line`. */
export function privacyHits(file: string, text: string): string[] {
  // Almost no file has one, so most texts are read once whole instead of once per line.
  if (!PRIVACY_PATTERNS.some((pattern) => pattern.test(text))) return [];
  const hits: string[] = [];
  text.split('\n').forEach((line, index) => {
    if (PRIVACY_PATTERNS.some((pattern) => pattern.test(line))) hits.push(`${file}:${(index + 1).toString()}`);
  });
  return hits;
}

/** Files that can never sit in the privacy backlog: they are fixed and must stay clean. */
export const PRIVACY_ZERO_PREFIXES = ['automation-agent-kit/', '.claude/', 'AGENTS.md', 'CLAUDE.md', 'README.md'] as const;

/** Privacy backlog: file → number of leaking lines today. It may only shrink, to zero. */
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
