/**
 * `comments:check` — the mechanical arms of AGENTS.md § Comment conventions.
 *
 * The TRIM1 audit found that comments are not too many; a specific few are
 * WRONG: citations to lines that now hold other code, JSDoc that drifted off
 * its declaration, scratch paths that no longer exist, round chronicle, defect
 * narration in the present perfect, and house terms the glossary never defined.
 * The trim lanes fixed those. These rules keep them fixed.
 *
 * The one contract a reader cannot infer: every rule reads COMMENT TEXT ONLY —
 * `commentTextByLine` is the inverse of `check-ui-contract`'s `skipComments`
 * blanking, so a rule can never fire on a string literal or on live code, and a
 * rule may be written in the very notation it bans. `eslint-disable … -- reason`
 * lines are exempt from every line rule: CLAUDE.md forbids deleting that reason,
 * so a gate must never demand it be edited.
 *
 * Fail direction: each rule carries its own per-file backlog of what the trim
 * left, checked BOTH ways (`scripts/check-ui-contract.ts` § "Rules 14 and 16
 * carry a two-way ratchet"). A file that rises fails; a file that falls below
 * its recorded number also fails until the entry is lowered in the same commit.
 * A file absent from a backlog must be at zero.
 *
 * Pointer: `.codex/trim1-20260916-comment-conventions.md` § Wave 3 states the
 * seven rules and why rule 4 may never be widened to inline tags; the fixtures
 * that pin each rule are in `check-comment-conventions.test.ts`.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = join(import.meta.dirname ?? __dirname, '..');
const SCANNED_ROOTS = ['src', 'scripts'] as const;
const SCANNED_EXTENSIONS = /\.(?:ts|tsx|mjs|js)$/;
const TEST_FILE = /\.test\.(?:ts|tsx|mjs|js)$/;

/**
 * The one file the rules do not read: this one.
 *
 * Every rule here is a pattern that must be written down in prose to be
 * explainable, and `check-ui-contract`'s `blankBlockComments` records what
 * happens otherwise — a guard that fires on its own documentation teaches
 * people to delete the explanation. The rules are comment-text rules, so the
 * `skipComments` escape it uses is not available; excluding the definition site
 * is. Its fixtures live in the test file, which is already out of scope.
 */
const SELF = 'scripts/check-comment-conventions.ts';

export interface Violation {
  file: string;
  line: number;
  rule: string;
  excerpt: string;
}

export interface CommentRule {
  /** The rule's number in the spec, printed as `rule N` so a report is greppable. */
  id: number;
  rule: string;
  /** A line rule reads one line of comment text. Rules 1, 2, 4 and 5. */
  pattern?: RegExp;
  /**
   * A structural rule reads the whole file instead. Only rule 3 sets it, and a
   * rule sets exactly one of the two: `collectCommentViolations` runs the scan
   * in place of the line loop and ratchets its hits through the same backlog.
   */
  scan?: (file: string, source: string) => Violation[];
  /**
   * Match the ORIGINAL line rather than its comment text. Only rule 4 sets it:
   * "a bare round tag as the line's entire content" is a statement about the
   * whole line, including its `//`.
   */
  wholeLine?: boolean;
  /** This rule's own per-file backlog: an EXACT expected count per file. */
  backlog?: Readonly<Record<string, number>>;
}

/**
 * Comment text, line by line, with code and string literals blanked out.
 *
 * The scanner tracks quotes and both comment forms in one pass, so a `//`
 * inside a URL string and a `/*` inside a regex-looking literal stay code. The
 * safe direction is the one it takes on anything it cannot decide: unrecognised
 * text stays CODE, which costs a missed violation rather than a false one on a
 * line nobody can fix.
 */
export function commentTextByLine(source: string): string[] {
  const lines = source.split('\n');
  const out: string[] = lines.map(() => '');
  let inBlock = false;
  for (let row = 0; row < lines.length; row += 1) {
    const line = lines[row] ?? '';
    let comment = '';
    let quote: string | null = null;
    for (let i = 0; i < line.length; i += 1) {
      const character = line[i];
      if (inBlock) {
        if (character === '*' && line[i + 1] === '/') {
          comment += '*/';
          inBlock = false;
          i += 1;
        } else {
          comment += character;
        }
        continue;
      }
      if (quote !== null) {
        if (character === '\\') { i += 1; continue; }
        if (character === quote) quote = null;
        continue;
      }
      if (character === "'" || character === '"' || character === '`') { quote = character; continue; }
      if (character === '/' && line[i + 1] === '/') {
        comment += line.slice(i);
        break;
      }
      if (character === '/' && line[i + 1] === '*') {
        comment += '/*';
        inBlock = true;
        i += 1;
      }
    }
    out[row] = comment;
  }
  return out;
}

