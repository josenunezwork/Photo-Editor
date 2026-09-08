import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { posix, resolve as resolveFileSystemPath } from 'node:path';

import ts from 'typescript';

import { MANUAL_CHUNK_SOURCE_PINS } from '../vite.config';

export type SourcePinMatch = 'exact' | 'prefix';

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

type StaticValue = StaticRepositoryPath | StaticString;
type StaticSubstitutions = ReadonlyMap<ts.ParameterDeclaration, StaticValue>;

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
    const substituted = visibleBinding && ts.isParameter(visibleBinding.declaration)
      ? substitutions.get(visibleBinding.declaration)
      : undefined;
    if (substituted) return substituted;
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

  if (ts.isBinaryExpression(node)) {
    if (node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) {
      const left = evaluateStaticValue(node.left, context, seenBindings, substitutions);
      const right = evaluateStaticValue(node.right, context, seenBindings, substitutions);
      if (!left || !right) return null;
      if (
        left.kind === right.kind
        && (left.kind === 'string'
          ? left.value === (right as StaticString).value
          : left.absolute === (right as StaticRepositoryPath).absolute)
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
  const absolute = value.kind === 'string'
    ? posix.resolve(REPOSITORY_SENTINEL, value.value)
    : value.absolute;
  const relative = posix.relative(REPOSITORY_SENTINEL, absolute);
  if (!relative || relative === '..' || relative.startsWith('../')) return null;
  return relative;
}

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

function readerCallName(expression: ts.LeftHandSideExpression): string | null {
  const name = calledName(expression);
  return name === 'readFile' || name === 'readFileSync' ? name : null;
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

export function parseSourceReaderTest(
  testPath: string,
  source: string,
): ParsedSourceReaders {
  const context = parseContext(source, testPath);
  const paths = new Set<string>();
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
  ): boolean => {
    const usages = localHelperUsages(helper, context);
    if (usages.calls.length === 0) return false;

    for (const call of usages.calls) {
      const substitutions = new Map<ts.ParameterDeclaration, StaticValue>();
      for (const [index, parameter] of helper.parameters.entries()) {
        if (!ts.isIdentifier(parameter.name)) continue;
        const argument = call.arguments[index] ?? parameter.initializer;
        if (!argument) continue;
        const value = evaluateStaticValue(argument, context);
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
        paths.add(path);
      } else {
        addUnresolved(call, value);
      }
    }
    if (usages.hasUnsupportedReference) addUnresolved(readerArgument, null);
    return true;
  };

  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && readerCallName(node.expression)) {
      const argument = node.arguments[0];
      if (argument) {
        const value = evaluateStaticValue(argument, context);
        const path = value ? repositoryRelativePath(value) : null;
        if (path) {
          paths.add(path);
        } else {
          const helper = value ? null : localReaderHelper(node);
          if (!helper || !resolveLocalHelperCalls(argument, helper)) {
            addUnresolved(argument, value);
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(context.sourceFile);

  return {
    paths: [...paths].sort(compareText),
    unresolved: [...unresolved.values()].sort((left, right) =>
      left.line - right.line || compareText(left.expression, right.expression)),
  };
}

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
    if (source.includes('readFile(') || source.includes('readFileSync(')) {
      helperSources.set(helperPath, source);
    }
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
    for (const path of parsed.paths) {
      for (const consumer of helperConsumers.get(helperPath) ?? []) {
        addPin(entries, { dependent: `source-reader:${consumer}`, match: 'exact', path });
      }
    }
    unresolved.push(...parsed.unresolved);
  }

  for (const testPath of testFiles) {
    const source = await readFile(resolveFileSystemPath(repositoryRoot, testPath), 'utf8');
    if (!source.includes('readFile(') && !source.includes('readFileSync(')) continue;
    const parsed = parseSourceReaderTest(testPath, source);
    for (const path of parsed.paths) {
      addPin(entries, {
        dependent: `source-reader:${testPath}`,
        match: 'exact',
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
      || await exactEntryExists(repositoryRoot, entry.path);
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
