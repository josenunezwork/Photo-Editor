import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { posix, resolve as resolveFileSystemPath } from 'node:path';

import ts from 'typescript';

import { MANUAL_CHUNK_SOURCE_PINS } from '../vite.config';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Inventory Types and Dependents          — The pin kinds, their dependents, and the inventory shapes every reader below produces.
//   2. Scope and Binding Resolution            — One TypeScript parse plus lexical scoping: which declaration a name in a test actually means.
//   3. Static Value Evaluation                 — The decidable subset of JavaScript a path expression may use — literals, joins, module URLs, lists and objects.
//   4. Pin Tables and Path Literals            — The SHA attestation tables, boundary-script constants and check-docs literals that name a path without reading it.
//   5. Reader Calls and Local Helpers          — Which calls read a file or a directory, whether the read is guarded, and the per-file helper a test wraps them in.
//   6. Enumeration Frames and the Reader Walk  — Loop and callback frames, anchored directories, and the walk that turns all of it into paths plus an honest unresolved bucket.
//   7. Helper, Browser and Filesystem Adapters — src/test helper propagation, literal browser imports, and the directory walk that feeds the inventory.
//   8. Inventory Build, Validation and CLI     — Assembling every dependent into one table, failing closed on a dangling pin, and the filter/format/CLI surface.
// Search for "── N." to jump. Readers that parse this file as text: none.

// `optional` is an exact path a test reads inside a `try`/`catch` — a read
// that is allowed to find nothing (an authorised extraction target that has
// not been extracted yet contributes zero occurrences). It is a real
// dependency to rewrite before a move, but it is not an existence claim, so
// `danglingSourcePinEntries` does not require the file.
// ── 1. Inventory Types and Dependents ────────────────────────────────────────
export type SourcePinMatch = 'exact' | 'optional' | 'prefix';

export type SourcePinDependent =
  | 'boundary-script'
  | 'chunk-pin'
  | 'docs-check-literal'
  | 'sha-pin:current'
  | 'sha-pin:evidence'
  | 'sha-pin:historical'
  | `browser-module:${string}`
  | `source-reader:${string}`;

export interface SourcePinEntry {
  readonly dependents: readonly SourcePinDependent[];
  readonly matches: readonly SourcePinMatch[];
  readonly path: string;
}

export interface UnresolvedSourceReader {
  readonly expression: string;
  readonly line: number;
  readonly reason: 'computed' | 'outside-repository';
  readonly test: string;
}

export interface SourcePinInventory {
  readonly entries: readonly SourcePinEntry[];
  readonly unresolved: readonly UnresolvedSourceReader[];
}

export interface ParsedSourcePin {
  readonly dependent: SourcePinDependent;
  readonly match: SourcePinMatch;
  readonly path: string;
}

export interface ParsedSourceReaders {
  /**
   * Repository directories the test enumerates with `readdir`/`readdirSync`.
   * These become prefix pins: a Class A walker (ADR 0068 §1.3) reads whatever
   * is under its root, so every file below it depends on that test even though
   * no literal names it.
   */
  readonly directories: readonly string[];
  /** Paths read inside a `try` block: present in the inventory, not asserted to exist. */
  readonly optionalPaths: readonly string[];
  readonly paths: readonly string[];
  readonly unresolved: readonly UnresolvedSourceReader[];
}

const REPOSITORY_SENTINEL = '/__gimpshop_repository__';
const DEFAULT_REPOSITORY_ROOT = fileURLToPath(new URL('../', import.meta.url));
const SHA_TABLE_DEPENDENTS = {
  CURRENT_LIVE_EVALUATOR_SOURCE_SHA256: 'sha-pin:current',
  HISTORICAL_LIVE_EVALUATOR_SOURCE_SHA256: 'sha-pin:historical',
  PINNED_HISTORICAL_EVIDENCE_SHA256: 'sha-pin:evidence',
} as const satisfies Readonly<Record<string, SourcePinDependent>>;

const compareText = (left: string, right: string): number =>
  left < right ? -1 : left > right ? 1 : 0;

interface VariableBinding {
  readonly declaration: ts.VariableDeclaration;
  readonly initializer: ts.Expression;
  readonly name: string;
  readonly scope: ts.Node;
}

interface ParseContext {
  readonly bindings: readonly VariableBinding[];
  readonly nameBindings: readonly NameBinding[];
  readonly sourceFile: ts.SourceFile;
  readonly testPath: string;
}

interface NameBinding {
  readonly declaration: ts.Node;
  readonly name: string;
  readonly scope: ts.Node;
}

interface StaticString {
  readonly kind: 'string';
  readonly value: string;
}

interface StaticRepositoryPath {
  readonly absolute: string;
  readonly directory: boolean;
  readonly kind: 'repository-path';
}

interface StaticObjectValue {
  readonly kind: 'object';
  readonly properties: ReadonlyMap<string, StaticValue>;
}

interface StaticListValue {
  readonly kind: 'list';
  readonly items: readonly StaticValue[];
}

type StaticValue =
  | StaticListValue
  | StaticObjectValue
  | StaticRepositoryPath
  | StaticString;

// Keyed by the declaration a name resolves to — a parameter of a local reader
// helper, or the loop variable of a `for…of`/array-callback frame. A
// destructuring declaration holds one object or list value for the whole
// pattern; `substitutedBindingValue` picks the element the name stands for.
type StaticSubstitutions = ReadonlyMap<ts.Node, StaticValue>;

// ── 2. Scope and Binding Resolution ──────────────────────────────────────────
function scriptKind(fileName: string): ts.ScriptKind {
  return fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
}

function parseSourceFile(source: string, fileName: string): ts.SourceFile {
  return ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
    scriptKind(fileName),
  );
}

function parseSourceFileStrict(source: string, fileName: string): ts.SourceFile {
  const sourceFile = parseSourceFile(source, fileName);
  const diagnostics = (sourceFile as ts.SourceFile & {
    readonly parseDiagnostics: readonly ts.Diagnostic[];
  }).parseDiagnostics;
  if (diagnostics.length === 0) return sourceFile;
  const diagnostic = diagnostics[0]!;
  const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ');
  throw new Error(`source pins: could not parse ${fileName}: ${message}`);
}

function lexicalScope(declaration: ts.Node): ts.Node {
  let current: ts.Node | undefined = declaration.parent;
  while (current) {
    if (
      ts.isBlock(current)
      || ts.isCaseBlock(current)
      || ts.isCatchClause(current)
      || ts.isForInStatement(current)
      || ts.isForOfStatement(current)
      || ts.isForStatement(current)
      || ts.isModuleBlock(current)
      || ts.isSourceFile(current)
    ) {
      return current;
    }
    current = current.parent;
  }
  return declaration.getSourceFile();
}

function functionScope(declaration: ts.Node): ts.Node {
  let current: ts.Node | undefined = declaration.parent;
  while (current) {
    if (ts.isFunctionLike(current) || ts.isSourceFile(current)) return current;
    current = current.parent;
  }
  return declaration.getSourceFile();
}

function bindingIdentifiers(name: ts.BindingName): ts.Identifier[] {
  if (ts.isIdentifier(name)) return [name];
  return name.elements.flatMap((element) =>
    ts.isOmittedExpression(element) ? [] : bindingIdentifiers(element.name));
}

function collectNameBindings(sourceFile: ts.SourceFile): NameBinding[] {
  const bindings: NameBinding[] = [];
  const add = (declaration: ts.Node, names: readonly ts.Identifier[], scope: ts.Node): void => {
    for (const name of names) bindings.push({ declaration, name: name.text, scope });
  };
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node)) {
      const declarationList = ts.isVariableDeclarationList(node.parent) ? node.parent : null;
      const scope = ts.isCatchClause(node.parent)
        ? node.parent
        : declarationList && (declarationList.flags & ts.NodeFlags.BlockScoped) !== 0
          ? lexicalScope(node)
          : functionScope(node);
      add(node, bindingIdentifiers(node.name), scope);
    } else if (ts.isParameter(node)) {
      add(node, bindingIdentifiers(node.name), node.parent);
    } else if (ts.isFunctionDeclaration(node) && node.name) {
      add(node, [node.name], lexicalScope(node));
    } else if (ts.isFunctionExpression(node) && node.name) {
      add(node, [node.name], node);
    } else if (ts.isClassDeclaration(node) && node.name) {
      add(node, [node.name], lexicalScope(node));
    } else if (ts.isClassExpression(node) && node.name) {
      add(node, [node.name], node);
    } else if (ts.isEnumDeclaration(node)) {
      add(node, [node.name], lexicalScope(node));
    } else if (ts.isImportClause(node) && node.name) {
      add(node, [node.name], sourceFile);
    } else if (ts.isImportSpecifier(node) || ts.isNamespaceImport(node)) {
      add(node, [node.name], sourceFile);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return bindings;
}

