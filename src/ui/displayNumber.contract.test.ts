import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const UI_ROOT = resolve(import.meta.dirname);
const REPO_ROOT = resolve(UI_ROOT, '..', '..');
const SHELL_ROOT = join(REPO_ROOT, 'src', 'lib', 'shell');

const IRREGULAR_SINGULAR_PATTERN = /(?:[b-df-hj-np-tv-z]y|s|x|ch|sh)$/i;

export interface SourceEntry {
  readonly file: string;
  readonly source: string;
}

export interface DisplayNumberViolation {
  readonly file: string;
  readonly line: number;
  readonly excerpt: string;
  readonly message: string;
}

function refuseHeldOutPath(path: string): void {
  if (/holdout|heldout/i.test(path)) {
    throw new Error(`Refused forbidden held-out path: ${path}`);
  }
}

function walkTsFiles(dir: string, out: string[] = []): string[] {
  refuseHeldOutPath(dir);
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    refuseHeldOutPath(full);
    if (entry.isDirectory()) {
      walkTsFiles(full, out);
    } else if (
      entry.isFile()
      && /\.(?:ts|tsx)$/.test(entry.name)
      && !entry.name.includes('.test.')
    ) {
      out.push(full);
    }
  }
  return out;
}

function readTreeFiles(rootDir: string, repoRoot: string = REPO_ROOT): SourceEntry[] {
  return walkTsFiles(rootDir)
    .map((full) => ({
      file: relative(repoRoot, full).replaceAll('\\', '/'),
      source: readFileSync(full, 'utf8'),
    }))
    .sort((a, b) => a.file.localeCompare(b.file));
}

function parseSource(file: string, source: string): ts.SourceFile {
  const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  return ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, kind);
}

export function scanIrregularCountNounInFile(file: string, source: string): DisplayNumberViolation[] {
  if (!source.includes('countNoun')) return [];
  const sourceFile = parseSource(file, source);
  const hits: DisplayNumberViolation[] = [];

  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node)
      && ts.isIdentifier(node.expression)
      && node.expression.text === 'countNoun'
      && node.arguments.length === 2
    ) {
      const singularArg = node.arguments[1];
      if (ts.isStringLiteral(singularArg) || ts.isNoSubstitutionTemplateLiteral(singularArg)) {
        const singular = singularArg.text;
        if (IRREGULAR_SINGULAR_PATTERN.test(singular)) {
          const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
          hits.push({
            file,
            line: line + 1,
            excerpt: node.getText(sourceFile).trim(),
            message: `countNoun with irregular singular '${singular}' needs an explicit plural third argument.`,
          });
        }
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return hits;
}

export function collectIrregularCountNounViolations(
  files: readonly SourceEntry[],
): DisplayNumberViolation[] {
  const violations: DisplayNumberViolation[] = [];
  for (const { file, source } of files) {
    if (file.includes('.test.')) continue;
    violations.push(...scanIrregularCountNounInFile(file, source));
  }
  return violations;
}

function formatViolations(violations: readonly DisplayNumberViolation[]): string {
  return violations
    .map((v) => `${v.file}:${v.line.toString()}  ${v.excerpt}  — ${v.message}`)
    .join('\n');
}

describe('shipping tree display-number contracts', () => {
  const uiFiles = readTreeFiles(UI_ROOT);
  const shellFiles = readTreeFiles(SHELL_ROOT);

  it('has no two-argument countNoun calls with irregular singulars across src/ui and src/lib/shell', () => {
    const allFiles = [...uiFiles, ...shellFiles];
    expect(allFiles.length).toBeGreaterThan(100);

    const violations = collectIrregularCountNounViolations(allFiles);
    expect(violations, formatViolations(violations)).toEqual([]);
  });
});
