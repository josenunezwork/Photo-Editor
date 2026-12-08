/**
 * Measure what a seam inside a large closure would have to carry across a
 * hook boundary — the "ports" number ADR 0068 §4 budgets at 12.
 *
 * SHAPE2 (2026-09-16) measured five seams with a scratch script and had to
 * correct it four times inside one round: it scored words inside comments and
 * string literals, counted `summary.busyLabel` as a read of `busyLabel`, and
 * scored a `const previewDocument` declared inside the seam as a port of the
 * component. This is that measurement productised, on the TypeScript AST
 * rather than on text, so none of those four classes can recur.
 *
 * Usage:
 *   npx vite-node scripts/measure-closure-ports.ts <file> <start> <end> name=lo-hi …
 *   npx vite-node scripts/measure-closure-ports.ts … --json
 *
 * `<start>`/`<end>` are the closure's own line range (the component body);
 * each `name=lo-hi` is a seam inside it. A seam may be given more than once
 * with the same name, for a family that is not contiguous.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import ts from 'typescript';
import { isEntryModule } from './lib/isEntryModule';

export interface SeamRange {
  readonly end: number;
  readonly name: string;
  readonly start: number;
}

export interface SeamPorts {
  /** Closure identifiers the seam reads, before subtracting what it owns. */
  readonly identifiersRead: number;
  readonly name: string;
  /** Closure names read only inside this seam: they would move with it. */
  readonly owned: readonly string[];
  readonly ports: readonly string[];
  readonly refs: readonly string[];
  /** `ports.length` — the number a hook signature would have to carry. */
  readonly residual: number;
  readonly setters: readonly string[];
  readonly values: readonly string[];
}

export interface ClosurePortsReport {
  readonly closure: { readonly end: number; readonly start: number };
  readonly file: string;
  readonly seams: readonly SeamPorts[];
}

interface Scope {
  readonly declarations: Map<string, ts.Node>;
  readonly node: ts.Node;
  readonly parent: Scope | null;
}

const compareText = (left: string, right: string): number =>
  left < right ? -1 : left > right ? 1 : 0;

function isScopeNode(node: ts.Node): boolean {
  return ts.isSourceFile(node)
    || ts.isFunctionLike(node)
    || ts.isBlock(node)
    || ts.isCaseBlock(node)
    || ts.isCatchClause(node)
    || ts.isForStatement(node)
    || ts.isForInStatement(node)
    || ts.isForOfStatement(node);
}

function bindingNames(name: ts.BindingName): ts.Identifier[] {
  if (ts.isIdentifier(name)) return [name];
  return name.elements.flatMap((element) =>
    ts.isOmittedExpression(element) ? [] : bindingNames(element.name));
}

/** Every scope in the file, each holding the declarations introduced in it. */
function buildScopes(sourceFile: ts.SourceFile): Map<ts.Node, Scope> {
  const scopes = new Map<ts.Node, Scope>();
  const walk = (node: ts.Node, parent: Scope | null): void => {
    let scope = parent;
    if (isScopeNode(node) || parent === null) {
      scope = { declarations: new Map<string, ts.Node>(), node, parent };
      scopes.set(node, scope);
    }
    const declare = (names: readonly ts.Identifier[], target: Scope | null): void => {
      for (const name of names) target?.declarations.set(name.text, name.parent);
    };
    if (ts.isVariableDeclaration(node)) declare(bindingNames(node.name), scope);
    else if (ts.isParameter(node)) declare(bindingNames(node.name), scope);
    else if (ts.isFunctionDeclaration(node) && node.name) declare([node.name], scope?.parent ?? scope);
    else if (ts.isClassDeclaration(node) && node.name) declare([node.name], scope?.parent ?? scope);
    else if (ts.isImportClause(node) && node.name) declare([node.name], scope);
    else if (ts.isImportSpecifier(node) || ts.isNamespaceImport(node)) declare([node.name], scope);
    ts.forEachChild(node, (child) => { walk(child, scope); });
  };
  walk(sourceFile, null);
  return scopes;
}

function enclosingScope(node: ts.Node, scopes: ReadonlyMap<ts.Node, Scope>): Scope | null {
  let current: ts.Node | undefined = node;
  while (current) {
    const scope = scopes.get(current);
    if (scope) return scope;
    current = current.parent;
  }
  return null;
}

