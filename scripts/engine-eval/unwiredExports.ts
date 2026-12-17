/**
 * Unwired-export census: which value exports of the two engine trees
 * (`src/lib/automation/generalImage/**`, `src/automationRuntime/generalImage/**`)
 * have no production importer, and whether each such gap has been judged.
 *
 * Run: `npx vite-node --script scripts/engine-eval/unwiredExports.ts -- --out <dir>
 * [--previous <old census.json>] [--since <rev>]`. It writes `census.json` and
 * `census.md` and always exits 0: it reports, it never gates.
 *
 * A gap means "no production importer, check for a live sibling", never "wire
 * this": some gaps are superseded duplicates of live code. The judgement lives in
 * `unwiredExports.ledger.json` (wire / delete / keep, with the sibling).
 *
 * Files come only from `git ls-files -- src scripts` (`*.ts`, `*.tsx`); no
 * directory is walked. Any path matching `tests/fixtures/photos`, `.artifacts` or
 * hold-out / held-out (`/hold[-_]?out|held[-_]?out/i`) is refused and never read.
 * Every listed file is parsed with no text prefilter: re-export files outside
 * the trees are consumed by files that never mention the tree names.
 *
 * The pure core is `buildCensus` (`Record<path, text>` in, census out); the disk
 * shell is `main`.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { isEntryModule } from '../lib/isEntryModule';

export const ENGINE_TREES = ['src/lib/automation/generalImage/', 'src/automationRuntime/generalImage/'] as const;
const WORKER_ENTRY = 'scripts/general-image-worker.ts';
const WORKER_TREE = 'scripts/generalImageWorker/';

export type ExportClass =
  | 'production-src' | 'production-worker' | 'cli-or-eval' | 'dynamic'
  | 'declared-test-only' | 'internal-and-tests' | 'tests-only' | 'none';
export const EXPORT_CLASSES: readonly ExportClass[] = [
  'production-src', 'production-worker', 'cli-or-eval', 'dynamic',
  'declared-test-only', 'internal-and-tests', 'tests-only', 'none',
];
const GAP_CLASSES = new Set<ExportClass>(['tests-only', 'none']);

export type LedgerDecision = 'wire' | 'delete' | 'keep';
export interface LedgerRow {
  readonly symbol: string;
  readonly file: string;
  readonly decision: LedgerDecision;
  readonly reason: string;
  readonly sibling?: string;
  readonly plannedBy?: string;
}

export interface CensusExport {
  readonly symbol: string;
  readonly file: string;
  readonly line: number;
  readonly class: ExportClass;
  readonly testImporters: number;
  readonly gap: boolean;
}
export interface GapRow extends CensusExport {
  readonly decision?: LedgerDecision;
  readonly reason?: string;
  readonly sibling?: string;
  readonly plannedBy?: string;
}
export interface LedgerProblem { readonly row: LedgerRow; readonly problem: string }
export interface Census {
  readonly files: number;
  readonly treeFiles: number;
  readonly refused: readonly string[];
  readonly totals: Readonly<Record<ExportClass, number>>;
  readonly exports: readonly CensusExport[];
  readonly unjudged: readonly GapRow[];
  readonly judged: readonly GapRow[];
  readonly ledgerStale: readonly LedgerProblem[];
  readonly ledgerRejected: readonly LedgerProblem[];
  readonly sinceAdded?: readonly GapRow[];
  readonly sinceRevision?: string;
  readonly previousAdded?: readonly string[];
  readonly previousRemoved?: readonly string[];
}

const REFUSED_PATH = /tests\/fixtures\/photos|(^|\/)\.artifacts(\/|$)|hold[-_]?out|held[-_]?out/i;
export const isRefusedPath = (path: string): boolean => REFUSED_PATH.test(path);
const isTestFile = (path: string): boolean => /\.test\.tsx?$/.test(path);
const inTrees = (path: string): boolean => ENGINE_TREES.some(tree => path.startsWith(tree));
const exportKey = (file: string, symbol: string): string => `${file}#${symbol}`;

interface Declared { readonly line: number; readonly testOnly: boolean; readonly local: string }
type Spec = string;
interface FileFacts {
  readonly declared: Map<string, Declared>;
  readonly typeExports: Set<string>;
  readonly reexports: Map<string, { spec: Spec; name: string }>;
  readonly namespaceReexports: Map<string, Spec>;
  readonly stars: Spec[];
  readonly namedUses: { spec: Spec; name: string }[];
  readonly wholeUses: Spec[];
  readonly references: Map<string, number>;
}

const hasModifier = (node: ts.Node, kind: ts.SyntaxKind): boolean =>
  (ts.canHaveModifiers(node) ? ts.getModifiers(node) : undefined)?.some(m => m.kind === kind) ?? false;

function testOnlyDoc(node: ts.Node, source: ts.SourceFile): boolean {
  const docs = ts.getJSDocCommentsAndTags(node);
  const host = docs.length ? docs : ts.isVariableDeclaration(node) ? ts.getJSDocCommentsAndTags(node.parent.parent) : [];
  return host.some(doc => /^\s*\/\*\*\s*Test-only:/.test(doc.getFullText(source)));
}

const lineOf = (node: ts.Node, source: ts.SourceFile): number =>
  source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;

/** Identifier positions that name something rather than read it. */
function isNamePosition(id: ts.Identifier): boolean {
  const parent = id.parent;
  if (ts.isPropertyAccessExpression(parent) && parent.name === id) return true;
  if (ts.isQualifiedName(parent) && parent.right === id) return true;
  if ((ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent) || ts.isImportClause(parent) || ts.isNamespaceImport(parent) || ts.isNamespaceExport(parent))) return true;
  if ((ts.isFunctionDeclaration(parent) || ts.isClassDeclaration(parent) || ts.isVariableDeclaration(parent) || ts.isEnumDeclaration(parent)
    || ts.isInterfaceDeclaration(parent) || ts.isTypeAliasDeclaration(parent) || ts.isParameter(parent) || ts.isEnumMember(parent)
    || ts.isMethodDeclaration(parent) || ts.isPropertyDeclaration(parent) || ts.isPropertySignature(parent) || ts.isMethodSignature(parent)
    || ts.isPropertyAssignment(parent) || ts.isGetAccessor(parent) || ts.isSetAccessor(parent) || ts.isTypeParameterDeclaration(parent)
    || ts.isFunctionExpression(parent) || ts.isClassExpression(parent) || ts.isLabeledStatement(parent) || ts.isJsxAttribute(parent)
    || ts.isModuleDeclaration(parent)) && (parent as { name?: ts.Node }).name === id) return true;
  if (ts.isBindingElement(parent) && (parent.name === id || parent.propertyName === id)) return true;
  return false;
}

