import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { Browser, BrowserContext, CDPSession, Page } from '@playwright/test';
import { dirname, relative, resolve, sep } from 'node:path';
import type { Manifest } from 'vite';
import { workerPageLoadErrors } from './worker-closure-guard';

export interface ChunkEvaluationOrder {
  readonly label: string;
  readonly files: readonly string[];
  readonly worker?: boolean;
}

export function editorCoreImportCycle(manifest: Manifest): string[] | undefined {
  const core = Object.keys(manifest).find(key => /^assets\/editor-core-[^/]+\.js$/u.test(manifest[key].file));
  if (core === undefined) throw new Error('Expected an editor-core chunk in the production manifest.');
  const visited = new Set<string>();

  function pathToCore(key: string): string[] | undefined {
    const chunk = manifest[key];
    if (key === core) return [chunk.file];
    if (visited.has(key)) return undefined;
    visited.add(key);
    for (const dependency of chunk.imports ?? []) {
      const path = pathToCore(dependency);
      if (path) return [chunk.file, ...path];
    }
    return undefined;
  }

  for (const dependency of manifest[core].imports ?? []) {
    const path = pathToCore(dependency);
    if (path) return [manifest[core].file, ...path];
  }
  return undefined;
}

export function wholeManifestImportCycles(manifest: Manifest): string[][] {
  return wholeManifestImportCyclesWithComponents(manifest).map(entry => entry.cycle);
}

export function wholeManifestImportCyclesWithComponents(manifest: Manifest): { cycle: string[]; component: string[] }[] {
  const keys = Object.keys(manifest);
  const edges = (key: string): string[] => (manifest[key]!.imports ?? []).filter(dependency => dependency in manifest);
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const components: string[][] = [];
  let counter = 0;
  for (const root of keys) {
    if (index.has(root)) continue;
    const frames: { key: string; next: number }[] = [{ key: root, next: 0 }];
    index.set(root, counter); low.set(root, counter); counter++; stack.push(root); onStack.add(root);
    while (frames.length > 0) {
      const frame = frames[frames.length - 1]!;
      const out = edges(frame.key);
      if (frame.next < out.length) {
        const dependency = out[frame.next++]!;
        if (!index.has(dependency)) {
          index.set(dependency, counter); low.set(dependency, counter); counter++; stack.push(dependency); onStack.add(dependency);
          frames.push({ key: dependency, next: 0 });
        } else if (onStack.has(dependency)) low.set(frame.key, Math.min(low.get(frame.key)!, index.get(dependency)!));
        continue;
      }
      frames.pop();
      const parent = frames[frames.length - 1];
      if (parent) low.set(parent.key, Math.min(low.get(parent.key)!, low.get(frame.key)!));
      if (low.get(frame.key) !== index.get(frame.key)) continue;
      const component: string[] = [];
      let member: string;
      do { member = stack.pop()!; onStack.delete(member); component.push(member); } while (member !== frame.key);
      if (component.length > 1) components.push(component);
    }
  }
  const cycles = components.map((component) => {
    const members = new Set(component);
    const start = [...component].sort((a, b) => manifest[a]!.file.localeCompare(manifest[b]!.file))[0]!;
    const previous = new Map<string, string>();
    const queue = [start];
    let closing = null as string | null;
    while (queue.length > 0 && closing === null) {
      const key = queue.shift()!;
      for (const dependency of edges(key)) {
        if (!members.has(dependency)) continue;
        if (dependency === start) { closing = key; break; }
        if (previous.has(dependency)) continue;
        previous.set(dependency, key);
        queue.push(dependency);
      }
    }
    const path = [start];
    for (let key = closing!; key !== start; key = previous.get(key)!) path.splice(1, 0, key);
    return { cycle: [...path, start].map(key => manifest[key]!.file), component: component.map(key => manifest[key]!.file) };
  });
  return cycles.sort((a, b) => a.cycle[0]!.localeCompare(b.cycle[0]!));
}

export interface LoadTimeReferenceAllowance {
  readonly file: string;
  readonly name: string;
  readonly container: string;
  readonly property: string;
  readonly reason: string;
}

/** Local functions (and IIFEs) the load-time proof followed into because a module-level call runs them. */
export const localCallProofCounters = { followed: 0 };

export const indirectCallProofCounters = { followed: 0 };

export const memberProofCounters = { nested: 0, added: 0, classes: 0 };

export const classMemberProofCounters = { accessors: 0, prototype: 0, super: 0, scoped: 0 };

export const LOAD_TIME_REFERENCE_ALLOWANCES: readonly LoadTimeReferenceAllowance[] = [
  {
    file: 'src/ui/automation/agentRun/project/creativeSeriesRenderHost.ts',
    name: 'buildCreativeSeriesDocumentV1',
    container: 'defaults',
    property: 'build',
    reason: 'stored function declaration; defaults is spread only inside createCreativeSeriesRenderHostV1',
  },
];

export function chunkName(file: string): string {
  const base = file.slice(file.lastIndexOf('/') + 1);
  return /^(.+)-[\w-]{8}\.js$/u.exec(base)?.[1] ?? base.replace(/\.js$/u, '');
}

/**
 * Static cycles on main that the full mode evaluates cold, and after the entry, without a ReferenceError
 * (2026-12-11, `npm run build` of e2c556629a: 573 orders green). Each entry is the exact set of chunk names
 * in one component, so a cycle that gains or loses a chunk fails again. Add one only with that evidence.
 */
export const EVALUATION_SAFE_IMPORT_CYCLES: readonly (readonly string[])[] = [
  ['agent-image-task', 'project-method-engine'],
  ['decodeWorkerClient', 'image-open'],
  ['selectionMask8', 'worker-codec-core'],
];

/** True when the cycle's chunks are exactly one allow-listed set. Two chunks of one name count twice, so they never pass as one. */
export function isEvaluationSafeCycle(cycle: readonly string[], allowList: readonly (readonly string[])[] = EVALUATION_SAFE_IMPORT_CYCLES): boolean {
  const names = [...new Set(cycle)].map(chunkName).sort();
  return allowList.some(entry => entry.length === names.length && [...entry].sort().every((name, index) => name === names[index]));
}

export const loadTimeProofCounters = { cycles: 0, crossImports: 0 };

export const barrelProofCounters = { followed: 0 };

export const namespaceProofCounters = { followed: 0 };

export const namespaceFormCounters = { assignment: 0, unwrapped: 0 };

export const OBJECT_SEAL_BUILTINS: readonly string[] = ['freeze', 'seal', 'preventExtensions'];

export const objectSealProofCounters = { skipped: 0, seen: 0 };

export const BARREL_FOLLOW_DEPTH = 16;

export interface LoadTimeProof {
  readonly cycle: readonly string[];
  readonly crossImports: number;
  readonly barrelImports?: number;
  readonly failures: readonly string[];
}

/**
 * Proves an allow-listed cycle evaluation-safe from the build output: each chunk's modules come from its hidden
 * sourcemap (`<file>.map` `sources`; the manifest does not list modules), each module is parsed with the TypeScript
 * AST, and any read, outside a function body, of a binding imported from a module of the other chunk fails. That
 * read is the TDZ shape of w-fixchunkeval (`new Set(CREATIVE_ASSIGNMENT_REFUSALS_V1)` at providerStageComposition.ts
 * top level); type-only imports, re-export names and reads inside functions are fine. Same rule as `loadTimeReadsOf`
 * in scripts/vite.config.chunk-policy.test.ts. An import from a module of the reader's own chunk, or from a module no
 * cycle chunk maps (Rollup drops a pure re-export barrel from `sources`), is followed through `export { X } from`,
 * `export * from`, `export * as X from` and import-then-`export { X }` to the module that defines X, at most
 * BARREL_FOLLOW_DEPTH hops; a re-export loop ends the walk unresolved and type-only re-exports are never followed.
 * A namespace import of such a barrel (`import * as ns`) is followed per member read (`ns.X`, `ns['X']`, `const { X } = ns`,
 * `({ X } = ns)`, also through `as` / `satisfies` / `!` / parentheses); a namespace that escapes (passed whole, spread,
 * computed member, destructuring rest) reads every export of the barrel. Module-level calls are followed into local
 * functions, also through object members (nested `o.a.g()` and members assigned later, `api.run = f`), class statics
 * (`K.m()`, `this.m()` in a static block) and `new K()` (constructor, instance fields, a local base, methods on the instance),
 * `K.prototype`, `super`, objects and instances held in a function's `let` / `const`, and getters / setters a member read or
 * write runs at load.
 */