function collectConstBindings(sourceFile: ts.SourceFile): VariableBinding[] {
  const bindings: VariableBinding[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isVariableDeclaration(node)
      && ts.isIdentifier(node.name)
      && node.initializer
      && ts.isVariableDeclarationList(node.parent)
      && (node.parent.flags & ts.NodeFlags.Const) !== 0
    ) {
      bindings.push({
        declaration: node,
        initializer: node.initializer,
        name: node.name.text,
        scope: lexicalScope(node),
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return bindings;
}

function parseContext(source: string, fileName: string): ParseContext {
  const sourceFile = parseSourceFile(source, fileName);
  return {
    bindings: collectConstBindings(sourceFile),
    nameBindings: collectNameBindings(sourceFile),
    sourceFile,
    testPath: fileName,
  };
}

function bindingForNameUse(
  identifier: ts.Identifier,
  context: ParseContext,
): NameBinding | null {
  const usePosition = identifier.getStart(context.sourceFile);
  const candidates = context.nameBindings.filter((binding) =>
    binding.name === identifier.text
    && binding.scope.getStart(context.sourceFile) <= usePosition
    && binding.scope.getEnd() >= usePosition);
  candidates.sort((left, right) => {
    const leftSpan = left.scope.getEnd() - left.scope.getStart(context.sourceFile);
    const rightSpan = right.scope.getEnd() - right.scope.getStart(context.sourceFile);
    return leftSpan - rightSpan
      || right.declaration.getStart(context.sourceFile)
        - left.declaration.getStart(context.sourceFile);
  });
  return candidates[0] ?? null;
}

function bindingForIdentifier(
  identifier: ts.Identifier,
  context: ParseContext,
): VariableBinding | null {
  const usePosition = identifier.getStart(context.sourceFile);
  const candidates = context.bindings.filter((binding) => {
    const scopeStart = binding.scope.getStart(context.sourceFile);
    return binding.name === identifier.text
      && binding.declaration.getStart(context.sourceFile) < usePosition
      && scopeStart <= usePosition
      && binding.scope.getEnd() >= usePosition;
  });
  candidates.sort((left, right) => {
    const leftSpan = left.scope.getEnd() - left.scope.getStart(context.sourceFile);
    const rightSpan = right.scope.getEnd() - right.scope.getStart(context.sourceFile);
    return leftSpan - rightSpan
      || right.declaration.getStart(context.sourceFile)
        - left.declaration.getStart(context.sourceFile);
  });
  return candidates[0] ?? null;
}

function unwrapExpression(expression: ts.Expression): ts.Expression {
  let current = expression;
  while (
    ts.isAsExpression(current)
    || ts.isNonNullExpression(current)
    || ts.isParenthesizedExpression(current)
    || ts.isSatisfiesExpression(current)
    || ts.isTypeAssertionExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

function repositoryPath(absolute: string, directory = false): StaticRepositoryPath {
  return {
    absolute: posix.normalize(absolute),
    directory,
    kind: 'repository-path',
  };
}

function metaPropertyName(expression: ts.Expression): string | null {
  const unwrapped = unwrapExpression(expression);
  if (
    !ts.isPropertyAccessExpression(unwrapped)
    || !ts.isMetaProperty(unwrapped.expression)
    || unwrapped.expression.keywordToken !== ts.SyntaxKind.ImportKeyword
    || unwrapped.expression.name.text !== 'meta'
  ) {
    return null;
  }
  return unwrapped.name.text;
}

function calledName(expression: ts.LeftHandSideExpression): string | null {
  if (ts.isIdentifier(expression)) return expression.text;
  if (ts.isPropertyAccessExpression(expression)) return expression.name.text;
  return null;
}

// ── 3. Static Value Evaluation ───────────────────────────────────────────────
function declaredBindingName(declaration: ts.Node): ts.BindingName | null {
  if (ts.isVariableDeclaration(declaration) || ts.isParameter(declaration)) {
    return declaration.name;
  }
  return null;
}

/**
 * The value a single name takes when its whole declaration was substituted.
 *
 * `for (const { label, url } of SOURCES)` binds two names through one
 * declaration, so the frame carries the element and this resolves `url`
 * against the object's properties. A plain identifier binding takes the
 * element itself.
 */
function substitutedBindingValue(
  declaration: ts.Node,
  name: string,
  value: StaticValue,
): StaticValue | null {
  const bindingName = declaredBindingName(declaration);
  if (!bindingName || ts.isIdentifier(bindingName)) return value;
  if (ts.isObjectBindingPattern(bindingName)) {
    if (value.kind !== 'object') return null;
    for (const element of bindingName.elements) {
      if (element.dotDotDotToken || !ts.isIdentifier(element.name)) continue;
      if (element.name.text !== name) continue;
      const property = element.propertyName;
      const key = property
        ? (ts.isIdentifier(property) || ts.isStringLiteral(property) || ts.isNumericLiteral(property)
          ? property.text
          : null)
        : element.name.text;
      return key === null ? null : value.properties.get(key) ?? null;
    }
    return null;
  }
  if (value.kind !== 'list') return null;
  for (const [index, element] of bindingName.elements.entries()) {
    if (ts.isOmittedExpression(element) || element.dotDotDotToken) continue;
    if (!ts.isIdentifier(element.name) || element.name.text !== name) continue;
    return value.items[index] ?? null;
  }
  return null;
}

function evaluateStaticValue(
  expression: ts.Expression,
  context: ParseContext,
  seenBindings: ReadonlySet<ts.VariableDeclaration> = new Set(),
  substitutions: StaticSubstitutions = new Map(),
): StaticValue | null {
  const node = unwrapExpression(expression);

  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return { kind: 'string', value: node.text };
  }

  if (ts.isTemplateExpression(node)) {
    let value = node.head.text;
    for (const span of node.templateSpans) {
      const substitution = evaluateStaticValue(
        span.expression,
        context,
        seenBindings,
        substitutions,
      );
      if (!substitution || substitution.kind !== 'string') return null;
      value += substitution.value + span.literal.text;
    }
    return { kind: 'string', value };
  }

  if (ts.isIdentifier(node)) {
    const visibleBinding = bindingForNameUse(node, context);
    const substituted = visibleBinding
      ? substitutions.get(visibleBinding.declaration)
      : undefined;
    if (substituted) {
      return substitutedBindingValue(visibleBinding!.declaration, node.text, substituted);
    }
    if (node.text === '__dirname') {
      return repositoryPath(
        posix.join(REPOSITORY_SENTINEL, posix.dirname(context.testPath)),
        true,
      );
    }
    const binding = bindingForIdentifier(node, context);
    if (
      !binding
      || visibleBinding?.declaration !== binding.declaration
      || seenBindings.has(binding.declaration)
    ) {
      return null;
    }
    const nextSeen = new Set(seenBindings);
    nextSeen.add(binding.declaration);
    return evaluateStaticValue(binding.initializer, context, nextSeen, substitutions);
  }

  const metaName = metaPropertyName(node);
  if (metaName === 'dirname') {
    return repositoryPath(
      posix.join(REPOSITORY_SENTINEL, posix.dirname(context.testPath)),
      true,
    );
  }
  if (metaName === 'url') {
    return repositoryPath(posix.join(REPOSITORY_SENTINEL, context.testPath), false);
  }

  if (ts.isPropertyAccessExpression(node) && node.name.text === 'href') {
    return evaluateStaticValue(node.expression, context, seenBindings, substitutions);
  }

  if (ts.isArrayLiteralExpression(node)) {
    const items: StaticValue[] = [];
    for (const element of node.elements) {
      if (ts.isOmittedExpression(element) || ts.isSpreadElement(element)) return null;
      const value = evaluateStaticValue(element, context, seenBindings, substitutions);
      if (!value) return null;
      items.push(value);
    }
    return { items, kind: 'list' };
  }

  if (ts.isObjectLiteralExpression(node)) {
    const properties = new Map<string, StaticValue>();
    for (const member of node.properties) {
      // A spread hides the shape, so the whole literal stops being decidable.
      if (ts.isSpreadAssignment(member)) return null;
      if (ts.isPropertyAssignment(member)) {
        const key = propertyName(member.name, context);
        const value = evaluateStaticValue(
          member.initializer,
          context,
          seenBindings,
          substitutions,
        );
        // A non-static member is simply absent: a lookup of it returns null.
        if (key !== null && value) properties.set(key, value);
        continue;
      }
      if (ts.isShorthandPropertyAssignment(member)) {
        const value = evaluateStaticValue(member.name, context, seenBindings, substitutions);
        if (value) properties.set(member.name.text, value);
      }
    }
    return { kind: 'object', properties };
  }

  if (ts.isPropertyAccessExpression(node)) {
    const target = evaluateStaticValue(node.expression, context, seenBindings, substitutions);
    return target?.kind === 'object' ? target.properties.get(node.name.text) ?? null : null;
  }

  if (ts.isElementAccessExpression(node)) {
    const target = evaluateStaticValue(node.expression, context, seenBindings, substitutions);
    if (!target) return null;
    const index = unwrapExpression(node.argumentExpression);
    if (target.kind === 'list' && ts.isNumericLiteral(index)) {
      return target.items[Number(index.text)] ?? null;
    }
    if (target.kind !== 'object') return null;
    const key = evaluateStaticValue(node.argumentExpression, context, seenBindings, substitutions);
    return key?.kind === 'string' ? target.properties.get(key.value) ?? null : null;
  }

  if (ts.isBinaryExpression(node)) {
    if (node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) {
      const left = evaluateStaticValue(node.left, context, seenBindings, substitutions);
      const right = evaluateStaticValue(node.right, context, seenBindings, substitutions);
      if (!left || !right) return null;
      if (left.kind === 'string' && right.kind === 'string' && left.value === right.value) {
        return left;
      }
      if (
        left.kind === 'repository-path'
        && right.kind === 'repository-path'
        && left.absolute === right.absolute
      ) {
        return left;
      }
      return null;
    }
    if (node.operatorToken.kind !== ts.SyntaxKind.PlusToken) return null;
    const left = evaluateStaticValue(node.left, context, seenBindings, substitutions);
    const right = evaluateStaticValue(node.right, context, seenBindings, substitutions);
    if (!left || !right) return null;
    if (left.kind === 'string' && right.kind === 'string') {
      return { kind: 'string', value: left.value + right.value };
    }
    if (left.kind === 'repository-path' && right.kind === 'string') {
      return repositoryPath(left.absolute + right.value, right.value.endsWith('/'));
    }
    return null;
  }

  if (ts.isCallExpression(node)) {
    const name = calledName(node.expression);
    if (
      name === 'cwd'
      && ts.isPropertyAccessExpression(node.expression)
      && ts.isIdentifier(node.expression.expression)
      && node.expression.expression.text === 'process'
      && node.arguments.length === 0
    ) {
      return repositoryPath(REPOSITORY_SENTINEL, true);
    }

    if (name === 'fileURLToPath' && node.arguments.length === 1) {
      return evaluateStaticValue(node.arguments[0]!, context, seenBindings, substitutions);
    }

    if (name === 'dirname' && node.arguments.length === 1) {
      const value = evaluateStaticValue(
        node.arguments[0]!,
        context,
        seenBindings,
        substitutions,
      );
      return value?.kind === 'repository-path'
        ? repositoryPath(posix.dirname(value.absolute), true)
        : null;
    }

    if ((name === 'join' || name === 'resolve') && node.arguments.length > 0) {
      const values = node.arguments.map((argument) =>
        evaluateStaticValue(argument, context, seenBindings, substitutions));
      if (values.some((value) => value === null)) return null;
      const resolvedValues = values as StaticValue[];
      const anchoredIndex = resolvedValues.findIndex(
        (value): value is StaticRepositoryPath => value.kind === 'repository-path',
      );
      if (anchoredIndex < 0) {
        const strings = resolvedValues.map((value) =>
          value.kind === 'string' ? value.value : null);
        if (strings.some((value) => value === null)) return null;
        const parts = strings as string[];
        return name === 'resolve'
          ? repositoryPath(posix.resolve(REPOSITORY_SENTINEL, ...parts))
          : { kind: 'string', value: posix.join(...parts) };
      }
      if (anchoredIndex !== 0) return null;
      const first = resolvedValues[0] as StaticRepositoryPath;
      const parts = resolvedValues.slice(1).map((value) =>
        value.kind === 'string' ? value.value : null);
      if (parts.some((value) => value === null)) return null;
      const joined = name === 'resolve'
        ? posix.resolve(first.absolute, ...(parts as string[]))
        : posix.join(first.absolute, ...(parts as string[]));
      const lastPart = parts.at(-1);
      return repositoryPath(joined, lastPart?.endsWith('/') ?? first.directory);
    }
  }

  if (ts.isNewExpression(node) && calledName(node.expression) === 'URL') {
    const argumentsList = node.arguments;
    if (!argumentsList || argumentsList.length !== 2) return null;
    const relativeValue = evaluateStaticValue(
      argumentsList[0]!,
      context,
      seenBindings,
      substitutions,
    );
    const baseValue = evaluateStaticValue(
      argumentsList[1]!,
      context,
      seenBindings,
      substitutions,
    );
    if (
      !relativeValue
      || relativeValue.kind !== 'string'
      || !baseValue
      || baseValue.kind !== 'repository-path'
    ) {
      return null;
    }
    const baseDirectory = baseValue.directory
      ? baseValue.absolute
      : posix.dirname(baseValue.absolute);
    return repositoryPath(
      posix.resolve(baseDirectory, relativeValue.value),
      relativeValue.value.endsWith('/'),
    );
  }

  return null;
}

function repositoryRelativePath(value: StaticValue): string | null {
  // Node filesystem calls resolve bare strings from process.cwd(). Values
  // built from import.meta.url are already anchored to the test module above.
  if (value.kind !== 'string' && value.kind !== 'repository-path') return null;
  const absolute = value.kind === 'string'
    ? posix.resolve(REPOSITORY_SENTINEL, value.value)
    : value.absolute;
  const relative = posix.relative(REPOSITORY_SENTINEL, absolute);
  if (!relative || relative === '..' || relative.startsWith('../')) return null;
  return relative;
}

// ── 4. Pin Tables and Path Literals ──────────────────────────────────────────
function pathLiteral(value: string): boolean {
  return /^(?:scripts|src)\/(?:[A-Za-z0-9_@.-]+\/?)+$/u.test(value);
}

function propertyName(
  name: ts.PropertyName,
  context: ParseContext,
): string | null {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) {
    return name.text;
  }
  if (ts.isComputedPropertyName(name)) {
    const value = evaluateStaticValue(name.expression, context);
    return value?.kind === 'string' ? value.value : null;
  }
  return null;
}

function objectLiteralFromFrozenInitializer(
  initializer: ts.Expression,
): ts.ObjectLiteralExpression | null {
  const node = unwrapExpression(initializer);
  if (!ts.isCallExpression(node) || node.arguments.length !== 1) return null;
  if (
    !ts.isPropertyAccessExpression(node.expression)
    || !ts.isIdentifier(node.expression.expression)
    || node.expression.expression.text !== 'Object'
    || node.expression.name.text !== 'freeze'
  ) {
    return null;
  }
  const argument = unwrapExpression(node.arguments[0]!);
  return ts.isObjectLiteralExpression(argument) ? argument : null;
}

export function parseShaPinTables(
  source: string,
  fileName = 'scripts/check-docs.ts',
): ParsedSourcePin[] {
  const context = parseContext(source, fileName);
  const declarations = new Map<string, ts.VariableDeclaration[]>();
  for (const binding of context.bindings) {
    const entries = declarations.get(binding.name) ?? [];
    entries.push(binding.declaration);
    declarations.set(binding.name, entries);
  }

  const pins: ParsedSourcePin[] = [];
  for (const [tableName, dependent] of Object.entries(SHA_TABLE_DEPENDENTS)) {
    const matchingDeclarations = declarations.get(tableName) ?? [];
    if (matchingDeclarations.length !== 1) {
      throw new Error(
        `source pins: expected exactly one ${tableName} declaration in ${fileName}`,
      );
    }
    const declaration = matchingDeclarations[0]!;
    const table = declaration.initializer
      ? objectLiteralFromFrozenInitializer(declaration.initializer)
      : null;
    if (!table) {
      throw new Error(`source pins: ${tableName} must remain an Object.freeze object literal`);
    }
    for (const member of table.properties) {
      if (!ts.isPropertyAssignment(member)) {
        throw new Error(`source pins: ${tableName} contains a non-property entry`);
      }
      const path = propertyName(member.name, context);
      const digest = evaluateStaticValue(member.initializer, context);
      if (!path) {
        throw new Error(`source pins: ${tableName} contains an unresolved path key`);
      }
      if (
        !digest
        || digest.kind !== 'string'
        || !/^[a-f0-9]{64}$/u.test(digest.value)
      ) {
        throw new Error(`source pins: ${tableName} has an invalid SHA-256 digest for ${path}`);
      }
      pins.push({ dependent, match: 'exact', path });
    }
  }
  return pins.sort((left, right) =>
    compareText(left.path, right.path) || compareText(left.dependent, right.dependent));
}

function collectPathLiterals(
  source: string,
  fileName: string,
  excludedDeclarations: ReadonlySet<string> = new Set(),
): string[] {
  const sourceFile = parseSourceFile(source, fileName);
  const paths = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (
      ts.isVariableDeclaration(node)
      && ts.isIdentifier(node.name)
      && excludedDeclarations.has(node.name.text)
    ) {
      return;
    }
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      if (pathLiteral(node.text)) paths.add(node.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return [...paths].sort(compareText);
}

export function parseBoundarySourcePaths(source: string, fileName: string): string[] {
  return collectPathLiterals(source, fileName);
}

export function parseDocsCheckPathLiterals(
  source: string,
  fileName = 'scripts/check-docs.ts',
): string[] {
  return collectPathLiterals(source, fileName, new Set(Object.keys(SHA_TABLE_DEPENDENTS)));
}

// A cheap pre-filter before the parse: the file must mention one of the calls
// the walk understands.
// ── 5. Reader Calls and Local Helpers ────────────────────────────────────────
function sourceAddressesFiles(source: string): boolean {
  return source.includes('readFile(')
    || source.includes('readFileSync(')
    || source.includes('readdir(')
    || source.includes('readdirSync(');
}

function readerCallName(expression: ts.LeftHandSideExpression): string | null {
  const name = calledName(expression);
  return name === 'readFile' || name === 'readFileSync' ? name : null;
}

/** True when the node sits inside the `try` block of a `try`/`catch`. */
function insideTryBlock(node: ts.Node): boolean {
  let child: ts.Node = node;
  let current: ts.Node | undefined = node.parent;
  while (current && !ts.isSourceFile(current)) {
    if (ts.isTryStatement(current) && child === current.tryBlock) return true;
    child = current;
    current = current.parent;
  }
  return false;
}

function directoryCallName(expression: ts.LeftHandSideExpression): string | null {
  const name = calledName(expression);
  return name === 'readdir' || name === 'readdirSync' ? name : null;
}

function normalizedExpression(expression: ts.Expression, sourceFile: ts.SourceFile): string {
  return expression.getText(sourceFile).replace(/\s+/gu, ' ').trim();
}

interface LocalReaderHelper {
  readonly declaration: ts.Node;
  readonly name: string;
  readonly nameNode: ts.Identifier;
  readonly parameters: readonly ts.ParameterDeclaration[];
  readonly scope: ts.Node;
}

function localReaderHelper(node: ts.Node): LocalReaderHelper | null {
  let current: ts.Node | undefined = node.parent;
  while (current && !ts.isSourceFile(current)) {
    if (ts.isFunctionDeclaration(current)) {
      if (!current.name) return null;
      return {
        declaration: current,
        name: current.name.text,
        nameNode: current.name,
        parameters: current.parameters,
        scope: current.parent,
      };
    }
    if (ts.isArrowFunction(current) || ts.isFunctionExpression(current)) {
      if (
        !ts.isVariableDeclaration(current.parent)
        || !ts.isIdentifier(current.parent.name)
      ) {
        return null;
      }
      return {
        declaration: current.parent,
        name: current.parent.name.text,
        nameNode: current.parent.name,
        parameters: current.parameters,
        scope: lexicalScope(current.parent),
      };
    }
    current = current.parent;
  }
  return null;
}

interface LocalHelperUsages {
  readonly calls: readonly ts.CallExpression[];
  readonly hasUnsupportedReference: boolean;
}

function lexicalIdentifierUse(identifier: ts.Identifier): boolean {
  const parent = identifier.parent;
  if (ts.isPropertyAccessExpression(parent) && parent.name === identifier) return false;
  if (
    (ts.isPropertyAssignment(parent)
      || ts.isMethodDeclaration(parent)
      || ts.isPropertyDeclaration(parent)
      || ts.isGetAccessorDeclaration(parent)
      || ts.isSetAccessorDeclaration(parent))
    && parent.name === identifier
  ) {
    return false;
  }
  if (
    (ts.isBreakStatement(parent)
      || ts.isContinueStatement(parent)
      || ts.isLabeledStatement(parent))
    && parent.label === identifier
  ) {
    return false;
  }
  return true;
}

function localHelperUsages(
  helper: LocalReaderHelper,
  context: ParseContext,
): LocalHelperUsages {
  const calls = new Set<ts.CallExpression>();
  let hasUnsupportedReference = false;
  const visit = (node: ts.Node): void => {
    if (
      ts.isIdentifier(node)
      && node.text === helper.name
      && node !== helper.nameNode
      && lexicalIdentifierUse(node)
      && bindingForNameUse(node, context)?.declaration === helper.declaration
    ) {
      if (
        ts.isCallExpression(node.parent)
        && node.parent.expression === node
      ) {
        calls.add(node.parent);
      } else {
        hasUnsupportedReference = true;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(helper.scope);
  return {
    calls: [...calls].sort((left, right) =>
      left.getStart() - right.getStart()),
    hasUnsupportedReference,
  };
}

/**
 * The repository directory a computed reader is anchored to, if any.
 *
 * `readFileSync(resolve(src, file))` cannot name its file, but it can never
 * read outside `src/` — so the directory is a prefix dependency even though
 * the exact path stays in the unresolved bucket. The repository root and the
 * test's own directory are rejected: neither states a dependency.
 */
// ── 6. Enumeration Frames and the Reader Walk ────────────────────────────────
function anchoredRepositoryDirectory(
  expression: ts.Expression,
  context: ParseContext,
  substitutions: StaticSubstitutions,
): string | null {
  const node = unwrapExpression(expression);
  let anchor: ts.Expression | null = null;
  // A `join`/`resolve` head is already a directory; a `new URL` base is the
  // module file the relative part is resolved against.
  let takeParent = false;
  if (ts.isCallExpression(node)) {
    const name = calledName(node.expression);
    if ((name === 'join' || name === 'resolve') && node.arguments.length > 1) {
      anchor = node.arguments[0]!;
    }
  } else if (
    ts.isNewExpression(node)
    && calledName(node.expression) === 'URL'
    && node.arguments?.length === 2
  ) {
    anchor = node.arguments[1]!;
    takeParent = true;
  }
  if (!anchor) return null;
  const value = evaluateStaticValue(anchor, context, new Set(), substitutions);
  if (value?.kind !== 'repository-path') return null;
  const absolute = takeParent && !value.directory
    ? posix.dirname(value.absolute)
    : value.absolute;
  const directory = repositoryRelativePath(repositoryPath(absolute, true));
  // The repository root states nothing, and the test's own directory states
  // only where the test already lives — neither is a dependency worth listing.
  if (!directory || directory === posix.dirname(context.testPath)) return null;
  return directory;
}

const ENUMERABLE_ARRAY_METHODS = new Set([
  'every',
  'filter',
  'find',
  'flatMap',
  'forEach',
  'map',
  'some',
]);

const MAXIMUM_ENUMERATED_COMBINATIONS = 64;

interface EnumerationFrame {
  readonly declaration: ts.Node;
  readonly expression: ts.Expression;
}

/**
 * The `for…of` and array-callback frames a node sits inside, outermost first.
 *
 * Tests overwhelmingly address several source files by listing them once and
 * looping — `for (const path of ['a.ts', 'b.ts'])`, `SOURCES.filter((entry) =>
 * … readFileSync(entry.url))`. The loop variable is not a literal, so the
 * evaluator alone reports `computed`; the frame supplies the value it takes.
 */
function enumerationFrames(node: ts.Node): EnumerationFrame[] {
  const frames: EnumerationFrame[] = [];
  let child: ts.Node = node;
  let current: ts.Node | undefined = node.parent;
  while (current && !ts.isSourceFile(current)) {
    if (
      ts.isForOfStatement(current)
      && child === current.statement
      && ts.isVariableDeclarationList(current.initializer)
      && current.initializer.declarations.length === 1
    ) {
      frames.push({
        declaration: current.initializer.declarations[0]!,
        expression: current.expression,
      });
    } else if (
      (ts.isArrowFunction(current) || ts.isFunctionExpression(current))
      && ts.isCallExpression(current.parent)
      && current.parent.arguments[0] === current
      && current.parameters.length > 0
      && ts.isPropertyAccessExpression(current.parent.expression)
      && ENUMERABLE_ARRAY_METHODS.has(current.parent.expression.name.text)
    ) {
      frames.push({
        declaration: current.parameters[0]!,
        expression: current.parent.expression.expression,
      });
    }
    child = current;
    current = current.parent;
  }
  return frames.reverse();
}

/**
 * Every substitution the enclosing frames admit, or `null` when there is no
 * decidable frame — the caller then evaluates once, as before.
 */
function enumeratedSubstitutions(
  node: ts.Node,
  context: ParseContext,
  base: StaticSubstitutions,
): StaticSubstitutions[] | null {
  const frames = enumerationFrames(node);
  if (frames.length === 0) return null;
  let combinations: StaticSubstitutions[] = [base];
  for (const frame of frames) {
    const next: StaticSubstitutions[] = [];
    for (const combination of combinations) {
      const value = evaluateStaticValue(frame.expression, context, new Set(), combination);
      if (value?.kind !== 'list') return null;
      for (const item of value.items) {
        const substitution = new Map(combination);
        substitution.set(frame.declaration, item);
        next.push(substitution);
      }
      if (next.length > MAXIMUM_ENUMERATED_COMBINATIONS) return null;
    }
    combinations = next;
  }
  return combinations;
}

export function parseSourceReaderTest(
  testPath: string,
  source: string,
): ParsedSourceReaders {
  const context = parseContext(source, testPath);
  const paths = new Set<string>();
  const optionalPaths = new Set<string>();
  const directories = new Set<string>();
  const unresolved = new Map<string, UnresolvedSourceReader>();

  const addUnresolved = (
    expressionNode: ts.Expression,
    value: StaticValue | null,
  ): void => {
    const expression = normalizedExpression(expressionNode, context.sourceFile);
    const line = context.sourceFile.getLineAndCharacterOfPosition(
      expressionNode.getStart(context.sourceFile),
    ).line + 1;
    unresolved.set(`${line.toString()}:${expression}`, {
      expression,
      line,
      reason: value ? 'outside-repository' : 'computed',
      test: testPath,
    });
  };

  const resolveLocalHelperCalls = (
    readerArgument: ts.Expression,
    helper: LocalReaderHelper,
    sink: Set<string> = paths,
    reportUnresolved = true,
  ): boolean => {
    const usages = localHelperUsages(helper, context);
    if (usages.calls.length === 0) return false;

    for (const call of usages.calls) {
      // The call site may itself sit in a loop over a listed set of paths, so
      // the helper's parameter is bound once per element of that frame.
      const outerCombinations = enumeratedSubstitutions(call, context, new Map())
        ?? [new Map<ts.Node, StaticValue>()];
      for (const outer of outerCombinations) {
        const substitutions = new Map<ts.Node, StaticValue>(outer);
        for (const [index, parameter] of helper.parameters.entries()) {
          const argument = call.arguments[index] ?? parameter.initializer;
          if (!argument) continue;
          const value = evaluateStaticValue(argument, context, new Set(), substitutions);
          if (value) substitutions.set(parameter, value);
        }
        const value = evaluateStaticValue(
          readerArgument,
          context,
          new Set(),
          substitutions,
        );
        const path = value ? repositoryRelativePath(value) : null;
        if (path) {
          sink.add(path);
        } else {
          // The anchor may sit in the call's argument rather than in the
          // reader's: `parse(resolve(src, file))` reads under `src/`.
          for (const expression of [readerArgument, ...call.arguments]) {
            const anchor = anchoredRepositoryDirectory(expression, context, substitutions);
            if (anchor) directories.add(anchor);
          }
          if (reportUnresolved) addUnresolved(call, value);
        }
      }
    }
    if (usages.hasUnsupportedReference && reportUnresolved) {
      addUnresolved(readerArgument, null);
    }
    return true;
  };

  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && readerCallName(node.expression)) {
      const argument = node.arguments[0];
      if (argument) {
        // With no enclosing frame this is one evaluation, exactly as before.
        const combinations = enumeratedSubstitutions(node, context, new Map())
          ?? [new Map<ts.Node, StaticValue>()];
        const sink = insideTryBlock(node) ? optionalPaths : paths;
        let resolvedCount = 0;
        let firstUnresolved: StaticValue | null = null;
        let hasUnresolved = false;
        for (const substitutions of combinations) {
          const value = evaluateStaticValue(argument, context, new Set(), substitutions);
          const path = value ? repositoryRelativePath(value) : null;
          if (path) {
            sink.add(path);
            resolvedCount += 1;
          } else {
            const anchor = anchoredRepositoryDirectory(argument, context, substitutions);
            if (anchor) directories.add(anchor);
            if (!hasUnresolved) firstUnresolved = value;
            hasUnresolved = true;
          }
        }
        if (hasUnresolved) {
          const helper = resolvedCount === 0 && !firstUnresolved
            ? localReaderHelper(node)
            : null;
          if (!helper || !resolveLocalHelperCalls(argument, helper, sink)) {
            addUnresolved(argument, firstUnresolved);
          }
        }
      }
    }
    if (ts.isCallExpression(node) && directoryCallName(node.expression)) {
      const argument = node.arguments[0];
      if (argument) {
        // A walker's root is a dependency of everything beneath it. An
        // undecidable root stays silent: the unresolved bucket is the contract
        // for text READERS, and a scratch-directory listing is not one.
        const combinations = enumeratedSubstitutions(node, context, new Map())
          ?? [new Map<ts.Node, StaticValue>()];
        let resolved = false;
        for (const substitutions of combinations) {
          const value = evaluateStaticValue(argument, context, new Set(), substitutions);
          const directory = value ? repositoryRelativePath(value) : null;
          if (directory) {
            directories.add(directory);
            resolved = true;
          }
        }
        if (!resolved) {
          const helper = localReaderHelper(node);
          if (helper) resolveLocalHelperCalls(argument, helper, directories, false);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(context.sourceFile);

  return {
    directories: [...directories].sort(compareText),
    optionalPaths: [...optionalPaths]
      .filter((path) => !paths.has(path))
      .sort(compareText),
    paths: [...paths].sort(compareText),
    unresolved: [...unresolved.values()].sort((left, right) =>
      left.line - right.line || compareText(left.expression, right.expression)),
  };
}

// ── 7. Helper, Browser and Filesystem Adapters ───────────────────────────────
const TEST_FILE_PATTERN = /\.test\.tsx?$/u;
const BROWSER_SPEC_PATTERN = /^tests\/e2e\/.*\.spec\.tsx?$/u;
const SOURCE_TEST_HELPER_PATTERN = /^src\/test\/.*\.tsx?$/u;
const SOURCE_TEST_HELPER_EXTENSIONS = ['.ts', '.tsx'] as const;

function sourceTestHelperImportPath(
  importingTest: string,
  specifier: string,
): string | null {
  if (specifier.startsWith('@/test/')) {
    const candidate = `src/test/${specifier.slice('@/test/'.length)}`;
    if (candidate.split('/').some((part) => part === '.' || part === '..')) {
      throw new Error(`source pins: helper import escapes src/test in ${importingTest}: ${specifier}`);
    }
    return candidate;
  }
  if (!specifier.startsWith('.')) return null;
  const candidate = posix.normalize(posix.join(posix.dirname(importingTest), specifier));
  return candidate.startsWith('src/test/') ? candidate : null;
}

function importedSourceTestHelpers(
  importingTest: string,
  source: string,
  helperPaths: ReadonlySet<string>,
): string[] {
  const sourceFile = parseSourceFileStrict(source, importingTest);
  const imported = new Set<string>();
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const candidate = sourceTestHelperImportPath(importingTest, statement.moduleSpecifier.text);
    if (!candidate) continue;
    const possibilities = SOURCE_TEST_HELPER_EXTENSIONS
      .map((extension) => candidate.endsWith(extension) ? candidate : `${candidate}${extension}`)
      .filter((path) => helperPaths.has(path));
    if (possibilities.length !== 1) {
      throw new Error(
        `source pins: expected one src/test helper for ${statement.moduleSpecifier.text} in ${importingTest}`,
      );
    }
    imported.add(possibilities[0]!);
  }
  return [...imported].sort(compareText);
}

function browserModulePath(specifier: string, specPath: string): string {
  if (!specifier.startsWith('/src/')) {
    throw new Error(`source pins: browser module must start with /src/ in ${specPath}: ${specifier}`);
  }
  if (
    specifier.includes('?')
    || specifier.includes('#')
    || specifier.includes('\\')
    || specifier.includes('%')
  ) {
    throw new Error(`source pins: unsupported browser module path in ${specPath}: ${specifier}`);
  }
  const parts = specifier.slice(1).split('/');
  if (
    parts.some((part) => part.length === 0 || part === '.' || part === '..')
    || !/\.[cm]?[jt]sx?$/u.test(parts.at(-1) ?? '')
  ) {
    throw new Error(`source pins: unsupported browser module path in ${specPath}: ${specifier}`);
  }
  const normalized = posix.normalize(posix.join(REPOSITORY_SENTINEL, ...parts));
  const relative = posix.relative(REPOSITORY_SENTINEL, normalized);
  if (!relative.startsWith('src/') || relative === 'src') {
    throw new Error(`source pins: browser module escapes src in ${specPath}: ${specifier}`);
  }
  return relative;
}

function literalBrowserModulePaths(specPath: string, source: string): string[] {
  const sourceFile = parseSourceFileStrict(source, specPath);
  const paths = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node)
      && node.expression.kind === ts.SyntaxKind.ImportKeyword
      && node.arguments.length === 1
    ) {
      const argument = node.arguments[0]!;
      if (ts.isStringLiteral(argument) || ts.isNoSubstitutionTemplateLiteral(argument)) {
        if (argument.text.startsWith('/src/')) paths.add(browserModulePath(argument.text, specPath));
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return [...paths].sort(compareText);
}

async function filesUnder(directory: string, repositoryPath: string): Promise<string[]> {
  const files: string[] = [];
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries.sort((left, right) => compareText(left.name, right.name))) {
    const childRepositoryPath = `${repositoryPath}/${entry.name}`;
    const childDirectory = resolveFileSystemPath(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...await filesUnder(childDirectory, childRepositoryPath));
    } else if (entry.isFile()) {
      files.push(childRepositoryPath);
    }
  }
  return files;
}

interface MutableSourcePinEntry {
  readonly dependents: Set<SourcePinDependent>;
  readonly matches: Set<SourcePinMatch>;
  readonly path: string;
}

function addPin(
  entries: Map<string, MutableSourcePinEntry>,
  pin: ParsedSourcePin,
): void {
  const existing = entries.get(pin.path) ?? {
    dependents: new Set<SourcePinDependent>(),
    matches: new Set<SourcePinMatch>(),
    path: pin.path,
  };
  existing.dependents.add(pin.dependent);
  existing.matches.add(pin.match);
  entries.set(pin.path, existing);
}

function finalizedEntries(entries: Map<string, MutableSourcePinEntry>): SourcePinEntry[] {
  return [...entries.values()]
    .map((entry) => ({
      dependents: [...entry.dependents].sort(compareText),
      matches: [...entry.matches].sort(compareText),
      path: entry.path,
    }))
    .sort((left, right) => compareText(left.path, right.path));
}

// ── 8. Inventory Build, Validation and CLI ───────────────────────────────────
export async function buildSourcePinInventory(
  repositoryRoot = DEFAULT_REPOSITORY_ROOT,
): Promise<SourcePinInventory> {
  const entries = new Map<string, MutableSourcePinEntry>();
  const unresolved: UnresolvedSourceReader[] = [];

  // vite.config.ts deliberately exports this registry. Importing it keeps this
  // inventory on the same source of truth as Rollup instead of maintaining a
  // second syntax parser for the chunk-routing contract.
  for (const pin of MANUAL_CHUNK_SOURCE_PINS) {
    addPin(entries, { dependent: 'chunk-pin', match: pin.match, path: pin.path });
  }

  const checkDocsPath = resolveFileSystemPath(repositoryRoot, 'scripts/check-docs.ts');
  const checkDocsSource = await readFile(checkDocsPath, 'utf8');
  for (const pin of parseShaPinTables(checkDocsSource)) addPin(entries, pin);
  for (const path of parseDocsCheckPathLiterals(checkDocsSource)) {
    addPin(entries, { dependent: 'docs-check-literal', match: 'exact', path });
  }

  const scriptsDirectory = resolveFileSystemPath(repositoryRoot, 'scripts');
  const scriptNames = await readdir(scriptsDirectory);
  for (const name of scriptNames.sort(compareText)) {
    if (!/^check-.*-boundary\.ts$/u.test(name)) continue;
    const source = await readFile(resolveFileSystemPath(scriptsDirectory, name), 'utf8');
    for (const path of parseBoundarySourcePaths(source, `scripts/${name}`)) {
      addPin(entries, { dependent: 'boundary-script', match: 'exact', path });
    }
  }

  const allFiles = (await Promise.all(['scripts', 'src', 'tests'].map(async (directoryName) =>
    filesUnder(resolveFileSystemPath(repositoryRoot, directoryName), directoryName)))).flat();
  const testFiles = allFiles.filter((path) => TEST_FILE_PATTERN.test(path));
  const allHelperPaths = new Set(allFiles.filter((path) => SOURCE_TEST_HELPER_PATTERN.test(path)));
  const helperSources = new Map<string, string>();
  for (const helperPath of allHelperPaths) {
    const source = await readFile(resolveFileSystemPath(repositoryRoot, helperPath), 'utf8');
    if (sourceAddressesFiles(source)) helperSources.set(helperPath, source);
  }
  const helperConsumers = new Map<string, string[]>();
  for (const testPath of testFiles) {
    const source = await readFile(resolveFileSystemPath(repositoryRoot, testPath), 'utf8');
    for (const helperPath of importedSourceTestHelpers(testPath, source, allHelperPaths)) {
      const consumers = helperConsumers.get(helperPath) ?? [];
      consumers.push(testPath);
      helperConsumers.set(helperPath, consumers);
    }
  }
  for (const [helperPath, source] of helperSources) {
    const parsed = parseSourceReaderTest(helperPath, source);
    for (const consumer of helperConsumers.get(helperPath) ?? []) {
      for (const path of parsed.paths) {
        addPin(entries, { dependent: `source-reader:${consumer}`, match: 'exact', path });
      }
      for (const path of parsed.optionalPaths) {
        addPin(entries, { dependent: `source-reader:${consumer}`, match: 'optional', path });
      }
      for (const path of parsed.directories) {
        addPin(entries, { dependent: `source-reader:${consumer}`, match: 'prefix', path });
      }
    }
    unresolved.push(...parsed.unresolved);
  }

  for (const testPath of testFiles) {
    const source = await readFile(resolveFileSystemPath(repositoryRoot, testPath), 'utf8');
    if (!sourceAddressesFiles(source)) continue;
    const parsed = parseSourceReaderTest(testPath, source);
    for (const path of parsed.paths) {
      addPin(entries, {
        dependent: `source-reader:${testPath}`,
        match: 'exact',
        path,
      });
    }
    for (const path of parsed.optionalPaths) {
      addPin(entries, {
        dependent: `source-reader:${testPath}`,
        match: 'optional',
        path,
      });
    }
    for (const path of parsed.directories) {
      addPin(entries, {
        dependent: `source-reader:${testPath}`,
        match: 'prefix',
        path,
      });
    }
    unresolved.push(...parsed.unresolved);
  }

  for (const specPath of allFiles.filter((path) => BROWSER_SPEC_PATTERN.test(path))) {
    const source = await readFile(resolveFileSystemPath(repositoryRoot, specPath), 'utf8');
    for (const path of literalBrowserModulePaths(specPath, source)) {
      addPin(entries, { dependent: `browser-module:${specPath}`, match: 'exact', path });
    }
  }

  unresolved.sort((left, right) =>
    compareText(left.test, right.test)
    || left.line - right.line
    || compareText(left.expression, right.expression));
  return { entries: finalizedEntries(entries), unresolved };
}

async function exactEntryExists(repositoryRoot: string, repositoryPath: string): Promise<boolean> {
  let directory = repositoryRoot;
  for (const part of repositoryPath.split('/').filter(Boolean)) {
    let names: string[];
    try {
      names = (await readdir(directory, { withFileTypes: true }))
        .map((entry) => entry.name);
    } catch {
      return false;
    }
    if (!names.includes(part)) return false;
    directory = resolveFileSystemPath(directory, part);
  }
  return true;
}

async function productionSourceFiles(repositoryRoot: string): Promise<Set<string>> {
  const files = await filesUnder(resolveFileSystemPath(repositoryRoot, 'src'), 'src');
  return new Set(files.filter((path) =>
    /\.[cm]?[jt]sx?$/u.test(path)
    && !path.includes('.test.')
    && !path.includes('.spec.')));
}

/** Retired evaluator source stays inspectable in the committed pre-retirement tree. */
const RETIRED_SOURCE_REVISION = 'f9d5487a858bab850c1fa0a7448f195dbf9fc520';
const RETIRED_SOURCE_SHA256: Readonly<Record<string, string>> = {
  'playwright.agent-live.config.ts': 'c03387cf989be9be2795c631d66b5d1b90f1ebc7d2c7d6b02351eb4b0d0f1257',
  'scripts/agent-run-live-admission.ts': '22947c16ee984ef82372ba7ee4b7cd8218c9fe6c88014b852716553f62b3d803',
  'scripts/agent-run-live-admission.test.ts': '09ad6f9fa33c94bd3aaee16400d232a37118bbac96726808a062b2fb741b12f8',
  'scripts/agent-run-live-browser-eval.ts': '6992e13d70168224ece123fca2c249cf5f47451d9afeb6364a81da159f294248',
  'scripts/agent-run-live-browser-eval.test.ts': 'd0ee9cc9a5503dcfbbf9dc744d3ae8640e64c14cc94d45bf39449652ddfbea9e',
  'tests/e2e/agent-run.live-gemini.spec.ts': 'd696a9162afebbe41607742a9af0302dad97565b54dd98e84de5970c4c8f3569',
  'src/ui/automation/agentRun/AgentCandidateContactSheet.tsx': '791769ee3472e62a5e85b5af60c6b38cbef45183189dc6eca2acc07677098da0',
  'src/ui/automation/agentRun/AgentCapabilityBrowser.tsx': '9d4667ae9ab95a7ba03b6e3018c45223d0db5f287b498a159ac189e1d9bc368b',
  'src/ui/automation/agentRun/AgentConversationThread.tsx': '44a849ea7cf2d324e87cc9b7ef8d1ba1d0f3ea2b4a82831def998b0fd25e2cb3',
  'src/ui/automation/agentRun/AgentOperationPolicyEditor.tsx': '72a97cb9bd19d9b7a971bd62d9f446b002602367db75474569ec9a6b41313bdd',
  'src/ui/automation/agentRun/AgentOutputWorkspace.tsx': 'a93e2fa4edb54874d9c90bcf2d480f8f6f4226846a008b348453e168244c697f',
  'src/ui/automation/agentRun/AgentRunCompareDialog.tsx': 'b81f87f9bef1a4a522f392055f45625d3a0880c9667f673dfbc40f0348e91f4d',
  'src/ui/automation/agentRun/AgentRunHistoryPanel.tsx': '5677b4880fa6c4d3e0e8af1527edae07e7b49a19e3c3e5c00c5bf62f2ca2e448',
  'src/ui/automation/agentRun/AgentRunInsightsDisclosure.tsx': 'c7b9100522c1f4fa1a0c5a347f48dba762ee81c6f684249ce6cdb571bb106c83',
  'src/ui/automation/agentRun/AgentRunInsightsPanel.tsx': 'cfd3d92266c2c4685c6757be57a17cd37dbd5dc8fac455c584f88fe6b65865e1',
  'src/ui/automation/agentRun/AgentRunReplayDialog.tsx': '0889c36d7d94e580fff0d651451dea33927458e8207774a252ea7aeb913e71f8',
  'src/ui/automation/agentRun/AgentRunWorkspace.tsx': '257f26b72e3827b91ff1ecab3dd158263622cacaee9c750bbb0beb3a86d76daa',
  'src/ui/automation/agentRun/AgentTrustDial.copy.ts': 'e53f036ba37ea1397850f1cb6f258e5acead86f04e5fa83bde0782dd5c51a99c',
  'src/ui/automation/agentRun/AgentTrustDial.tsx': '2a25cadde8dfab4e0d1590b0f90f403ad6adc09afd08e0b5a455bfd32e6cbf35',
  'src/ui/automation/agentRun/agentCandidateContactSheetCopy.ts': '156969be6e60c041709ad7e2350a84193c80e8cf6d29df45eee4224e9e4dbc1d',
  'src/ui/automation/agentRun/agentOutputWorkspaceCopy.ts': '9867b79c53353d4a674212c15cd3c8a71a478b498d9c41f281edc1924f3441e5',
  'src/ui/automation/agentRun/agentPreviewCapture.ts': 'c6ebdfa4d16f1bdeb1bd1253f9bb0fd80c426e8679a2e4693d95e2bf07ca6610',
  'src/ui/automation/agentRun/agentRunHistoryCompareCopy.ts': 'cd541b42ab7a40ccab60f20160e36d95a934fbc4e60db73aacbbd2fa7d4fa3b1',
  'src/ui/automation/agentRun/agentRunHistoryEmptyCopy.ts': '563c9baa28e93b3c7aa7719a9d4cf01599032d2df27fb51ab16802c18eac831c',
  'src/ui/automation/agentRun/agentRunHistoryGoalCopy.ts': '74ed1019bdd34e0431e9aae303a447f2228cb29e98cb29638ea39e68f7b5300e',
  'src/ui/automation/agentRun/agentRunHistoryReceiptCopy.ts': '6a40afada26093bb6a7d4ef08faa8056aa0cd703918ec7ea802ff0dc2f89ca7b',
  'src/ui/automation/agentRun/agentRunHistoryReplayCopy.ts': '2174dfa3e8947d402134b31ca2175ab7cbaa251eefc336f54fc5c78508856d7c',
  'src/ui/automation/agentRun/agentSelectRectAdvisoryBinding.ts': '16e9ce01228eae8d95d5bc1e2640ff9b56f8ab3b65ee64d7ed59b75b8d95c56f',
  'src/ui/automation/agentRun/agentStoredJournalCopy.ts': 'fd00d3f761990b353f3a5da92521c2cb7275391334ebf6c3697763b9985e2c5d',
  'src/ui/automation/agentRun/autopilot/AutopilotPanel.tsx': '6dfc2675a1c9bf806ca8074f7b2380b68f3a4816256572b72002b1d9904775ce',
  'src/ui/automation/agentRun/autopilot/agentIntakeProofRule.ts': '9d72e23b2d37203e9eaab049b531d0ab78950af889eb145cda8d06dfe870a0de',
  'src/ui/automation/agentRun/autopilot/autopilotCopy.ts': '4ce64a423f797a74b80b88e6a190ad7a528022339abfa43f1805ce90f450f399',
  'src/ui/automation/agentRun/autopilot/steps/ProcedureProvenanceCard.tsx': '0044065372f4aa16d6ac1b5a29e920338311325834c518ff686155439770e2d6',
  'src/ui/automation/agentRun/autopilot/steps/ProcedureRoleBindingsV2.tsx': '7dbd427a4bfd1c4bb4b05c3c98f123cddfe0fe288ead4f26f68c576e6a99c993',
  'src/ui/automation/agentRun/autopilot/steps/ProcedureSkillDraftReview.tsx': 'a72a89c84c0b45f066adaa33e2a03442d14da34a97b4d24dddc05b945ad105b3',
  'src/ui/automation/agentRun/autopilot/steps/ProcedureSkillLibraryPanel.tsx': 'efa5112fcb85cb5c8b6a21bf553e0044a53b8bc35e34bbec154f3f3d3be55b7d',
  'src/ui/automation/agentRun/autopilot/steps/ReviewedProcedureRecoveryNotice.tsx': 'd849518113bd09a68f2f1858d96b31ba0eb08b62f6b985b1bc28c090f1de2bb5',
  'src/ui/automation/agentRun/autopilot/steps/ReviewedProcedureWorkspace.tsx': '78b179292e571871725edbe695dd0e096c7ecabff91f11688189dd031a7562fa',
  'src/ui/automation/agentRun/autopilot/steps/ReviewedProcedureWorkspaceV3.tsx': 'd69a0c7c7b9142e99d5097a3c0106539fe459ea7ed0ae769fd679194bb75efb6',
  'src/ui/automation/agentRun/autopilot/steps/SaveRunAsProcedure.tsx': 'ffbd05c0f271df5bf03368718a85c13c8be3c621ed7bdc4d8fb8010f994b6eb9',
  'src/ui/automation/agentRun/autopilot/steps/StepsPauseWorkspace.tsx': '69f6bec8113f8868bb6611b1f46755185268c381e337a8ba1fc7d0ecca0304ef',
  'src/ui/automation/agentRun/autopilot/steps/procedureSkillDraftModel.ts': 'c91e5f384b19289233ef253f24dba807ac61ff616546ef2507a7d627636d9ea4',
  'src/ui/automation/agentRun/autopilot/steps/procedureSkillLibraryCopy.ts': '5d5cb6a75702bc2563108fd23a9dd37ad148824923adb222c89b08b5a2096d36',
  'src/ui/automation/agentRun/autopilot/steps/reviewedProcedureArrays.ts': 'ab1305db1d8355cd912d135a5f5a43a83d48636569a887b3a72d189bbe41f08c',
  'src/ui/automation/agentRun/autopilot/steps/reviewedProcedureSharedCopy.ts': '7af3f82dbd0cf577f2db615c28beff74118164f4552f2541501b67916e30d22a',
  'src/ui/automation/agentRun/autopilot/steps/reviewedProcedureV3RoleCopy.ts': 'a7e4b58b81976a59e5ebd0c81bdb8150ca9a38bc414f4cc55508af2707d1ebd7',
  'src/ui/automation/agentRun/autopilot/steps/stepsIntakeFixtures.ts': '5306019d89a7decc4f4ed4a72d1d0ccb4d707c2c0040baeef490c04cd7fe49d7',
  'src/ui/automation/agentRun/autopilot/steps/stepsPauseCopy.ts': 'bbdd41e6ee96048a2a340c5df7b1d700a5ed6bd57fa8993ef24cdf46c67f20af',
  'src/ui/automation/agentRun/autopilot/steps/useProcedureSkillDraft.ts': '61aa4d54c854afd96fb982914968d7bd328c5acbae7fe5122f6be3447fbf2974',
  'src/ui/automation/agentRun/fan/AgentFanLazySurface.tsx': '69eb02994b29122ad779c00f4c1b2a5f232a362f505dd29dbb3eff46d527d16f',
  'src/ui/automation/agentRun/fan/AgentFanStrip.tsx': 'c00524f962a14b280c3e294c404cddea17fc12cf9ba674fafc70a685791b4bda',
  'src/ui/automation/agentRun/fan/agentFanCopy.ts': '1672b115f82bdbd8d341bd2e0b8c9a5549faa9c1f83f4cfb6402b855e4a9e324',
  'src/ui/automation/agentRun/fan/agentFanSession.ts': '575ee5d0d3f17c3555929d0ccf8290f31bd6cfd0a372472a1b4f8774900d991c',
  'src/ui/automation/agentRun/fan/index.ts': 'a8a4c9c4ff6d62151b5d807b17bf27182e300e2911c2c2bac4afb3362c078e45',
  'src/ui/automation/agentRun/ghost/AgentGhostStoryboard.tsx': '327eb93a18faef22f37a2873153c984baafdcf5deac7daaaca72ed8b64bbf2ec',
  'src/ui/automation/agentRun/hooks/useAgentOperationPolicy.ts': 'bfae091027bb2a2ca747ab6e274a055b0bcb622a08ae065193e43a1a82e08029',
  'src/ui/automation/agentRun/hooks/useAgentRunKeyboard.ts': 'e401bc46179590fa065584af7d49507e329e64844937ebc9d5943276f892f4c6',
  'src/ui/automation/agentRun/hooks/useAgentRunReceipt.ts': 'f413bed7d021f9b2549412230b8ae1e9b4304bcbc6be082c0cb47098dcb2b2f8',
  'src/ui/automation/agentRun/hooks/useAgentRunReceiptActions.ts': 'deaf1479a49d06bd9b51ab5696edf38a17d8a5412dd755885b677a0ce69bf1bf',
  'src/ui/automation/agentRun/hooks/useInteractiveCheckpointScheduler.ts': '6f430326c634b24ad353ad2027732caa3d56ba7d66899c3a94d28113e82a009d',
  'src/ui/automation/agentRun/hooks/useInteractiveRecoveryOutcome.ts': '5ee8e604bd2481b09f92748be4f5caa0c6ceec940b15eba2ad205ccc48ab9be1',
  'src/ui/automation/agentRun/hooks/useParameterCandidates.ts': 'f4299d5972db2a11d47b5b13b9325245e4545f84c5bc8cb9e2c90c41ff0b9be5',
  'src/ui/automation/agentRun/hooks/useStepsPause.ts': 'b7c806cfed2c6678b32be7fabc2fb9e21a87b13047368db0705de1225960b41f',
  'src/ui/automation/agentRun/look/AgentLookController.tsx': 'f63ddf19a9005a3ea0b0d60a536cd7b6b9aa470a68b6a948062e92ba77e7deac',
  'src/ui/automation/agentRun/look/AgentLookFindings.tsx': '3c529fc8a961a24b597ee98cf9b71b9cea84201f05136322c185a2402bb0ebf0',
  'src/ui/automation/agentRun/look/agentLookCopy.ts': '53b9a1354085ef429055491d650061dc1ada3b65671b14a78f108d4575cc1cad',
  'src/ui/automation/agentRun/plan/PlanReviewCard.tsx': 'a0f8fa52f78d5ab400eb2a7964f54fbac521e6278ee21d27976c12ed4f890c1c',
  'src/ui/automation/agentRun/plan/PlanStepBoard.tsx': '0694d5348efaca9e794e152e5e316deabb9b571c69312a3183b20e8bbd59e1e7',
  'src/ui/automation/agentRun/plan/agentPlanReviewCandidateCopy.ts': '10deb2ee2906901bb14a45d6270f17ad8c2e4dad875ac80b43b2526615dc11dd',
  'src/ui/automation/agentRun/plan/deferredTriagePlan.ts': 'd9f77d783c0409d32f45e5f81da31415209fa406ea2568808e10c8f3a12ea43c',
  'src/ui/automation/agentRun/plan/planPostureFilter.ts': '612598a9c983106ace6e6e77c661b1df80cd6589375307260bed98931f3e6fca',
  'src/ui/automation/agentRun/plan/useAgentPlanReviewCandidate.ts': 'db417365b8fb47e54ce2abaffac81649b989487b38d7ac2786c0cfc96c0db2dc',
  'src/ui/automation/agentRun/project/RehearsalSheet.tsx': '3a83894212b8acacae1172b32345016a5a747805fd7c10fb778231b86751c95c',
  'src/ui/automation/agentRun/project/creativeSeriesCanaryCapture.ts': 'ad56e7a97c88065dccf65e2ae753c20c1c0f1f63fcf5fbce73bd82a3a02e8d87',
  'src/ui/automation/agentRun/proposal/AgentCanvasReplyControls.tsx': '43cac5165a404796c2ab4f6d314bf7b456c77a813012800a03bbb5db591a8823',
  'src/ui/automation/agentRun/proposal/AgentProposalStrengthRail.tsx': 'f4b953a01917671a4bc410804bb27f1da067a8d7bca2711b44a092cda8bfceb1',
  'src/ui/automation/agentRun/proposal/ProposalOutcomeMemoryNote.tsx': '0f467ad00de677152dae1f8545f16f5303cf3463c7fef4f29d4d46cec37a9cb9',
  'src/ui/automation/agentRun/proposal/ProposalPreviewControls.tsx': '46b5e0b9e94a27733170a8405b75b326ba2f11d006260bfb176a2a0aef22214c',
  'src/ui/automation/agentRun/proposal/agentProposalStrengthRailModel.ts': 'b6f9d755d347a126a504dfc8523c5dbfbcf822d3c018c5fa713ab4f925905a95',
  'src/ui/automation/agentRun/proposal/proposalConfidence.ts': '6811b8930a6b93fc075b73f4386d8271665137eb0f19ad802b07cf8a2d1658b8',
  'src/ui/automation/agentRun/proposal/proposalFeedbackDraftCopy.ts': '946eb17cee95b61a735f70bf1775cc0815603e775cde95da152790200b3695b9',
  'src/ui/automation/agentRun/proposal/useProposalFeedbackDraft.ts': 'bc26fe9c32fe3814d455c7002f757b34928a6c11a3de00bf8bfb77ec10c6717a',
  'src/ui/automation/agentRun/provider/browserProviderTransport.ts': '314c5e0d4553bc0a7c08d0ac7431c6f4acf715aa5e1c548d2206459573e11000',
  'src/ui/automation/agentRun/provider/hostedProviderTransport.ts': '4b227ed9f1f801f7b29bdcdf728d7575a6ffd5aacd8a8241facf02214cfcd916',
  'src/ui/automation/agentRun/repair/AgentRepairOfferCard.tsx': 'e3f27a3dc62bb5f7ca14387d8455269912dbb67ac760377fc2685d4fd3c34c35',
  'src/ui/automation/agentRun/repair/agentRepairMeasurementCopy.ts': 'a772f574126e585fb3e76878278d0ef20a0d7c11570cc87faf4f786496b03c58',
  'src/ui/automation/agentRun/repair/repairLedgerCopy.ts': '6bf51dd193aba17962785de0594f10d04df5ae7315b9f0e6240b689bc4be1e44',
  'src/ui/automation/agentRun/repair/repairOutlook.ts': '53298da2b0d7e607bbea93cf3cd6070930f365f2f59ec680e876807cca189db3',
  'src/ui/automation/agentRun/run/AgentInstantRunHistoryFrames.tsx': '6414e82acc9cca72f257a57f785b0944a1014c1b2fde72350320550e5ed309b7',
  'src/ui/automation/agentRun/run/AgentRunAuxiliaryRegions.tsx': 'd5b54d07491f7fdd7592598db6d656a8f79864181f6a102923fd4ca8fadd7efd',
  'src/ui/automation/agentRun/run/AgentRunBudgetHud.tsx': '6620ccdd2819f500891d281f88438828cba11e84dced18bcb0781f28c347a48d',
  'src/ui/automation/agentRun/run/AgentRunDecisionPresentation.tsx': '6ac375b806e56a74ebad73c647fbbb0dd155c3d58dc117d198c31167e86dd381',
  'src/ui/automation/agentRun/run/AgentRunDecisionRegion.tsx': '53d4f2656c0008cf3a184d0692904110fa1edc5f8a14608603f9d86d7867f24a',
  'src/ui/automation/agentRun/run/AgentRunDeferredSurface.tsx': '220765f70eb666f90dd8c9a0c7098b131cdcfa6ff0cbba7f571c4e12c516a935',
  'src/ui/automation/agentRun/run/AgentRunHeaderControls.tsx': '6b758372af97eaaec36668d9b7a250649b92bdd4966fc36b21b8a8624e1888b0',
  'src/ui/automation/agentRun/run/AgentRunHistoryRegion.tsx': 'a38304b502b56927d0bd45f36cbcbf48573c395af9d6be07cef412f70d2602e5',
  'src/ui/automation/agentRun/run/AgentRunIntakePresentation.tsx': '446a4f6e592d8bf81d864c0eddc07254a4b095099d4ac68b49b7fbbd31a18c16',
  'src/ui/automation/agentRun/run/AgentRunIntakeRegion.tsx': '6eb6cbd592d34583ce34b36eed47b631cbd075b181dcc91370065493a22abc95',
  'src/ui/automation/agentRun/run/AgentRunPreRunChrome.tsx': '86b596ea0f2be04ffeaf64b3e91c5281a42dd66559b9cf6c1bfdfc6b2ab62f2d',
  'src/ui/automation/agentRun/run/AgentRunReceiptRegion.tsx': '03d67ae9f58a94c7e3c27c17e45a0734eea85c4ef6348336e15c5aef7bd439a8',
  'src/ui/automation/agentRun/run/AgentRunRegion.tsx': '724ecb157e5d063a20331519c0199a8b9083527eee11c600e7e5a3fa5d198bd5',
  'src/ui/automation/agentRun/run/AgentRunRestorePoint.tsx': '89aa37b1eb3ecd1d839b1f531fb34624f7f66ae06a4fb6b189f62300a732d5ab',
  'src/ui/automation/agentRun/run/AgentRunSettingsDisclosure.tsx': 'a12e2400d03e7eb61a52d7f193528e172052e585c8a6b3d82441ddc3c1afe3ae',
  'src/ui/automation/agentRun/run/AgentRunSettingsRegion.tsx': '61944852bb0edd43c285bca6773cbcdb6b8edc3d5aa5c331349f82eb2cbeb231',
  'src/ui/automation/agentRun/run/AgentRunShortcutsDialog.tsx': 'f5f24785d59f681e620d3f3d2a774b45ad438f59b765b25d7e6c8bd38ec9feb6',
  'src/ui/automation/agentRun/run/AgentRunStatusPanel.tsx': '978f7800f891ce750873f828960f8b68452fe04b3741befc81eb878c6891bc15',
  'src/ui/automation/agentRun/run/AgentRunStreamPresentation.tsx': 'a3ab209bc17a136e9afc47ab925feea845df7a8168521928371061c497c1e21d',
  'src/ui/automation/agentRun/run/AgentRunStreamRegion.tsx': '3a1bf144c06e311a60c53cc575a411e9b1421950e0e075e05a65293ca736d1a9',
  'src/ui/automation/agentRun/run/AgentRunWorkspaceHeader.tsx': 'db6faa45cf43c6355e25659b023d58011f8d01d10cef4e7a34fa04f474fa14ba',
  'src/ui/automation/agentRun/run/AgentRunWorkspaceOverlays.tsx': '3f1392d26bc9a2ca9b5e6cd5c4103804067cb274e60cbca1d03bc986123ddcb2',
  'src/ui/automation/agentRun/run/InteractiveRecoveryOutcomeNotice.tsx': '11b72c117c1d1243225472a1b3ca8b0d7bcc9c868cc4f2523bd164e8eef30058',
  'src/ui/automation/agentRun/run/RunCheckpointList.tsx': '71cb01adc195bebbe1242190cf21ad82bd9babd4843a7aefc7a6dd01766b4aa5',
  'src/ui/automation/agentRun/run/RunContinuationCard.tsx': '17e104fa4724bf2f1cd17add95b60b74ce0dd2eb24cd484d42b57d952beef2e2',
  'src/ui/automation/agentRun/run/RunHistoryDisclosure.tsx': '961c17df3109ce7285de4ad5015a83121f0e15124b3a960693dd83c3de086edc',
  'src/ui/automation/agentRun/run/RunNarrationLiveRegion.tsx': '946ac112627923f917e70a1b5f5ff1bfc250339545a585c4b1bd0d554dd076b0',
  'src/ui/automation/agentRun/run/RunReceiptTail.tsx': 'c43d7dc4682f9f9f927562f6ce13399331d8023251151130bdcb9877169b9c87',
  'src/ui/automation/agentRun/run/RunRollbackControl.tsx': '093944affa1957a2f9df5323d3e6fc4943a456a5ab896f58c9ee02d9754489dc',
  'src/ui/automation/agentRun/run/agentInstantReadTools.ts': '96b4f13baa78a878937d26a35e17a993ff47dbae4c2efb5c403738f1feec2656',
  'src/ui/automation/agentRun/run/agentInstantRestoreCoordinator.ts': '0f0a219666bf0b423a4f0c8bd264964c84d7d0e814a69379b5f9f8fd021fb0f5',
  'src/ui/automation/agentRun/run/agentLookEntry.ts': '511e224aa79bc99a2f68c192dc91c4feb59a7dee7aeb93e59bd8abecf03eacae',
  'src/ui/automation/agentRun/run/agentPreviewConsent.ts': 'c420fb72fc67a8ae4ae73e4d9c3fc01559ccb9fd59c54b1b56fd40d4ca5a4918',
  'src/ui/automation/agentRun/run/agentRepairPlanCursor.ts': 'a70af79d80ffc0fdcbf9c174ca7dbd2fbc7dc57cf1991afb617be1d7e676ffa4',
  'src/ui/automation/agentRun/run/agentRunAutopilotTask.ts': '2479b785717338b85a0913c210be2ec0ea88edb0989c0ea53b5667901f49bfe6',
  'src/ui/automation/agentRun/run/agentRunCoreContext.ts': '308a65e56b978a1d09e604a8bc268d39b4cb1c32ec392d219c84b327108a9ae7',
  'src/ui/automation/agentRun/run/agentRunHistoryRetentionCopy.ts': '40c26fd5f08e03995908b23c803ab3861589f5fa580c8e241e31582288d0a4f9',
  'src/ui/automation/agentRun/run/agentRunPrepareTeaching.ts': 'cc6d8583146f93cae9e266aab47f3e03cc519c098141987b658cdc2755260720',
  'src/ui/automation/agentRun/run/agentRunSourcePresentation.ts': '49a5bd1601e1b1019744e7cc0a983447fc95540d121cb2d1ed94cc4543980451',
  'src/ui/automation/agentRun/run/agentRunStreamCopy.ts': '10be87e5204cf33088a087c4fa9a1deae8b30c97b01ea9e5b5c084744a462f7a',
  'src/ui/automation/agentRun/run/agentTurnFeedback.ts': 'bacf7db23bcf754f542dbe86b8c0cd1de8395adbb1cd00558fd4fd210149a334',
  'src/ui/automation/agentRun/run/canvasReplyMeasurement.ts': 'aaca93c50b6cd586f575a7c90dff766ad862da4c0454081c5be433c8d56c47a5',
  'src/ui/automation/agentRun/run/interactiveRecoveryOutcomeCopy.ts': '199a2b68e646ba02d15eb142999009b27f8a02b0e37fd0d055767ee64a75038a',
  'src/ui/automation/agentRun/run/pendingPostCommitPreviewCapture.ts': 'c7f4e675b9bffb8b1c77d2c8b0cf9b03704a1266fd17d7cd3f4063415af7c263',
  'src/ui/automation/agentRun/run/runAwayDigest.ts': 'c40ad96ae24355a729933ffa063555c9a2820791464696bdc752269ded403023',
  'src/ui/automation/agentRun/run/runCheckpointCopy.ts': '6b52f218e3f1ae2e3e847039fe619ce1c9194d7ed8e871bdf1eb2555474755a0',
  'src/ui/automation/agentRun/run/runDerivedState.ts': 'f5ba9d7f4ab491c90cf1350127fa13073daad1cd565dea9f559eb6b614156b57',
  'src/ui/automation/agentRun/run/runDurationFormat.ts': '55a37acb0b364f9292526e1a0c2bd69aed12e1eef686c2be7d513db539806e57',
  'src/ui/automation/agentRun/run/runFailureStory.ts': '54bcfdd617131db4fd10f7ab5fe08081db75f131a75abb679a31d7c4d9f5ee1b',
  'src/ui/automation/agentRun/run/runHistoryTone.ts': '22da99918e08f06cf58d7d1f5f84e689b7c5bc824d15012197107520c5480a92',
  'src/ui/automation/agentRun/run/runJournal.ts': '66759c2255c0d57f4cc8b174176de3ef260e7fd131b5c27bbb1ba1108b604ba7',
  'src/ui/automation/agentRun/run/runLedgerPresentation.tsx': '1e80e66c2065e98ad4b368f816aa4b0e85110f19ba7b72623e569227ac597f6e',
  'src/ui/automation/agentRun/run/runRefineSeed.ts': 'a1f97c3cff4fda88d60781871a04aa94d8dbba98568a37e89c36e8670ccfea80',
  'src/ui/automation/agentRun/run/runRollback.ts': 'c17154d884f6542d97daebf8271dd455427e5fdce8a46219663f984adb7686f8',
  'src/ui/automation/agentRun/run/runWaitEstimate.ts': '9c72a90e95a70f59f9f460f48f719b371c86322cfa9bba996a6ad445247036e7',
  'src/ui/automation/agentRun/run/scheduleAgentRunProposalRevisionFocus.ts': '039d3487b0a2f9a353b5d2fb0e4f436aad58557c449e9b4f5ce74772789281ca',
  'src/ui/automation/agentRun/run/scheduleAgentRunStrengthCancelFocus.ts': '633a64f5484de243db582c941f926fa925a91d635918c62254c0db5e0db8dbdd',
  'src/ui/automation/agentRun/run/useAgentRunDecisionDepartureFocus.ts': '7db6d87ae5f6e64528870df96d4b83184571e0a4eb05c92df9a49467ba610c32',
  'src/ui/automation/agentRun/run/useAgentRunHistoryRetention.ts': 'f49ececedd596c2714d1d1d9b9fc215852b009e27f406b993143ef89da60eac7',
  'src/ui/automation/agentRun/run/verifyPreviewParts.ts': '022a39528d1ba5fe4e95570b7b363a0c53e282ad2f9d05845b26c79887bd38ec',
  'src/ui/automation/agentRun/workspace/AgentAuthorityProfileNotice.tsx': 'd1ab65feed8dd34ab078705b7bad0481ceacce04f3244ccc1d75de85f56122c1',
  'src/ui/automation/agentRun/workspace/AgentBriefScopePill.tsx': '28de8c7d7f2d86660e7398b760595312c201e5970064eddfe81f5e7e8366f30f',
  'src/ui/automation/agentRun/workspace/AgentCandidateComparisonPanel.tsx': '37f28e3b8dcb90031cfcf60ad4820354e24af01e480abdbd22db7d0f11bb5b8c',
  'src/ui/automation/agentRun/workspace/AgentExportRequestCard.tsx': '7f028e677fcaf3e7593874c06ef5333ad572e23aadf43cdbb909387b97342599',
  'src/ui/automation/agentRun/workspace/AgentRegionBriefPicker.tsx': '87b6a38703e52fa3d36046f6c8c6c0b93089c345f9b34795170e3373921a445b',
  'src/ui/automation/agentRun/workspace/AgentRunRecipeHandoffResult.tsx': 'cef71473069bebfba35e398817a6d7ef96dabb902e1bb621c6d6e04252d00626',
  'src/ui/automation/agentRun/workspace/AgentSaysBlock.tsx': '5dc9cec8ece5dfde9af16a18473b1d887ed0b5bede4dd485ed0a357196b0c5f9',
  'src/ui/automation/agentRun/workspace/AgentSaysLiveStream.tsx': 'fcff825a38790e5ecac2b19d2ee52d244d7e458b9929899bc8cd02e84a77f3b2',
  'src/ui/automation/agentRun/workspace/ApplyRunToProject.tsx': 'e6de85b6ec2b525e1f5afbb3fd09ec6a63ccea9b44c605083e28652497505ea2',
  'src/ui/automation/agentRun/workspace/CircleItReviewStrip.tsx': '587013f015656f302c1c11c0530469a08c077a9c068a8c755536523748494716',
  'src/ui/automation/agentRun/workspace/CriticFrameVoices.tsx': '3e5e838243c9339d7a28a416d26d26ce1a08f98a9db4f566de440d13a6ba33e3',
  'src/ui/automation/agentRun/workspace/DeferredMilestoneReview.tsx': '71ff55c69d3a4636c9db09282d4c5864a3aff5b53b337869d0994a3b5f43697a',
  'src/ui/automation/agentRun/workspace/ElapsedMeter.tsx': '7b8f3041530f1f4014aa631d60ec4ed87294eb4c09359802b4f95a3a084f6520',
  'src/ui/automation/agentRun/workspace/GoalComposer.tsx': '444e6821cf58f0eb6b2df97c00e9d7386f065e64aefe3c7d78a88ae31bb8fe77',
  'src/ui/automation/agentRun/workspace/OutcomeVerdictBadge.tsx': '03a084df4635e3e9a06ccb8fe8b0cbf2d76bc0e0e33ef940f40d64f51647a111',
  'src/ui/automation/agentRun/workspace/PendingDecisionNotice.tsx': '2ce5531a2d2f22f1104b599d8811682ed0843ef923b2cea91bc768143fd80903',
  'src/ui/automation/agentRun/workspace/StepExplanationCard.tsx': '3b26f7c72e98ccd70e75b25479f9e051fe2cb098b2ca24ec398fdebd410fbdbd',
  'src/ui/automation/agentRun/workspace/agentIntakePresentationCopy.ts': 'dd1f86d5a01024bbeedb9317ca54203185194e8fafdb4fefd5c88e6af5036fa2',
  'src/ui/automation/agentRun/workspace/agentRunRecipeHandoffCopy.ts': 'acbf8a6c092db09bd16ae2f582e1002c919ef6b8cb456d68f4336d48c825a5ff',
  'src/ui/automation/agentRun/workspace/agentRunRecipeHandoffTypes.ts': 'ba9c45ea76e0070cd8e895ebd420863b16949137f238afe69c540fee99914e8e',
  'src/ui/automation/agentRun/workspace/circleItNounCopy.ts': '10f2b0d229dc78b1fc31b91804a68e4871bf8a5022d3e04757b37fbf0fcaac4a',
  'src/ui/automation/agentRun/workspace/circleItReviewCopy.ts': 'aa4f618e0aff610c077349f86a246fed903a52abd8136658cedc7b571dadab8d',
  'src/ui/automation/agentRun/workspace/criticVoiceCopy.ts': '0f3a5fe4ea58825805cf371d515935263ddd0c886c7539f51c4bd23b3a30b6a3',
  'src/ui/automation/agentRun/workspace/focusNoticeCopy.ts': '75f267a91ffc2d77e0a74f5ec03abe58e42aae018b914ddcb5e3b1ebbb69a6cd',
  'src/ui/automation/agentRun/workspace/keylessLocalPlannerPresentation.ts': '886c3da30509d5d6138b52cd6e5357ee23c640fe7f38835ae444e0a5e8fb4313',
  'src/ui/automation/agentRun/workspace/localRequestComposerCopy.ts': '0c557403d11ea09d46f56407adf75b95432b65e6c0e029a8632d5e65a7673864',
  'src/ui/automation/agentRun/workspace/observedEffectStates.ts': 'a0b7c8cb6764e49fd1ac616d5cf1f1ecb7029e23e5653d52c02517c5dd2b0931',
  'src/ui/automation/agentRun/workspace/outcomeProjection.ts': 'f86509dd4a0320d93c4420d778d6a1988f4221bbab857a07cc879636b6575bc7',
  'src/ui/automation/agentRun/workspace/projectLookRolloutCopy.ts': 'cefe928186a0064653530b41eb4f6240549561186d30c47decbf6e6993309d4f',
  'src/ui/automation/agentRun/workspace/request-composer-lazy/LocalRequestComposer.tsx': '8566d533fd9865cd83852d850ba9492d26e67ce97c2f708be641af78df29d1d6',
  'src/ui/automation/agentRun/workspace/request-composer-lazy/localRequestComposerCopy.ts': '4ec5a3b5f08469d751f60ab0b2d92ac7377338685ef68f4373450879000d322e',
  'src/ui/automation/agentRun/workspace/request-composer-lazy/localRequestComposerModel.ts': 'b3b42cf33e4b735a2752b83433ef814f109414aef5569b7d201a85f24575cbc7',
  'src/ui/automation/agentRun/workspace/retainedGoalDraft.ts': '4a77a0fae35cd3d407091d1abe149a3ba2a0ed27fc0d14a0354b366b7828fd64',
  'src/ui/automation/agentRun/workspace/statusSelectionCoverage.ts': 'd3bab6bc7001166faf488667a633719041b1a8c7ea0491bf7f36ab517199904a',
  'src/ui/automation/agentRun/workspace/useAgentRunRecipeHandoff.ts': '5476fecfb5fc3191810f8cac602c55998b2cfbfcc24581bc2c0b2ffe83382e66',
  'src/ui/automation/agentRun/workspace/useCircleItNounCandidate.ts': 'b2126be17416c0fd29154866c6a5cadbbaf5ab62ac6944d06522daf8c442832a',
  'src/ui/automation/agentRun/workspace/useLocalRequestComposer.ts': '29bd94126fc5584c49ef93464b05ce840e1d9ee84130898843e480ec850b5ac3',
  'src/ui/automation/agentRun/workspace/useResultExampleSaving.ts': 'd76ab30c2d9ebac52dfaa6e7b07890539f4281777ff5b406ad93527875cba4b2',
  'src/ui/automation/agentBrief/AgentBriefAttachmentStrip.tsx': 'b69c988b3628598cca54d5a0adfb8140b02fdec917252f5523b42d79d9a2e0b8',
  'src/ui/automation/agentBrief/agentBriefAttachment.ts': '58f4a4953d08454d86d212a2f1a85f967c67d685bebfcc081cd282d67089acd8',
  'src/ui/automation/agentBrief/agentBriefAttachmentBudget.ts': '99c23f32ddfd1d2ab2c67a0e56dceb979ce7858d1c613516b13c5bd3c9b476a5',
  'src/ui/automation/agentBrief/agentBriefAttachmentDisclosure.ts': 'f47320a21b05a2040b2f66cb1f017b9b17601177863e144f0245b63c8b77ae6c',
  'src/ui/automation/agentBrief/agentBriefAttachmentFacts.ts': 'c84ae9bdd8d3d5ecf9f57d63daeb888a5ad6b24df8ad7e67cc8cab8b8b200eed',
  'src/ui/automation/agentBrief/agentBriefOutcomeChoiceCopy.ts': '7159dcd127b15158b7fd3625244fbb9fef754bf102f2203e6594d2b5fd099b5e',
  'src/ui/automation/agentRun/plan/PlanScorecardChip.tsx': '5f13045e12952f4df1c275fedc1cbbf9f637034414dc331053cb239f23a8e668',
  'src/ui/automation/agentRun/workspace/CentaurTurnCard.tsx': '8586610719298db81e921ebdb29d1c9ae6af7d1081255d72464fbfaf3d177062',
  'src/ui/automation/agentRun/workspace/centaurEditWindow.ts': '26d76b1362b9f31f883feea617a08c6bd578cc88e5c21c11aa29f4271c9140f6',
  'src/ui/automation/agentRun/AgentCandidateContactSheet.test.tsx': 'f6a0ddef5556f66a702799f7da7b2d686db0d8000aac33046e9e02129fa3424d',
  'src/ui/automation/agentRun/AgentCapabilityBrowser.test.ts': 'eac51b53904f52384b8c9f58dfc5ad45ca87b9fb7e419a8bbec5072c9614a804',
  'src/ui/automation/agentRun/AgentConversationThread.test.tsx': '5b674fc8d33111340cda354aa93aa481ded96dd8a730bd2a51a65ef03a65a7e1',
  'src/ui/automation/agentRun/AgentOperationPolicyEditor.test.tsx': '13cec8e67a08ea5921df83c9fd8c37e477877d69649ae2d182dbf40775005a28',
  'src/ui/automation/agentRun/AgentOutputWorkspace.test.tsx': '06f217e173cd217dd83c1b3d5f393f2a5bee20073e3664bda1fe7b8de4983743',
  'src/ui/automation/agentRun/AgentRunCompareDialog.test.tsx': 'b070e5422f0b307fe27edcc51659aacd0fe423ccdc117ed65e41a5e10a45a92d',
  'src/ui/automation/agentRun/AgentRunHistoryPanel.compare.test.tsx': '9ae3370ac5998387ecedc6fb2db5703f52b793df0772d162a3d836074ca2dcfc',
  'src/ui/automation/agentRun/AgentRunHistoryPanel.replay.test.tsx': 'd47c92556dac858e33c2ee28cd1c0613c3fc212153b8875d0f2e9a2c13a5a2c4',
  'src/ui/automation/agentRun/AgentRunHistoryPanel.test.tsx': 'a72450cd6a65594ba95ca23c865f31f15e66d8f6778874a0c98ecd9c1723868a',
  'src/ui/automation/agentRun/AgentRunInsightsDisclosure.test.tsx': 'c14c63c0c31ef6b595a935dfcfb8a5d1cce246c6a886ea0b4a1c6b4348c5e93e',
  'src/ui/automation/agentRun/AgentRunInsightsPanel.test.tsx': '60bc021643e181c55232fad7c647dd557f695f7b454bc9fbce3a47c3fa0121b7',
  'src/ui/automation/agentRun/AgentRunReplayDialog.test.tsx': '83f255b12cea4579ef5b2d34149364b36482488652e1472feef0be15d12eb589',
  'src/ui/automation/agentRun/AgentRunWorkspace.feedback.test.tsx': 'fdf00feba0461af6c00e669145f4618e36e016dbb26129b5cf6aa8ac1eee0c78',
  'src/ui/automation/agentRun/AgentRunWorkspace.goalComposer.test.tsx': 'b186ebe3951da4bc49ce3334174055a6b866164fb9823dade3308279bbea3e85',
  'src/ui/automation/agentRun/AgentRunWorkspace.hostedSource.test.tsx': 'a5cb6081dae7020d2265eac326dd79d4834f2889f79dcf31158a98930c8b39f0',
  'src/ui/automation/agentRun/AgentRunWorkspace.instant.test.tsx': '3c6bc267002f0ac6331dbbff2867ee16379a952fe6812df93ec2b2eea33a7771',
  'src/ui/automation/agentRun/AgentRunWorkspace.localPlanner.test.tsx': '0d72dc68a0ca0c77aa6171de6040d5d727902b8bd539b75a9b406ac96c19e3b7',
  'src/ui/automation/agentRun/AgentRunWorkspace.park.test.tsx': 'c0c132cf085117a29147fb294a548aed8671b95997b5380405839aecf966d6cf',
  'src/ui/automation/agentRun/AgentRunWorkspace.preauthorizedRepair.test.tsx': '3615b362ac60870eb188f9698cde02d51dd659abc05044d620f27f6d79e8fb3e',
  'src/ui/automation/agentRun/AgentRunWorkspace.regions.test.ts': 'e0725e11f026333d48e95f71aaf0531e22f3b4365daa21675e4c9d26463043a4',
  'src/ui/automation/agentRun/AgentRunWorkspace.repair.test.tsx': '7bf4127b8269e20c6d5f397d8c688411ae3bbd211a62340083f9660a859afc6d',
  'src/ui/automation/agentRun/AgentRunWorkspace.rewind.test.tsx': '7a48ee0c16face2e260c61f16f899cbb55ebc04076f6e21ddef95db65fc1b274',
  'src/ui/automation/agentRun/AgentRunWorkspace.segmentConsent.test.tsx': '80f31d76c0ebf878a4af5050e0fe206c0e2c930a37c4651737fe0104b9d9c3e0',
  'src/ui/automation/agentRun/AgentRunWorkspace.segmentTrain.test.tsx': 'c9ef0c7fcd12ce9bbcf07b782bcccd9bdb7c7322461d6a205080201b712a9e4a',
  'src/ui/automation/agentRun/AgentRunWorkspace.test.tsx': '411f3ee1afcca89e4a075ef52a32374141578471d3bfd45663704c0b4198eda5',
  'src/ui/automation/agentRun/AgentTrustDial.test.tsx': '3b4a6e66f0d6e6e1f27ea75d0ac1520e719482063d3d7fb5f4932649821d9bcd',
  'src/ui/automation/agentRun/agentPreviewCapture.test.ts': '7b2c06d5e35ebd8874fce3a9fe9f44ec9a4e1d2336ee49a591f5bfc623a57ff7',
  'src/ui/automation/agentRun/agentSelectRectAdvisoryBinding.test.ts': '537026df7c8e7b9884c0dc72618b280c0efea6ace84db5efd597fac444de9b75',
  'src/ui/automation/agentRun/agentStoredJournalCopy.test.ts': 'fecd78d481644a1efbc8bed08fa6db20e8e727855c12766adbc5ba11ce736705',
  'src/ui/automation/agentRun/autopilot/AutopilotPanel.test.tsx': 'b992f5cc890595217d974e2a1cd3528c54211dc0ddd2e0acb72fda689dd253c4',
  'src/ui/automation/agentRun/autopilot/agentIntakeProofRule.test.ts': '30bca5df054094ca8243d3cee036cd3d4a1f006fca46d77ac2814fdc972075ff',
  'src/ui/automation/agentRun/autopilot/steps/ProcedureProvenanceCard.test.tsx': 'c073ebb1edc7b6e0b36b890bc4a2bdbc9976885ee62a37ec2459b43441f94538',
  'src/ui/automation/agentRun/autopilot/steps/ProcedureRoleBindingsV2.test.ts': 'ffd0f2cfcfdffeabb31f96c92d713ef777b35c74c80f523b860e87791488237e',
  'src/ui/automation/agentRun/autopilot/steps/ProcedureSkillLibraryPanel.test.tsx': '2b9071de6e29c6a2855986decf37f5e257e33b1d9d41b3b0364002c47c2f4c15',
  'src/ui/automation/agentRun/autopilot/steps/ReviewedProcedureWorkspace.test.tsx': 'c8081bbca17e4884c1cd268d4d910e8cbf7d0f45b7218654288fb6bbbae514a1',
  'src/ui/automation/agentRun/autopilot/steps/ReviewedProcedureWorkspaceV3.milestones.test.ts': 'fb47bfa166a03ea0e0a3f3c02afa93b2b80e8137dad65122e68ea97f200c2aff',
  'src/ui/automation/agentRun/autopilot/steps/ReviewedProcedureWorkspaceV3.outcome.test.tsx': '3612819eb8a6ef2951389835e937feaeaeaf5c0b0ef682763e4e850bc8bd00ba',
  'src/ui/automation/agentRun/autopilot/steps/ReviewedProcedureWorkspaceV3.provenance.test.tsx': '24d230038ffc26e9dc700b0d6f06253a86b838b0f591b4998ce75b76d2a5721f',
  'src/ui/automation/agentRun/autopilot/steps/SaveRunAsProcedure.test.tsx': 'b530928a5255cd18258ea8bfca03f1052220ba47de0b09d22b03d35ab443d21a',
  'src/ui/automation/agentRun/autopilot/steps/StepsPauseWorkspace.identity.test.ts': '1a471820dbb2de2eb5d2867ee6e6657754f594871a680d086fa09fb8f175427f',
  'src/ui/automation/agentRun/autopilot/steps/StepsPauseWorkspace.settlement.test.tsx': '6bade29ad3b30446cb2ee452c4040b82ea6e1e47545c06c9ed57919cd69fafda',
  'src/ui/automation/agentRun/autopilot/steps/reviewedProcedureArrays.test.ts': 'acbe08b849b13e1852c08c399ad372d3b0e2c1dc655276673bd5fb440b8020d8',
  'src/ui/automation/agentRun/autopilot/steps/useProcedureSkillDraft.test.tsx': 'ce85b5157f1f702e768a8ea7830e11ee36971e5db4539518a9acbac3e02f353b',
  'src/ui/automation/agentRun/fan/AgentFanLazySurface.test.tsx': '232ccb7698d60f9b8cc3e282b60f1b2e6d7453def9d6d1a094b20d8eaf903ccb',
  'src/ui/automation/agentRun/fan/AgentFanStrip.test.tsx': 'c2427e6f33eca799ef460d21392fd71ddaa1c1073766ec125aa4a43021512d53',
  'src/ui/automation/agentRun/fan/agentFanCopy.test.ts': 'b05a08988141857dff0ea2f405fcbc4f2f727192a2424eb3daebbbf8a518cfe4',
  'src/ui/automation/agentRun/fan/agentFanSession.test.ts': '0fa0003fb02697cf436adfc9b9d06b95362ce69e558393999700f5433db722a8',
  'src/ui/automation/agentRun/ghost/AgentGhostStoryboard.test.tsx': 'aadf98cf923d6ee18f1809d43fd37dd2db5409e1f193e69176a366454011a2b1',
  'src/ui/automation/agentRun/hooks/useAgentOperationPolicy.test.ts': '9148b06dc5cd6486d20969bce3df6ddd00c36556f4495fdaa2bccb275de1afaa',
  'src/ui/automation/agentRun/hooks/useAgentRunKeyboard.test.tsx': 'ddb1e0b8523392f7f7a030a046d4cd7d4429e1210aefcc6359eeeb2250ef84b8',
  'src/ui/automation/agentRun/hooks/useAgentRunReceipt.test.ts': '0a45590def751cd73ddf047e13ca452901d48bfa60fbf94a49dda8947cb96151',
  'src/ui/automation/agentRun/hooks/useAgentRunReceiptActions.test.ts': 'fbd9a9dfc9d1ef93b325f93fb94f4ffab056e7865873185109adf56952a85234',
  'src/ui/automation/agentRun/hooks/useInteractiveCheckpointScheduler.test.tsx': 'a050081edc929f0d82d1f529698bc3c395cd2c8ecb53770b49483caaf3d962bd',
  'src/ui/automation/agentRun/hooks/useParameterCandidates.test.ts': 'f2209eef45e47205700d0fd2c84a41280b0e550b62cdf370a18756135731738d',
  'src/ui/automation/agentRun/hooks/useStepsPause.test.tsx': '31d69de8e2ad90f36d827db7dbc6df901a9cd66ac09ad7b734b1a8d139c7455d',
  'src/ui/automation/agentRun/look/AgentLookController.test.tsx': '1ec514dca7a48b85739f74c973e3d9006722201f0b72dfc03b2a3b34727149c7',
  'src/ui/automation/agentRun/look/AgentLookFindings.test.tsx': '738492275c0172913b0c6c72f1bbad1bbe077b9c0cfe6d562706019a5b154a47',
  'src/ui/automation/agentRun/plan/PlanReviewCard.test.tsx': '52b8981c3bce1ae60cd2617a2b05328a16a1912026fc9f99a076d5ddcb9c349f',
  'src/ui/automation/agentRun/plan/PlanStepBoard.test.tsx': '5ead232a49021752b3759836cd3be3a4b3bd4a6cfc9230f72cbf6007343a4360',
  'src/ui/automation/agentRun/plan/deferredTriagePlan.test.ts': '0171b6ff3a5eb18954397cbb8a08253c496a2834d692f23abda07f39c448c56b',
  'src/ui/automation/agentRun/plan/planPostureFilter.test.ts': 'ad7400d78ba2e880bfaf53a71eae13259a61c59b7105f332fc6a42a096e5bba6',
  'src/ui/automation/agentRun/plan/useAgentPlanReviewCandidate.test.tsx': '885c1b0ffa531075767f234597296718d932fad43ebdd5c68f91e8c89e11f64d',
  'src/ui/automation/agentRun/project/RehearsalSheet.test.tsx': '835a6642cae494956f0578b13a984c14be541dff330cda6a21178de09b81b0c4',
  'src/ui/automation/agentRun/project/creativeSeriesCanaryCapture.test.ts': 'ecd251c12d1c916d5db208463c3da15a1e8707885054fb03aca7f11b611ed2bb',
  'src/ui/automation/agentRun/proposal/AgentCanvasReplyControls.test.tsx': 'fd946aea68c736508c3b6baefe694797c1743343d8aba09382baaca5d32e0171',
  'src/ui/automation/agentRun/proposal/AgentProposalStrengthRail.test.tsx': '8d7d8d057a38115dc07b804af14659a99aed9fab289b0ab977cc120b188c9912',
  'src/ui/automation/agentRun/proposal/ProposalOutcomeMemoryNote.test.tsx': '43dc439f7ce45d2265c1f259f626c05547827af2912c621c77ab40cb8ec4b249',
  'src/ui/automation/agentRun/proposal/ProposalPreviewControls.test.tsx': '7dfdabb872830df59c6038127a65d7a6363fdb6f7fdee5a91ec816e0a7cba0be',
  'src/ui/automation/agentRun/proposal/agentProposalStrengthRailModel.test.ts': 'dcf8c5ba60bb5f7e2c28de0b66aa00391bf9c4814ffa5752ce1fea62d8648b13',
  'src/ui/automation/agentRun/proposal/proposalConfidence.test.ts': '50e08ec5ebd5402cc2a667af016a4e92e8acac64c8033fe13d0b074ad6afe9c0',
  'src/ui/automation/agentRun/provider/browserProviderTransport.test.ts': 'd8bf405f2af14f3594d7c346f7d851374c3460522b5f36211ee99029b82f18b5',
  'src/ui/automation/agentRun/provider/hostedProviderTransport.test.ts': '3a83831c5a8f3d79f61d4dd1ac7a22aba6d15209c92e620772dafdfd37b4deee',
  'src/ui/automation/agentRun/repair/AgentRepairOfferCard.test.tsx': '3c35175d3bf404cdce4a2bf7554e787b53f6c4d348a2cc3d83f02a973cdb34ae',
  'src/ui/automation/agentRun/repair/repairLedgerCopy.test.ts': '9efe899a824390a66c6ef9cd3255049754f4b3870b37ab62c370a8bdb9569ab1',
  'src/ui/automation/agentRun/repair/repairOutlook.test.ts': '217c7cc0180ac7a980bd715507341655f51fd81756ad6f46a6ef32e82508a6fa',
  'src/ui/automation/agentRun/run/AgentInstantRunHistoryFrames.test.tsx': '9c4149d97d494d7199aae65423a15af005a8cbb22952cbd961b31b7b9334571f',
  'src/ui/automation/agentRun/run/AgentRunAuxiliaryRegions.test.tsx': '6eee61d1718fee05c25d5e350872dec671d766d8de7f6ac8adfc203ac6eb4aa4',
  'src/ui/automation/agentRun/run/AgentRunBudgetHud.test.tsx': '2db7952e392040b571e0571a230b909e3118523f582ac127e406a83ec976ae2e',
  'src/ui/automation/agentRun/run/AgentRunDecisionPresentation.test.tsx': '780a133918ef20664994b876fe2e37238c512db057b1a733c934594b4dd8ac72',
  'src/ui/automation/agentRun/run/AgentRunDecisionRegion.membership.test.ts': '813847fd4e11dd0a34825edd71d716bf7b1cf92e8407b2381d1d00066e06475c',
  'src/ui/automation/agentRun/run/AgentRunDecisionRegion.projectLook.test.tsx': '0c53369fd14a0b330b7cf30dc466810e4066c4f451e57c3d8806548e1c07988b',
  'src/ui/automation/agentRun/run/AgentRunDecisionRegion.visibility.test.ts': 'bdb2f25196fc87680722681275363ff4994bde3595c1e09c1fc7f9e1bb8e8103',
  'src/ui/automation/agentRun/run/AgentRunHeaderControls.test.tsx': '756b35228f693eb130890f670459188dea6c54a8a0f89916a3efc616c498bfda',
  'src/ui/automation/agentRun/run/AgentRunHistoryRegion.membership.test.ts': '8400aea01b4d08cc958417e1c7a29cb97232d60232872a4520f2903cb298dee3',
  'src/ui/automation/agentRun/run/AgentRunHistoryRegion.test.tsx': 'be29e4523d647a9016a506cc8c1799a26c452b25bf398aa0cc674ef1f6a42773',
  'src/ui/automation/agentRun/run/AgentRunIntakeRegion.membership.test.ts': '394cd375637e57dc0113aff216eeb48d9e7bab8bc95a80cef5203c550c6e66f7',
  'src/ui/automation/agentRun/run/AgentRunIntakeRegion.test.tsx': '8d4c3736afd6a195c22490c695a9ab88b75a0b31a951b5e2e61fef4fb742e28e',
  'src/ui/automation/agentRun/run/AgentRunReceiptRegion.membership.test.ts': 'b20f63d75b3d6c495a0c7b1113faa24979771387e4c83e0426f493cad6dbc913',
  'src/ui/automation/agentRun/run/AgentRunRegion.test.tsx': '3e2fd2cce3619a50e399ac417b032fe719ddc0eeabac4b192fe1f90ac15431c0',
  'src/ui/automation/agentRun/run/AgentRunRestorePoint.test.tsx': 'a698a81a01eba07abdec21ba6da55e3d1e7ea6a108109098633c5af0885433af',
  'src/ui/automation/agentRun/run/AgentRunSettingsDisclosure.test.tsx': '7959164c0950dc37031c8a1687fad58186a9b9531f7d8a3efc2d0e1261985fa5',
  'src/ui/automation/agentRun/run/AgentRunShortcutsDialog.test.tsx': '1c1196cee423f95c9504c0bdd3e4250690f9ff9f93dccc521c26029e1516a8ba',
  'src/ui/automation/agentRun/run/AgentRunStatusPanel.test.tsx': 'eb54cc06b5a4faafbe142bad46b344d3be895edb32578279ec9d4fd483a2e12b',
  'src/ui/automation/agentRun/run/AgentRunStreamRegion.membership.test.ts': 'ebf4b990faf135b38940324dc837b7ef70877afbbb026b03024423b63a74d6b4',
  'src/ui/automation/agentRun/run/AgentRunWorkspaceHeader.test.tsx': '4f111edcea55badd042f23365ba244564d9d970f62057b9ca610f42cb61e6917',
  'src/ui/automation/agentRun/run/AgentRunWorkspaceOverlays.focus.test.tsx': '41312dc5c48d9b2f88e4ab4f35d0437e38ab3ae3f83368f8a1f8faa1a9303452',
  'src/ui/automation/agentRun/run/RunCheckpointList.test.tsx': '88ba42afe43860d6e339f671c806f365e2bf04f826da8f2d110720db7f0cd3b5',
  'src/ui/automation/agentRun/run/RunContinuationCard.test.tsx': '71be0ab833173cd593eee744e8c549d1574fbae83b2232f6399c7776b81b8e4b',
  'src/ui/automation/agentRun/run/RunHistoryDisclosure.test.tsx': '51cb52fd4586809a02242ca17ed2afeb43b0cc17dca3fe36b4214511a99020a5',
  'src/ui/automation/agentRun/run/RunNarrationLiveRegion.test.tsx': 'be1d65f0958dbe5f6d3a8d987781af93b5f3306682974de61a4d1e51e0b826be',
  'src/ui/automation/agentRun/run/RunReceiptTail.runOwnership.test.tsx': '239d933d0001b909ed8437d9274c62afb2d139b24340647bffabe66ffe962618',
  'src/ui/automation/agentRun/run/RunReceiptTail.test.tsx': '00d2d1df6464fa213a0d4cc3b0b3a7f90c2d2e644c5a0f3173ebc795d449aec5',
  'src/ui/automation/agentRun/run/RunReceiptTail.unserved.test.tsx': 'f5bf99a948c0f33e0434ad77dc02a48366a6e3264b7e7f8b482db7d098444ff5',
  'src/ui/automation/agentRun/run/RunRollbackControl.test.tsx': 'f3082db69c0c4a416a2cd574e812d6fe75017f89a1d19ac1049320791cff048d',
  'src/ui/automation/agentRun/run/agentInstantRestoreCoordinator.test.ts': '693cb9ecc0fc37ad26eb223050d46c02201c6f89a30e4ae93e640535898c93b7',
  'src/ui/automation/agentRun/run/agentLookEntry.test.ts': 'e8116c856bc7456b641ff5cc4941153173ff641107b7223f202f8fbdebc6d775',
  'src/ui/automation/agentRun/run/agentPreviewConsent.test.ts': 'fb8a4c0db9eb774f9d2ac41d95601f5babb89827c797fd53216347eeb26f1a31',
  'src/ui/automation/agentRun/run/agentRunCoreContext.test.tsx': 'e459a2cfcb48d0e20b8fab25e2d6f64f401fa1eed54835e121978ba8611762bf',
  'src/ui/automation/agentRun/run/agentRunPrepareTeaching.test.ts': 'f35fa1059dd1c503c4aa758d68b5f69a63f6637481094c7c6d3803844d5a5333',
  'src/ui/automation/agentRun/run/agentRunSourcePresentation.test.ts': 'ebeceaf0d773cf3cac199d16e2d39181c57704a8522f1c825da6ac5f69a1d029',
  'src/ui/automation/agentRun/run/agentTurnFeedback.test.ts': '8e229819c691711e148ec1205705c18067b2c2e44e1010aabe5a376fbb1f21db',
  'src/ui/automation/agentRun/run/pendingPostCommitPreviewCapture.test.ts': '2239895ce836234764c3103161854e82c31632def25a602a3226b02616042cf5',
  'src/ui/automation/agentRun/run/runAwayDigest.test.ts': 'dbeb03eb94612f21e7eecaf6aa0f9e85dc1be233ceccba88c0401716843262f6',
  'src/ui/automation/agentRun/run/runDerivedState.test.ts': '37198b0aa8f378b8bd8f721e5a489c828e4e06fe7e332bafe3d755282ff40054',
  'src/ui/automation/agentRun/run/runDurationFormat.test.ts': 'a6e533bc3f8f9da110ac12a7e154821e997bdc728b33eab7ad19a4654e7a8008',
  'src/ui/automation/agentRun/run/runFailureStory.test.ts': 'c1118f87a3fa0dc960e2f62231648e059628485f1d0dd29f92a23af82cb0bb94',
  'src/ui/automation/agentRun/run/runHistoryTone.test.ts': 'e0f1f0b9c0f839a526b12b2295a4e4803e56c42aff4d78b760670f758475cc1a',
  'src/ui/automation/agentRun/run/runLedgerPresentation.test.tsx': '68908e612335a825db59549df8f2fcebbb54c4f4455457195474ced4089e38ed',
  'src/ui/automation/agentRun/run/runRefineSeed.test.ts': 'e66f0918d93a25915d1761e63661d17d7798f3087426c541558bf3f476b625f7',
  'src/ui/automation/agentRun/run/runRollback.test.ts': '4c5f44b3feb0f51362adb730e3a355cec77feaa7a1e8e80f76464a54d4f0e23b',
  'src/ui/automation/agentRun/run/runWaitEstimate.test.ts': '7ea76a2b143f1d6f212b3baf0b5bfe221f492e07c8fe281c586a9acc5372ca67',
  'src/ui/automation/agentRun/run/scheduleAgentRunProposalRevisionFocus.test.tsx': 'eeca4bcf62c165fc59b102fbb796c95478da4cc3ced76c60ef089e4c625a141d',
  'src/ui/automation/agentRun/run/useAgentRunDecisionDepartureFocus.test.tsx': 'b03f6364a99dab2593bf7e5f52ba44e3b0f15cd306c68f9128e7fdc9d5c2700d',
  'src/ui/automation/agentRun/run/verifyPreviewParts.test.ts': '32c48e733f7dc1ef646e48356eca1797052eaa106f530b78fedd76ccb566bd12',
  'src/ui/automation/agentRun/workspace/AgentBriefScopePill.test.tsx': '28ffd21333f52791956971daf099617e0b427596801e5d0a4e19b77cc678a8b9',
  'src/ui/automation/agentRun/workspace/AgentExportRequestCard.test.tsx': '0330c42c24f331220008d15b0af8b3aa13ad11f40de5aab323889cdb4bc438cd',
  'src/ui/automation/agentRun/workspace/AgentRegionBriefPicker.test.tsx': '1b455e4ddf40cf3a9cd0fd15b2a2fef022e507b1d88d4d0a27e981ec7c315506',
  'src/ui/automation/agentRun/workspace/AgentSaysBlock.test.tsx': '58ce4ff2ca56daad84e92acaf04ef665a40534fae9f6faff14a04aa39b5442d5',
  'src/ui/automation/agentRun/workspace/ApplyRunToProject.test.tsx': '408d2d7804a41e3d83c47797f25436b57ad77d002206972b67a46b38fc23e648',
  'src/ui/automation/agentRun/workspace/CircleItReviewStrip.test.tsx': 'd563579e268c903da16b09ab0e8f9dc1d127d2e7a058b280cf3e203af34a18ea',
  'src/ui/automation/agentRun/workspace/CriticFrameVoices.test.tsx': 'ffe90f05e7fe81e93e59a91d0b36d3fcc3be3efd1ed024725ae1bf502a2153b9',
  'src/ui/automation/agentRun/workspace/DeferredMilestoneReview.test.tsx': 'c3d162fcef5372cc5a96d82b83b34220a6eef6ca3832b1e8059a99074b339993',
  'src/ui/automation/agentRun/workspace/GoalComposer.test.tsx': '5e25e1621272433346333ebe87ea20fcf2273d5d5ecc1ccfaabf8f8b13da8339',
  'src/ui/automation/agentRun/workspace/PendingDecisionNotice.test.tsx': '85bc543d5b7f51181c86f6ff11141ac47484844b13811dddc06c09296e3cd53e',
  'src/ui/automation/agentRun/workspace/StepExplanationCard.test.tsx': '376599cb0c417e0acbde7f8657f2aa676b5b1748cb3866c3ab726462b187c45a',
  'src/ui/automation/agentRun/workspace/criticVoiceCopy.test.ts': '08a6bd903da1ee17c7bffccd4dcc0619700ce7c0f8e128037db1e6d8528e603b',
  'src/ui/automation/agentRun/workspace/keylessLocalPlannerPresentation.test.ts': 'd85058d5e9a8ddfe93ef0bd82ae85974d536dfc5857c384a8b6cf14bcb48ee9f',
  'src/ui/automation/agentRun/workspace/outcomeProjection.test.ts': '62dac43c895ee8c9e9b8ec0bc74f2dce297581342cc47be0fa3530347102d229',
  'src/ui/automation/agentRun/workspace/retainedGoalDraft.test.ts': 'ded2af7e7daec75d93877000d933367919424379479ea75e0906c2dea7e0f6e4',
  'src/ui/automation/agentRun/workspace/statusSelectionCoverage.test.ts': '3afd5e3244e5ea6dc44aad040f5258c7e64fd9c03828d4293f31b7be6d5470d0',
  'src/ui/automation/agentRun/workspace/useCircleItNounCandidate.test.tsx': '331229dd5b51e702baf1e5178f13ff8babf9ddf2d915ff1da6a8c671352395e3',
  'src/ui/automation/agentRun/workspace/useLocalRequestComposer.test.tsx': '7760d21c09a6247214a730f960e1dcbf13e274ddc23eb8d056d4ee4485b85e96',
  'src/ui/automation/agentBrief/AgentBriefAttachmentStrip.test.tsx': 'd7729d84a640495aae93863b47098ed89b1887ce8b44a992063464e1496d2e98',
  'src/ui/automation/agentBrief/agentBriefAttachment.test.ts': 'f181f36ada9edcc967ba4d837a3810488ccfeed9bf189963b56ecbe797f21ccf',
  'src/ui/automation/agentBrief/agentBriefAttachmentBudget.test.ts': '416f1d911827239beff2a4ce2ae86184af59d297573ab571a38ffb6c11c04ac1',
  'src/ui/automation/agentBrief/agentBriefAttachmentDisclosure.test.ts': '8479a9d6a7c203cacc72db5da6a8230ebb559db8e9d6e30b7f2cba1402be03f1',
  'src/ui/automation/agentBrief/agentBriefAttachmentFacts.test.ts': '83b2792a4ad9f80f9f3f8035a499b321bfb6196a8b2a05f361e574cef4496e7f',
  'src/ui/automation/agentRun/plan/PlanScorecardChip.test.tsx': '35f0a6ee9ce5f5132c3a452eaaa617f28f8f89620ac11ef8fecf32bc4bb30000',
  'src/ui/automation/agentRun/workspace/CentaurTurnCard.test.tsx': '7dc8588aea2c2b962f95b4310a6978af4d73d03649cbf8f21825083e50b6c151',
  'src/ui/automation/agentRun/workspace/centaurEditWindow.test.ts': 'f9ae249550c7e64ad28aa171a331d7ddabba523383bc99900ee8178744371d1a',
  'src/automationRuntime/agentAssignmentSegmentBridge.ts': '01d6b1d4f801fea71e88183a2b639d9854a7e52a9d8e1ac611fc8852e4177707',
  'src/automationRuntime/agentInstantSurfacePort.ts': 'e10863074a111dc8ebbdb3135a996c1603f0957b63e6a388015cad855e985cd7',
  'src/automationRuntime/agentOutputCoordinator.ts': 'c561693031ad7ba4b1f6d0fa1972b48ba811130590d345a70f0588d066935cfe',
  'src/automationRuntime/agentRunDocumentWitness.ts': '3355ae99252114bfedf852ac54a858ac86799ea77d2fd81eed9fb9ab3304daed',
  'src/automationRuntime/parameterCandidateCoordinator.ts': '0aff808d21f3e75c0afc8d79e540bb727ff894b9cc070aa42f828ba8f2f2d1a4',
  'src/automationRuntime/reviewedProcedureV3RunCoordinator.ts': '66130e1ae1eaef348e247f42f1f6fb5b1201e83871f94b8cfcd1dc803b4c9a71',
  'src/automationRuntime/interactiveAgentRunRecoveryBridge.ts': 'b2a09c417332865b5744f71bed9b8f8973e57bf70fbbc69064d136d91aa13ae7',
  'src/automationRuntime/creativeStudioAgentRunHandoff.ts': '278f75fd41cd9fe79502e747eb1513f96c334c8419a246a40f97feb7afa60dcb',
  'src/automationRuntime/agentAssignmentSegmentBridge.test.ts': '42b8e42d7bd88e423d22fb408b7626b0dacfcdbf096d762a9dbef99e269681ef',
  'src/automationRuntime/agentInstantSurfacePort.test.ts': '6b6a4595a81995ec476a286111d34783ac69a0ddb0ee04caa208abb63c88376e',
  'src/automationRuntime/agentOutputCoordinator.test.ts': 'eae92507d944f1c3d6a486109844789deb51f73bd07052dbd8900b89c2780959',
  'src/automationRuntime/agentRunDocumentWitness.retention.test.ts': 'ee948a0836a48745dee683ccead6410121277c47fd1338a2c6bc669dd3dfe82e',
  'src/automationRuntime/agentRunDocumentWitness.test.ts': '45699a7f97f12fb9dc0e35e1565e1e0f6c99f0ca1427759af1bb1f2c60f821c9',
  'src/automationRuntime/parameterCandidateCoordinator.test.ts': 'e8eadb8a61f519555e8ce6cc3d76d093e8d4cd2a5633d259966885e5c19f051c',
  'src/automationRuntime/reviewedProcedureV3RunCoordinator.test.ts': 'a96aa7e6121b016423ffdbf63076bc5c1d49929523b9d81a157c236df3a48c90',
  'src/automationRuntime/interactiveAgentRunRecoveryBridge.test.ts': 'bc6c64888929115d159799ddf22aae65ad4e6d21f14ea2bf53769c82c158b412',
  'src/automationRuntime/creativeStudioAgentRunHandoffWiring.test.ts': 'd1d4946bd6f4be11854a3b428fac12caa404436ba67d3cdd6e0522dc129126d6',
  'src/automationRuntime/creativeStudioAgentRunHandoff.test.ts': '4273f8e79bf7304853a1e4ab925da7cfe18c2d9e9a7d5f823e8b5e0273093d71'
,
  'src/lib/automation/agent/agentGoalPreflight.ts': '3869e537b70c333fe39dc65741ed118b234713a96d52b484fef948f730836ea8',
  'src/lib/automation/agent/agentLookFinding.ts': '0af6499c8f5507e238e6dbe0c69b61f8c9a8bf43ce0ca8da3e2090c461676e0a',
  'src/lib/automation/agent/brief/agentBriefCopy.ts': '37b0f1995474c59af01e9fb43b2fbf5f9b1a101ce09237c8a3b18eafea560643',
  'src/lib/automation/agent/brief/agentBriefScopeDraft.ts': '5bb223caf67e4e7ef63d1475d061633b5edc0defe72c111d3a49616e983e814e',
  'src/lib/automation/agent/capability/agentCapabilityStarters.ts': '775b857146027922ec1c09d24c07f2ad1f6a6973028f315bcb1b3bdc7435bfda',
  'src/lib/automation/agent/execution/agentLookExecution.ts': '3b792589e9c90a5fe5f8b193c4b0d43a87dd3a49feb777e09648dd8fdff9d952',
  'src/lib/automation/agent/execution/placeLinkedDocument.ts': 'f56bb40d61d8653d6a950a9f49af6ca747a01ea0112d8a168461e95da0d8072e',
  'src/lib/automation/agent/ghost/agentGhostPlan.ts': '4ca5933901a25c290bbdc458b2b2a0974d19a2fd25656ea02adccc77d8b2b85e',
  'src/lib/automation/agent/ghost/agentGhostStage.ts': 'a237e127b240c7445bfcccaa4132ccd3c55d34824ba8699e68d67584338ccab3',
  'src/lib/automation/agent/layer/agentLayerDuplicateExecution.ts': '3c61f609fe1a53f095ea307c82430a0539ed6c9b61981930bd7129882aec1c8b',
  'src/lib/automation/agent/local/agentCircleItNounPreflight.ts': 'd48b9284a0bd918de4dce858825ba21b3929f10d1cae4d92606b012bd0a71d9d',
  'src/lib/automation/agent/local/agentFanCandidates.ts': 'c6ca2742bfd5543412f7162c79bcf475a400ceb1a68842d9f9aee06197f84d8e',
  'src/lib/automation/agent/local/agentReviewedRegionAdjustmentCapability.ts': 'd5996afbf47529c49285874dc2ed2f8d6986abda396a60145e7ad2f8ea9119e9',
  'src/lib/automation/agent/local/agentSelectionScopedAdjustmentExecution.ts': '6cf186c7d72a534247275de34960444b74774b7985a07c309933c153165cee29',
  'src/lib/automation/agent/operation/agentOperationPolicyStore.ts': '96387a4647d25911a1586c6a6ad15e7bf2ade7154dd077fc1506bb2ffe3ab428',
  'src/lib/automation/agent/operation/agentTasteLedger.ts': '8ce707f131de47c5b1211fdc49c2dfbf57b772c61fc8f5e8e142a967c5864761',
  'src/lib/automation/agent/operation/agentTasteLedgerStore.ts': 'c72c7857de4a33562c433d30151d103f33b8c43217c5af95c29ba77d36c42989',
  'src/lib/automation/agent/project/projectSeriesIntent.ts': '2054616b62e6a7e33c3bf2ee85f7f78a5498ca86053369383d9693d13a210549',
  'src/lib/automation/agent/project/projectSeriesRehearsalBinding.ts': 'c1cdfd16717bc3275a2cc7ab7f9370dd553b1293a5fc19d4d166f07d64e9ff6f',
  'src/lib/automation/agent/review/agentPlanPreviewDocument.ts': '830cb90c21fe554bbb049b490524ef4a045fcf3c8cc923cbb96a1dfae3fa6c85',
  'src/lib/automation/agent/review/agentPreauthorizedRepair.ts': 'a2c4d387d8ab66b4b449e1b56327da06daf0f1c90bf9e33f852928829c6b7ad7',
  'src/lib/automation/agent/review/agentRepairLedger.ts': 'e8da56d783bef9c487035bafcdc008237003b04b3042365ccbac6bc7f7e14715',
  'src/lib/automation/agent/run/agentAutopilotSettlementPublication.ts': '50be1f8b30558ac01f0ecc563694bedae0e7581d154ef755049690808e9500d9',
  'src/lib/automation/agent/run/agentRunBurndown.ts': '3205536136171015cf92d87dde8335aad22e5edee5f1997af76095caab5ab506',
  'src/lib/automation/agent/run/agentRunComparison.ts': 'd76b9508e1673ae727559365a668be17f9ef6a425f721344fa4ff6c24d1f97f4',
  'src/lib/automation/agent/run/agentRunContinuation.ts': '5de4b36179d8c9fafcb1d52312e7f61c25151717c41d6b478e8d4e03afd84786',
  'src/lib/automation/agent/run/agentRunInsights.ts': '57a34e3f6a67f2fe4b4c5647f849c195876c8e216aa28c95dd0eb1b2fe7a2c82',
  'src/lib/automation/agent/run/agentRunKeymap.ts': '574b8235956c50b50caeaacef7a69b535cdcd128e8b0f8134691ddd0e355fefa',
  'src/lib/automation/agent/run/agentRunLiveRewind.ts': '2f3e91cb49efcbb5afca2c243c5502d0e57a076d0523027c94dc3f3f9f94de24',
  'src/lib/automation/agent/run/agentRunNarration.ts': '3f12c55ba5df255db3221a9e226bad03bf5f4745b315b626bead671fa8823ead',
  'src/lib/automation/agent/run/agentRunProcedureRecorder.ts': 'e1f197137e65ac59532b875cdca839dad4f233d2ceab41207ea926312ab6fc07',
  'src/lib/automation/agent/run/agentRunRecipeMint.ts': '6a9f5cee7357258a9164fae943a154eb6e83203236d3889848f488080d0fcf1e',
  'src/lib/automation/agent/run/agentRunReplay.ts': '9f908ea55562a393f7fbde0f65321210f15900ed54c62f8ed4198abff8758b46',
  'src/lib/automation/agent/run/agentSegmentTrain.ts': '30147f46e1ffdad303e6c09c83e1db888ec605ef34eab13fec441dceec7d13ec',
  'src/lib/automation/agent/run/persistedAgentRunReceipt.ts': '90741c56282d54e67237db9208029943e39fa3892095e5c0baea642a8d2ef3b9',
  'src/lib/automation/agent/selection/agentRegionBriefBinding.ts': 'a1a5476756694aa009af29a66e8295f1eed173871672ea0ffe076b993a2c6f35',
  'src/lib/automation/agent/brief/agentBriefProjectHandoff.ts': '9e2a656fa33499b004ea5589787d8817db15274cfd554bca11133f0b89f2db2d',
  'src/lib/automation/agent/delegation/agentDelegationTrackRecord.ts': 'd09db1a1b9999024705132e1604001f50a7221ac8c5966b542033c02708d603f',
  'src/lib/automation/agent/trust/agentTrustGraduation.ts': '3e29bb9857c596902fdbb8b1926f9c28e1f3d1f746fc6c4ff0103d4d2d22f3c0',
  'src/lib/automation/agent/trust/agentTrustGraduationStore.ts': 'be7cc7080a5a4210fc65ce91bcc32ec13f1481b121aa678f7067051ac6822811',
  'src/lib/automation/agent/agentGoalPreflight.test.ts': '79f68f5554dc826f889ebd2234113b87b0826b26cde70801b335e8de5dbc6c8c',
  'src/lib/automation/agent/agentLookFinding.test.ts': 'c2b5538a16218c490e1acc2c631c80d530ecb36318ec4fa919d15e04049da657',
  'src/lib/automation/agent/brief/agentBriefCopy.test.ts': '0993fb46a37f3645b1dffc6315bb2119b618a45a2e4e3d7dbec735a26515f906',
  'src/lib/automation/agent/brief/agentBriefScopeDraft.test.ts': 'b813038e31448e1de9f773c16c75b79cdcb1026def094f06c6bb29a1b538016d',
  'src/lib/automation/agent/capability/agentCapabilityStarters.test.ts': '7a9b4c94097be3a3bc1a2d9f278787cc8e17904716099244b9a98e008a17e0bd',
  'src/lib/automation/agent/execution/agentLookExecution.test.ts': '6a11283b164663b55dbba988bd1d300a8df3b10b79c919cfe992e6ede7a85411',
  'src/lib/automation/agent/execution/placeLinkedDocument.test.ts': 'd82235329cf289a0b7d27a81f78e252b90178874ff402ba125908c69004e72a6',
  'src/lib/automation/agent/ghost/agentGhostPlan.test.ts': 'a1e1dad9a00a7d686b1d7ffd06ae89ffa1327eefda89d4a13b2d92bf43777917',
  'src/lib/automation/agent/ghost/agentGhostStage.test.ts': '60a0ea93be6e5f95555dd22c18c3a5358c934fc367db2f902a7a726c3f7035cf',
  'src/lib/automation/agent/layer/agentLayerDuplicateExecution.test.ts': '9285d4069c6d905d2b6462767f2a28de40e520123ac6d6fe14ee68700c763b79',
  'src/lib/automation/agent/local/agentCircleItNounPreflight.test.ts': '4abd091e09f593dd879cda78dce4c7707265087446c171f921cc8c53867653a1',
  'src/lib/automation/agent/local/agentFanCandidates.test.ts': 'c19921cb79da13730c7615ffd00d8772f91bf979da53dc5186d1ff2a23073cb8',
  'src/lib/automation/agent/local/agentReviewedRegionAdjustmentCapability.test.ts': '2da1405ab21156f3f74481fc30981eb5917cf0b4dfc8e85749ba5dfc41e48182',
  'src/lib/automation/agent/local/agentSelectionScopedAdjustmentExecution.test.ts': 'aecdb669a176814a46bd914e98a5f29befadc5824b4470168d3edecd893dceb6',
  'src/lib/automation/agent/operation/agentOperationPolicyStore.test.ts': '9439f14e24d20375e994acffddf1f1aa1cb7c52d04f72e776fe64bc347153e57',
  'src/lib/automation/agent/operation/agentTasteLedgerStore.test.ts': '634234611b01a804eab5fd7b31faf6ff423d099f48e2482b13d7a744cb39c880',
  'src/lib/automation/agent/operation/agentTasteLedger.test.ts': 'b6e4bd5e834a1758db1ac754e1f27276a1c0bafa710abf8fca52f8b2b0436192',
  'src/lib/automation/agent/project/projectSeriesIntent.test.ts': '72ad19fec2c37b2541528f8680c423c462bc5bb4a65f5c01a7cf6f3034799804',
  'src/lib/automation/agent/project/projectSeriesRehearsalBinding.test.ts': 'dbfcfbbb087a66451bd005ad6b22b26e925d2e72fcef7f9e9cc4c93ff482b295',
  'src/lib/automation/agent/review/agentPlanPreviewDocument.authority.test.ts': 'a372382ea82d6ff8e62060f1436b2715699b53adff58f01c29dbebc7d8e09443',
  'src/lib/automation/agent/review/agentPlanPreviewDocument.test.ts': 'b711d1b3e5b4489ed7c69c3ebc2ff077eec5bd6790f3625f1ae1ae8227dd1349',
  'src/lib/automation/agent/review/agentPreauthorizedRepair.test.ts': '7d0f5f2a652463baa6bc6949a43e3e24458bbaf81aa1f55caa270d903e16f0bb',
  'src/lib/automation/agent/review/agentRepairLedger.test.ts': '1558dee14ae4bb4d40bdcc33ebd6e041dcdc0eff8ab0d2b2f2d391af5cc684eb',
  'src/lib/automation/agent/run/agentAutopilotSettlementPublication.test.ts': 'e3e5dce7cb1e1eab84fcba7d648a49e5335f4b23593078fa1890156ebe598424',
  'src/lib/automation/agent/run/agentRunBurndown.test.ts': '4a833e8c4988200ff456f7eae3e74682b06ba938ee3f71a1cc62d673ed27d075',
  'src/lib/automation/agent/run/agentRunComparison.test.ts': '1ec2cad7890a70bc1c4bb1e79f7a75bddbdd36035ddc67b580e4640c5f452936',
  'src/lib/automation/agent/run/agentRunContinuation.test.ts': '1f365f809ec3855aa084d3303724f18ec1f4554f1f7d5e326a29d8ccbad1b9c4',
  'src/lib/automation/agent/run/agentRunInsights.test.ts': '14865563a5252ab993de6f0c109d0031329268b3ee7eb703c875d0c87441bc8a',
  'src/lib/automation/agent/run/agentRunKeymap.test.ts': '59d86d7ae050d9fba1824d92524166d7f8b9ce118e7c9f3d0c5562fa16dfcb06',
  'src/lib/automation/agent/run/agentRunLiveRewind.test.ts': '5d8f77e31e7aa49491d970341a92b49c55587425a03dd79dc18c201122a8ec22',
  'src/lib/automation/agent/run/agentRunNarration.test.ts': 'c9fa10a00b68e7a2e07eae98e50fdb0fc3f0d271369be3f3fd04337c42c6e330',
  'src/lib/automation/agent/run/agentRunProcedureRecorder.test.ts': '942987e521d8c2a58c87886139c7f5398aa84df61c9dad32e8f3e17c1938c8e9',
  'src/lib/automation/agent/run/agentRunRecipeMint.test.ts': 'c5d53992268f8781f44dec0f190c77c2cd6b6fc8c531171e36ba4e5a554475ed',
  'src/lib/automation/agent/run/agentRunReplay.test.ts': '7aaca9311ba65d738dc46756a98847ad00595138a344ef39a5d49e17cb6c2316',
  'src/lib/automation/agent/run/agentSegmentTrain.test.ts': '450ea49680ec685bc37dd9508fae00f494ba2bb06400e890fa5b67a0545a78e7',
  'src/lib/automation/agent/run/persistedAgentRunReceipt.test.ts': '3e8ca132fe167447a500edf723206f162edef13102f3584071c61d47a3dcbc24',
  'src/lib/automation/agent/selection/agentRegionBriefBinding.test.ts': '04862e69ca2fe99fda44f5002b05ff5326839222d076b6fc8004634a44a23e5c',
  'src/lib/automation/agent/brief/agentBriefProjectHandoff.test.ts': 'dc29dc53f32f2bf40d77c757ac6b401fefac96f7e8b5d827e40040034cf2a5c6',
  'src/lib/automation/agent/delegation/agentDelegationTrackRecord.test.ts': '31052c2d48fa7f12bb80c8115e8354afefaf24c213f2b6ea59ee7ab7a1745d91',
  'src/lib/automation/agent/trust/agentTrustGraduation.test.ts': '800b865345952e522754ed322e7b907443c733b56c2bb2a8a1852707fc363ef2',
  'src/lib/automation/agent/trust/agentTrustGraduationStore.test.ts': '07cf37c065cd491029f574fd7084776e60610701e044fe173a0d49897fefcf0b'
,
  'src/ui/automation/agentRun/workspace/copy.byoKey.policy.test.ts': '430e442bafe424632d25f3a156faedf562d3e6eaeffa559d3c90d0b6739cf064',
  'src/ui/automation/agentRun/workspace/copy.checkpoint.policy.test.ts': 'b04939ff13dbecdbedab06dada06b7cc5b0a65f944560421b9e097486dbe16d6',
  'src/ui/automation/agentRun/workspace/copy.policy.test.ts': 'a91828276969ef225980c5cec49c7afab9ffc58cb25c2686e4384aff73392121',
  'src/ui/automation/agentRun/workspace/copy.repair.policy.test.ts': '305c33bb232c50fc8e1bb7104905a7451047eb40d5c9cf82291394b0101277f7',
  'src/ui/automation/agentRun/workspace/existingTextUpdateOutcome.test.ts': '1de845128e327ad497685693cd113174e66d9d3fcd29fdf86c4e4d84110b9892',
  'src/ui/automation/agentRun/workspace/existingTextUpdateOutcome.ts': 'dd8d2f1a36056467a3e9d79d01ca68c135efe182d96ddec6d7dfeb2ad169607f'

};

export function retiredSourceExists(path: string, repositoryRoot: string): boolean {
  const digest = RETIRED_SOURCE_SHA256[path];
  if (!digest) return false;
  try {
    const source = execFileSync('git', ['cat-file', 'blob', `${RETIRED_SOURCE_REVISION}:${path}`],
      { cwd: repositoryRoot, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 10 * 1024 * 1024 });
    return createHash('sha256').update(source).digest('hex') === digest;
  } catch {
    return false;
  }
}

export function retiredHistoricalSourcePinExists(entry: SourcePinEntry, repositoryRoot: string): boolean {
  return entry.dependents.length === 1 && entry.dependents[0] === 'sha-pin:historical'
    && retiredSourceExists(entry.path, repositoryRoot);
}

export async function danglingSourcePinEntries(
  inventory: SourcePinInventory,
  repositoryRoot = DEFAULT_REPOSITORY_ROOT,
): Promise<SourcePinEntry[]> {
  const chunkPaths = inventory.entries.filter((entry) =>
    entry.dependents.includes('chunk-pin'));
  const sourceFiles = chunkPaths.length > 0
    ? await productionSourceFiles(repositoryRoot)
    : new Set<string>();
  const dangling: SourcePinEntry[] = [];

  for (const entry of inventory.entries) {
    const chunkPinExists = !entry.dependents.includes('chunk-pin')
      || entry.matches.every((match) =>
        match === 'exact'
          ? sourceFiles.has(entry.path)
          : [...sourceFiles].some((path) => path.startsWith(entry.path)));
    const exactPinExists = !entry.matches.includes('exact')
      || await exactEntryExists(repositoryRoot, entry.path)
      || retiredHistoricalSourcePinExists(entry, repositoryRoot);
    if (!chunkPinExists || !exactPinExists) dangling.push(entry);
  }
  return dangling;
}

export async function assertSourcePinTargetsExist(
  repositoryRoot = DEFAULT_REPOSITORY_ROOT,
): Promise<void> {
  const inventory = await buildSourcePinInventory(repositoryRoot);
  const dangling = await danglingSourcePinEntries(inventory, repositoryRoot);
  if (dangling.length === 0) return;
  throw new Error([
    'Source-pin inventory contains paths that do not exist:',
    ...dangling.map((entry) =>
      `  - ${entry.path} -> [${entry.dependents.join(', ')}]`),
  ].join('\n'));
}

export function filterSourcePinInventory(
  inventory: SourcePinInventory,
  pathFilter: string | undefined,
): SourcePinInventory {
  if (!pathFilter) return inventory;
  const filter = pathFilter.replace(/^\.\//u, '').replace(/\\/gu, '/');
  return {
    entries: inventory.entries.filter((entry) =>
      entry.path === filter
      || entry.path.startsWith(filter)
      || (entry.matches.includes('prefix') && filter.startsWith(entry.path))),
    // A computed reader can hide a dependency on any filtered path. Retaining
    // this bucket is the honest behavior; filtering it would imply certainty.
    unresolved: inventory.unresolved,
  };
}

export function formatSourcePinInventory(inventory: SourcePinInventory): string {
  const rows = inventory.entries.map((entry) => [
    entry.path,
    entry.matches.join(','),
    entry.dependents.join(', '),
  ] as const);
  const widths = [
    Math.max('PATH'.length, ...rows.map((row) => row[0].length)),
    Math.max('MATCH'.length, ...rows.map((row) => row[1].length)),
  ];
  const lines = [
    `${'PATH'.padEnd(widths[0]!)}  ${'MATCH'.padEnd(widths[1]!)}  DEPENDENTS`,
    ...rows.map((row) =>
      `${row[0].padEnd(widths[0]!)}  ${row[1].padEnd(widths[1]!)}  ${row[2]}`),
  ];
  if (rows.length === 0) lines.push('(no matching paths)');
  lines.push('', `UNRESOLVED SOURCE READERS (${inventory.unresolved.length.toString()})`);
  if (inventory.unresolved.length === 0) {
    lines.push('(none)');
  } else {
    lines.push(...inventory.unresolved.map((reader) =>
      `${reader.test}:${reader.line.toString()}  ${reader.expression}  [${reader.reason}]`));
  }
  return lines.join('\n');
}

interface CliArguments {
  readonly json: boolean;
  readonly pathFilter: string | undefined;
}

export function parseSourcePinCliArguments(args: readonly string[]): CliArguments {
  let json = false;
  let pathFilter: string | undefined;
  for (const argument of args) {
    if (argument === '--json') {
      json = true;
    } else if (argument.startsWith('--')) {
      throw new Error(`Unknown source-pin option: ${argument}`);
    } else if (pathFilter === undefined) {
      pathFilter = argument;
    } else {
      throw new Error('Source-pin inventory accepts at most one path filter.');
    }
  }
  return { json, pathFilter };
}

export async function runSourcePinCli(
  args = process.argv.slice(2),
  write: (output: string) => void = (output) => process.stdout.write(`${output}\n`),
): Promise<number> {
  const parsedArguments = parseSourcePinCliArguments(args);
  const inventory = filterSourcePinInventory(
    await buildSourcePinInventory(),
    parsedArguments.pathFilter,
  );
  write(parsedArguments.json
    ? JSON.stringify(inventory, null, 2)
    : formatSourcePinInventory(inventory));
  return 0;
}

export function isDirectSourcePinEntry(
  lifecycleEvent = process.env.npm_lifecycle_event,
  entryPath = process.argv[1],
  moduleUrl = import.meta.url,
): boolean {
  // `vite-node --script` exposes the module as argv[1]. Do not accept the
  // generic vite-node launcher: check-docs imports this module through it.
  return lifecycleEvent === 'docs:source-pins'
    || Boolean(entryPath && resolveFileSystemPath(entryPath) === fileURLToPath(moduleUrl));
}

if (isDirectSourcePinEntry()) {
  void runSourcePinCli().then((code) => {
    process.exitCode = code;
  }).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : 'Source-pin inventory failed.');
    process.exitCode = 1;
  });
}