/**
 * `eslint-disable … -- reason` is mandated prose that may never be deleted
 * (CLAUDE.md, and the TRIM1 preamble's rule 4). A line rule that fired on one
 * would be asking an author to break that rule to go green, so no line rule
 * reads these lines at all.
 */
const ESLINT_DIRECTIVE = /eslint-(?:disable|enable)/;

export const CITATION_RULE =
  'rule 1 — cite source by symbol or quoted phrase, never `file.ts:NNN`: the line moves and the '
  + 'citation rots silently. Name the file and the symbol instead (AGENTS.md § Comment conventions).';

/** `foo.ts:12`, `src/a/b.tsx:120-140`, `x.mjs#:9`. A bare filename is allowed. */
export const CITATION_PATTERN = /\b[\w./-]+\.(?:ts|tsx|mjs|js)#?:\d+/;

export const SCRATCH_PATH_RULE =
  'rule 2 — `/tmp` and `/private/tmp` paths do not survive the session that wrote them. '
  + 'Point at the committed evidence directory or the spec instead.';

export const SCRATCH_PATH_PATTERN = /(?:^|[^\w-])\/(?:private\/)?tmp\//;

export const ROUND_TAG_RULE =
  'rule 4 — a bare round or lane tag is the comment\'s whole content and says nothing a reader can '
  + 'use. Name the module, the ADR or the contract (AGENTS.md § Comment conventions). '
  + 'This rule is deliberately NOT widened to inline tag prefixes: two of those are test anchors.';

export const ROUND_TAG_PATTERN =
  /^\s*\/\/\s*(?:IMP|AX|CR|CC|DT|UX|GR|QR|R|TSP|PERF|HUNT|NAV|RF|SHAPE|TRIM)\d+[a-z]?(?: lane [A-Z])?\s*$/;

export const DEFECT_NARRATION_RULE =
  'rule 5 — a comment states what is true now, not the defect the code already fixes. Say what '
  + 'the mechanism is and what breaks if it changes (AGENTS.md § Comment conventions).';

export const DEFECT_NARRATION_PATTERN =
  /\b(?:has|had|have) been (?:rendering|showing|failing|silently)|\bit used to be\b|\bBefore (?:IMP|CR|AX|UX|QR)\d+/;

export const ORPHANED_JSDOC_RULE =
  'rule 3 — this `/**` block is closed and the very next line opens another `/**`, so nothing but a '
  + 'second doc comment stands between it and the declaration below: tooling surfaces only the '
  + 'second block. Move it onto the declaration it describes. If the two really are a module header '
  + 'and the first declaration\'s own doc, put a blank line between them.';

/**
 * The eleven house terms of `docs/GLOSSARY.md` § Mechanical vocabulary.
 *
 * The list is here and the ROWS are in the glossary: that is what makes the
 * rule a ratchet rather than a tautology. Delete a row and every comment using
 * that word goes red, which is the only way "a house term is either a glossary
 * row or spelled out on first use" can be enforced mechanically.
 */
export const MECHANICAL_VOCABULARY = [
  'fence', 'mint', 'seat', 'seam', 'lease', 'audition',
  'peek', 'speculative', 'plane', 'carrier', 'quarantine',
] as const;

const MECHANICAL_VOCABULARY_HEADING = '## Mechanical vocabulary';

/** Terms from `MECHANICAL_VOCABULARY` that the glossary table no longer defines. */
export function undefinedVocabulary(glossarySource: string): string[] {
  const start = glossarySource.indexOf(MECHANICAL_VOCABULARY_HEADING);
  if (start < 0) {
    throw new Error(
      `check-comment-conventions: docs/GLOSSARY.md has no "${MECHANICAL_VOCABULARY_HEADING}" section. `
      + 'The eleven mechanical terms are defined there; rule 6 reads its rows.',
    );
  }
  const nextHeading = glossarySource.indexOf('\n## ', start + 1);
  const table = glossarySource.slice(start, nextHeading < 0 ? undefined : nextHeading);
  const defined = new Set(
    [...table.matchAll(/^\|\s*([A-Za-z][\w-]*)\s*\|/gmu)].map((match) => (match[1] ?? '').toLowerCase()),
  );
  return MECHANICAL_VOCABULARY.filter((term) => !defined.has(term));
}