export async function proveCycleLoadTimeSafe(dist: string, manifest: Manifest, cycle: readonly string[], root: string = process.cwd()): Promise<LoadTimeProof> {
  const ts = (await import('typescript')).default;
  const files = [...new Set(cycle)];
  const failures: string[] = [];
  const chunkOf = new Map<string, string>();
  for (const file of files) {
    const map = resolve(dist, `${file}.map`);
    let sources: string[];
    try { sources = (JSON.parse(readFileSync(map, 'utf8')) as { sources?: string[] }).sources ?? []; } catch {
      failures.push(`no sourcemap to prove from: ${relative(root, map)}`);
      continue;
    }
    for (const source of sources) {
      const module = resolve(dirname(map), source);
      if (/\.tsx?$/u.test(module) && !module.includes(`${sep}node_modules${sep}`)) chunkOf.set(module, file);
    }
  }
  if (failures.length > 0) return { cycle, crossImports: 0, barrelImports: 0, failures };
  const resolveSpecifier = (from: string, specifier: string): string | undefined => {
    const base = specifier.startsWith('@/') ? resolve(root, 'src', specifier.slice(2))
      : specifier.startsWith('.') ? resolve(dirname(from), specifier) : undefined;
    if (base === undefined) return undefined;
    const stem = base.replace(/\.js$/u, '');
    return [base, `${stem}.ts`, `${stem}.tsx`, `${base}/index.ts`, `${base}/index.tsx`].find(candidate => chunkOf.has(candidate) || (/\.tsx?$/u.test(candidate) && existsSync(candidate)));
  };
  const parsed = new Map<string, import('typescript').SourceFile | null>();
  const parse = (module: string): import('typescript').SourceFile | null => {
    let source = parsed.get(module);
    if (source !== undefined) return source;
    try {
      source = ts.createSourceFile(module, readFileSync(module, 'utf8'), ts.ScriptTarget.Latest, true, module.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    } catch { source = null; }
    parsed.set(module, source);
    return source;
  };
  const exported = (node: import('typescript').Node): boolean => ts.canHaveModifiers(node) && (ts.getModifiers(node)?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword) ?? false);
  const isDefault = (node: import('typescript').Node): boolean => ts.canHaveModifiers(node) && (ts.getModifiers(node)?.some(modifier => modifier.kind === ts.SyntaxKind.DefaultKeyword) ?? false);
  const bindingNames = (name: import('typescript').BindingName, out: string[]): void => {
    if (ts.isIdentifier(name)) out.push(name.text);
    else for (const element of name.elements) if (!ts.isOmittedExpression(element)) bindingNames(element.name, out);
  };
  const definingModule = (module: string, name: string, depth: number, seen: Set<string>): { module: string; via: string[] } | undefined => {
    const key = `${module}#${name}`;
    if (depth > BARREL_FOLLOW_DEPTH || seen.has(key)) return undefined;
    seen.add(key);
    const source = parse(module);
    if (source === null) return undefined;
    const follow = (specifier: import('typescript').Expression, target: string): { module: string; via: string[] } | undefined => {
      const next = resolveSpecifier(module, (specifier as import('typescript').StringLiteral).text);
      if (next === undefined) return undefined;
      const hit = definingModule(next, target, depth + 1, seen);
      return hit === undefined ? undefined : { module: hit.module, via: hit.module === next ? [] : [next, ...hit.via] };
    };
    const stars: import('typescript').Expression[] = [];
    for (const statement of source.statements) {
      if (ts.isExportDeclaration(statement)) {
        if (statement.isTypeOnly) continue;
        const clause = statement.exportClause;
        if (statement.moduleSpecifier === undefined) {
          if (!clause || !ts.isNamedExports(clause)) continue;
          for (const element of clause.elements) {
            if (element.isTypeOnly || element.name.text !== name) continue;
            const local = (element.propertyName ?? element.name).text;
            for (const other of source.statements) {
              if (!ts.isImportDeclaration(other) || other.importClause?.isTypeOnly) continue;
              const importClause = other.importClause;
              if (importClause?.name?.text === local) return follow(other.moduleSpecifier, 'default');
              const bindings = importClause?.namedBindings;
              if (bindings && ts.isNamespaceImport(bindings) && bindings.name.text === local) {
                const next = resolveSpecifier(module, (other.moduleSpecifier as import('typescript').StringLiteral).text);
                return next === undefined ? undefined : { module: next, via: [] };
              }
              if (bindings && ts.isNamedImports(bindings)) {
                const match = bindings.elements.find(specifier => !specifier.isTypeOnly && specifier.name.text === local);
                if (match) return follow(other.moduleSpecifier, (match.propertyName ?? match.name).text);
              }
            }
            return { module, via: [] };
          }
          continue;
        }
        if (!clause) { stars.push(statement.moduleSpecifier); continue; }
        if (ts.isNamespaceExport(clause)) {
          if (clause.name.text !== name) continue;
          const next = resolveSpecifier(module, (statement.moduleSpecifier as import('typescript').StringLiteral).text);
          return next === undefined ? undefined : { module: next, via: [] };
        }
        const element = clause.elements.find(specifier => !specifier.isTypeOnly && specifier.name.text === name);
        if (element) return follow(statement.moduleSpecifier, (element.propertyName ?? element.name).text);
        continue;
      }
      if (ts.isExportAssignment(statement) && !statement.isExportEquals && name === 'default') return { module, via: [] };
      if (!exported(statement)) continue;
      if (isDefault(statement)) { if (name === 'default') return { module, via: [] }; continue; }
      const names: string[] = [];
      if (ts.isVariableStatement(statement)) for (const declaration of statement.declarationList.declarations) bindingNames(declaration.name, names);
      else if ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement) || ts.isEnumDeclaration(statement)) && statement.name) names.push(statement.name.text);
      if (names.includes(name)) return { module, via: [] };
    }
    if (name === 'default') return undefined;
    for (const specifier of stars) {
      const hit = follow(specifier, name);
      if (hit !== undefined) return hit;
    }
    return undefined;
  };
  const exportNames = (module: string, depth: number, seen: Set<string>, out: Set<string>): Set<string> => {
    if (depth > BARREL_FOLLOW_DEPTH || seen.has(module)) return out;
    seen.add(module);
    const source = parse(module);
    if (source === null) return out;
    for (const statement of source.statements) {
      if (ts.isExportDeclaration(statement)) {
        if (statement.isTypeOnly) continue;
        const clause = statement.exportClause;
        if (!clause) {
          const next = statement.moduleSpecifier && resolveSpecifier(module, (statement.moduleSpecifier as import('typescript').StringLiteral).text);
          if (next) for (const name of exportNames(next, depth + 1, seen, new Set())) if (name !== 'default') out.add(name);
          continue;
        }
        if (ts.isNamespaceExport(clause)) { out.add(clause.name.text); continue; }
        for (const element of clause.elements) if (!element.isTypeOnly) out.add(element.name.text);
        continue;
      }
      if (ts.isExportAssignment(statement) && !statement.isExportEquals) { out.add('default'); continue; }
      if (!exported(statement)) continue;
      if (isDefault(statement)) { out.add('default'); continue; }
      const names: string[] = [];
      if (ts.isVariableStatement(statement)) for (const declaration of statement.declarationList.declarations) bindingNames(declaration.name, names);
      else if ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement) || ts.isEnumDeclaration(statement)) && statement.name) names.push(statement.name.text);
      for (const name of names) out.add(name);
    }
    return out;
  };
  const namespaceReads = (node: import('typescript').Identifier): string[] | undefined => {
    let use: import('typescript').Expression = node;
    while ((ts.isParenthesizedExpression(use.parent) || ts.isAsExpression(use.parent) || ts.isSatisfiesExpression(use.parent)
      || ts.isTypeAssertionExpression(use.parent) || ts.isNonNullExpression(use.parent)) && use.parent.expression === use) use = use.parent;
    if (use !== node) namespaceFormCounters.unwrapped++;
    const parent = use.parent;
    if (ts.isPropertyAccessExpression(parent) && parent.expression === use) return [parent.name.text];
    if (ts.isElementAccessExpression(parent) && parent.expression === use && ts.isStringLiteralLike(parent.argumentExpression)) return [parent.argumentExpression.text];
    const keyText = (key: import('typescript').PropertyName): string | undefined =>
      ts.isIdentifier(key) || ts.isStringLiteralLike(key) || ts.isNumericLiteral(key) ? key.text : undefined;
    if (ts.isVariableDeclaration(parent) && parent.initializer === use && ts.isObjectBindingPattern(parent.name)) {
      const members: string[] = [];
      for (const element of parent.name.elements) {
        if (element.dotDotDotToken) return undefined;
        const key = keyText(element.propertyName ?? (element.name as import('typescript').Identifier));
        if (key === undefined) return undefined;
        members.push(key);
      }
      return members;
    }
    if (ts.isBinaryExpression(parent) && parent.right === use && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      let target: import('typescript').Expression = parent.left;
      while (ts.isParenthesizedExpression(target)) target = target.expression;
      if (!ts.isObjectLiteralExpression(target)) return undefined;
      namespaceFormCounters.assignment++;
      const members: string[] = [];
      for (const property of target.properties) {
        const key = ts.isShorthandPropertyAssignment(property) || ts.isPropertyAssignment(property) ? keyText(property.name) : undefined;
        if (key === undefined) return undefined;
        members.push(key);
      }
      return members;
    }
    return undefined;
  };
  let loadReached = new Set<import('typescript').Node>();
  let crossImports = 0;
  const allowanceFor = (module: string, node: import('typescript').Identifier): LoadTimeReferenceAllowance | undefined => {
    const property = node.parent;
    if (!ts.isPropertyAssignment(property) || property.initializer !== node || !ts.isIdentifier(property.name)) return undefined;
    const literal = property.parent;
    const declaration = literal.parent;
    if (!ts.isObjectLiteralExpression(literal) || !ts.isVariableDeclaration(declaration) || declaration.initializer !== literal || !ts.isIdentifier(declaration.name)) return undefined;
    const list = declaration.parent;
    if (!ts.isVariableDeclarationList(list) || (list.flags & ts.NodeFlags.BlockScoped) !== ts.NodeFlags.Const
      || !ts.isVariableStatement(list.parent) || !ts.isSourceFile(list.parent.parent) || exported(list.parent)) return undefined;
    const file = relative(root, module);
    const slot = property.name.text;
    const entry = LOAD_TIME_REFERENCE_ALLOWANCES.find(candidate => candidate.file === file && candidate.name === node.text
      && candidate.container === declaration.name.getText() && candidate.property === slot);
    if (entry === undefined) return undefined;
    const containerName = declaration.name;
    const insideFunctionDeclaration = (use: import('typescript').Node): boolean => {
      for (let at = use.parent; !ts.isSourceFile(at); at = at.parent) if (ts.isFunctionDeclaration(at) && at.body !== undefined && !loadReached.has(at) && use.pos >= at.body.pos && use.end <= at.body.end) return true;
      return false;
    };
    let confined = true;
    const check = (child: import('typescript').Node): void => {
      if (!confined) return;
      if (ts.isIdentifier(child) && child !== containerName && child.text === containerName.text && !insideFunctionDeclaration(child)) { confined = false; return; }
      ts.forEachChild(child, check);
    };
    check(declaration.getSourceFile());
    return confined ? entry : undefined;
  };
  let barrelImports = 0;
  let namespaceMembers = 0;
  for (const [module, file] of [...chunkOf].sort(([a], [b]) => a.localeCompare(b))) {
    const source = parse(module);
    if (source === null) { failures.push(`cannot read ${relative(root, module)}`); continue; }
    const imported = new Map<string, string>();
    const namespaces = new Map<string, { barrel: string; cross: Map<string, string>; all?: string[] }>();
    for (const statement of source.statements) {
      if (!ts.isImportDeclaration(statement) || statement.importClause?.isTypeOnly) continue;
      const dependency = resolveSpecifier(module, (statement.moduleSpecifier as import('typescript').StringLiteral).text);
      if (dependency === undefined) continue;
      const other = chunkOf.get(dependency);
      const clause = statement.importClause;
      const bindings = clause?.namedBindings;
      if (other === undefined || other === file) {
        const named: [local: string, exportName: string][] = [];
        if (clause?.name) named.push([clause.name.text, 'default']);
        if (bindings && ts.isNamedImports(bindings)) for (const element of bindings.elements) if (!element.isTypeOnly) named.push([element.name.text, (element.propertyName ?? element.name).text]);
        for (const [local, exportName] of named) {
          const hit = definingModule(dependency, exportName, 0, new Set());
          if (hit === undefined || hit.module === dependency) continue;
          const defining = chunkOf.get(hit.module);
          if (defining === undefined || defining === file) continue;
          crossImports++;
          barrelImports++;
          imported.set(local, `${relative(root, hit.module)} (chunk ${chunkName(defining)}) through barrel ${[dependency, ...hit.via].map(barrel => relative(root, barrel)).join(' → ')}`);
        }
        if (bindings && ts.isNamespaceImport(bindings)) namespaces.set(bindings.name.text, { barrel: dependency, cross: new Map() });
        continue;
      }
      const names: string[] = [];
      if (clause?.name) names.push(clause.name.text);
      if (bindings && ts.isNamespaceImport(bindings)) names.push(bindings.name.text);
      if (bindings && ts.isNamedImports(bindings)) for (const element of bindings.elements) if (!element.isTypeOnly) names.push(element.name.text);
      crossImports += names.length;
      for (const name of names) imported.set(name, `${relative(root, dependency)} (chunk ${chunkName(other)})`);
    }
    const isName = (node: import('typescript').Identifier): boolean => {
      const parent = node.parent;
      return (ts.isPropertyAccessExpression(parent) && parent.name === node) || (ts.isPropertyAssignment(parent) && parent.name === node)
        || ts.isExportSpecifier(parent) || ts.isImportSpecifier(parent);
    };
    const membersOf = (local: string, node: import('typescript').Identifier): string[] => {
      const members = namespaceReads(node);
      if (members !== undefined) return members;
      const namespace = namespaces.get(local)!;
      namespace.all ??= [...exportNames(namespace.barrel, 0, new Set(), new Set())].sort();
      return namespace.all;
    };
    const crossMember = (local: string, member: string): string | undefined => {
      const namespace = namespaces.get(local)!;
      if (namespace.cross.has(member)) return namespace.cross.get(member) || undefined;
      const hit = definingModule(namespace.barrel, member, 0, new Set());
      const defining = hit === undefined || hit.module === namespace.barrel ? undefined : chunkOf.get(hit.module);
      const description = hit === undefined || defining === undefined || defining === file ? ''
        : `${relative(root, hit.module)} (chunk ${chunkName(defining)}) through barrel ${[namespace.barrel, ...hit.via].map(barrel => relative(root, barrel)).join(' → ')}`;
      namespace.cross.set(member, description);
      if (description !== '') { crossImports++; barrelImports++; namespaceMembers++; }
      return description || undefined;
    };
    if (namespaces.size > 0) {
      const count = (node: import('typescript').Node): void => {
        if (ts.isTypeNode(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isImportDeclaration(node)) return;
        if (ts.isIdentifier(node) && namespaces.has(node.text) && !isName(node)) for (const member of membersOf(node.text, node)) crossMember(node.text, member);
        ts.forEachChild(node, count);
      };
      count(source);
    }
    if (imported.size === 0 && namespaces.size === 0) continue;
    const skipped = (node: import('typescript').Node): boolean => (ts.isFunctionLike(node) && !ts.isClassStaticBlockDeclaration(node))
      || ts.isTypeNode(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isImportDeclaration(node)
      || (ts.isPropertyDeclaration(node) && !node.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.StaticKeyword));
    const unwrap = (expression: import('typescript').Expression): import('typescript').Expression => {
      let at = expression;
      while (ts.isParenthesizedExpression(at) || ts.isAsExpression(at) || ts.isSatisfiesExpression(at) || ts.isNonNullExpression(at) || ts.isTypeAssertionExpression(at)) at = at.expression;
      return at;
    };
    const localFunctions = new Map<string, import('typescript').SignatureDeclaration>();
    let objectShadowed = false;
    const findObjectBinding = (node: import('typescript').Node): void => {
      if (objectShadowed) return;
      if (ts.isIdentifier(node) && node.text === 'Object') {
        const parent = node.parent;
        if ((ts.isVariableDeclaration(parent) || ts.isParameter(parent) || ts.isFunctionDeclaration(parent) || ts.isClassDeclaration(parent)
          || ts.isBindingElement(parent) || ts.isImportClause(parent) || ts.isNamespaceImport(parent) || ts.isEnumDeclaration(parent)
          || ts.isModuleDeclaration(parent)) && parent.name === node) objectShadowed = true;
        if (ts.isImportSpecifier(parent) && parent.name === node) objectShadowed = true;
      }
      ts.forEachChild(node, findObjectBinding);
    };
    findObjectBinding(source);
    const isPlainObjectSeal = (node: import('typescript').Node): node is import('typescript').CallExpression => {
      if (objectShadowed || !ts.isCallExpression(node) || node.arguments.length !== 1) return false;
      const callee = unwrap(node.expression);
      return ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && callee.expression.text === 'Object'
        && OBJECT_SEAL_BUILTINS.includes(callee.name.text);
    };
    const objects = new Map<string, import('typescript').ObjectLiteralExpression>();
    const classes = new Map<string, import('typescript').ClassLikeDeclaration>();
    type Container = import('typescript').ObjectLiteralExpression | { readonly cls: import('typescript').ClassLikeDeclaration; readonly isStatic: boolean };
    interface Member {
      readonly name: string | undefined;
      readonly value?: import('typescript').Expression;
      readonly target?: import('typescript').SignatureDeclaration;
      readonly added?: boolean;
      readonly accessor?: 'get' | 'set';
    }
    const added = new Map<object, Member[]>();
    const isStaticMember = (member: import('typescript').ClassElement): boolean => ts.canHaveModifiers(member) && (ts.getModifiers(member)?.some(modifier => modifier.kind === ts.SyntaxKind.StaticKeyword) ?? false);
    const keyText = (name: import('typescript').PropertyName | undefined): string | undefined => name === undefined ? undefined
      : ts.isIdentifier(name) || ts.isPrivateIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name) ? name.text : undefined;
    const classOf = (expression: import('typescript').Expression, depth = 0): import('typescript').ClassLikeDeclaration | undefined => {
      const at = unwrap(expression);
      if (ts.isClassExpression(at)) return at;
      if (!ts.isIdentifier(at)) return undefined;
      const cls = classes.get(at.text);
      if (cls !== undefined) return cls;
      const initializer = aliasInitializers.get(at.text);
      return initializer === undefined || depth > BARREL_FOLLOW_DEPTH ? undefined : classOf(initializer, depth + 1);
    };
    const baseOf = (cls: import('typescript').ClassLikeDeclaration): import('typescript').ClassLikeDeclaration | undefined => {
      const extendsClause = cls.heritageClauses?.find(clause => clause.token === ts.SyntaxKind.ExtendsKeyword);
      const base = extendsClause?.types[0]?.expression;
      return base === undefined ? undefined : classOf(base);
    };
    const containerMembers = (container: Container, depth = 0): Member[] => {
      const out: Member[] = [];
      if (depth > BARREL_FOLLOW_DEPTH) return out;
      if (ts.isObjectLiteralExpression(container as import('typescript').Node)) {
        const literal = container as import('typescript').ObjectLiteralExpression;
        for (const property of literal.properties) {
          if (ts.isPropertyAssignment(property)) out.push({ name: keyText(property.name), value: property.initializer });
          else if (ts.isShorthandPropertyAssignment(property)) out.push({ name: property.name.text, value: property.name });
          else if (ts.isMethodDeclaration(property)) out.push({ name: keyText(property.name), target: property });
          else if (ts.isGetAccessorDeclaration(property) || ts.isSetAccessorDeclaration(property)) out.push({ name: keyText(property.name), target: property, accessor: ts.isGetAccessorDeclaration(property) ? 'get' : 'set' });
          else if (ts.isSpreadAssignment(property)) {
            const spread = containersOf(property.expression, depth + 1);
            if (spread.length === 0) out.push({ name: undefined, value: property.expression });
            for (const inner of spread) out.push(...containerMembers(inner, depth + 1));
          }
        }
        out.push(...added.get(literal) ?? []);
        return out;
      }
      const { cls, isStatic } = container as { cls: import('typescript').ClassLikeDeclaration; isStatic: boolean };
      for (const member of cls.members) {
        if (isStaticMember(member) !== isStatic) continue;
        if (ts.isMethodDeclaration(member) && member.body) out.push({ name: keyText(member.name), target: member });
        else if ((ts.isGetAccessorDeclaration(member) || ts.isSetAccessorDeclaration(member)) && member.body) out.push({ name: keyText(member.name), target: member, accessor: ts.isGetAccessorDeclaration(member) ? 'get' : 'set' });
        else if (ts.isPropertyDeclaration(member) && member.initializer) out.push({ name: keyText(member.name), value: member.initializer });
      }
      out.push(...added.get(isStatic ? cls : cls.members) ?? []);
      const base = baseOf(cls);
      if (base !== undefined && base !== cls) out.push(...containerMembers({ cls: base, isStatic }, depth + 1));
      return out;
    };
    const thisContainer = (node: import('typescript').Node): Container | undefined => {
      for (let at = node.parent; !ts.isSourceFile(at); at = at.parent) {
        if (ts.isArrowFunction(at)) continue;
        const owner = at.parent;
        if (ts.isClassStaticBlockDeclaration(at) && ts.isClassLike(owner)) return { cls: owner, isStatic: true };
        if (ts.isConstructorDeclaration(at) && ts.isClassLike(owner)) return { cls: owner, isStatic: false };
        if ((ts.isMethodDeclaration(at) || ts.isGetAccessorDeclaration(at) || ts.isSetAccessorDeclaration(at) || ts.isPropertyDeclaration(at)) && owner !== undefined) {
          if (ts.isClassLike(owner)) return { cls: owner, isStatic: isStaticMember(at) };
          if (ts.isObjectLiteralExpression(owner) && !ts.isPropertyDeclaration(at)) return owner;
          return undefined;
        }
        if (ts.isFunctionLike(at) || ts.isClassLike(at)) return undefined;
      }
      return undefined;
    };
    const aliasInitializers = new Map<string, import('typescript').Expression>();
    const identifierAssignments = new Map<string, { left: import('typescript').Identifier; value: import('typescript').Expression }[]>();
    type Declared = import('typescript').VariableDeclaration | 'other' | undefined;
    const declaredIn = (scope: import('typescript').Node, name: string): Declared => {
      const fromList = (list: import('typescript').VariableDeclarationList): Declared => {
        for (const declaration of list.declarations) {
          if (ts.isIdentifier(declaration.name)) { if (declaration.name.text === name) return declaration; continue; }
          const names: string[] = [];
          bindingNames(declaration.name, names);
          if (names.includes(name)) return 'other';
        }
        return undefined;
      };
      if (ts.isFunctionLike(scope)) {
        for (const parameter of scope.parameters) { const names: string[] = []; bindingNames(parameter.name, names); if (names.includes(name)) return 'other'; }
        if ((ts.isFunctionExpression(scope) || ts.isClassExpression(scope)) && scope.name?.text === name) return 'other';
        return undefined;
      }
      if (ts.isCatchClause(scope)) {
        const names: string[] = [];
        if (scope.variableDeclaration !== undefined) bindingNames(scope.variableDeclaration.name, names);
        return names.includes(name) ? 'other' : undefined;
      }
      if (ts.isForStatement(scope) || ts.isForInStatement(scope) || ts.isForOfStatement(scope)) {
        const initializer = scope.initializer;
        if (initializer === undefined || !ts.isVariableDeclarationList(initializer)) return undefined;
        const found = fromList(initializer);
        return found !== undefined && !ts.isForStatement(scope) ? 'other' : found;
      }
      const statements = ts.isBlock(scope) || ts.isSourceFile(scope) || ts.isModuleBlock(scope) || ts.isCaseClause(scope) || ts.isDefaultClause(scope) ? scope.statements : undefined;
      if (statements === undefined) return undefined;
      for (const statement of statements) {
        if (ts.isVariableStatement(statement)) { const found = fromList(statement.declarationList); if (found !== undefined) return found; }
        else if ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement) || ts.isEnumDeclaration(statement)) && statement.name?.text === name) return 'other';
      }
      return undefined;
    };
    const declarations = new Map<import('typescript').Identifier, { declared: Declared; scope: import('typescript').Node }>();
    const declarationOf = (identifier: import('typescript').Identifier): { declared: Declared; scope: import('typescript').Node } => {
      const cached = declarations.get(identifier);
      if (cached !== undefined) return cached;
      let found = { declared: undefined as Declared, scope: identifier.getSourceFile() as import('typescript').Node };
      for (let at: import('typescript').Node = identifier.parent; at !== undefined; at = at.parent) {
        const declared = declaredIn(at, identifier.text);
        if (declared !== undefined) { found = { declared, scope: at }; break; }
        if (ts.isSourceFile(at)) break;
      }
      declarations.set(identifier, found);
      return found;
    };
    const resolving = new Set<import('typescript').VariableDeclaration>();
    const assignedValues = (identifier: import('typescript').Identifier, declared: Declared): import('typescript').Expression[] => {
      const out: import('typescript').Expression[] = [];
      for (const assignment of identifierAssignments.get(identifier.text) ?? []) if (declarationOf(assignment.left).declared === declared) out.push(assignment.value);
      return out;
    };
    const valuesContainers = (declared: import('typescript').VariableDeclaration, values: readonly import('typescript').Expression[], depth: number): Container[] => {
      if (resolving.has(declared)) return [];
      resolving.add(declared);
      try {
        const out: Container[] = [];
        for (const value of values) out.push(...containersOf(value, depth + 1));
        if (out.length > 0) classMemberProofCounters.scoped++;
        return out;
      } finally { resolving.delete(declared); }
    };
    const scopedContainers = (identifier: import('typescript').Identifier, depth: number): Container[] | undefined => {
      const { declared, scope } = declarationOf(identifier);
      if (ts.isSourceFile(scope)) return undefined;
      if (declared === undefined || declared === 'other') return [];
      const values = assignedValues(identifier, declared);
      if (declared.initializer !== undefined) values.unshift(declared.initializer);
      return valuesContainers(declared, values, depth);
    };
    const assignedContainers = (identifier: import('typescript').Identifier, depth: number): Container[] => {
      const { declared } = declarationOf(identifier);
      if (declared === undefined || declared === 'other') return [];
      const values = assignedValues(identifier, declared);
      return values.length === 0 ? [] : valuesContainers(declared, values, depth);
    };
    const containersOf = (expression: import('typescript').Expression, depth = 0): Container[] => {
      if (depth > BARREL_FOLLOW_DEPTH) return [];
      const at = unwrap(expression);
      if (ts.isObjectLiteralExpression(at)) return [at];
      if (ts.isClassExpression(at)) return [{ cls: at, isStatic: true }];
      if (at.kind === ts.SyntaxKind.ThisKeyword) { const self = thisContainer(at); return self === undefined ? [] : [self]; }
      if (at.kind === ts.SyntaxKind.SuperKeyword) {
        const self = thisContainer(at);
        if (self === undefined || ts.isObjectLiteralExpression(self as import('typescript').Node)) return [];
        const { cls, isStatic } = self as { cls: import('typescript').ClassLikeDeclaration; isStatic: boolean };
        const base = baseOf(cls);
        if (base === undefined || base === cls) return [];
        classMemberProofCounters.super++;
        return [{ cls: base, isStatic }];
      }
      if (ts.isNewExpression(at)) { const cls = classOf(at.expression); return cls === undefined ? [] : [{ cls, isStatic: false }]; }
      if (isPlainObjectSeal(at)) { objectSealProofCounters.seen++; return containersOf(at.arguments[0]!, depth + 1); }
      if (ts.isIdentifier(at)) {
        const scoped = scopedContainers(at, depth);
        if (scoped !== undefined) return scoped;
        const literal = objects.get(at.text);
        if (literal !== undefined) return [literal];
        const cls = classes.get(at.text);
        if (cls !== undefined) return [{ cls, isStatic: true }];
        const initializer = aliasInitializers.get(at.text);
        const declared = initializer === undefined || localFunctions.has(at.text) ? [] : containersOf(initializer, depth + 1);
        return [...declared, ...assignedContainers(at, depth)];
      }
      if (ts.isPropertyAccessExpression(at) && at.name.text === 'prototype') {
        const cls = classOf(at.expression);
        if (cls !== undefined) { classMemberProofCounters.prototype++; return [{ cls, isStatic: false }]; }
      }
      if (ts.isPropertyAccessExpression(at) || ts.isElementAccessExpression(at)) {
        const key = accessKey(at);
        const out: Container[] = [];
        for (const owner of containersOf(at.expression, depth + 1)) {
          for (const member of containerMembers(owner)) {
            if ((key !== undefined && member.name !== key) || member.value === undefined) continue;
            const inner = containersOf(member.value, depth + 1);
            if (inner.length > 0) memberProofCounters.nested++;
            out.push(...inner);
          }
        }
        return out;
      }
      return [];
    };
    const accessKey = (at: import('typescript').PropertyAccessExpression | import('typescript').ElementAccessExpression): string | undefined => {
      if (ts.isPropertyAccessExpression(at)) return at.name.text;
      const argument = unwrap(at.argumentExpression);
      return ts.isStringLiteral(argument) || ts.isNoSubstitutionTemplateLiteral(argument) || ts.isNumericLiteral(argument) ? argument.text : undefined;
    };
    const memberTargets = (expression: import('typescript').Expression): import('typescript').SignatureDeclaration[] | undefined => {
      const at = unwrap(expression);
      if (!ts.isPropertyAccessExpression(at) && !ts.isElementAccessExpression(at)) return undefined;
      const owners = containersOf(at.expression);
      if (owners.length === 0) return undefined;
      const key = accessKey(at);
      const targets: import('typescript').SignatureDeclaration[] = [];
      for (const owner of owners) {
        for (const member of containerMembers(owner)) {
          if ((key !== undefined && member.name !== key) || member.accessor !== undefined) continue;
          const target = member.target ?? (member.value === undefined ? undefined : functionOf(member.value));
          if (target === undefined) continue;
          if (member.added === true) memberProofCounters.added++;
          if (!ts.isObjectLiteralExpression(owner as import('typescript').Node)) memberProofCounters.classes++;
          targets.push(target);
        }
      }
      return targets;
    };
    const functionOf = (expression: import('typescript').Expression): import('typescript').SignatureDeclaration | undefined => {
      const at = unwrap(expression);
      if (ts.isIdentifier(at)) return localFunctions.get(at.text);
      if (ts.isArrowFunction(at) || ts.isFunctionExpression(at)) return at;
      if (ts.isCallExpression(at)) {
        const callee = unwrap(at.expression);
        if (ts.isPropertyAccessExpression(callee) && callee.name.text === 'bind') return functionOf(callee.expression);
      }
      return memberTargets(at)?.[0];
    };
    const targetsOf = (expression: import('typescript').Expression): (import('typescript').SignatureDeclaration | undefined)[] => memberTargets(expression) ?? [functionOf(expression)];
    const aliases: [name: string, initializer: import('typescript').Expression][] = [];
    for (const statement of source.statements) {
      if (ts.isFunctionDeclaration(statement) && statement.name && statement.body) localFunctions.set(statement.name.text, statement);
      if (ts.isClassDeclaration(statement) && statement.name) classes.set(statement.name.text, statement);
      if (ts.isVariableStatement(statement)) for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name) || declaration.initializer === undefined) continue;
        const initializer = unwrap(declaration.initializer);
        if (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer)) localFunctions.set(declaration.name.text, initializer);
        else if (ts.isObjectLiteralExpression(initializer)) objects.set(declaration.name.text, initializer);
        else if (ts.isClassExpression(initializer)) classes.set(declaration.name.text, initializer);
        else if (ts.isIdentifier(initializer) || ts.isCallExpression(initializer) || ts.isPropertyAccessExpression(initializer) || ts.isElementAccessExpression(initializer)) aliases.push([declaration.name.text, initializer]);
        else if (ts.isNewExpression(initializer)) aliasInitializers.set(declaration.name.text, initializer);
      }
    }
    for (const [name, initializer] of aliases) aliasInitializers.set(name, initializer);
    const assignments: { owner: import('typescript').Expression; name: string | undefined; value: import('typescript').Expression }[] = [];
    const collectAssignments = (node: import('typescript').Node): void => {
      if (ts.isTypeNode(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isImportDeclaration(node)) return;
      if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
        const left = unwrap(node.left);
        if (ts.isPropertyAccessExpression(left) || ts.isElementAccessExpression(left)) assignments.push({ owner: left.expression, name: accessKey(left), value: node.right });
        else if (ts.isIdentifier(left)) identifierAssignments.set(left.text, [...identifierAssignments.get(left.text) ?? [], { left, value: node.right }]);
      }
      ts.forEachChild(node, collectAssignments);
    };
    collectAssignments(source);
    const placed = new Map<object, Set<number>>();
    for (let changed = assignments.length > 0; changed;) {
      changed = false;
      assignments.forEach((assignment, index) => {
        for (const owner of containersOf(assignment.owner)) {
          const side = owner as { cls: import('typescript').ClassLikeDeclaration; isStatic: boolean };
          const node: object = ts.isObjectLiteralExpression(owner as import('typescript').Node) ? owner : side.isStatic ? side.cls : side.cls.members;
          const done = placed.get(node) ?? new Set<number>();
          if (done.has(index)) continue;
          placed.set(node, done.add(index));
          added.set(node, [...added.get(node) ?? [], { name: assignment.name, value: assignment.value, added: true }]);
          changed = true;
        }
      });
    }
    // `const g = f` and `const g = f.bind(x)` name f; resolved to a fixed point so alias order does not matter.
    for (let changed = true; changed;) {
      changed = false;
      for (const [name, initializer] of aliases) {
        if (localFunctions.has(name)) continue;
        const target = functionOf(initializer);
        if (target !== undefined) { localFunctions.set(name, target); changed = true; }
      }
    }
    const aliasNames = new Set(aliases.map(([name]) => name).filter(name => localFunctions.has(name)));
    loadReached = new Set();
    const reached: import('typescript').SignatureDeclaration[] = [];
    const regions: import('typescript').Node[] = [];
    const follow = (target: import('typescript').SignatureDeclaration | undefined, indirect: boolean): void => {
      if (target === undefined || loadReached.has(target)) return;
      loadReached.add(target);
      reached.push(target);
      localCallProofCounters.followed++;
      if (indirect) indirectCallProofCounters.followed++;
      for (const parameter of target.parameters) reach(parameter);
      const body = (target as import('typescript').FunctionLikeDeclarationBase).body;
      if (body !== undefined) reach(body);
    };
    const constructed = new Set<import('typescript').ClassLikeDeclaration>();
    const followClass = (cls: import('typescript').ClassLikeDeclaration | undefined): void => {
      if (cls === undefined || constructed.has(cls)) return;
      constructed.add(cls);
      memberProofCounters.classes++;
      for (const member of cls.members) {
        if (ts.isConstructorDeclaration(member) && member.body) follow(member, true);
        else if (ts.isPropertyDeclaration(member) && member.initializer && !isStaticMember(member)) { regions.push(member.initializer); reach(member.initializer); }
      }
      followClass(baseOf(cls));
    };
    const passed = new Set<object>();
    const followContainer = (container: Container): void => {
      const node = ts.isObjectLiteralExpression(container as import('typescript').Node) ? container as import('typescript').ObjectLiteralExpression
        : (container as { cls: import('typescript').ClassLikeDeclaration }).cls;
      const key = ts.isObjectLiteralExpression(node) ? node : node.members;
      if (passed.has(key)) return;
      passed.add(key);
      if (!ts.isObjectLiteralExpression(node)) {
        followClass(node);
        for (const isStatic of [true, false]) for (const member of containerMembers({ cls: node, isStatic })) {
          if (member.target !== undefined) follow(member.target, true);
          else if (member.value !== undefined) followArgument(member.value);
        }
        return;
      }
      for (const member of containerMembers(node)) {
        if (member.added === true) memberProofCounters.added++;
        if (member.target !== undefined) follow(member.target, true);
        else if (member.value !== undefined) followArgument(member.value);
      }
    };
    const followArgument = (argument: import('typescript').Expression): void => {
      const at = unwrap(argument);
      if (ts.isSpreadElement(at)) { followArgument(at.expression); return; }
      if (ts.isArrayLiteralExpression(at)) { for (const element of at.elements) followArgument(element); return; }
      if (!(ts.isIdentifier(at) && localFunctions.has(at.text))) {
        const containers = containersOf(at);
        if (containers.length > 0) { for (const container of containers) followContainer(container); return; }
      }
      for (const target of targetsOf(at)) follow(target, true);
    };
    const followAccessors = (owner: import('typescript').Expression, key: string | undefined, kinds: readonly ('get' | 'set')[]): void => {
      for (const container of containersOf(owner)) {
        for (const member of containerMembers(container)) {
          if (member.accessor === undefined || !kinds.includes(member.accessor) || (key !== undefined && member.name !== key)) continue;
          classMemberProofCounters.accessors++;
          follow(member.target, true);
        }
      }
    };
    const accessKinds = (access: import('typescript').Expression): readonly ('get' | 'set')[] => {
      let use: import('typescript').Node = access;
      while (ts.isParenthesizedExpression(use.parent) || ts.isNonNullExpression(use.parent) || ts.isAsExpression(use.parent) || ts.isSatisfiesExpression(use.parent)) use = use.parent;
      const parent = use.parent;
      if (ts.isBinaryExpression(parent) && parent.left === use) {
        const operator = parent.operatorToken.kind;
        if (operator === ts.SyntaxKind.EqualsToken) return ['set'];
        if (operator >= ts.SyntaxKind.FirstCompoundAssignment && operator <= ts.SyntaxKind.LastCompoundAssignment) return ['get', 'set'];
      }
      if ((ts.isPrefixUnaryExpression(parent) || ts.isPostfixUnaryExpression(parent))
        && (parent.operator === ts.SyntaxKind.PlusPlusToken || parent.operator === ts.SyntaxKind.MinusMinusToken)) return ['get', 'set'];
      return ts.isDeleteExpression(parent) ? [] : ['get'];
    };
    const reach = (node: import('typescript').Node): void => {
      if (skipped(node)) return;
      if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) followAccessors(node.expression, accessKey(node), accessKinds(node));
      if (ts.isVariableDeclaration(node) && node.initializer !== undefined && ts.isObjectBindingPattern(node.name)) {
        const keys = node.name.elements.map(element => element.dotDotDotToken ? undefined : keyText(element.propertyName ?? (element.name as import('typescript').Identifier)));
        if (keys.includes(undefined)) followAccessors(node.initializer, undefined, ['get']);
        else for (const key of keys) followAccessors(node.initializer, key, ['get']);
      }
      if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.SuperKeyword) {
        const self = thisContainer(node.expression);
        const base = self === undefined || ts.isObjectLiteralExpression(self as import('typescript').Node) ? undefined : baseOf((self as { cls: import('typescript').ClassLikeDeclaration }).cls);
        if (base !== undefined) { classMemberProofCounters.super++; followClass(base); }
      }
      if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
        const callee = unwrap(node.expression);
        const viaMethod = ts.isPropertyAccessExpression(callee) && (callee.name.text === 'call' || callee.name.text === 'apply');
        const named = viaMethod ? callee.expression : callee;
        const members = memberTargets(named);
        const indirect = viaMethod || members !== undefined || ts.isCallExpression(callee) || (ts.isIdentifier(callee) && aliasNames.has(callee.text));
        for (const target of members ?? [functionOf(named)]) follow(target, indirect);
        if (ts.isNewExpression(node)) followClass(classOf(callee));
        if (isPlainObjectSeal(node)) objectSealProofCounters.skipped++;
        else for (const argument of node.arguments ?? []) followArgument(argument);
      }
      ts.forEachChild(node, reach);
    };
    reach(source);
    const visit = (node: import('typescript').Node): void => {
      if (skipped(node)) return;
      if (ts.isIdentifier(node) && imported.has(node.text)) {
        if (!isName(node) && allowanceFor(module, node) === undefined) failures.push(`${relative(root, module)}:${String(source.getLineAndCharacterOfPosition(node.getStart()).line + 1)} reads ${node.text} imported from ${imported.get(node.text)!}`);
      } else if (ts.isIdentifier(node) && namespaces.has(node.text) && !isName(node)) {
        const line = String(source.getLineAndCharacterOfPosition(node.getStart()).line + 1);
        const escapes = namespaceReads(node) === undefined;
        for (const member of membersOf(node.text, node)) {
          const description = crossMember(node.text, member);
          if (description !== undefined) failures.push(`${relative(root, module)}:${line} reads ${node.text}${escapes ? ` whole (so ${member})` : `.${member}`} imported from ${description}`);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    for (const target of reached) {
      for (const parameter of target.parameters) visit(parameter);
      const body = (target as import('typescript').FunctionLikeDeclarationBase).body;
      if (body !== undefined) visit(body);
    }
    for (const region of regions) visit(region);
  }
  if (crossImports === 0 && failures.length === 0) failures.push('no cross-chunk value import found in the sourcemapped modules; cannot prove evaluation-safe');
  loadTimeProofCounters.cycles++;
  loadTimeProofCounters.crossImports += crossImports;
  barrelProofCounters.followed += barrelImports;
  namespaceProofCounters.followed += namespaceMembers;
  return { cycle, crossImports, barrelImports, failures };
}

export function staticWholeManifestImportCycles(dist: string): { chunks: number; cycles: string[][]; components: string[][] } {
  const manifest = JSON.parse(readFileSync(resolve(dist, '.vite/manifest.json'), 'utf8')) as Manifest;
  const found = wholeManifestImportCyclesWithComponents(manifest);
  return { chunks: Object.keys(manifest).length, cycles: found.map(entry => entry.cycle), components: found.map(entry => entry.component) };
}

export function chunkEvaluationOrders(manifest: Manifest): ChunkEvaluationOrder[] {
  const workerEntries = Object.values(manifest).filter(chunk => chunk.isEntry && (chunk.file.startsWith('worker-lazy/') || chunk.src?.endsWith('.worker.ts') === true)).map(chunk => chunk.file);
  const chunks = [...new Set(Object.values(manifest).map(chunk => chunk.file).filter(file => file.endsWith('.js') && !workerEntries.includes(file)))].sort();
  const entries = Object.values(manifest).filter(chunk => chunk.isEntry && !workerEntries.includes(chunk.file)).map(chunk => chunk.file);
  if (chunks.length === 0 || entries.length !== 1) throw new Error('Expected a production manifest with one application entry and JavaScript chunks.');
  const entry = entries[0]!;
  return [...chunks.flatMap(file => [
    { label: `cold ${file}`, files: [file] },
    ...(file === entry ? [] : [{ label: `entry then ${file}`, files: [entry, file] }]),
  ]), ...workerEntries.map(file => ({ label: `worker ${file}`, files: [file], worker: true }))];
}

// Serial by default: on a loaded machine pooled browser contexts measured slower than serial (64 s vs 155-253 s).
export function chunkEvaluationConcurrency(
  override: string | undefined = process.env.CHUNK_EVAL_CONCURRENCY,
): number {
  const trimmed = override?.trim();
  if (trimmed !== undefined && trimmed !== '') {
    if (!/^[1-9]\d*$/u.test(trimmed)) {
      throw new Error(`Invalid CHUNK_EVAL_CONCURRENCY value: ${JSON.stringify(override)}. Expected a positive integer.`);
    }
    const parsed = Number(trimmed);
    if (!Number.isSafeInteger(parsed)) {
      throw new Error(`Invalid CHUNK_EVAL_CONCURRENCY value: ${JSON.stringify(override)}. Expected a positive integer.`);
    }
    return parsed;
  }
  return 1;
}

export async function evaluateChunkOrders(
  orders: readonly ChunkEvaluationOrder[],
  evaluateOrder: (order: ChunkEvaluationOrder) => Promise<readonly string[]>,
  concurrency: number = chunkEvaluationConcurrency(),
): Promise<string[]> {
  if (!Number.isSafeInteger(concurrency) || concurrency < 1) {
    throw new Error(`Invalid chunk evaluation concurrency: ${String(concurrency)}. Expected a positive integer.`);
  }
  if (orders.length === 0) return [];
  const perOrderFailures: string[][] = Array.from({ length: orders.length }, () => []);
  let nextIndex = 0;
  const workerCount = Math.min(concurrency, orders.length);
  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (nextIndex < orders.length) {
      const index = nextIndex++;
      const order = orders[index]!;
      try {
        const errors = await evaluateOrder(order);
        perOrderFailures[index] = [...new Set(errors)].map(error => `${order.label}: ${error}`);
      } catch (error) {
        perOrderFailures[index] = [`${order.label}: ${String(error)}`];
      }
    }
  }));
  return perOrderFailures.flat();
}

