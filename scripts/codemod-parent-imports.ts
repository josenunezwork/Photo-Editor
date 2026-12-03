import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

export interface ParentImportSpecifierChange {
  readonly after: string;
  readonly before: string;
  readonly column: number;
  readonly line: number;
}

export interface ParentImportRewrite {
  readonly changes: readonly ParentImportSpecifierChange[];
  readonly retained: readonly ParentImportSpecifierRetention[];
  readonly source: string;
}

export interface ParentImportSpecifierRetention {
  readonly column: number;
  readonly line: number;
  readonly specifier: string;
}

export interface ParentImportOffender extends ParentImportSpecifierChange {
  readonly path: string;
}

export interface ParentImportRetention extends ParentImportSpecifierRetention {
  readonly path: string;
  readonly reason: 'outside-src' | 'vite-config-bootstrap';
}

export interface ParentImportCodemodSummary {
  readonly changedFiles: number;
  readonly offenders: readonly ParentImportOffender[];
  readonly retained: readonly ParentImportRetention[];
}

interface TextReplacement {
  readonly end: number;
  readonly replacement: string;
  readonly start: number;
}

interface RunOptions {
  readonly check: boolean;
  readonly repositoryRoot: string;
}

const compareText = (left: string, right: string): number =>
  left < right ? -1 : left > right ? 1 : 0;

const CODEMOD_ROOTS = ['src', 'scripts', 'tests'] as const;

// Vite loads the companion plugins while bundling its config, before its `resolve.alias` can apply.
const RETAINED_PATH_REASONS = new Map<string, ParentImportRetention['reason']>([
  ['scripts/local-ai-companion-plugin.ts', 'vite-config-bootstrap'],
  ['scripts/local-planning-harness-contract.ts', 'vite-config-bootstrap'],
  ['scripts/mcp-companion.ts', 'vite-config-bootstrap'],
]);

function scriptKind(path: string): ts.ScriptKind {
  return path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
}

function moduleSpecifierSuffixStart(specifier: string): number {
  const query = specifier.indexOf('?');
  const fragment = specifier.indexOf('#');
  if (query < 0) return fragment;
  if (fragment < 0) return query;
  return Math.min(query, fragment);
}

export function parentImportAlias(sourcePath: string, specifier: string): string {
  if (!specifier.startsWith('../')) return specifier;

  const normalizedSourcePath = sourcePath.replace(/\\/gu, '/');
  const sourceRoot = normalizedSourcePath.split('/')[0];
  if (!CODEMOD_ROOTS.some((root) => root === sourceRoot)) {
    throw new Error(`Expected a path below src/, scripts/, or tests/, received ${sourcePath}.`);
  }

  const suffixStart = moduleSpecifierSuffixStart(specifier);
  const modulePath = suffixStart < 0 ? specifier : specifier.slice(0, suffixStart);
  const suffix = suffixStart < 0 ? '' : specifier.slice(suffixStart);
  const targetFromRepositoryRoot = posix.normalize(
    posix.join(posix.dirname(normalizedSourcePath), modulePath),
  );

  if (sourceRoot !== 'src'
    && targetFromRepositoryRoot !== 'src'
    && !targetFromRepositoryRoot.startsWith('src/')) {
    return specifier;
  }

  const targetFromSourceRoot = posix.relative('src', targetFromRepositoryRoot);
  return `@/${targetFromSourceRoot === '.' ? '' : targetFromSourceRoot}${suffix}`;
}

function collectModuleSpecifiers(sourceFile: ts.SourceFile): ts.StringLiteralLike[] {
  const literals: ts.StringLiteralLike[] = [];
  const add = (node: ts.Node | undefined): void => {
    if (node && ts.isStringLiteralLike(node) && node.text.startsWith('../')) {
      literals.push(node);
    }
  };
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      add(node.moduleSpecifier);
    } else if (
      ts.isCallExpression(node)
      && node.expression.kind === ts.SyntaxKind.ImportKeyword
    ) {
      add(node.arguments[0]);
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      add(node.argument.literal);
    } else if (
      ts.isImportEqualsDeclaration(node)
      && ts.isExternalModuleReference(node.moduleReference)
    ) {
      add(node.moduleReference.expression);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return literals;
}

export function rewriteParentImportSpecifiers(
  source: string,
  sourcePath: string,
): ParentImportRewrite {
  const sourceFile = ts.createSourceFile(
    sourcePath,
    source,
    ts.ScriptTarget.Latest,
    true,
    scriptKind(sourcePath),
  );
  const replacements: TextReplacement[] = [];
  const changes: ParentImportSpecifierChange[] = [];
  const retained: ParentImportSpecifierRetention[] = [];

  for (const literal of collectModuleSpecifiers(sourceFile)) {
    const before = literal.text;
    const after = parentImportAlias(sourcePath, before);
    const start = literal.getStart(sourceFile) + 1;
    const end = literal.getEnd() - 1;
    const position = sourceFile.getLineAndCharacterOfPosition(start);
    if (after === before) {
      retained.push({
        column: position.character + 1,
        line: position.line + 1,
        specifier: before,
      });
      continue;
    }
    replacements.push({ end, replacement: after, start });
    changes.push({
      after,
      before,
      column: position.character + 1,
      line: position.line + 1,
    });
  }

  let rewritten = source;
  for (const replacement of replacements.sort((left, right) => right.start - left.start)) {
    rewritten = rewritten.slice(0, replacement.start)
      + replacement.replacement
      + rewritten.slice(replacement.end);
  }
  return { changes, retained, source: rewritten };
}

