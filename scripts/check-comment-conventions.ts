import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = join(import.meta.dirname ?? __dirname, '..');
const SCANNED_ROOTS = ['src', 'scripts'] as const;
const SCANNED_EXT = /\.(?:ts|tsx|mjs|js)$/;
const TEST_FILE = /\.test\.(?:ts|tsx|mjs|js)$/;
const SELF = 'scripts/check-comment-conventions.ts';
const HELD_OUT = /heldout|holdout|(?:^|\/)tests\/fixtures\/photos(?:\/|$)/iu;

const DIRECTIVE = /^(?:\/\/|\/\*+)\s*eslint-disable(?:-next-line|-line)?(?![\w-])/;
const DIRECTIVE_REASON = /\s--\s+\S/;
const PATH_REF = /(?<![\w./-])((?:(?:src|scripts|docs|tests|desktop|supabase|public)\/|@\/)[\w./-]+\.(?:ts|tsx|mjs|cjs|js|json|md|css|sql|py|sh|glsl|html|yml|yaml))(?![\w/-]|\.\w)/gu;
const SCRATCH_PATH = /(?:^|[^\w-])(\/(?:private\/)?tmp\/\S*)/gu;
const NPM_RUN = /\bnpm run ([A-Za-z0-9][\w:.-]*)/gu;

// Pre-existing sites under src/ left untouched while open branches land.
const DIRECTIVE_BACKLOG: Readonly<Record<string, number>> = {
  'src/engine/boundedGeometryCheckpoint.ts': 1,
  'src/lib/text/text.legacy.fixture.ts': 1,
  'src/ui/automation/agentRun/creative/partner/host/CreativePartnerWorkspaceHost.tsx': 2,
  'src/ui/automation/agentRun/generalImage/GeneralImageTaskEntry.tsx': 4,
  'src/ui/automation/agentRun/generalImage/GeneralImageTaskPanel.tsx': 7,
  'src/ui/projects/families-lazy/ProjectProductFamiliesGrid.tsx': 1,
};
const MISSING_REF_BACKLOG: Readonly<Record<string, number>> = { 'src/state/editorStore.ts': 1 };

export interface Violation { file: string; line: number; rule: string; excerpt: string; }
export interface SourceFile { file: string; source: string; }
export interface FileChange { file: string; before: string; after: string; }
export interface CheckContext { exists: (repoPath: string) => boolean; scripts: ReadonlySet<string>; }

export function commentTextByLine(source: string): string[] {
  let inBlock = false;
  return source.split('\n').map((line) => {
    let out = '', quote: string | null = null;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i]!;
      if (inBlock) { if (ch === '*' && line[i + 1] === '/') { out += '*/'; inBlock = false; i += 1; } else out += ch; continue; }
      if (quote !== null) { if (ch === '\\') i += 1; else if (ch === quote) quote = null; continue; }
      if (ch === "'" || ch === '"' || ch === '`') { quote = ch; continue; }
      if (ch === '/' && line[i + 1] === '/') return out + line.slice(i);
      if (ch === '/' && line[i + 1] === '*') { out += '/*'; inBlock = true; i += 1; }
    }
    return out;
  });
}

function directiveSites(source: string): { directive: string; next: string; line: number }[] {
  const lines = source.split('\n');
  return commentTextByLine(source).flatMap((comment, i) => {
    const directive = comment.trim();
    return DIRECTIVE.test(directive) ? [{ directive, next: (lines[i + 1] ?? '').trim(), line: i + 1 }] : [];
  });
}

export function deletedDirectiveViolations(file: string, before: string, after: string): Violation[] {
  const key = (s: { directive: string; next: string }): string => `${s.directive}\n${s.next}`;
  const remaining = new Map<string, number>();
  for (const s of directiveSites(after)) remaining.set(key(s), (remaining.get(key(s)) ?? 0) + 1);
  const afterLines = new Set(after.split('\n').map((l) => l.trim()));
  const out: Violation[] = [];
  for (const s of directiveSites(before)) {
    const left = remaining.get(key(s)) ?? 0;
    if (left > 0) { remaining.set(key(s), left - 1); continue; }
    if (s.next !== '' && afterLines.has(s.next)) {
      out.push({ file, line: s.line, rule: 'eslint-disable directive or reason deleted while covered line remains', excerpt: s.directive.slice(0, 120) });
    }
  }
  return out;
}