const PROBES_PER_TAB = 30;

const LEFTOVERS = `(async () => {
  let files = 0;
  for await (const _ of (await navigator.storage.getDirectory()).keys()) files++;
  return localStorage.length + sessionStorage.length + window.name.length + document.cookie.length + files
    + (await indexedDB.databases()).length + (await caches.keys()).length;
})()`;

export class ProbeTab {
  private context: BrowserContext | null = null;
  private page: Page | null = null;
  private cdp: CDPSession | null = null;
  private used = 0;
  private errors: Set<string> | null = null;

  constructor(private readonly browser: Browser, private readonly origin: string, private readonly limit = PROBES_PER_TAB) {}

  private async open(): Promise<Page> {
    await this.close();
    this.context = await this.browser.newContext({ serviceWorkers: 'block' });
    this.page = await this.context.newPage();
    this.page.on('pageerror', error => this.errors?.add(error.stack ?? error.message));
    this.cdp = await this.context.newCDPSession(this.page);
    this.used = 0;
    await this.page.goto(this.origin);
    return this.page;
  }

  async freshPage(errors: Set<string>): Promise<Page> {
    this.errors = null;
    let page = this.page;
    if (page === null || this.used >= this.limit) page = await this.open();
    else {
      await page.goto(this.origin);
      await this.cdp!.send('Storage.clearDataForOrigin', { origin: this.origin, storageTypes: 'all' });
      await page.evaluate("sessionStorage.clear(); window.name = ''");
      if (await page.evaluate(LEFTOVERS) !== 0) page = await this.open();
    }
    this.used++;
    this.errors = errors;
    return page;
  }

