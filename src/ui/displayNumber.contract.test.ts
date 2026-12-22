import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const UI_ROOT = resolve(import.meta.dirname);
const REPO_ROOT = resolve(UI_ROOT, '..', '..');
const SHELL_ROOT = join(REPO_ROOT, 'src', 'lib', 'shell');

/** Excluded directories for the unrounded-percent scan: session R paths. */
export const EXCLUDED_PERCENT_DIRECTORIES: readonly string[] = [
  'src/ui/projects/recorded-lazy/',
  'src/ui/panels/recorded-lazy/',
];

export const UNROUNDED_PERCENT_MESSAGE =
  '`0.57 * 100` prints `56.99999999999999`. Use `percentText`/`numberText`/`roundForDisplay` from `@/lib/shell/copyFormat`.';

const CSS_STYLE_PROPERTIES: ReadonlySet<string> = new Set([
  'left',
  'top',
  'right',
  'bottom',
  'width',
  'height',
  'minWidth',
  'maxWidth',
  'minHeight',
  'maxHeight',
  'transform',
  'clipPath',
  'inset',
  'backgroundPosition',
  'maskImage',
  'backgroundImage',
  'background',
]);

const NUMBER_INPUT_ATTRIBUTES: ReadonlySet<string> = new Set(['value', 'min', 'max']);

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

export interface BacklogEntry {
  readonly count: number;
  readonly reason: string;
}

/**
 * Exact two-way backlog for unrounded percent sites in `src/ui`.
 *
 * A new site fails; a cleared site that is still listed also fails until its count is lowered or
 * removed in the same commit.
 */
export const UNROUNDED_PERCENT_BACKLOG: Readonly<Record<string, BacklogEntry>> = {
  'src/ui/automation/agentRun/creative/partner/area/AskAreaCanvasOverlay.tsx': {
    count: 2,
    reason: 'CSS conic-gradient centre position percentages in outline trace',
  },
  'src/ui/automation/agentRun/creative/partner/series/SeriesGroupReview.tsx': {
    count: 1,
    reason: 'SVG width attribute percentage on the zoomable neutral-area preview',
  },
  'src/ui/layout/LayerTransformFields.tsx': {
    count: 1,
    reason: 'Scale percentage rounded for display inside LayerTransformNumberInput',
  },
  'src/ui/layout/ToolOptionsBar.tsx': {
    count: 1,
    reason: 'CSS linear-gradient stop offset percentage string',
  },
  'src/ui/panels/gradient-ramp-lazy/gradientRampReviewModel.ts': {
    count: 1,
    reason: 'CSS linear-gradient stop offset percentage string',
  },
};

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

function unwrapParens(expr: ts.Expression): ts.Expression {
  let current = expr;
  while (ts.isParenthesizedExpression(current)) {
    current = current.expression;
  }
  return current;
}

function isHundredLiteral(expr: ts.Expression): boolean {
  const inner = unwrapParens(expr);
  return ts.isNumericLiteral(inner) && Number(inner.text) === 100;
}

function isStringLiteralLike(expr: ts.Expression): boolean {
  const inner = unwrapParens(expr);
  return ts.isStringLiteral(inner) || ts.isNoSubstitutionTemplateLiteral(inner);
}

function propertyNameText(name: ts.PropertyName): string | null {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) {
    return name.text;
  }
  return null;
}

function hasCssStyleAncestor(node: ts.Node): boolean {
  let current: ts.Node | undefined = node.parent;
  while (current) {
    if (ts.isJsxAttribute(current) && ts.isIdentifier(current.name) && current.name.text === 'style') {
      return true;
    }
    if (ts.isPropertyAssignment(current)) {
      const name = propertyNameText(current.name);
      if (name !== null && CSS_STYLE_PROPERTIES.has(name)) {
        return true;
      }
    }
    current = current.parent;
  }
  return false;
}