export function collectCommentViolations(
  files: readonly SourceFile[],
  ctx: CheckContext,
  backlogs: { directives?: Readonly<Record<string, number>>; refs?: Readonly<Record<string, number>> } = { directives: DIRECTIVE_BACKLOG, refs: MISSING_REF_BACKLOG },
): Violation[] {
  const out: Violation[] = [];
  for (const { file, source } of files) {
    if (file === SELF) continue;
    const lines = source.split('\n'), dirHits: Violation[] = [], refHits: Violation[] = [];
    commentTextByLine(source).forEach((comment, i) => {
      const text = comment.trim();
      if (!text) return;
      const excerpt = (lines[i] ?? '').trim().slice(0, 120);
      if (DIRECTIVE.test(text) && !DIRECTIVE_REASON.test(text)) dirHits.push({ file, line: i + 1, rule: 'eslint-disable must carry ` -- <reason>`', excerpt });
      for (const [, raw] of text.matchAll(PATH_REF)) {
        const resolved = raw!.startsWith('@/') ? `src/${raw!.slice(2)}` : raw!;
        if (!HELD_OUT.test(resolved) && !ctx.exists(resolved)) refHits.push({ file, line: i + 1, rule: `missing file in comment: ${raw!}`, excerpt });
      }
      for (const [, target] of text.matchAll(SCRATCH_PATH)) refHits.push({ file, line: i + 1, rule: `non-existent scratch path in comment: ${target!}`, excerpt });
      for (const [, raw] of text.matchAll(NPM_RUN)) {
        const name = raw!.replace(/[.:,;-]+$/u, '');
        if (!ctx.scripts.has(name)) refHits.push({ file, line: i + 1, rule: `unknown npm script in comment: npm run ${name}`, excerpt });
      }
    });
    out.push(...dirHits.slice(backlogs.directives?.[file] ?? 0), ...refHits.slice(backlogs.refs?.[file] ?? 0));
  }
  return out.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.isFile() && SCANNED_EXT.test(entry.name) && !TEST_FILE.test(entry.name)) out.push(full);
  }
  return out;
}

export function readScannedFiles(repositoryRoot = ROOT): SourceFile[] {
  return SCANNED_ROOTS.flatMap((dir) => walk(join(repositoryRoot, dir))).map((full) => ({
    file: relative(repositoryRoot, full).replaceAll('\\', '/'),
    source: readFileSync(full, 'utf8'),
  }));
}

function readChangesSinceBase(repositoryRoot = ROOT, base = process.env.GATE_BASE ?? 'origin/main'): FileChange[] | null {
  const git = (args: string[]): string => execFileSync('git', args, { cwd: repositoryRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
  let mergeBase: string;
  try { mergeBase = git(['merge-base', base, 'HEAD']).trim(); } catch { return null; }
  return git(['diff', '--name-only', '--no-renames', mergeBase, '--', 'src', 'scripts']).split('\n')
    .filter((n) => n !== SELF && SCANNED_EXT.test(n) && !TEST_FILE.test(n))
    .map((file) => {
      let before = '', after = '';
      try { before = git(['show', `${mergeBase}:${file}`]); } catch { /* added */ }
      try { after = readFileSync(join(repositoryRoot, file), 'utf8'); } catch { /* deleted */ }
      return { file, before, after };
    });
}

function run(): void {
  const files = readScannedFiles();
  const scripts = new Set(Object.keys((JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { scripts?: Record<string, string> }).scripts ?? {}));
  const cache = new Map<string, boolean>();
  const exists = (p: string): boolean => cache.get(p) ?? (cache.set(p, existsSync(join(ROOT, p))), cache.get(p)!);
  const violations = collectCommentViolations(files, { exists, scripts });
  const changes = readChangesSinceBase();
  if (changes === null) console.warn('check-comment-conventions: merge base unresolved, deleted-directive check skipped');
  else violations.push(...changes.flatMap(({ file, before, after }) => deletedDirectiveViolations(file, before, after)));
  if (violations.length > 0) {
    console.error(`check-comment-conventions: ${violations.length.toString()} violation(s)\n`);
    for (const v of violations) console.error(`  ${v.file}:${v.line.toString()}\n    ${v.rule}\n    ${v.excerpt}\n`);
    process.exit(1);
  }
  console.log(`check-comment-conventions: clean (${files.length.toString()} files)`);
}

if (!process.env.VITEST) run();
