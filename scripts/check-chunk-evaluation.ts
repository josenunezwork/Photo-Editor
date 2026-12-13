import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, relative, resolve, sep } from 'node:path';
import type { Manifest } from 'vite';

export interface ChunkEvaluationOrder {
  readonly label: string;
  readonly files: readonly string[];
  readonly worker?: boolean;
}

/** Rejects static paths that lead from editor-core back to itself before a binding read makes them fatal. */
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

/**
 * Static import cycles anywhere in the manifest: every strongly connected component of `imports` with more than
 * one chunk, as a shortest closed path from its alphabetically first file. Dynamic imports never form a cycle here.
 */
export function wholeManifestImportCycles(manifest: Manifest): string[][] {
  return wholeManifestImportCyclesWithComponents(manifest).map(entry => entry.cycle);
}

/** Each cycle with every file of its strongly connected component: the allow-list compares the whole component. */
export function wholeManifestImportCyclesWithComponents(manifest: Manifest): { cycle: string[]; component: string[] }[] {
  const keys = Object.keys(manifest);
  const edges = (key: string): string[] => (manifest[key]!.imports ?? []).filter(dependency => dependency in manifest);
  // Iterative Tarjan: a deep import chain must not overflow the stack.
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
    // Breadth-first inside the component, so the printed path is the shortest way back to the start.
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

/** One load-time reference across an allowed cycle that is known not to run at load: the exact slot, with its evidence. */
export interface LoadTimeReferenceAllowance {
  readonly file: string;
  readonly name: string;
  /** The module-level, unexported `const` whose object literal holds the reference. */
  readonly container: string;
  readonly property: string;
  readonly reason: string;
}

/**
 * The only load-time references the proof accepts. Each matches one file, one import, one `const container = { property: name }`
 * slot and nothing else; any other reference to a cross-chunk import outside a function body is a load-time read.
 */
/** Local functions (and IIFEs) the load-time proof followed into because a module-level call runs them. */
export const localCallProofCounters = { followed: 0 };

/** Local functions followed through an indirect call: `.call` / `.apply` / `.bind`, an alias, or a function argument (u-chunkcalls). */
export const indirectCallProofCounters = { followed: 0 };

export const LOAD_TIME_REFERENCE_ALLOWANCES: readonly LoadTimeReferenceAllowance[] = [
  {
    file: 'src/ui/automation/agentRun/project/creativeSeriesRenderHost.ts',
    name: 'buildCreativeSeriesDocumentV1',
    container: 'defaults',
    property: 'build',
    // 2026-12-12 (fix-chunkcycle2 round 2): a function declaration is linked before any module runs, and `defaults` is
    // read only by `{ ...defaults, ...overrides }` inside createCreativeSeriesRenderHostV1, so nothing calls it at load.
    // Evidence: the full mode (fresh page per import order) green on the desktop build.
    reason: 'stored function declaration; defaults is spread only inside createCreativeSeriesRenderHostV1',
  },
];

/** A chunk's name: its file stem without directory and Rollup's 8-character content hash. */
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
  ['agent-ask-draft', 'agent-run'],
  // Desktop (VITE_AGENTIC_BUILD) build only, 2026-12-12 (fix-chunkcycle2): agent-run's satellites read the
  // creative-partner contracts (assignmentValidation, providerTypes, replyLine, ...) back from agent-run, and
  // project-method-engine reads the method protocol cluster (~80 modules) back from agent-image-task. Breaking either
  // means moving most of the host chunk. Evidence: the load-time proof below (0 load-time reads) and the full mode
  // green on that desktop build.
  ['agent-ask-draft', 'agent-project', 'agent-provider', 'agent-run'],
  ['agent-image-task', 'project-method-engine'],
  ['decodeWorkerClient', 'image-open'],
  ['selectionMask8', 'worker-codec-core'],
];

/** True when the cycle's chunk names are exactly one allow-listed set. */
export function isEvaluationSafeCycle(cycle: readonly string[], allowList: readonly (readonly string[])[] = EVALUATION_SAFE_IMPORT_CYCLES): boolean {
  const names = [...new Set(cycle.map(chunkName))].sort();
  return allowList.some(entry => entry.length === names.length && [...entry].sort().every((name, index) => name === names[index]));
}

/** Rule 12 evidence for the load-time proof: allowed cycles proven and cross-chunk value imports scanned. */
export const loadTimeProofCounters = { cycles: 0, crossImports: 0 };

/** Rule 12 evidence for barrel following: imports whose defining module was reached through a barrel. */
export const barrelProofCounters = { followed: 0 };