  async close(): Promise<void> {
    this.errors = null;
    const context = this.context;
    this.context = this.page = this.cdp = null;
    await context?.close();
  }
}

/** Uses emitted bytes without the app's preload links, which would hide a first-import failure. */
export async function checkChunkEvaluation(dist: string): Promise<void> {
  const started = performance.now();
  const distRoot = resolve(dist);
  const manifest = JSON.parse(readFileSync(resolve(distRoot, '.vite/manifest.json'), 'utf8')) as Manifest;
  const cycle = editorCoreImportCycle(manifest);
  if (cycle) throw new Error(`Static editor-core import cycle\n${cycle.join(' → ')}`);
  const orders = chunkEvaluationOrders(manifest);
  const concurrency = chunkEvaluationConcurrency();
  const fileCache = new Map<string, Buffer | null>();
  let origin = '';
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', origin);
    if (url.origin !== origin) { request.socket.destroy(); return; }
    const pathname = url.pathname;
    if (pathname === '/') {
      response.setHeader('Content-Type', 'text/html');
      response.end('<!doctype html><html><head></head><body><div id="root"></div></body></html>');
      return;
    }
    const file = resolve(distRoot, `.${decodeURIComponent(pathname)}`);
    if (!file.startsWith(`${distRoot}${sep}`)) { response.writeHead(403).end(); return; }
    let body = fileCache.get(file);
    if (body === undefined) {
      try { body = readFileSync(file); } catch { body = null; }
      fileCache.set(file, body);
    }
    if (body === null) { response.writeHead(404).end(); return; }
    response.setHeader('Cache-Control', 'max-age=3600');
    response.setHeader('Content-Type', file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : file.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream');
    response.end(body);
  });
  server.on('connect', (_request, socket) => { socket.destroy(); });
  await new Promise<void>((accept, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', accept); });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Chunk evaluation server has no TCP address.');
  origin = `http://127.0.0.1:${String(address.port)}`;
  let failures: string[] = [];
  try {
    const { chromium } = await import('@playwright/test');
    const browser = await chromium.launch({
      args: ['--enable-webgl', '--ignore-gpu-blocklist'], proxy: { server: origin, bypass: '<-loopback>' },
    });
    const idle: ProbeTab[] = [];
    try {
      failures = await evaluateChunkOrders(orders, async (order) => {
        const tab = idle.pop() ?? new ProbeTab(browser, origin);
        let healthy = false;
        try {
          const errors = new Set<string>();
          const page = await tab.freshPage(errors);
          try {
            // Keep the browser script as a string so vite-node does not rewrite its imports into the SSR loader.
            if (order.worker) {
              await page.evaluate(async (url) => {
                const bootstrap = URL.createObjectURL(new Blob([`import(${JSON.stringify(url)}).then(() => postMessage('ready')).catch(error => { throw error; });`], { type: 'text/javascript' }));
                const worker = new Worker(bootstrap, { type: 'module' });
                try {
                  await new Promise<void>((accept, reject) => {
                    const timer = setTimeout(() => reject(new Error('Worker evaluation exceeded 15s')), 15000);
                    worker.onmessage = () => { clearTimeout(timer); accept(); };
                    worker.onerror = event => { clearTimeout(timer); reject(new Error(event.message)); };
                  });
                } finally { worker.terminate(); URL.revokeObjectURL(bootstrap); }
              }, `${origin}/${order.files[0]}`);
            } else await page.evaluate(`(async () => {
              let timer;
              try {
                await Promise.race([
                  (async () => { for (const file of ${JSON.stringify(order.files)}) await import('/' + file); })(),
                  new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Module evaluation exceeded 15s')), 15000); }),
                ]);
              } finally { clearTimeout(timer); }
            })()`);
          } catch (error) { errors.add(String(error)); }
          healthy = errors.size === 0;
          return [...errors];
        } finally {
          if (!healthy) await tab.close();
          idle.push(tab);
        }
      }, concurrency);
    } finally { await browser.close(); }
  } finally { await new Promise<void>((accept, reject) => server.close(error => error ? reject(error) : accept())); }
  console.log(`Chunk evaluation: ${String(orders.length)} fresh-page import orders (concurrency ${String(concurrency)}) in ${((performance.now() - started) / 1000).toFixed(2)}s`);
  if (failures.length) throw new Error(`Production chunk evaluation failed:\n${failures.join('\n')}`);
}

