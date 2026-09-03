import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, posix, relative, resolve } from 'node:path';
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
  readonly source: string;
}

export interface ParentImportOffender extends ParentImportSpecifierChange {
  readonly path: string;
}

export interface ParentImportCodemodSummary {
  readonly changedFiles: number;
  readonly offenders: readonly ParentImportOffender[];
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
  if (!normalizedSourcePath.startsWith('src/')) {
    throw new Error(`Expected a source path below src/, received ${sourcePath}.`);
  }

  const suffixStart = moduleSpecifierSuffixStart(specifier);
  const modulePath = suffixStart < 0 ? specifier : specifier.slice(0, suffixStart);
  const suffix = suffixStart < 0 ? '' : specifier.slice(suffixStart);
  const sourcePathFromRoot = normalizedSourcePath.slice('src/'.length);
  const targetFromSourceRoot = posix.normalize(
    posix.join(posix.dirname(sourcePathFromRoot), modulePath),
  );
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

  for (const literal of collectModuleSpecifiers(sourceFile)) {
    const before = literal.text;
    const after = parentImportAlias(sourcePath, before);
    const start = literal.getStart(sourceFile) + 1;
    const end = literal.getEnd() - 1;
    const position = sourceFile.getLineAndCharacterOfPosition(start);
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
  return { changes, source: rewritten };
}

function sourceFiles(directory: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) files.push(...sourceFiles(path));
    else if (entry.isFile() && /\.(?:ts|tsx)$/u.test(entry.name)) files.push(path);
  }
  return files.sort(compareText);
}

export function runParentImportCodemod(options: RunOptions): ParentImportCodemodSummary {
  const sourceRoot = resolve(options.repositoryRoot, 'src');
  const offenders: ParentImportOffender[] = [];
  let changedFiles = 0;

  for (const absolutePath of sourceFiles(sourceRoot)) {
    const sourcePath = relative(options.repositoryRoot, absolutePath).replace(/\\/gu, '/');
    const source = readFileSync(absolutePath, 'utf8');
    const rewrite = rewriteParentImportSpecifiers(source, sourcePath);
    if (rewrite.changes.length === 0) continue;

    changedFiles += 1;
    for (const change of rewrite.changes) offenders.push({ ...change, path: sourcePath });
    if (!options.check) writeFileSync(absolutePath, rewrite.source, 'utf8');
  }

  return { changedFiles, offenders };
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
  if (check) {
    for (const offender of summary.offenders) {
      write(
        `${offender.path}:${offender.line.toString()}:${offender.column.toString()} ${offender.before} -> ${offender.after}`,
      );
    }
    if (summary.offenders.length === 0) {
      write('No parent-relative import specifiers found in src/.');
      return 0;
    }
    write(
      `Found ${summary.offenders.length.toString()} parent-relative import specifiers in ${summary.changedFiles.toString()} files.`,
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