const importCallSpec = (node: ts.Node): string | undefined =>
  ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword
    && node.arguments.length > 0 && ts.isStringLiteralLike(node.arguments[0]) ? node.arguments[0].text : undefined;

function readFacts(path: string, text: string): FileFacts {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const facts: FileFacts = {
    declared: new Map(), typeExports: new Set(), reexports: new Map(), namespaceReexports: new Map(),
    stars: [], namedUses: [], wholeUses: [], references: new Map(),
  };
  const localValues = new Map<string, Declared>();
  const localTypes = new Set<string>();
  const importBindings = new Map<string, { spec: Spec; name: string }>();
  const namespaceBindings = new Map<string, Spec>();
  const localExportLists: { local: string; exported: string }[] = [];

  for (const statement of source.statements) {
    const exported = hasModifier(statement, ts.SyntaxKind.ExportKeyword) && !hasModifier(statement, ts.SyntaxKind.DefaultKeyword);
    if ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement) || ts.isEnumDeclaration(statement)) && statement.name) {
      const entry = { line: lineOf(statement, source), testOnly: testOnlyDoc(statement, source), local: statement.name.text };
      if (!localValues.has(entry.local)) localValues.set(entry.local, entry);
      if (exported && !facts.declared.has(entry.local)) facts.declared.set(entry.local, entry);
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        const names: ts.Identifier[] = [];
        const collect = (name: ts.BindingName): void => {
          if (ts.isIdentifier(name)) names.push(name);
          else for (const element of name.elements) if (!ts.isOmittedExpression(element)) collect(element.name);
        };
        collect(declaration.name);
        for (const name of names) {
          const entry = { line: lineOf(statement, source), testOnly: testOnlyDoc(declaration, source), local: name.text };
          localValues.set(name.text, entry);
          if (exported) facts.declared.set(name.text, entry);
        }
      }
    } else if (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) {
      localTypes.add(statement.name.text);
      if (exported) facts.typeExports.add(statement.name.text);
    } else if (ts.isImportDeclaration(statement) && ts.isStringLiteralLike(statement.moduleSpecifier)) {
      const clause = statement.importClause;
      if (!clause || clause.isTypeOnly) continue;
      const spec = statement.moduleSpecifier.text;
      if (clause.name) importBindings.set(clause.name.text, { spec, name: 'default' });
      const bindings = clause.namedBindings;
      if (bindings && ts.isNamespaceImport(bindings)) namespaceBindings.set(bindings.name.text, spec);
      else if (bindings) for (const element of bindings.elements) {
        if (!element.isTypeOnly) importBindings.set(element.name.text, { spec, name: (element.propertyName ?? element.name).text });
      }
    } else if (ts.isExportDeclaration(statement) && !statement.isTypeOnly) {
      const spec = statement.moduleSpecifier && ts.isStringLiteralLike(statement.moduleSpecifier) ? statement.moduleSpecifier.text : undefined;
      const clause = statement.exportClause;
      if (spec && !clause) facts.stars.push(spec);
      else if (spec && clause && ts.isNamespaceExport(clause)) facts.namespaceReexports.set(clause.name.text, spec);
      else if (clause && ts.isNamedExports(clause)) for (const element of clause.elements) {
        if (element.isTypeOnly) continue;
        const local = (element.propertyName ?? element.name).text;
        if (spec) facts.reexports.set(element.name.text, { spec, name: local });
        else localExportLists.push({ local, exported: element.name.text });
      }
    }
  }
  for (const { local, exported } of localExportLists) {
    const value = localValues.get(local);
    const imported = importBindings.get(local);
    if (value) facts.declared.set(exported, value);
    else if (imported) facts.reexports.set(exported, imported);
    else if (namespaceBindings.has(local)) facts.namespaceReexports.set(exported, namespaceBindings.get(local)!);
    else if (localTypes.has(local)) facts.typeExports.add(exported);
  }

  // One deep walk: identifier reads, destructured/awaited dynamic imports, namespace bindings.
  const dynamicNamespaces = new Map<string, Spec>();
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node)) {
      if (!isNamePosition(node)) facts.references.set(node.text, (facts.references.get(node.text) ?? 0) + 1);
      return;
    }
    const spec = importCallSpec(node);
    if (spec !== undefined) {
      let outer: ts.Node = node.parent;
      while (ts.isParenthesizedExpression(outer)) outer = outer.parent;
      const awaited = ts.isAwaitExpression(outer);
      let target: ts.Node = awaited ? outer.parent : outer;
      while (awaited && ts.isParenthesizedExpression(target)) target = target.parent;
      if (awaited && ts.isVariableDeclaration(target) && ts.isObjectBindingPattern(target.name)
        && target.name.elements.every(e => !e.dotDotDotToken)) {
        for (const element of target.name.elements) {
          const name = element.propertyName ?? element.name;
          if (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) facts.namedUses.push({ spec, name: name.text });
        }
      } else if (awaited && ts.isVariableDeclaration(target) && ts.isIdentifier(target.name)) {
        dynamicNamespaces.set(target.name.text, spec);
      } else if (awaited && ts.isPropertyAccessExpression(target) && ts.isIdentifier(target.name)) {
        facts.namedUses.push({ spec, name: target.name.text });
      } else facts.wholeUses.push(spec);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);

  for (const [local, binding] of importBindings) if (facts.references.has(local)) facts.namedUses.push(binding);
  // A namespace binding used only as `ns.X` is a named import of each X; any other read is a whole-module use.
  const namespaces = [...namespaceBindings, ...dynamicNamespaces];
  if (namespaces.length) {
    const members = new Map<string, Set<string>>(namespaces.map(([name]) => [name, new Set<string>()]));
    const whole = new Set<string>();
    const scan = (node: ts.Node): void => {
      if (ts.isIdentifier(node) && members.has(node.text) && !isNamePosition(node)) {
        const parent = node.parent;
        if (ts.isPropertyAccessExpression(parent) && parent.expression === node) members.get(node.text)!.add(parent.name.text);
        else whole.add(node.text);
      }
      ts.forEachChild(node, scan);
    };
    scan(source);
    for (const [name, spec] of namespaces) {
      if (whole.has(name)) facts.wholeUses.push(spec);
      else for (const member of members.get(name)!) facts.namedUses.push({ spec, name: member });
    }
  }
  return facts;
}