export function vocabularyRule(term: string): string {
  return `rule 6 — \`${term}\` is a house term used in source comments and docs/GLOSSARY.md `
    + '§ Mechanical vocabulary no longer has a row for it. Restore the row (the row is the fix), '
    + 'or spell the term out on first use in every file that uses it.';
}

/**
 * Rule 3 is structural, not a line pattern.
 *
 * The audit found its five verified orphans by scanning for a block terminator
 * IMMEDIATELY followed by a `/**`, and that adjacency is the whole rule: b4's wider
 * "next non-blank line" scan returned 16 candidates of which 13 were ordinary
 * module headers, so a blank-line-tolerant rule would fire on the commonest
 * legitimate shape in the tree and teach authors to delete headers. A blank
 * line is the declared separator; two touching blocks are the drift artefact.
 */
export function orphanedJsDocViolations(file: string, source: string): Violation[] {
  const lines = source.split('\n');
  const violations: Violation[] = [];
  let openedAt: number | null = null;
  for (let i = 0; i < lines.length; i += 1) {
    const text = (lines[i] ?? '').trim();
    if (openedAt === null) {
      if (!text.startsWith('/**')) continue;
      openedAt = i;
      if (!text.endsWith('*/') || text === '/**') continue;
    } else if (!text.endsWith('*/')) {
      continue;
    }
    // The block that opened at `openedAt` closes on this line.
    if ((lines[i + 1] ?? '').trim().startsWith('/**')) {
      violations.push({
        file,
        line: openedAt + 1,
        rule: ORPHANED_JSDOC_RULE,
        excerpt: (lines[openedAt] ?? '').trim().slice(0, 120),
      });
    }
    openedAt = null;
  }
  return violations;
}

export const DIRECTIVE_REASON_RULE =
  'rule 7 — an `eslint-disable*` directive must carry its reason: ` -- <why this is safe>`. '
  + 'A bare directive gives the next reader nothing to judge it by, and a reasonless one is the first '
  + 'to be deleted to make lint pass. Add the reason; never delete the directive to avoid writing it.';

/** A directive is the comment's own first words, so prose that merely mentions one is not read. */
const DIRECTIVE_COMMENT = /^(?:\/\/|\/\*+)\s*eslint-disable(?:-next-line|-line)?(?![\w-])/;
const DIRECTIVE_REASON = /\s--\s+\S/;

/**
 * Rule 7 is structural: it needs the comment text of every line. Only `disable`
 * forms are read (`eslint-enable` closes a region and needs no justification).
 * A reason on a later line of a multi-line block directive is not seen, so write
 * the reason on the directive's own line.
 */
export function directiveReasonViolations(file: string, source: string): Violation[] {
  const original = source.split('\n');
  const violations: Violation[] = [];
  commentTextByLine(source).forEach((comment, i) => {
    const text = comment.trim();
    if (!DIRECTIVE_COMMENT.test(text) || DIRECTIVE_REASON.test(text)) return;
    violations.push({ file, line: i + 1, rule: DIRECTIVE_REASON_RULE, excerpt: (original[i] ?? '').trim().slice(0, 120) });
  });
  return violations;
}

export const DELETED_DIRECTIVE_RULE =
  'rule 8 — an `eslint-disable*` directive was deleted but the line it covered is unchanged. Deleting the '
  + 'directive does not make the code pass lint; it hides the reason it was there. Fix the code the '
  + 'directive covered, or restore the directive with its reason (CLAUDE.md: never delete one to go green).';

interface DirectiveSite {
  directive: string;
  next: string;
  line: number;
}

function directiveSites(source: string): DirectiveSite[] {
  const lines = source.split('\n');
  const sites: DirectiveSite[] = [];
  commentTextByLine(source).forEach((comment, i) => {
    if (!DIRECTIVE_COMMENT.test(comment.trim())) return;
    const next = (lines[i + 1] ?? '').trim();
    sites.push({ directive: comment.trim(), next, line: i + 1 });
  });
  return sites;
}

/**
 * Rule 8 compares two versions of one file. A directive site is the pair
 * (directive text, the trimmed line after it); a site in `before` with no
 * identical site in `after`, whose covered line is still a line of `after`,
 * is a deletion that left the flagged code in place. Moved code keeps its
 * directive and so pairs up; deleted code takes its covered line with it.
 */