function isDisplaySink(node: ts.BinaryExpression, sourceFile: ts.SourceFile): boolean {
  let child: ts.Node = node;
  let parent: ts.Node | undefined = node.parent;
  while (parent && ts.isParenthesizedExpression(parent)) {
    child = parent;
    parent = parent.parent;
  }
  if (!parent) return false;

  // Receiver of `.toString()`.
  if (
    ts.isPropertyAccessExpression(parent)
    && parent.expression === child
    && parent.name.text === 'toString'
    && parent.parent
    && ts.isCallExpression(parent.parent)
    && parent.parent.expression === parent
  ) {
    return true;
  }

  // Argument of `String(...)`.
  if (
    ts.isCallExpression(parent)
    && ts.isIdentifier(parent.expression)
    && parent.expression.text === 'String'
    && parent.arguments.some((argument) => argument === child)
  ) {
    return true;
  }

  // Expression inside a template span (`${...}`).
  if (ts.isTemplateSpan(parent) && parent.expression === child) {
    return true;
  }

  // One side of `+` whose other side is a string literal.
  if (ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const other = parent.left === child ? parent.right : parent.left;
    if (isStringLiteralLike(other)) {
      return true;
    }
  }

  // `value`/`min`/`max` attribute of a JSX tag whose name ends in `NumberInput`.
  if (
    ts.isJsxExpression(parent)
    && parent.expression === child
    && parent.parent
    && ts.isJsxAttribute(parent.parent)
    && ts.isIdentifier(parent.parent.name)
    && NUMBER_INPUT_ATTRIBUTES.has(parent.parent.name.text)
  ) {
    const tag = parent.parent.parent?.parent;
    if (tag && (ts.isJsxOpeningElement(tag) || ts.isJsxSelfClosingElement(tag))) {
      return tag.tagName.getText(sourceFile).endsWith('NumberInput');
    }
  }

  return false;
}

/** Every spelling of the number 100 holds one of these; a file with none is not worth parsing. */
const MAY_SPELL_HUNDRED = /100|1_0|10_0|\de[+]?\d|0[xbo]/iu;