export interface ChunkEvaluationArgs {
  readonly staticOnly: boolean;
  readonly wholeManifest?: true;
  readonly dist: string;
}

export function parseChunkEvaluationArgs(argv: readonly string[], env: NodeJS.ProcessEnv): ChunkEvaluationArgs {
  let staticOnly = false;
  let wholeManifest = false;
  const positional: string[] = [];
  for (const arg of argv) {
    if (arg === '--static-only') staticOnly = true;
    else if (arg === '--whole-manifest') { staticOnly = true; wholeManifest = true; }
    else if (arg.startsWith('--')) throw new Error(`Unknown option ${arg}. Usage: check-chunk-evaluation.ts [--static-only | --whole-manifest] [dist]`);
    else positional.push(arg);
  }
  if (positional.length > 1) throw new Error(`Expected at most one dist directory, got ${String(positional.length)}.`);
  const fallback = staticOnly ? (env.GIMPSHOP_BUILD_OUT_DIR?.trim() || 'dist') : 'dist';
  const dist = resolve(positional[0] ?? fallback);
  return wholeManifest ? { staticOnly, wholeManifest: true, dist } : { staticOnly, dist };
}

export function staticEditorCoreImportCycle(dist: string): string[] | undefined {
  const manifest = JSON.parse(readFileSync(resolve(dist, '.vite/manifest.json'), 'utf8')) as Manifest;
  return editorCoreImportCycle(manifest);
}