export function deletedDirectiveViolations(file: string, before: string, after: string): Violation[] {
  const key = (site: DirectiveSite): string => `${site.directive}\n${site.next}`;
  const remaining = new Map<string, number>();
  for (const site of directiveSites(after)) remaining.set(key(site), (remaining.get(key(site)) ?? 0) + 1);
  const afterLines = new Set(after.split('\n').map((line) => line.trim()));
  const violations: Violation[] = [];
  for (const site of directiveSites(before)) {
    const left = remaining.get(key(site)) ?? 0;
    if (left > 0) {
      remaining.set(key(site), left - 1);
      continue;
    }
    if (site.next === '' || !afterLines.has(site.next)) continue;
    violations.push({ file, line: site.line, rule: DELETED_DIRECTIVE_RULE, excerpt: site.directive.slice(0, 120) });
  }
  return violations;
}

export interface FileChange {
  file: string;
  before: string;
  after: string;
}

export function collectDeletedDirectives(changes: readonly FileChange[]): Violation[] {
  return changes
    .filter(({ file }) => file !== SELF && SCANNED_EXTENSIONS.test(file) && !TEST_FILE.test(file))
    .flatMap(({ file, before, after }) => deletedDirectiveViolations(file, before, after));
}

function git(args: string[], cwd: string): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
}

/** The text of each `<commit>:<path>` through one git process; null where the commit has no such file. */
export function blobTexts(specs: readonly string[], cwd: string): (string | null)[] {
  if (specs.length === 0) return [];
  const out = execFileSync('git', ['cat-file', '--batch'], {
    cwd, input: `${specs.join('\n')}\n`, maxBuffer: 256 * 1024 * 1024, stdio: ['pipe', 'pipe', 'ignore'],
  });
  let at = 0;
  return specs.map((spec) => {
    const end = out.indexOf(10, at);
    const header = out.toString('utf8', at, end);
    at = end + 1;
    if (header === `${spec} missing`) return null;
    const size = Number(/ blob (\d+)$/u.exec(header)?.[1] ?? Number.NaN);
    if (!Number.isSafeInteger(size)) throw new Error(`git cat-file: unexpected answer for ${spec}: ${header}`);
    const text = out.toString('utf8', at, at + size);
    at += size + 1;
    return text;
  });
}

/**
 * The files changed since the merge base of `base` (default `GATE_BASE`, then
 * `origin/main`), with their old and new text. Returns null when the base cannot
 * be resolved, so a shallow clone skips rule 8 rather than failing on a fact it
 * cannot establish.
 */
export function readChangesSinceBase(
  repositoryRoot = ROOT,
  base = process.env.GATE_BASE ?? 'origin/main',
): FileChange[] | null {
  let mergeBase: string;
  try {
    mergeBase = git(['merge-base', base, 'HEAD'], repositoryRoot).trim();
  } catch {
    return null;
  }
  const names = git(['diff', '--name-only', '--no-renames', mergeBase, '--', 'src', 'scripts'], repositoryRoot)
    .split('\n').filter((name) => SCANNED_EXTENSIONS.test(name));
  const committed = blobTexts(names.map((name) => `${mergeBase}:${name}`), repositoryRoot);
  return names.map((file, index) => {
    const before = committed[index] ?? '';   // absent: an added file
    let after = '';
    try { after = readFileSync(join(repositoryRoot, file), 'utf8'); } catch { /* deleted file */ }
    return { file, before, after };
  });
}

/**
 * The per-file backlogs: what the six trim lanes left behind, measured on the
 * fully merged tree they landed on. Every entry is a site a lane read and kept,
 * or a site outside any lane's ownership. Lower an entry in the same commit
 * that clears it — the ratchet fails in both directions.
 */

/**
 * Rule 1's residue. Each of these names a real line in another file and was
 * kept by the lane that read it because the citation is the argument (a measured
 * width, a constructor the comment mirrors). New citations use a symbol name.
 */
export const CITATION_BACKLOG: Readonly<Record<string, number>> = {
  'scripts/check-bundle-budget.ts': 1,
  'scripts/provider-cassette-io.ts': 1,
  'scripts/smoke-hosted-deployment.ts': 1,
  'src/engine/blendReference.ts': 1,
  'src/lib/automation/provider/providerCassette.ts': 4,
  'src/lib/automation/studio/council/designCouncilRoles.ts': 1,
  'src/ui/layout/CommandPalette.tsx': 1,
  'src/ui/panels/HistoryPanel.tsx': 1,
  'src/ui/primitives/ToggleGroup.tsx': 1,
};