/** Resolve a module specifier to a listed file: relative, `@/` and `/src/` (tsconfig paths). Packages resolve to nothing. */
export function resolveSpecifier(from: string, spec: string, files: ReadonlySet<string>): string | undefined {
  let base: string;
  if (spec.startsWith('@/')) base = 'src/' + spec.slice(2);
  else if (spec.startsWith('/src/')) base = spec.slice(1);
  else if (spec.startsWith('.')) {
    const parts = from.split('/').slice(0, -1);
    for (const part of spec.split('/')) {
      if (part === '..') parts.pop();
      else if (part !== '.' && part !== '') parts.push(part);
    }
    base = parts.join('/');
  } else return undefined;
  const stem = base.replace(/\.(js|jsx|mjs)$/, '');
  for (const candidate of [base, `${stem}.ts`, `${stem}.tsx`, `${stem}/index.ts`, `${stem}/index.tsx`]) {
    if (files.has(candidate)) return candidate;
  }
  return undefined;
}

type ImporterKind = 'production-src' | 'production-worker' | 'cli-or-eval' | 'test';
function importerKind(path: string): ImporterKind {
  if (isTestFile(path)) return 'test';
  if (path.startsWith('src/')) return 'production-src';
  if (path.startsWith(WORKER_TREE) || path === WORKER_ENTRY) return 'production-worker';
  return 'cli-or-eval';
}