function resolveDeclaration(
  identifier: ts.Identifier,
  scopes: ReadonlyMap<ts.Node, Scope>,
): ts.Node | null {
  let scope = enclosingScope(identifier.parent, scopes);
  while (scope) {
    const declaration = scope.declarations.get(identifier.text);
    if (declaration) return declaration;
    scope = scope.parent;
  }
  return null;
}

/**
 * Is this identifier a value read? Comments and string literals never reach
 * here (they are not identifiers); a property NAME never does either, so
 * `summary.busyLabel` is one read of `summary`.
 */
function isValueRead(node: ts.Identifier): boolean {
  const parent = node.parent;
  if (ts.isPropertyAccessExpression(parent) && parent.name === node) return false;
  if (ts.isQualifiedName(parent) && parent.right === node) return false;
  if (
    (ts.isPropertyAssignment(parent)
      || ts.isMethodDeclaration(parent)
      || ts.isPropertyDeclaration(parent)
      || ts.isGetAccessorDeclaration(parent)
      || ts.isSetAccessorDeclaration(parent)
      || ts.isEnumMember(parent))
    && parent.name === node
  ) {
    return false;
  }
  if (
    (ts.isVariableDeclaration(parent)
      || ts.isParameter(parent)
      || ts.isBindingElement(parent)
      || ts.isFunctionDeclaration(parent)
      || ts.isClassDeclaration(parent)
      || ts.isImportSpecifier(parent)
      || ts.isImportClause(parent)
      || ts.isNamespaceImport(parent))
    && (parent as { readonly name?: ts.Node }).name === node
  ) {
    return false;
  }
  if (ts.isBindingElement(parent) && parent.propertyName === node) return false;
  if (ts.isJsxAttribute(parent) && parent.name === node) return false;
  if (
    (ts.isBreakStatement(parent) || ts.isContinueStatement(parent) || ts.isLabeledStatement(parent))
    && parent.label === node
  ) {
    return false;
  }
  // A type position reads no value, so it carries nothing across a boundary.
  let current: ts.Node | undefined = node.parent;
  while (current) {
    if (ts.isTypeNode(current) || ts.isTypeAliasDeclaration(current) || ts.isInterfaceDeclaration(current)) {
      return false;
    }
    if (ts.isFunctionLike(current) || ts.isSourceFile(current)) break;
    current = current.parent;
  }
  return true;
}

function lineOf(node: ts.Node, sourceFile: ts.SourceFile): number {
  return sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
}

function withinAny(line: number, ranges: readonly SeamRange[]): boolean {
  return ranges.some((range) => line >= range.start && line <= range.end);
}

function isRefName(name: string): boolean {
  return name.endsWith('Ref');
}

function isSetterName(name: string): boolean {
  return /^set[A-Z]/u.test(name);
}