/** Rule 4's residue: two lane tags in a types file, outside the trim lanes' buckets. */
export const ROUND_TAG_BACKLOG: Readonly<Record<string, number>> = {
  'src/ui/automation/agentRun/workspace/types.ts': 2,
};

/**
 * Rule 5's residue. `CanvasView.tsx` states what IS optional and contrasts it
 * with what is not; the clause is the contract, not a defect report.
 * `GoalComposer.tsx` records why the field carries a visible label rather than
 * a placeholder alone — an accessibility argument, and the only statement of it.
 */
export const DEFECT_NARRATION_BACKLOG: Readonly<Record<string, number>> = {
  'src/ui/canvas/CanvasView.tsx': 1,
};

export const SCRATCH_PATH_BACKLOG: Readonly<Record<string, number>> = {};

/**
 * Rule 3's residue. The trim lanes moved the five orphans the audit verified;
 * these sixteen files still stack two `/**` blocks with no line between them.
 * Each is either a module header that wants a blank line under it or a doc that
 * belongs on a declaration further down — both are one-line repairs, and the
 * ratchet means no seventeenth joins them.
 */
export const ORPHANED_JSDOC_BACKLOG: Readonly<Record<string, number>> = {
  'src/lib/automation/agent/execution/agentExactStoreCommand.ts': 1,
  'src/lib/automation/agent/project/agentProjectLookGrant.ts': 1,
  'src/lib/automation/agent/run/agentRunPlan.ts': 1,
  'src/lib/hosted/syncEngine.ts': 1,
  'src/lib/pixelOps/lutCube.ts': 1,
  'src/model/Layer.ts': 1,
  'src/state/editorStore.ts': 1,
  'src/ui/automation/agentRun/workspace/types.ts': 1,
  'src/ui/canvas/agent/agentSelectionCoverageCompute.ts': 1,
};

/**
 * Rule 7's residue: `eslint-disable` directives written before the reason was
 * mandatory. Add ` -- reason` to each and lower the entry in the same commit.
 */
export const DIRECTIVE_REASON_BACKLOG: Readonly<Record<string, number>> = {
  'src/engine/boundedGeometryCheckpoint.ts': 1,
  'src/lib/automation/agent/run/agentRunReceipt.ts': 1,
  'src/lib/text/text.legacy.fixture.ts': 1,
  'src/ui/automation/agentRun/creative/partner/host/CreativePartnerWorkspaceHost.tsx': 2,
  'src/ui/automation/agentRun/generalImage/GeneralImageTaskEntry.tsx': 4,
  'src/ui/automation/agentRun/generalImage/GeneralImageTaskPanel.tsx': 7,
  'src/ui/projects/families-lazy/ProjectProductFamiliesGrid.tsx': 1,
};

export function buildRules(): CommentRule[] {
  return [
    { id: 1, rule: CITATION_RULE, pattern: CITATION_PATTERN, backlog: CITATION_BACKLOG },
    { id: 2, rule: SCRATCH_PATH_RULE, pattern: SCRATCH_PATH_PATTERN, backlog: SCRATCH_PATH_BACKLOG },
    { id: 3, rule: ORPHANED_JSDOC_RULE, scan: orphanedJsDocViolations, backlog: ORPHANED_JSDOC_BACKLOG },
    { id: 4, rule: ROUND_TAG_RULE, pattern: ROUND_TAG_PATTERN, wholeLine: true, backlog: ROUND_TAG_BACKLOG },
    { id: 7, rule: DIRECTIVE_REASON_RULE, scan: directiveReasonViolations, backlog: DIRECTIVE_REASON_BACKLOG },
    {
      id: 5,
      rule: DEFECT_NARRATION_RULE,
      pattern: DEFECT_NARRATION_PATTERN,
      backlog: DEFECT_NARRATION_BACKLOG,
    },
  ];
}

export interface SourceFile {
  file: string;
  source: string;
}

/**
 * Hold a backlogged rule's hits until every file is read, then compare counts
 * per file in both directions — the shape `collectViolations` in
 * `scripts/check-ui-contract.ts` uses for rules 13-16.
 */