async function wholeManifestVerdict(dist: string, log: (line: string) => void, allowList: readonly (readonly string[])[]): Promise<number> {
  const workerErrors = workerPageLoadErrors(dist);
  if (workerErrors.length > 0) {
    log(workerErrors.join('\n'));
    return 1;
  }
  const { chunks, cycles, components } = staticWholeManifestImportCycles(dist);
  const blocking = cycles.map((cycle, i) => ({ cycle, component: components[i]! })).filter(entry => !isEvaluationSafeCycle(entry.component, allowList));
  if (blocking.length > 0) {
    log(`Static import cycles across the manifest (${String(blocking.length)}):\n${blocking.map(({ cycle, component }) => {
      const extra = component.filter(file => !cycle.includes(file));
      return `${cycle.join(' → ')}${extra.length > 0 ? `\n  same component: ${extra.join(', ')}` : ''}`;
    }).join('\n')}`);
    return 1;
  }
  const started = performance.now();
  const manifest = cycles.length > 0 ? JSON.parse(readFileSync(resolve(dist, '.vite/manifest.json'), 'utf8')) as Manifest : {};
  const proofs = await Promise.all(cycles.map(async (cycle, i) => ({ ...await proveCycleLoadTimeSafe(dist, manifest, components[i]!), cycle })));
  const componentNames = components.map(component => [...new Set(component.map(chunkName))].sort());
  const present = componentNames.map(names => names.join(' + '));
  const absent = allowList.map(entry => [...new Set(entry)].sort()).filter(entry => !present.includes(entry.join(' + ')));
  const lines = proofs.map((proof, i) => {
    const cycleNames = new Set(proof.cycle.map(chunkName));
    const component = componentNames[i]!.length > cycleNames.size ? `; component ${present[i]!}` : '';
    return proof.failures.length === 0
      ? `allowed (0 load-time reads): ${proof.cycle.join(' → ')} (${String(proof.crossImports)} cross-chunk imports scanned${proof.barrelImports ? `, ${String(proof.barrelImports)} through barrels` : ''}${component})`
      : `NOT evaluation-safe (${String(proof.failures.length)} load-time reads): ${proof.cycle.join(' → ')}${component ? ` (${component.slice(2)})` : ''}\n${proof.failures.map(failure => `  ${failure}`).join('\n')}`;
  });
  lines.push(...absent.map((entry) => {
    const inside = componentNames.findIndex(names => entry.every(name => names.includes(name)));
    return inside === -1 ? `allow-listed cycle not in this build: ${entry.join(' + ')}`
      : `allow-listed cycle not its own component in this build: ${entry.join(' + ')} (inside the allowed component ${present[inside]!})`;
  }));
  if (cycles.length > 0) lines.push(`Load-time proof: ${String(cycles.length)} allowed cycles in ${(performance.now() - started).toFixed(0)} ms`);
  if (proofs.some(proof => proof.failures.length > 0)) {
    log(`Allow-listed import cycles read across the cycle while loading:\n${lines.join('\n')}`);
    return 1;
  }
  const allowed = cycles.length > 0 ? ` (${String(cycles.length)} allow-listed evaluation-safe)` : '';
  log(`Chunk evaluation (whole manifest): no static import cycle across ${String(chunks)} chunks${allowed} in ${dist}${lines.length > 0 ? `\n${lines.join('\n')}` : ''}`);
  return 0;
}

export async function runChunkEvaluationCli(
  argv: readonly string[],
  env: NodeJS.ProcessEnv,
  deps: { full: (dist: string) => Promise<void>; log: (line: string) => void } = { full: checkChunkEvaluation, log: line => { console.log(line); } },
  allowList: readonly (readonly string[])[] = EVALUATION_SAFE_IMPORT_CYCLES,
): Promise<number> {
  const args = parseChunkEvaluationArgs(argv, env);
  if (!args.staticOnly) {
    const cycles = await wholeManifestVerdict(args.dist, deps.log, allowList);
    if (cycles !== 0) return cycles;
    await deps.full(args.dist);
    return 0;
  }
  if (args.wholeManifest) return wholeManifestVerdict(args.dist, deps.log, allowList);
  const cycle = staticEditorCoreImportCycle(args.dist);
  if (cycle) {
    deps.log(`Static editor-core import cycle\n${cycle.join(' → ')}`);
    return 1;
  }
  deps.log(`Chunk evaluation (static only): no editor-core import cycle in ${args.dist}`);
  return 0;
}

if (!process.env.VITEST) {
  process.exitCode = await runChunkEvaluationCli(process.argv.slice(2), process.env);
}