function sourceFiles(repositoryRoot: string): string[] {
  // The index supplies candidates without opening any directories in the working tree.
  const paths = execFileSync('git', [
    '--no-literal-pathspecs', 'ls-files', '--cached', '--deduplicate', '-z', '--',
    ...CODEMOD_ROOTS.flatMap(root => [`:(glob)${root}/**/*.ts`, `:(glob)${root}/**/*.tsx`]),
    ':(exclude,glob,icase)tests/fixtures/photos/**',
  ], { cwd: repositoryRoot, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  const directories = new Map<string, boolean>([['.', true]]);
  function isWorkingDirectory(path: string): boolean {
    const previous = directories.get(path);
    if (previous !== undefined) return previous;
    const present = isWorkingDirectory(posix.dirname(path))
      && lstatSync(resolve(repositoryRoot, path), { throwIfNoEntry: false })?.isDirectory() === true;
    directories.set(path, present);
    return present;
  }
  // Staged paths can have been deleted or replaced by a symlink in the working copy.
  const files = paths.split('\0').filter(path => path && isWorkingDirectory(posix.dirname(path))
    && lstatSync(resolve(repositoryRoot, path), { throwIfNoEntry: false })?.isFile());
  return CODEMOD_ROOTS.flatMap(root => files.filter(path => path.startsWith(`${root}/`)).sort(compareText));
}

export function runParentImportCodemod(options: RunOptions): ParentImportCodemodSummary {
  const offenders: ParentImportOffender[] = [];
  const retained: ParentImportRetention[] = [];
  let changedFiles = 0;

  for (const sourcePath of sourceFiles(options.repositoryRoot)) {
    const absolutePath = resolve(options.repositoryRoot, sourcePath);
    const source = readFileSync(absolutePath, 'utf8');
    const rewrite = rewriteParentImportSpecifiers(source, sourcePath);
    for (const item of rewrite.retained) {
      retained.push({ ...item, path: sourcePath, reason: 'outside-src' });
    }
    if (rewrite.changes.length === 0) continue;

    const retainedPathReason = RETAINED_PATH_REASONS.get(sourcePath);
    if (retainedPathReason !== undefined) {
      for (const change of rewrite.changes) {
        retained.push({
          column: change.column,
          line: change.line,
          path: sourcePath,
          reason: retainedPathReason,
          specifier: change.before,
        });
      }
      continue;
    }

    changedFiles += 1;
    for (const change of rewrite.changes) offenders.push({ ...change, path: sourcePath });
    if (!options.check) writeFileSync(absolutePath, rewrite.source, 'utf8');
  }

  return { changedFiles, offenders, retained };
}

function retainedReason(reason: ParentImportRetention['reason']): string {
  if (reason === 'vite-config-bootstrap') return 'loaded before the Vite alias exists';
  return 'does not resolve into src/';
}

export function main(
  args: readonly string[] = process.argv.slice(2),
  write: (line: string) => void = console.log,
  repositoryRoot: string = process.cwd(),
): number {
  const unknownArguments = args.filter((argument) => argument !== '--check');
  if (unknownArguments.length > 0 || args.filter((argument) => argument === '--check').length > 1) {
    write('Usage: vite-node scripts/codemod-parent-imports.ts [--check]');
    return 2;
  }

  const check = args.includes('--check');
  const summary = runParentImportCodemod({ check, repositoryRoot });
  for (const retained of summary.retained) {
    write(
      `${retained.path}:${retained.line.toString()}:${retained.column.toString()} retained ${retained.specifier} (${retainedReason(retained.reason)})`,
    );
  }
  if (check) {
    for (const offender of summary.offenders) {
      write(
        `${offender.path}:${offender.line.toString()}:${offender.column.toString()} ${offender.before} -> ${offender.after}`,
      );
    }
    if (summary.offenders.length === 0) {
      write('No rewritable parent-relative import specifiers found in src/, scripts/, or tests/.');
      return 0;
    }
    write(
      `Found ${summary.offenders.length.toString()} parent-relative import specifiers into src/ in ${summary.changedFiles.toString()} files.`,
    );
    return 1;
  }

  write(
    `Rewrote ${summary.offenders.length.toString()} parent-relative import specifiers in ${summary.changedFiles.toString()} files.`,
  );
  return 0;
}

export function isCliInvocation(
  moduleUrl: string = import.meta.url,
  argv: readonly string[] = process.argv,
): boolean {
  const entryPath = argv[1];
  if (entryPath === undefined) return false;
  if (resolve(entryPath) === fileURLToPath(moduleUrl)) return true;

  // In its default mode vite-node retains its own binary in argv[1] and removes the entry file.
  // Recognize the required read-only invocation; write mode uses vite-node --script, which puts
  // this file in argv[1] and therefore follows the normal direct-entry branch above.
  return /^vite-node(?:\.[a-z]+)?$/iu.test(basename(entryPath)) && argv.includes('--check');
}

if (isCliInvocation()) process.exitCode = main();