export interface CensusOptions {
  /** Added declaration lines per file, from `parseAddedLines` over `git diff -U0 <rev>`. */
  readonly addedLines?: ReadonlyMap<string, ReadonlySet<number>>;
  readonly sinceRevision?: string;
  /** Gap keys (`file#symbol`) of an older census. */
  readonly previousGaps?: readonly string[];
}

export function buildCensus(input: Readonly<Record<string, string>>, ledger: readonly LedgerRow[], options: CensusOptions = {}): Census {
  const refused = Object.keys(input).filter(isRefusedPath).sort();
  const paths = Object.keys(input).filter(path => !isRefusedPath(path) && /\.tsx?$/.test(path) && !path.endsWith('.d.ts')).sort();
  const fileSet = new Set(paths);
  const facts = new Map<string, FileFacts>(paths.map(path => [path, readFacts(path, input[path])]));

  const memo = new Map<string, { file: string; symbol: string } | null>();
  const resolveExport = (file: string, name: string, seen: Set<string>): { file: string; symbol: string } | null => {
    const key = exportKey(file, name);
    if (memo.has(key)) return memo.get(key)!;
    if (seen.has(key)) return null;
    seen.add(key);
    const fileFacts = facts.get(file);
    let result: { file: string; symbol: string } | null = null;
    if (fileFacts?.declared.has(name)) result = { file, symbol: name };
    else if (fileFacts?.reexports.has(name)) {
      const target = fileFacts.reexports.get(name)!;
      const module = resolveSpecifier(file, target.spec, fileSet);
      result = module ? resolveExport(module, target.name, seen) : null;
    } else if (fileFacts && name !== 'default') {
      for (const star of fileFacts.stars) {
        const module = resolveSpecifier(file, star, fileSet);
        result = module ? resolveExport(module, name, seen) : null;
        if (result) break;
      }
    }
    memo.set(key, result);
    return result;
  };
  const exportedNames = (file: string, seen = new Set<string>()): Set<string> => {
    const names = new Set<string>();
    if (seen.has(file)) return names;
    seen.add(file);
    const fileFacts = facts.get(file);
    if (!fileFacts) return names;
    for (const name of fileFacts.declared.keys()) names.add(name);
    for (const name of fileFacts.reexports.keys()) names.add(name);
    for (const star of fileFacts.stars) {
      const module = resolveSpecifier(file, star, fileSet);
      if (module) for (const name of exportedNames(module, seen)) if (name !== 'default') names.add(name);
    }
    return names;
  };

  interface Usage { kinds: Set<ImporterKind>; testImporters: Set<string>; dynamic: boolean }
  const usage = new Map<string, Usage>();
  const record = (origin: { file: string; symbol: string } | null, importer: string, whole: boolean): void => {
    if (!origin || !inTrees(origin.file) || origin.file === importer) return;
    const key = exportKey(origin.file, origin.symbol);
    const entry = usage.get(key) ?? { kinds: new Set(), testImporters: new Set(), dynamic: false };
    usage.set(key, entry);
    const kind = importerKind(importer);
    if (kind === 'test') entry.testImporters.add(importer);
    else if (whole) entry.dynamic = true;
    else entry.kinds.add(kind);
  };
  const resolveNamespaceExport = (file: string, name: string): string | undefined => {
    const target = facts.get(file)?.namespaceReexports.get(name);
    return target ? resolveSpecifier(file, target, fileSet) : undefined;
  };
  for (const importer of paths) {
    const fileFacts = facts.get(importer)!;
    for (const use of fileFacts.namedUses) {
      const module = resolveSpecifier(importer, use.spec, fileSet);
      if (!module) continue;
      const namespaceModule = resolveNamespaceExport(module, use.name);
      if (namespaceModule) for (const name of exportedNames(namespaceModule)) record(resolveExport(namespaceModule, name, new Set()), importer, true);
      else record(resolveExport(module, use.name, new Set()), importer, false);
    }
    for (const spec of fileFacts.wholeUses) {
      const module = resolveSpecifier(importer, spec, fileSet);
      if (module) for (const name of exportedNames(module)) record(resolveExport(module, name, new Set()), importer, true);
    }
  }

  const exports: CensusExport[] = [];
  const typeExports = new Set<string>();
  for (const file of paths) {
    if (!inTrees(file) || isTestFile(file)) continue;
    const fileFacts = facts.get(file)!;
    for (const name of fileFacts.typeExports) typeExports.add(exportKey(file, name));
    for (const [symbol, declared] of fileFacts.declared) {
      const used = usage.get(exportKey(file, symbol));
      const internal = (fileFacts.references.get(declared.local) ?? 0) > 0;
      let exportClass: ExportClass;
      if (used?.kinds.has('production-src')) exportClass = 'production-src';
      else if (used?.kinds.has('production-worker')) exportClass = 'production-worker';
      else if (used?.kinds.has('cli-or-eval')) exportClass = 'cli-or-eval';
      else if (used?.dynamic) exportClass = 'dynamic';
      else if (declared.testOnly || symbol.endsWith('ForTest')) exportClass = 'declared-test-only';
      else if (internal) exportClass = 'internal-and-tests';
      else if (used?.testImporters.size) exportClass = 'tests-only';
      else exportClass = 'none';
      exports.push({ symbol, file, line: declared.line, class: exportClass, testImporters: used?.testImporters.size ?? 0, gap: GAP_CLASSES.has(exportClass) });
    }
  }
  exports.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.symbol.localeCompare(b.symbol));

  const byKey = new Map(exports.map(entry => [exportKey(entry.file, entry.symbol), entry]));
  const ledgerByKey = new Map<string, LedgerRow>();
  const ledgerStale: LedgerProblem[] = [];
  const ledgerRejected: LedgerProblem[] = [];
  for (const row of ledger) {
    const key = exportKey(row.file, row.symbol);
    const found = byKey.get(key);
    if (!['wire', 'delete', 'keep'].includes(row.decision)) ledgerRejected.push({ row, problem: `decision must be wire, delete or keep, not ${String(row.decision)}` });
    else if (typeof row.reason !== 'string' || !row.reason.trim()) ledgerRejected.push({ row, problem: 'reason is empty' });
    else if (!found && typeExports.has(key)) ledgerRejected.push({ row, problem: 'not a value export (type or interface)' });
    else if (!found) ledgerStale.push({ row, problem: 'export no longer exists' });
    else if (!found.gap) ledgerStale.push({ row, problem: `no longer a gap (${found.class})` });
    else if (ledgerByKey.has(key)) ledgerRejected.push({ row, problem: 'duplicate row' });
    else ledgerByKey.set(key, row);
  }
  const gaps = exports.filter(entry => entry.gap);
  const judged: GapRow[] = [];
  const unjudged: GapRow[] = [];
  for (const gap of gaps) {
    const row = ledgerByKey.get(exportKey(gap.file, gap.symbol));
    if (row) judged.push({ ...gap, decision: row.decision, reason: row.reason, sibling: row.sibling, plannedBy: row.plannedBy });
    else unjudged.push(gap);
  }
  const totals = Object.fromEntries(EXPORT_CLASSES.map(name => [name, 0])) as Record<ExportClass, number>;
  for (const entry of exports) totals[entry.class] += 1;

  const gapRows = [...unjudged, ...judged];
  const sinceAdded = options.addedLines
    ? gapRows.filter(gap => options.addedLines!.get(gap.file)?.has(gap.line)) : undefined;
  let previousAdded: string[] | undefined;
  let previousRemoved: string[] | undefined;
  if (options.previousGaps) {
    const before = new Set(options.previousGaps);
    const now = new Set(gaps.map(gap => exportKey(gap.file, gap.symbol)));
    previousAdded = [...now].filter(key => !before.has(key)).sort();
    previousRemoved = [...before].filter(key => !now.has(key)).sort();
  }
  return {
    files: paths.length, treeFiles: paths.filter(inTrees).length, refused, totals, exports, unjudged, judged,
    ledgerStale, ledgerRejected, sinceAdded, sinceRevision: options.sinceRevision, previousAdded, previousRemoved,
  };
}

