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
  'tests/e2e/agent-run.live-gemini.spec.ts': 'd696a9162afebbe41607742a9af0302dad97565b54dd98e84de5970c4c8f3569'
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