export function measureClosurePorts(
  source: string,
  fileName: string,
  closure: { readonly end: number; readonly start: number },
  seams: readonly SeamRange[],
): ClosurePortsReport {
  const sourceFile = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
    fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const scopes = buildScopes(sourceFile);

  // The closure's line range names where its own declarations live; the reads
  // that decide ownership run to the end of the component, JSX return
  // included. SHAPE2's scratch script stopped at the range and called five
  // `inlineText*` refs exclusive that the JSX also reads.
  let componentSpan: { end: number; start: number } | null = null;
  const findSpan = (node: ts.Node): void => {
    if (ts.isFunctionLike(node)) {
      const start = lineOf(node, sourceFile);
      const end = sourceFile.getLineAndCharacterOfPosition(node.getEnd()).line + 1;
      if (
        start <= closure.start
        && end >= closure.end
        && (componentSpan === null || end - start < componentSpan.end - componentSpan.start)
      ) {
        componentSpan = { end, start };
      }
    }
    ts.forEachChild(node, findSpan);
  };
  findSpan(sourceFile);
  const span: { end: number; start: number } = componentSpan
    ?? { end: closure.end, start: closure.start };

  // Every read in the closure, resolved once: identifier -> declaration.
  interface Read { readonly declaration: ts.Node; readonly line: number; readonly name: string }
  const reads: Read[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node) && isValueRead(node)) {
      const line = lineOf(node, sourceFile);
      if (line >= span.start && line <= span.end) {
        const declaration = resolveDeclaration(node, scopes);
        if (declaration) reads.push({ declaration, line, name: node.text });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);

  // A closure binding is declared inside the closure's own line range. A
  // module-scope name is not a port: it moves as an import.
  const closureDeclaration = (declaration: ts.Node): boolean => {
    const line = lineOf(declaration, sourceFile);
    return line >= closure.start && line <= closure.end;
  };

  const names = new Map<string, SeamRange[]>();
  for (const seam of seams) {
    const existing = names.get(seam.name) ?? [];
    existing.push(seam);
    names.set(seam.name, existing);
  }

  const measured: SeamPorts[] = [];
  for (const [name, ranges] of names) {
    const candidates = new Map<string, ts.Node>();
    for (const read of reads) {
      if (!withinAny(read.line, ranges)) continue;
      if (!closureDeclaration(read.declaration)) continue;
      // Shadowing at any depth: a declaration inside the seam is the seam's.
      if (withinAny(lineOf(read.declaration, sourceFile), ranges)) continue;
      candidates.set(read.name, read.declaration);
    }
    const owned: string[] = [];
    const ports: string[] = [];
    for (const [candidate, declaration] of candidates) {
      const readElsewhere = reads.some((read) =>
        read.declaration === declaration && !withinAny(read.line, ranges));
      if (readElsewhere) ports.push(candidate);
      else owned.push(candidate);
    }
    ports.sort(compareText);
    owned.sort(compareText);
    measured.push({
      identifiersRead: candidates.size,
      name,
      owned,
      ports,
      refs: ports.filter(isRefName),
      residual: ports.length,
      setters: ports.filter(isSetterName),
      values: ports.filter((port) => !isRefName(port) && !isSetterName(port)),
    });
  }

  return { closure, file: fileName, seams: measured };
}

export function parseSeamArguments(args: readonly string[]): {
  readonly closure: { readonly end: number; readonly start: number };
  readonly file: string;
  readonly json: boolean;
  readonly seams: readonly SeamRange[];
} {
  const positional = args.filter((argument) => argument !== '--json');
  const json = args.includes('--json');
  const [file, start, end, ...rest] = positional;
  if (!file || !start || !end || rest.length === 0) {
    throw new Error(
      'usage: measure-closure-ports <file> <closure-start> <closure-end> name=lo-hi … [--json]',
    );
  }
  const seams = rest.map((argument) => {
    const match = /^([^=]+)=(\d+)-(\d+)$/u.exec(argument);
    if (!match) throw new Error(`measure-closure-ports: expected name=lo-hi, got ${argument}`);
    return {
      end: Number.parseInt(match[3]!, 10),
      name: match[1]!,
      start: Number.parseInt(match[2]!, 10),
    };
  });
  return {
    closure: { end: Number.parseInt(end, 10), start: Number.parseInt(start, 10) },
    file,
    json,
    seams,
  };
}

export function formatClosurePorts(report: ClosurePortsReport): string {
  const lines = [
    `${report.file}  closure :${report.closure.start.toString()}–${report.closure.end.toString()}`,
    'SEAM                      READ  REFS  SETTERS  OWNED  RESIDUAL',
  ];
  for (const seam of report.seams) {
    lines.push([
      seam.name.padEnd(24),
      seam.identifiersRead.toString().padStart(5),
      seam.refs.length.toString().padStart(5),
      seam.setters.length.toString().padStart(8),
      seam.owned.length.toString().padStart(6),
      seam.residual.toString().padStart(9),
    ].join(' '));
  }
  for (const seam of report.seams) {
    lines.push('', `${seam.name} ports (${seam.residual.toString()}): ${seam.ports.join(', ') || '—'}`);
    if (seam.owned.length > 0) lines.push(`${seam.name} owned: ${seam.owned.join(', ')}`);
  }
  return lines.join('\n');
}

export function runClosurePortsCli(
  args: readonly string[],
  repositoryRoot = process.cwd(),
): string {
  const parsed = parseSeamArguments(args);
  const path = resolve(repositoryRoot, parsed.file);
  const report = measureClosurePorts(
    readFileSync(path, 'utf8'),
    parsed.file,
    parsed.closure,
    parsed.seams,
  );
  return parsed.json ? JSON.stringify(report, null, 2) : formatClosurePorts(report);
}

if (isEntryModule(import.meta.url)) {
  // eslint-disable-next-line no-console -- this script's whole output is its report
  console.log(runClosurePortsCli(process.argv.slice(2)));
}