/** Added new-side line numbers per file from `git diff -U0` text. */
export function parseAddedLines(diff: string): Map<string, Set<number>> {
  const added = new Map<string, Set<number>>();
  let file: string | undefined;
  let line = 0;
  for (const text of diff.split('\n')) {
    if (text.startsWith('+++ ')) {
      file = text === '+++ /dev/null' ? undefined : text.slice(4).replace(/^b\//, '');
      continue;
    }
    if (text.startsWith('--- ')) continue;
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text);
    if (hunk) { line = Number(hunk[1]); continue; }
    if (!file) continue;
    if (text.startsWith('+')) {
      const lines = added.get(file) ?? new Set<number>();
      lines.add(line);
      added.set(file, lines);
      line += 1;
    } else if (text.startsWith(' ')) line += 1;
  }
  return added;
}

export function parseLedger(text: string): LedgerRow[] {
  const parsed: unknown = JSON.parse(text);
  if (!Array.isArray(parsed)) throw new Error('ledger must be a JSON array');
  return parsed.map((row, index) => {
    if (!row || typeof row !== 'object' || typeof row.symbol !== 'string' || typeof row.file !== 'string') {
      throw new Error(`ledger row ${index} needs string symbol and file`);
    }
    return row as LedgerRow;
  });
}