function applyBacklog(
  backlog: Readonly<Record<string, number>>,
  found: ReadonlyMap<string, Violation[]>,
  label: string,
): Violation[] {
  const violations: Violation[] = [];
  for (const [file, hits] of found) {
    const allowed = backlog[file] ?? 0;
    if (hits.length > allowed) violations.push(...hits.slice(allowed));
  }
  for (const [file, allowed] of Object.entries(backlog)) {
    const seen = found.get(file)?.length ?? 0;
    if (seen >= allowed) continue;
    violations.push({
      file,
      line: 1,
      rule: `${label} records ${allowed.toString()} site(s) here and only ${seen.toString()} remain. `
        + `Lower that entry to ${seen.toString()} (or delete it at zero) in the same commit that cleared them.`,
      excerpt: `backlog ratchet: ${allowed.toString()} recorded, ${seen.toString()} found`,
    });
  }
  return violations;
}

export function collectCommentViolations(
  files: readonly SourceFile[],
  glossarySource: string,
  rules: readonly CommentRule[] = buildRules(),
): Violation[] {
  const violations: Violation[] = [];
  const perRule = new Map<CommentRule, Map<string, Violation[]>>();
  for (const rule of rules) perRule.set(rule, new Map());

  const missingTerms = undefinedVocabulary(glossarySource);
  const vocabularyPatterns = missingTerms.map((term) => ({
    term,
    pattern: new RegExp(`\\b${term}(?:s|d|ed|ing)?\\b`, 'iu'),
  }));

  for (const { file, source } of files) {
    if (file === SELF) continue;
    const original = source.split('\n');
    const comments = commentTextByLine(source);
    for (const rule of rules) perRule.get(rule)?.set(file, rule.scan ? rule.scan(file, source) : []);

    original.forEach((text, i) => {
      const comment = comments[i] ?? '';
      if (comment === '' || ESLINT_DIRECTIVE.test(comment)) return;
      for (const rule of rules) {
        if (!rule.pattern?.test(rule.wholeLine ? text : comment)) continue;
        perRule.get(rule)?.get(file)?.push({
          file, line: i + 1, rule: rule.rule, excerpt: text.trim().slice(0, 120),
        });
      }
      for (const { term, pattern } of vocabularyPatterns) {
        if (!pattern.test(comment)) continue;
        violations.push({
          file, line: i + 1, rule: vocabularyRule(term), excerpt: text.trim().slice(0, 120),
        });
      }
    });
  }

  for (const rule of rules) {
    violations.push(
      ...applyBacklog(rule.backlog ?? {}, perRule.get(rule) ?? new Map(), `rule ${rule.id.toString()}'s backlog`),
    );
  }

  return violations.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.isFile() && SCANNED_EXTENSIONS.test(entry.name) && !TEST_FILE.test(entry.name)) out.push(full);
  }
  return out;
}

export function readScannedFiles(repositoryRoot = ROOT): SourceFile[] {
  return SCANNED_ROOTS.flatMap((directory) => walk(join(repositoryRoot, directory)))
    .map((full) => ({
      file: relative(repositoryRoot, full).replaceAll('\\', '/'),
      source: readFileSync(full, 'utf8'),
    }));
}

export function readGlossarySource(repositoryRoot = ROOT): string {
  return readFileSync(join(repositoryRoot, 'docs/GLOSSARY.md'), 'utf8');
}

function run(): void {
  const files = readScannedFiles();
  const violations = collectCommentViolations(files, readGlossarySource());
  const changes = readChangesSinceBase();
  if (changes === null) console.warn('check-comment-conventions: merge base unresolved, rule 8 skipped');
  else violations.push(...collectDeletedDirectives(changes));

  if (violations.length > 0) {
    console.error(`check-comment-conventions: ${violations.length.toString()} violation(s)\n`);
    for (const v of violations) {
      console.error(`  ${v.file}:${v.line.toString()}\n    ${v.rule}\n    ${v.excerpt}\n`);
    }
    process.exit(1);
  }

  console.log(
    `check-comment-conventions: clean (7 rules over ${files.length.toString()} non-test sources in `
    + `${SCANNED_ROOTS.join('/ and ')}/, comment text only)`,
  );
}

// CLI entrypoint (vite-node scripts/check-comment-conventions.ts). Vitest imports
// the pure pieces and drives them with fixtures instead.
if (!process.env.VITEST) run();