export function scanUnroundedPercentInFile(file: string, source: string): DisplayNumberViolation[] {
  if (!MAY_SPELL_HUNDRED.test(source)) return [];
  const sourceFile = parseSource(file, source);
  const hits: DisplayNumberViolation[] = [];

  const visit = (node: ts.Node): void => {
    if (
      ts.isBinaryExpression(node)
      && node.operatorToken.kind === ts.SyntaxKind.AsteriskToken
      && (isHundredLiteral(node.left) || isHundredLiteral(node.right))
      && isDisplaySink(node, sourceFile)
      && !hasCssStyleAncestor(node)
    ) {
      const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
      hits.push({
        file,
        line: line + 1,
        excerpt: node.getText(sourceFile).trim(),
        message: UNROUNDED_PERCENT_MESSAGE,
      });
    }
    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return hits;
}

export function collectUnroundedPercentViolations(
  files: readonly SourceEntry[],
  backlog: Readonly<Record<string, BacklogEntry>> = {},
): DisplayNumberViolation[] {
  const violations: DisplayNumberViolation[] = [];
  const countsByFile = new Map<string, number>();

  for (const { file, source } of files) {
    if (file.includes('.test.')) continue;
    if (EXCLUDED_PERCENT_DIRECTORIES.some((prefix) => file.startsWith(prefix))) continue;

    const hits = scanUnroundedPercentInFile(file, source);
    countsByFile.set(file, hits.length);
    const allowed = backlog[file]?.count ?? 0;
    if (hits.length > allowed) {
      violations.push(...hits.slice(allowed));
    }
  }

  // Two-way ratchet: a cleared or removed file still listed in the backlog must be lowered or deleted.
  for (const [file, entry] of Object.entries(backlog)) {
    const seen = countsByFile.get(file);
    if (seen === undefined) {
      violations.push({
        file,
        line: 1,
        excerpt: `backlog ratchet: ${entry.count.toString()} recorded, file absent from scanned scope`,
        message: `UNROUNDED_PERCENT_BACKLOG lists ${file} (${entry.count.toString()} site(s)) which is no longer in scope; remove it.`,
      });
    } else if (seen < entry.count) {
      violations.push({
        file,
        line: 1,
        excerpt: `backlog ratchet: ${entry.count.toString()} recorded, ${seen.toString()} found`,
        message: `UNROUNDED_PERCENT_BACKLOG records ${entry.count.toString()} site(s) in ${file} and only ${seen.toString()} remain. Lower the entry to ${seen.toString()} (or remove it at zero) in the same commit.`,
      });
    }
  }

  return violations;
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

describe('unrounded percent display-sink scanner', () => {
  const scan = (source: string, file = 'src/ui/fixture.tsx'): DisplayNumberViolation[] =>
    collectUnroundedPercentViolations([{ file, source }]);

  it('flags unrounded percent in .toString(), NumberInput attributes, string concatenation, String(), and template spans', () => {
    expect(scan('const a = `Scale: ${(s * 100).toString()}%`;')).toHaveLength(1);
    expect(scan('const b = <DraftNumberInput value={o * 100} />;')).toHaveLength(1);
    expect(scan("const c = 'Opacity: ' + (o * 100).toString();")).toHaveLength(1);
    expect(scan("const d = 'Opacity: ' + (o * 100);")).toHaveLength(1);
    expect(scan("const e = (o * 100) + '%';")).toHaveLength(1);
    expect(scan('const f = String(o * 100);')).toHaveLength(1);
    expect(scan('const g = `${100 * o}%`;')).toHaveLength(1);
    expect(scan('const h = <DraftNumberInput min={a * 100} max={b * 100} />;')).toHaveLength(2);
    expect(scan('const a = `Scale: ${(s * 100).toString()}%`;')[0]?.message).toBe(UNROUNDED_PERCENT_MESSAGE);
  });

  it('allows CSS style attributes, CSS layout property assignments, non-NumberInput tags, and rounded formatters', () => {
    expect(scan('const a = <div style={{ left: `${x * 100}%` }} />;')).toEqual([]);
    expect(scan('const b = { width: `${x * 100}%` };')).toEqual([]);
    expect(scan('const c = percentText(o);')).toEqual([]);
    expect(scan('const d = Math.round(o * 100);')).toEqual([]);
    expect(scan('const e = `${Math.round(o * 100)}%`;')).toEqual([]);
    expect(scan('const f = <Slider min={a * 100} max={b * 100} value={c * 100} />;')).toEqual([]);
  });

  it('excludes test files and session R recorded-lazy directories', () => {
    const offending = 'const a = `Scale: ${(s * 100).toString()}%`;';
    expect(scan(offending, 'src/ui/foo.test.tsx')).toEqual([]);
    for (const prefix of EXCLUDED_PERCENT_DIRECTORIES) {
      expect(scan(offending, `${prefix}Sample.tsx`)).toEqual([]);
    }
  });

  it('enforces the two-way backlog ratchet', () => {
    const backlog: Record<string, BacklogEntry> = {
      'src/ui/a.tsx': { count: 1, reason: 'fixture exemption' },
    };
    const oneHit = 'const a = `${x * 100}%`;';
    const twoHits = 'const a = `${x * 100}% ${y * 100}%`;';
    const zeroHits = 'const a = percentText(x);';

    expect(collectUnroundedPercentViolations([{ file: 'src/ui/a.tsx', source: oneHit }], backlog)).toEqual([]);
    expect(collectUnroundedPercentViolations([{ file: 'src/ui/a.tsx', source: twoHits }], backlog)).toHaveLength(1);
    expect(collectUnroundedPercentViolations([{ file: 'src/ui/a.tsx', source: zeroHits }], backlog)).toHaveLength(1);
    expect(collectUnroundedPercentViolations([], backlog)).toHaveLength(1);
  });
});

describe('irregular countNoun singular scanner', () => {
  const scan = (source: string, file = 'src/ui/fixture.ts'): DisplayNumberViolation[] =>
    collectIrregularCountNounViolations([{ file, source }]);

  it('flags two-argument countNoun calls with irregular singulars', () => {
    expect(scan("const a = countNoun(n, 'entry');")).toHaveLength(1);
    expect(scan("const b = countNoun(n, 'local font family');")).toHaveLength(1);
    expect(scan("const c = countNoun(n, 'canvas');")).toHaveLength(1);
    expect(scan("const d = countNoun(n, 'box');")).toHaveLength(1);
    expect(scan("const e = countNoun(n, 'batch');")).toHaveLength(1);
    expect(scan("const f = countNoun(n, 'brush');")).toHaveLength(1);
  });

  it('allows explicit plurals, regular singulars (including vowel + y), and skips test files', () => {
    expect(scan("const a = countNoun(n, 'entry', 'entries');")).toEqual([]);
    expect(scan("const b = countNoun(n, 'photo');")).toEqual([]);
    expect(scan("const c = countNoun(n, 'day');")).toEqual([]);
    expect(scan("const d = countNoun(n, 'key');")).toEqual([]);
    expect(scan("const e = countNoun(n, 'entry');", 'src/lib/shell/fixture.test.ts')).toEqual([]);
  });
});

describe('shipping tree display-number contracts', () => {
  const uiFiles = readTreeFiles(UI_ROOT);
  const shellFiles = readTreeFiles(SHELL_ROOT);

  it('has no unrounded percent display sinks outside the exact two-way backlog', () => {
    const inScopeCount = uiFiles.filter(
      ({ file }) => !EXCLUDED_PERCENT_DIRECTORIES.some((prefix) => file.startsWith(prefix)),
    ).length;
    expect(inScopeCount).toBeGreaterThan(100);

    const violations = collectUnroundedPercentViolations(uiFiles, UNROUNDED_PERCENT_BACKLOG);
    expect(violations, formatViolations(violations)).toEqual([]);
  });

  it('has no two-argument countNoun calls with irregular singulars across src/ui and src/lib/shell', () => {
    const allFiles = [...uiFiles, ...shellFiles];
    expect(allFiles.length).toBeGreaterThan(100);

    const violations = collectIrregularCountNounViolations(allFiles);
    expect(violations, formatViolations(violations)).toEqual([]);
  });
});