const cell = (text: string | undefined): string => (text ?? '').replaceAll('|', '\\|').replaceAll('\n', ' ');
function gapTable(rows: readonly GapRow[]): string[] {
  const lines = ['| symbol | file:line | class | test importers | decision | sibling | reason |', '|---|---|---|---|---|---|---|'];
  for (const row of rows) {
    lines.push(`| \`${row.symbol}\` | ${row.file}:${row.line} | ${row.class} | ${row.testImporters} | ${row.decision ?? 'unjudged'}${row.plannedBy ? ` (${cell(row.plannedBy)})` : ''} | ${cell(row.sibling)} | ${cell(row.reason)} |`);
  }
  return lines;
}

export function renderCensusMarkdown(census: Census): string {
  const lines = [
    '# Unwired-export census',
    '',
    `Parsed ${census.files} files (${census.treeFiles} in the engine trees); refused ${census.refused.length}.`,
    'A gap means no production importer: check for a live sibling before wiring anything.',
    '',
    '## Totals per class',
    '',
    '| class | exports |', '|---|---|',
    ...EXPORT_CLASSES.map(name => `| ${name} | ${census.totals[name]} |`),
    '',
    `## Unjudged gaps (${census.unjudged.length})`, '',
    ...gapTable(census.unjudged),
    '',
    `## Judged gaps (${census.judged.length})`, '',
    ...gapTable(census.judged),
    '',
    `## Stale ledger rows (${census.ledgerStale.length})`, '',
    ...census.ledgerStale.map(({ row, problem }) => `- \`${row.symbol}\` ${row.file}: ${problem}`),
    '',
    `## Rejected ledger rows (${census.ledgerRejected.length})`, '',
    ...census.ledgerRejected.map(({ row, problem }) => `- \`${row.symbol}\` ${row.file}: ${problem}`),
  ];
  if (census.previousAdded && census.previousRemoved) {
    lines.push('', '## Since the previous census', '', `Added gaps (${census.previousAdded.length}):`,
      ...census.previousAdded.map(key => `- ${key}`), '', `Removed gaps (${census.previousRemoved.length}):`,
      ...census.previousRemoved.map(key => `- ${key}`));
  }
  if (census.sinceAdded) {
    lines.push('', `## Gaps declared since ${census.sinceRevision ?? 'the revision'} (${census.sinceAdded.length})`, '',
      ...census.sinceAdded.map(row => `- \`${row.symbol}\` ${row.file}:${row.line} (${row.class}, ${row.decision ?? 'unjudged'})`));
  }
  return lines.join('\n') + '\n';
}

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const LEDGER_PATH = join(dirname(fileURLToPath(import.meta.url)), 'unwiredExports.ledger.json');