/** Rule 12 evidence for namespace following: members of `import * as ns` from a barrel resolved to the other chunk. */
export const namespaceProofCounters = { followed: 0 };

/** Rule 12 evidence for the read forms: namespace uses read through assignment destructuring, and through a cast/parens/`!`. */
export const namespaceFormCounters = { assignment: 0, unwrapped: 0 };

/** Re-export hops the proof follows before it gives up on a name (a real barrel chain is 1-3 deep). */
export const BARREL_FOLLOW_DEPTH = 16;

export interface LoadTimeProof {
  readonly cycle: readonly string[];
  /** Cross-chunk value imports the scan reached, in both directions. */
  readonly crossImports: number;
  /** Of those, imports reached through a same-chunk (or elided) barrel. */
  readonly barrelImports?: number;
  /** `<module>:<line> reads <symbol> imported from <module> (chunk <name>)`, or why no proof was possible. */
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
 * computed member, destructuring rest) reads every export of the barrel.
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
  /** The module that defines export `name` of `module`, and the re-exporting modules after `module` on the way. */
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
            // `import { X } from './b'; export { X }` re-exports; anything else here is a local definition.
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
    // `export *` never re-exports `default`.
    if (name === 'default') return undefined;
    for (const specifier of stars) {
      const hit = follow(specifier, name);
      if (hit !== undefined) return hit;
    }
    return undefined;
  };
  /** Every value export name of `module`, following `export *` (which never re-exports `default`). */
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
  /**
   * The members a use of namespace identifier `node` reads, or undefined when the namespace escapes. Read forms:
   * `ns.X`, `ns['X']`, `const { X, Y: z = 1 } = ns` and assignment destructuring `({ X, Y: z = 1 } = ns)`, each also
   * through a type-only wrapper (`ns as T`, `ns satisfies T`, `<T>ns`, `ns!`, parentheses). Nested patterns read only
   * their top-level key of `ns`. A rest element (`...rest`) or a computed key stays conservative (every export): rest
   * reads all remaining members and a computed key is only known at run time.
   */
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
  /** Local functions this module runs while it loads (fix-chunkcycle3); set per module before the scan. */
  let loadReached = new Set<import('typescript').Node>();
  let crossImports = 0;
  /** The written allowance for this load-time reference, if one names exactly this file, import and `const container = { property: … }` slot. */
  const allowanceFor = (module: string, node: import('typescript').Identifier): LoadTimeReferenceAllowance | undefined => {
    const property = node.parent;
    if (!ts.isPropertyAssignment(property) || property.initializer !== node || !ts.isIdentifier(property.name)) return undefined;
    const literal = property.parent;
    const declaration = literal.parent;
    if (!ts.isObjectLiteralExpression(literal) || !ts.isVariableDeclaration(declaration) || declaration.initializer !== literal || !ts.isIdentifier(declaration.name)) return undefined;
    const list = declaration.parent;
    // A plain top-level `const` (no `using` / `await using`), not exported.
    if (!ts.isVariableDeclarationList(list) || (list.flags & ts.NodeFlags.BlockScoped) !== ts.NodeFlags.Const
      || !ts.isVariableStatement(list.parent) || !ts.isSourceFile(list.parent.parent) || exported(list.parent)) return undefined;
    const file = relative(root, module);
    const slot = property.name.text;
    const entry = LOAD_TIME_REFERENCE_ALLOWANCES.find(candidate => candidate.file === file && candidate.name === node.text
      && candidate.container === declaration.name.getText() && candidate.property === slot);
    if (entry === undefined) return undefined;
    // The reason holds only if every other use of the container sits in a function declaration's body: none at load, none exported.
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
    /** Namespace imports of a same-chunk (or elided) barrel: local name → that barrel's cross-chunk exports. */
    const namespaces = new Map<string, { barrel: string; cross: Map<string, string>; all?: string[] }>();
    for (const statement of source.statements) {
      if (!ts.isImportDeclaration(statement) || statement.importClause?.isTypeOnly) continue;
      const dependency = resolveSpecifier(module, (statement.moduleSpecifier as import('typescript').StringLiteral).text);
      if (dependency === undefined) continue;
      const other = chunkOf.get(dependency);
      const clause = statement.importClause;
      const bindings = clause?.namedBindings;
      if (other === undefined || other === file) {
        // A barrel of this chunk (or one Rollup elided) may re-export a binding defined in the other chunk.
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
    /** The members of namespace `local` a use reads: the named ones for `ns.X` / `ns['X']` / `const { X } = ns`, every export when it escapes. */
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
      // Count every member the module reads through a barrel namespace, in functions too, as a cross-chunk import.
      const count = (node: import('typescript').Node): void => {
        if (ts.isTypeNode(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isImportDeclaration(node)) return;
        if (ts.isIdentifier(node) && namespaces.has(node.text) && !isName(node)) for (const member of membersOf(node.text, node)) crossMember(node.text, member);
        ts.forEachChild(node, count);
      };
      count(source);
    }
    if (imported.size === 0 && namespaces.size === 0) continue;
    /** Code that does not run at load: function bodies (unless reached below), types, imports, instance fields. */
    const skipped = (node: import('typescript').Node): boolean => (ts.isFunctionLike(node) && !ts.isClassStaticBlockDeclaration(node))
      || ts.isTypeNode(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isImportDeclaration(node)
      || (ts.isPropertyDeclaration(node) && !node.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.StaticKeyword));
    // Local functions a load-time call runs (`f()`, `new F()`, IIFEs), followed transitively within the module.
    const unwrap = (expression: import('typescript').Expression): import('typescript').Expression => {
      let at = expression;
      while (ts.isParenthesizedExpression(at) || ts.isAsExpression(at) || ts.isSatisfiesExpression(at) || ts.isNonNullExpression(at) || ts.isTypeAssertionExpression(at)) at = at.expression;
      return at;
    };
    const localFunctions = new Map<string, import('typescript').SignatureDeclaration>();
    /** Module-level object literals by binding name, so `o.g()` / `o['g']()` resolve to the function in slot g (u-chunkcalls2). */
    const objects = new Map<string, import('typescript').ObjectLiteralExpression>();
    /** The local functions `o.g` / `o['g']` names for a module-level `o = { … }`; every function member for a computed key. */
    const memberTargets = (expression: import('typescript').Expression): import('typescript').SignatureDeclaration[] | undefined => {
      const at = unwrap(expression);
      if (!ts.isPropertyAccessExpression(at) && !ts.isElementAccessExpression(at)) return undefined;
      const owner = unwrap(at.expression);
      const literal = ts.isIdentifier(owner) ? objects.get(owner.text) : undefined;
      if (literal === undefined) return undefined;
      const argument = ts.isElementAccessExpression(at) ? unwrap(at.argumentExpression) : undefined;
      const key = ts.isPropertyAccessExpression(at) ? at.name.text
        : argument !== undefined && (ts.isStringLiteral(argument) || ts.isNoSubstitutionTemplateLiteral(argument) || ts.isNumericLiteral(argument)) ? argument.text : undefined;
      const targets: import('typescript').SignatureDeclaration[] = [];
      for (const property of literal.properties) {
        const name = property.name === undefined ? undefined
          : ts.isIdentifier(property.name) || ts.isStringLiteral(property.name) || ts.isNumericLiteral(property.name) ? property.name.text : undefined;
        if (key !== undefined && name !== key) continue;
        const target = ts.isPropertyAssignment(property) ? functionOf(property.initializer)
          : ts.isShorthandPropertyAssignment(property) ? localFunctions.get(property.name.text)
            : ts.isMethodDeclaration(property) ? property : undefined;
        if (target !== undefined) targets.push(target);
      }
      return targets;
    };
    /** The local function an expression names: `f`, an inline function, `f.bind(...)` (u-chunkcalls), or `o.g` (u-chunkcalls2). */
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
    /** Every local function an expression may name: all members for `o[k]`, else functionOf's one. */
    const targetsOf = (expression: import('typescript').Expression): (import('typescript').SignatureDeclaration | undefined)[] => memberTargets(expression) ?? [functionOf(expression)];
    const aliases: [name: string, initializer: import('typescript').Expression][] = [];
    for (const statement of source.statements) {
      if (ts.isFunctionDeclaration(statement) && statement.name && statement.body) localFunctions.set(statement.name.text, statement);
      if (ts.isVariableStatement(statement)) for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name) || declaration.initializer === undefined) continue;
        const initializer = unwrap(declaration.initializer);
        if (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer)) localFunctions.set(declaration.name.text, initializer);
        else if (ts.isObjectLiteralExpression(initializer)) objects.set(declaration.name.text, initializer);
        else if (ts.isIdentifier(initializer) || ts.isCallExpression(initializer) || ts.isPropertyAccessExpression(initializer) || ts.isElementAccessExpression(initializer)) aliases.push([declaration.name.text, initializer]);
      }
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
    /** A function passed to a load-time call may run now (`arr.forEach(f)`, `new Promise(f)`, `init({ f })`): conservative. */
    const passedObjects = new Set<string>();
    const followArgument = (argument: import('typescript').Expression): void => {
      const at = unwrap(argument);
      if (ts.isSpreadElement(at)) { followArgument(at.expression); return; }
      // A module-level object passed whole (or spread) may have any of its functions run by the callee (u-chunkcalls2).
      if (ts.isIdentifier(at) && objects.has(at.text) && !localFunctions.has(at.text)) {
        if (passedObjects.has(at.text)) return;
        passedObjects.add(at.text);
        followArgument(objects.get(at.text)!);
        return;
      }
      if (ts.isArrayLiteralExpression(at)) { for (const element of at.elements) followArgument(element); return; }
      if (ts.isObjectLiteralExpression(at)) {
        for (const property of at.properties) {
          if (ts.isPropertyAssignment(property)) followArgument(property.initializer);
          else if (ts.isShorthandPropertyAssignment(property)) follow(localFunctions.get(property.name.text), true);
          else if (ts.isSpreadAssignment(property)) followArgument(property.expression);
          else if (ts.isMethodDeclaration(property)) follow(property, true);
        }
        return;
      }
      for (const target of targetsOf(at)) follow(target, true);
    };
    const reach = (node: import('typescript').Node): void => {
      if (skipped(node)) return;
      if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
        const callee = unwrap(node.expression);
        // `f.call(...)` / `f.apply(...)` run f; `f.bind(...)()` and a stored bound or aliased f resolve through functionOf.
        const viaMethod = ts.isPropertyAccessExpression(callee) && (callee.name.text === 'call' || callee.name.text === 'apply');
        const named = viaMethod ? callee.expression : callee;
        const members = memberTargets(named);
        const indirect = viaMethod || members !== undefined || ts.isCallExpression(callee) || (ts.isIdentifier(callee) && aliasNames.has(callee.text));
        for (const target of members ?? [functionOf(named)]) follow(target, indirect);
        for (const argument of node.arguments ?? []) followArgument(argument);
      }
      ts.forEachChild(node, reach);
    };
    reach(source);
    const visit = (node: import('typescript').Node): void => {
      if (skipped(node)) return;
      if (ts.isIdentifier(node) && imported.has(node.text)) {
        // Any load-time reference is a read: a stored function can still run at load (round 2 of fix-chunkcycle2).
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
  }
  // A chunk-level cycle the scan cannot see at module level proves nothing.
  if (crossImports === 0 && failures.length === 0) failures.push('no cross-chunk value import found in the sourcemapped modules; cannot prove evaluation-safe');
  loadTimeProofCounters.cycles++;
  loadTimeProofCounters.crossImports += crossImports;
  barrelProofCounters.followed += barrelImports;
  namespaceProofCounters.followed += namespaceMembers;
  return { cycle, crossImports, barrelImports, failures };
}