/** Read the listed `src`/`scripts` TypeScript files from disk; refused paths are never opened. */
export function readTrackedSources(root = ROOT): Record<string, string> {
  const listed = execFileSync('git', ['ls-files', '-z', '--', 'src', 'scripts'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\0').filter(path => /\.tsx?$/.test(path));
  const files: Record<string, string> = {};
  for (const path of listed) {
    if (isRefusedPath(path)) { files[path] = ''; continue; }
    try { files[path] = readFileSync(join(root, path), 'utf8'); } catch { /* deleted in the worktree but still listed */ }
  }
  return files;
}

function main(argv: readonly string[]): void {
  const args = argv[0] === '--' ? argv.slice(1) : argv;
  const value = (flag: string): string | undefined => {
    const index = args.indexOf(flag);
    return index >= 0 ? args[index + 1] : undefined;
  };
  const out = value('--out');
  if (!out) {
    console.error('usage: unwiredExports.ts -- --out <dir> [--previous <census.json>] [--since <rev>]');
    return;
  }
  const started = Date.now();
  const ledger = parseLedger(readFileSync(LEDGER_PATH, 'utf8'));
  const since = value('--since');
  const previous = value('--previous');
  const addedLines = since
    ? parseAddedLines(execFileSync('git', ['diff', '-U0', since, '--', ...ENGINE_TREES], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }))
    : undefined;
  const previousGaps = previous
    ? (JSON.parse(readFileSync(previous, 'utf8')) as Census).exports.filter(entry => entry.gap).map(entry => exportKey(entry.file, entry.symbol))
    : undefined;
  const census = buildCensus(readTrackedSources(), ledger, { addedLines, sinceRevision: since, previousGaps });
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'census.json'), JSON.stringify(census, null, 2) + '\n');
  writeFileSync(join(out, 'census.md'), renderCensusMarkdown(census));
  console.log(`unwired-exports: ${census.exports.length} exports, ${census.unjudged.length} unjudged gaps, ${census.judged.length} judged, ${census.ledgerStale.length} stale, ${census.ledgerRejected.length} rejected (${Date.now() - started} ms) -> ${out}`);
}

if (isEntryModule(import.meta.url)) {
  try { main(process.argv.slice(2)); } catch (error) { console.error(error instanceof Error ? error.message : error); }
  process.exitCode = 0;
}