/** Reads only the emitted manifest; returns the chunk count and every static cycle. */
export function staticWholeManifestImportCycles(dist: string): { chunks: number; cycles: string[][]; components: string[][] } {
  const manifest = JSON.parse(readFileSync(resolve(dist, '.vite/manifest.json'), 'utf8')) as Manifest;
  const found = wholeManifestImportCyclesWithComponents(manifest);
  return { chunks: Object.keys(manifest).length, cycles: found.map(entry => entry.cycle), components: found.map(entry => entry.component) };
}

/** Importing each chunk first exercises both sides of cycles hidden by a warm module registry. */
export function chunkEvaluationOrders(manifest: Manifest): ChunkEvaluationOrder[] {
  // Ask's workers are emitted under agent-lazy/; any `.worker.ts` entry is evaluated as a worker, never as the app.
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

/**
 * Concurrent browser contexts. Serial by default: on a loaded machine the pool measured slower than serial
 * (2026-12-05, 508 contexts: 64 s serial vs 155-253 s pooled). Set CHUNK_EVAL_CONCURRENCY after a quiet-machine re-time.
 */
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

/** Runs probes through a bounded worker pool and returns failures in input order so reports stay deterministic. */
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
  const server = createServer((request, response) => {
    const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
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
    response.setHeader('Content-Type', file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : file.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream');
    response.end(body);
  });
  await new Promise<void>((accept, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', accept); });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Chunk evaluation server has no TCP address.');
  const origin = `http://127.0.0.1:${String(address.port)}`;
  let failures: string[] = [];
  try {
    const { chromium } = await import('@playwright/test');
    // Keep Playwright's default headless shell without Metal flags: Metal is slower for short import-only contexts.
    const browser = await chromium.launch({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
    try {
      failures = await evaluateChunkOrders(orders, async (order) => {
        const context = await browser.newContext({ serviceWorkers: 'block' });
        try {
          // No evaluation probe may contact a provider or inherit another probe's local data.
          await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
          const page = await context.newPage();
          const errors = new Set<string>();
          page.on('pageerror', error => errors.add(error.stack ?? error.message));
          await page.goto(origin);
          try {
            // A string keeps vite-node from rewriting browser imports into its SSR loader.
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
          return [...errors];
        } finally { await context.close(); }
      }, concurrency);
    } finally { await browser.close(); }
  } finally { await new Promise<void>((accept, reject) => server.close(error => error ? reject(error) : accept())); }
  console.log(`Chunk evaluation: ${String(orders.length)} fresh-page import orders (concurrency ${String(concurrency)}) in ${((performance.now() - started) / 1000).toFixed(2)}s`);
  if (failures.length) throw new Error(`Production chunk evaluation failed:\n${failures.join('\n')}`);
}

export interface ChunkEvaluationArgs {
  readonly staticOnly: boolean;
  /** `--whole-manifest`: implies static; set only when given, so the old modes parse exactly as before. */
  readonly wholeManifest?: true;
  readonly dist: string;
}

/** `--static-only` falls back to GIMPSHOP_BUILD_OUT_DIR; the full mode keeps its old `argv[2] ?? dist` resolution. */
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

/** Reads only the emitted manifest; no server and no browser. */
export function staticEditorCoreImportCycle(dist: string): string[] | undefined {
  const manifest = JSON.parse(readFileSync(resolve(dist, '.vite/manifest.json'), 'utf8')) as Manifest;
  return editorCoreImportCycle(manifest);
}

export async function runChunkEvaluationCli(
  argv: readonly string[],
  env: NodeJS.ProcessEnv,
  deps: { full: (dist: string) => Promise<void>; log: (line: string) => void } = { full: checkChunkEvaluation, log: line => { console.log(line); } },
  allowList: readonly (readonly string[])[] = EVALUATION_SAFE_IMPORT_CYCLES,
): Promise<number> {
  const args = parseChunkEvaluationArgs(argv, env);
  if (!args.staticOnly) {
    await deps.full(args.dist);
    return 0;
  }
  if (args.wholeManifest) {
    const { chunks, cycles, components } = staticWholeManifestImportCycles(args.dist);
    // The shortest path can be an allow-listed pair while the component holds more chunks (2026-12-12 History TDZ).
    const blocking = cycles.map((cycle, i) => ({ cycle, component: components[i]! })).filter(entry => !isEvaluationSafeCycle(entry.component, allowList));
    if (blocking.length > 0) {
      deps.log(`Static import cycles across the manifest (${String(blocking.length)}):\n${blocking.map(({ cycle, component }) => {
        const extra = component.filter(file => !cycle.includes(file));
        return `${cycle.join(' → ')}${extra.length > 0 ? `\n  same component: ${extra.join(', ')}` : ''}`;
      }).join('\n')}`);
      return 1;
    }
    // Each allowed cycle must still prove itself: no load-time read across it (w-chunkevalproof).
    const started = performance.now();
    const manifest = cycles.length > 0 ? JSON.parse(readFileSync(resolve(args.dist, '.vite/manifest.json'), 'utf8')) as Manifest : {};
    // Prove every chunk of the component, not only the shortest cycle: a read can sit on any edge (fix-chunkcycle2).
    const proofs = await Promise.all(cycles.map(async (cycle, i) => ({ ...await proveCycleLoadTimeSafe(args.dist, manifest, components[i]!), cycle })));
    // The allow-list matches whole components, while the printed path is the shortest cycle: name the component when it is
    // larger, and say when a listed set is present only inside a larger allowed component (u-chunkcalls2: the desktop build
    // printed "agent-ask-draft → agent-run" as allowed and that pair as "not in this build" in the same run).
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
      deps.log(`Allow-listed import cycles read across the cycle while loading:\n${lines.join('\n')}`);
      return 1;
    }
    const allowed = cycles.length > 0 ? ` (${String(cycles.length)} allow-listed evaluation-safe)` : '';
    deps.log(`Chunk evaluation (whole manifest): no static import cycle across ${String(chunks)} chunks${allowed} in ${args.dist}${lines.length > 0 ? `\n${lines.join('\n')}` : ''}`);
    return 0;
  }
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
