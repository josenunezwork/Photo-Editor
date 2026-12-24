// Finds shipped code that a set of emitted chunks holds but can never run by itself: declarations in install-precached
// chunks that only on-demand chunks reach. The chunk-level orphan fence in check-bundle-budget.ts cannot see these,
// because the chunk around them is live. It reads the emitted JS, so it measures what an install really stores.

import { basename, posix } from 'node:path';
import { parseAst } from 'vite';
import { decodeVlqSegment } from './source-map-segments';

type Node = { type: string; start: number; end: number; [key: string]: unknown };

/** What one top-level declaration or statement names. */
interface TopLevelCode {
  readonly start: number;
  readonly end: number;
  /** Where its name is written, which is what the source map names. */
  readonly namedAt: number;
  readonly names: readonly string[];
  /** Runs whenever the chunk is loaded; a declaration counts as live only when something names it. */
  readonly runsOnLoad: boolean;
  readonly refs: readonly string[];
  /** Imports by `import()`, with the exports the caller reads, or `*`. */
  readonly dynamicImports: readonly { readonly specifier: string; readonly names: readonly string[] | '*' }[];
  /** Emitted files named in a string, such as a worker URL. */
  readonly files: readonly string[];
}

interface ParsedChunk {
  readonly code: readonly TopLevelCode[];
  readonly byName: ReadonlyMap<string, readonly number[]>;
  readonly imports: ReadonlyMap<string, { readonly specifier: string; readonly name: string }>;
  readonly exports: ReadonlyMap<string, { readonly local: string } | { readonly specifier: string; readonly name: string }>;
  readonly staticSpecifiers: readonly string[];
}

const isNode = (value: unknown): value is Node => typeof value === 'object' && value !== null && typeof (value as Node).type === 'string';
const isFunction = (node: Node): boolean => /^(?:FunctionDeclaration|FunctionExpression|ArrowFunctionExpression)$/u.test(node.type);
const childrenOf = (node: Node): Node[] => Object.values(node).flatMap((value) => Array.isArray(value) ? value.filter(isNode) : isNode(value) ? [value] : []);
const nameOf = (node: Node): string => String(node.name ?? node.value);

function patternNames(pattern: Node | null, out: string[]): void {
  if (!pattern) return;
  if (pattern.type === 'Identifier') out.push(nameOf(pattern));
  else if (pattern.type === 'ObjectPattern') for (const property of pattern.properties as Node[]) patternNames((property.type === 'RestElement' ? property.argument : property.value) as Node, out);
  else if (pattern.type === 'ArrayPattern') for (const element of pattern.elements as (Node | null)[]) patternNames(element, out);
  else if (pattern.type === 'AssignmentPattern') patternNames(pattern.left as Node, out);
  else if (pattern.type === 'RestElement') patternNames(pattern.argument as Node, out);
}

/** `let`, `const`, `class` and `function` names a block declares itself. */
function blockNames(statements: readonly Node[]): string[] {
  const out: string[] = [];
  for (const statement of statements) {
    if (statement.type === 'VariableDeclaration') for (const declarator of statement.declarations as Node[]) patternNames(declarator.id as Node, out);
    else if ((statement.type === 'FunctionDeclaration' || statement.type === 'ClassDeclaration') && isNode(statement.id)) out.push(nameOf(statement.id));
  }
  return out;
}

/** `var` names anywhere in a function body, stopping at nested functions. */
function varNames(node: Node, out: string[]): void {
  if (node.type === 'VariableDeclaration' && node.kind === 'var') for (const declarator of node.declarations as Node[]) patternNames(declarator.id as Node, out);
  for (const child of childrenOf(node)) if (!isFunction(child)) varNames(child, out);
}

const EMITTED_JS_BASENAME = /[A-Za-z0-9_.-]+-[A-Za-z0-9_-]{8}\.js/gu;

/** The exports a caller of `import()` reads: `.then(e => e.a)`, `.then(({ a }) => ...)` or `const { a } = await ...`. */
function dynamicImportNames(node: Node, parents: readonly Node[]): readonly string[] | '*' {
  const parent = parents.at(-1);
  const pattern = (target: Node): readonly string[] | '*' => {
    if (target.type !== 'ObjectPattern' || (target.properties as Node[]).some((property) => property.type === 'RestElement' || property.computed === true)) return '*';
    return (target.properties as Node[]).map((property) => nameOf(property.key as Node));
  };
  if (parent?.type === 'MemberExpression' && parent.object === node && nameOf(parent.property as Node) === 'then') {
    const call = parents.at(-2);
    const callback = call?.type === 'CallExpression' ? (call.arguments as Node[])[0] : undefined;
    const parameter = callback && isFunction(callback) ? (callback.params as Node[])[0] : undefined;
    if (!callback || !parameter) return '*';
    if (parameter.type !== 'Identifier') return pattern(parameter);
    const body = callback.body as Node;
    return body.type === 'MemberExpression' && body.computed !== true && nameOf(body.object as Node) === nameOf(parameter)
      ? [nameOf(body.property as Node)] : '*';
  }
  const grandparent = parents.at(-2);
  if (parent?.type === 'AwaitExpression' && grandparent?.type === 'VariableDeclarator') return pattern(grandparent.id as Node);
  return '*';
}

function readTopLevelCode(node: Node, names: readonly string[], runsOnLoad: boolean, topNames: ReadonlySet<string>): TopLevelCode {
  const refs = new Set<string>();
  const files = new Set<string>();
  const dynamicImports: TopLevelCode['dynamicImports'][number][] = [];
  const parents: Node[] = [];
  const visit = (current: Node, scopes: readonly ReadonlySet<string>[]): void => {
    if (current.type === 'Identifier') {
      const name = nameOf(current);
      if (topNames.has(name) && !scopes.some((scope) => scope.has(name))) refs.add(name);
      return;
    }
    if (current.type === 'Literal' || current.type === 'TemplateElement') {
      const text = current.type === 'Literal' ? current.value : (current.value as unknown as { raw: string }).raw;
      if (typeof text === 'string') for (const file of text.match(EMITTED_JS_BASENAME) ?? []) files.add(file);
      return;
    }
    if (current.type === 'ImportExpression' && isNode(current.source) && typeof current.source.value === 'string') {
      dynamicImports.push({ specifier: current.source.value, names: dynamicImportNames(current, parents) });
      return;
    }
    let inner = scopes;
    if (isFunction(current)) {
      const own: string[] = [];
      for (const parameter of current.params as Node[]) patternNames(parameter, own);
      if (current.type === 'FunctionExpression' && isNode(current.id)) own.push(nameOf(current.id));
      varNames(current.body as Node, own);
      inner = [...scopes, new Set(own)];
    } else if (current.type === 'BlockStatement' || current.type === 'StaticBlock') inner = [...scopes, new Set(blockNames(current.body as Node[]))];
    else if (current.type === 'SwitchStatement') inner = [...scopes, new Set((current.cases as Node[]).flatMap((entry) => blockNames(entry.consequent as Node[])))];
    else if (/^For(?:In|Of)?Statement$/u.test(current.type)) {
      const head = (current.init ?? current.left) as Node | null;
      if (head?.type === 'VariableDeclaration') inner = [...scopes, new Set(blockNames([head]))];
    } else if (current.type === 'CatchClause') {
      const own: string[] = [];
      patternNames(current.param as Node | null, own);
      inner = [...scopes, new Set(own)];
    } else if (current.type === 'ClassExpression' && isNode(current.id)) inner = [...scopes, new Set([nameOf(current.id)])];
    parents.push(current);
    for (const [key, value] of Object.entries(current)) {
      if (key === 'property' && current.type === 'MemberExpression' && current.computed !== true) continue;
      if (key === 'key' && current.computed !== true) continue;
      if (key === 'label') continue;
      if (Array.isArray(value)) { for (const child of value) if (isNode(child)) visit(child, inner); }
      else if (isNode(value)) visit(value, inner);
    }
    parents.pop();
  };
  visit(node, []);
  return { start: node.start, end: node.end, namedAt: isNode(node.id) ? node.id.start : node.start, names, runsOnLoad, refs: [...refs].filter((name) => !names.includes(name)), dynamicImports, files: [...files] };
}

function parseChunk(source: string): ParsedChunk {
  const body = (parseAst(source) as unknown as { body: Node[] }).body;
  const imports = new Map<string, { specifier: string; name: string }>();
  const exports = new Map<string, { local: string } | { specifier: string; name: string }>();
  const staticSpecifiers: string[] = [];
  const declarations: { node: Node; names: string[]; runsOnLoad: boolean }[] = [];
  const declare = (statement: Node): string[] => {
    if (statement.type !== 'VariableDeclaration') {
      const names = isNode(statement.id) ? [nameOf(statement.id)] : [];
      declarations.push({ node: statement, names, runsOnLoad: names.length === 0 });
      return names;
    }
    return (statement.declarations as Node[]).flatMap((declarator) => {
      const names: string[] = [];
      patternNames(declarator.id as Node, names);
      declarations.push({ node: declarator, names, runsOnLoad: false });
      return names;
    });
  };
  for (const statement of body) {
    const specifier = isNode(statement.source) ? String(statement.source.value) : null;
    if (specifier !== null) staticSpecifiers.push(specifier);
    if (statement.type === 'ImportDeclaration') {
      for (const entry of statement.specifiers as Node[]) {
        const name = entry.type === 'ImportSpecifier' ? nameOf(entry.imported as Node) : entry.type === 'ImportDefaultSpecifier' ? 'default' : '*';
        imports.set(nameOf(entry.local as Node), { specifier: specifier!, name });
      }
    } else if (statement.type === 'ExportNamedDeclaration') {
      if (isNode(statement.declaration)) for (const name of declare(statement.declaration)) exports.set(name, { local: name });
      for (const entry of statement.specifiers as Node[]) {
        const local = nameOf(entry.local as Node);
        exports.set(nameOf(entry.exported as Node), specifier === null ? { local } : { specifier, name: local });
      }
    } else if (statement.type === 'ExportDefaultDeclaration') {
      const names = declare(statement.declaration as Node);
      const local = names[0] ?? '*default*';
      if (names.length === 0) declarations[declarations.length - 1] = { node: statement.declaration as Node, names: [local], runsOnLoad: false };
      exports.set('default', { local });
    } else if (statement.type === 'ExportAllDeclaration') continue;
    else if (statement.type === 'FunctionDeclaration' || statement.type === 'ClassDeclaration' || statement.type === 'VariableDeclaration') declare(statement);
    else declarations.push({ node: statement, names: [], runsOnLoad: true });
  }
  const topNames = new Set([...imports.keys(), ...declarations.flatMap((entry) => entry.names)]);
  const code = declarations.map(({ node, names, runsOnLoad }) => {
    const text = source.slice(node.start, Math.min(node.end, node.start + 120));
    // `Name.displayName = "..."` belongs to Name: it alone does not keep Name in use.
    const target = /^([\w$]+)\.displayName=/u.exec(text)?.[1];
    if (runsOnLoad && target !== undefined && declarations.some((entry) => entry.names.includes(target))) return readTopLevelCode(node, [target], false, topNames);
    // Vite's preload list names every chunk a dynamic import will need; the import itself is followed instead.
    if (names.includes('__vite__mapDeps')) return { start: node.start, end: node.end, namedAt: node.start, names, runsOnLoad: true, refs: [], dynamicImports: [], files: [] };
    return readTopLevelCode(node, names, runsOnLoad, topNames);
  });
  const byName = new Map<string, number[]>();
  code.forEach((entry, index) => { for (const name of entry.names) byName.set(name, [...(byName.get(name) ?? []), index]); });
  return { code, byName, imports, exports, staticSpecifiers };
}

/** The source file and original name at a position of an emitted chunk, read from its hidden source map. */
function sourceLookup(source: string, mapJson: string): (position: number) => { source: string; name: string | null } | null {
  const map = JSON.parse(mapJson) as { sources?: string[]; names?: string[]; mappings?: string };
  const sources = (map.sources ?? []).map((entry) => entry.replace(/^(?:\.\.\/)+/u, ''));
  const starts: number[] = [];
  const owners: number[] = [];
  const names: number[] = [];
  let lineStart = 0;
  let owner = 0;
  let name = 0;
  for (const line of String(map.mappings ?? '').split(';')) {
    let column = 0;
    for (const segment of line.split(',')) {
      if (segment === '') continue;
      const fields = decodeVlqSegment(segment);
      column += fields[0] ?? 0;
      if (fields.length < 4) continue;
      owner += fields[1] ?? 0;
      name += fields[4] ?? 0;
      names.push(fields.length > 4 ? name : -1);
      starts.push(lineStart + column);
      owners.push(owner);
    }
    const next = source.indexOf('\n', lineStart);
    if (next < 0) break;
    lineStart = next + 1;
  }
  return (position) => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (starts[middle]! <= position) low = middle; else high = middle - 1;
    }
    const from = starts.length === 0 || starts[low]! > position ? undefined : sources[owners[low]!];
    return from === undefined ? null : { source: from, name: map.names?.[names[low]!] ?? null };
  };
}

interface UnreachedCode {
  readonly chunk: string;
  /** Original name from the source map, or the emitted one. */
  readonly name: string;
  readonly bytes: number;
  /** Repository path from the source map, or null without one. */
  readonly source: string | null;
  /** Start of the emitted text, to find the declaration by. */
  readonly text: string;
}

interface UnreachedCodeInput {
  /** Every emitted JS file by dist path. */
  readonly artifacts: Readonly<Record<string, string>>;
  /** The chunks that are present: install-precached files, or the start-up set. */
  readonly present: ReadonlySet<string>;
  readonly entries: readonly string[];
  /** Follow `import()` and worker URLs into other present chunks. Off for the start-up set, which asks what runs without them. */
  readonly followFirstUse?: boolean;
  readonly sourceMap?: (path: string) => string | null;
}

/** Every declaration in the present chunks that nothing starting from the entries names, largest first. */
export function findUnreachedCode({ artifacts, present, entries, followFirstUse = true, sourceMap }: UnreachedCodeInput): UnreachedCode[] {
  const chunks = new Map<string, ParsedChunk>();
  for (const path of present) if (path in artifacts) chunks.set(path, parseChunk(artifacts[path]!));
  const byBasename = new Map([...chunks.keys()].map((path) => [basename(path), path]));
  const resolveFrom = (path: string, specifier: string): string => posix.normalize(posix.join(posix.dirname(path), specifier));

  const loaded = new Set<string>();
  const live = new Map([...chunks.keys()].map((path) => [path, new Set<number>()]));
  const queue: [string, number][] = [];
  const mark = (path: string, index: number): void => {
    const marked = live.get(path)!;
    if (marked.has(index)) return;
    marked.add(index);
    queue.push([path, index]);
  };
  const load = (path: string): void => {
    const pending = [path];
    while (pending.length > 0) {
      const current = pending.pop()!;
      const chunk = chunks.get(current);
      if (!chunk || loaded.has(current)) continue;
      loaded.add(current);
      chunk.code.forEach((entry, index) => { if (entry.runsOnLoad) mark(current, index); });
      pending.push(...chunk.staticSpecifiers.map((specifier) => resolveFrom(current, specifier)));
    }
  };
  const useLocal = (path: string, name: string): void => {
    const chunk = chunks.get(path)!;
    const imported = chunk.imports.get(name);
    if (imported) useExport(resolveFrom(path, imported.specifier), imported.name);
    for (const index of chunk.byName.get(name) ?? []) mark(path, index);
  };
  const useExport = (path: string, name: string): void => {
    const chunk = chunks.get(path);
    if (!chunk) return;
    if (name === '*') { for (const exported of chunk.exports.keys()) useExport(path, exported); return; }
    const target = chunk.exports.get(name);
    if (!target) return;
    if ('local' in target) useLocal(path, target.local); else useExport(resolveFrom(path, target.specifier), target.name);
  };

  for (const entry of entries) { load(entry); useExport(entry, '*'); }
  while (queue.length > 0) {
    const [path, index] = queue.pop()!;
    const entry = chunks.get(path)!.code[index]!;
    for (const name of entry.refs) useLocal(path, name);
    if (!followFirstUse) continue;
    for (const { specifier, names } of entry.dynamicImports) {
      const target = resolveFrom(path, specifier);
      load(target);
      if (names === '*') useExport(target, '*'); else for (const name of names) useExport(target, name);
    }
    for (const file of entry.files) {
      const target = byBasename.get(file);
      if (target !== undefined) { load(target); useExport(target, '*'); }
    }
  }

  const unreached: UnreachedCode[] = [];
  for (const [path, chunk] of chunks) {
    const map = sourceMap?.(path) ?? null;
    const lookup = map === null ? null : sourceLookup(artifacts[path]!, map);
    chunk.code.forEach((entry, index) => {
      if (live.get(path)!.has(index)) return;
      const text = artifacts[path]!.slice(entry.start, entry.end);
      const origin = lookup?.(entry.namedAt) ?? null;
      unreached.push({ chunk: path, name: origin?.name ?? entry.names.join(','), bytes: new TextEncoder().encode(text).length, source: origin?.source ?? null, text: text.slice(0, 160) });
    });
  }
  return unreached.sort((left, right) => right.bytes - left.bytes);
}

// ── The guard ────────────────────────────────────────────────────────────────

/** Installed bytes of one source file that no offline code reaches. */
export interface OfflineDeadCode {
  readonly source: string;
  readonly bytes: number;
  readonly names: readonly string[];
  readonly chunks: readonly string[];
}

export interface OfflineDeadCodeAllowance {
  readonly source: string;
  /** Minified bytes this source may hold. Lower it when the number falls; never raise it to pass. */
  readonly bytes: number;
  readonly reason: string;
}

const LOOK_IDENTITY = 'The saved-Look digest covers this file, so splitting it needs a digest declaration (scripts/methodLocalDigest/README.md).';

const BRIDGE_HALF = 'Installed code reads one half; the other serves the automation bridge and Ask, whose chunks are stored in the background and run offline from then on. A split would free it.';

/** Reviewed sources whose unreached half stays installed. */
export const OFFLINE_DEAD_CODE_ALLOWANCES: readonly OfflineDeadCodeAllowance[] = Object.freeze([
  { source: 'src/lib/library/creativeCompanionActions.ts', bytes: 5_100, reason: 'Deletes saved companion data. It stays installed so clearing never waits for the network.' },
  { source: 'src/lib/pixelOps/filtersWasm.ts', bytes: 4_300, reason: LOOK_IDENTITY },
  { source: 'src/lib/image/encodedDimensions.ts', bytes: 3_900, reason: LOOK_IDENTITY },
  { source: 'src/lib/image/plainPng.ts', bytes: 3_700, reason: LOOK_IDENTITY },
  { source: 'node_modules/fflate/esm/browser.js', bytes: 2_900, reason: 'One package file: tile storage needs its deflate half at start-up, and a file cannot span two chunks.' },
  { source: 'src/lib/library/libraryDb.ts', bytes: 2_500, reason: 'Owns the library database. Its unreached exports share the private transaction helpers of the reached ones.' },
  { source: 'src/lib/automation/project/jobs/projectMethodTypes.ts', bytes: 2_100, reason: LOOK_IDENTITY },
  { source: 'src/lib/image/tiffIcc.ts', bytes: 1_600, reason: LOOK_IDENTITY },
  { source: 'src/engine/ops/edgeSafeDetail.ts', bytes: 1_500, reason: LOOK_IDENTITY },
  { source: 'src/lib/library/projectGridDerivativeStore.ts', bytes: 1_200, reason: 'Its reader and writer share one database definition with the deletion the installed app runs.' },
  { source: 'src/lib/automation/project/aiTreatmentPlan.ts', bytes: 9_700, reason: BRIDGE_HALF },
  { source: 'src/ui/automation/applyRecordedSteps/projectAutomationModel.ts', bytes: 4_300, reason: BRIDGE_HALF },
  { source: 'src/lib/library/projectPhotoTriage.ts', bytes: 3_100, reason: BRIDGE_HALF },
  { source: 'src/lib/automation/recipe/recipeStorage.ts', bytes: 2_200, reason: BRIDGE_HALF },
  { source: 'src/lib/automation/recipe/recipeVariables.ts', bytes: 2_000, reason: BRIDGE_HALF },
  { source: 'src/lib/automation/recipe/editorCommands.ts', bytes: 1_800, reason: BRIDGE_HALF },
  { source: 'src/lib/wholeLayerFilterParams.ts', bytes: 1_200, reason: BRIDGE_HALF },
  { source: 'src/lib/automation/recipe/recipeValidation.ts', bytes: 1_100, reason: BRIDGE_HALF },
]);

/** One source file above this fails: split it, and pin the unreached part beside the on-demand code that calls it. */
export const OFFLINE_DEAD_CODE_SOURCE_BYTES = 1_000;
/** All smaller remains together, so waste cannot build up in pieces too small to name. */
export const OFFLINE_DEAD_CODE_SMALL_TOTAL_BYTES = 50_000;

export function findOfflineDeadCode({ artifacts, precached, indexHtml, startedByWorkerCode, sourceMap }: {
  readonly artifacts: Readonly<Record<string, string>>;
  readonly precached: readonly string[];
  readonly indexHtml: string;
  /** Hash-free paths of installed chunks that start through a file name no emitted reference spells out. */
  readonly startedByWorkerCode: readonly string[];
  readonly sourceMap: (path: string) => string | null;
}): OfflineDeadCode[] {
  const paths = precached.map((url) => url.replace(/\\/gu, '/').replace(/^\.?\/+/u, '')).filter((path) => path.endsWith('.js') && path in artifacts);
  const named = new Set(indexHtml.match(EMITTED_JS_BASENAME) ?? []);
  const entries = paths.filter((path) => named.has(basename(path)) && indexHtml.includes(`src="./${path}"`)
    || startedByWorkerCode.includes(path.replace(/-[\w-]{8}\.js$/u, '')));
  const bySource = new Map<string, { bytes: number; names: string[]; chunks: Set<string> }>();
  for (const code of findUnreachedCode({ artifacts, present: new Set(paths), entries, sourceMap })) {
    const source = code.source ?? code.chunk;
    const total = bySource.get(source) ?? { bytes: 0, names: [], chunks: new Set<string>() };
    total.bytes += code.bytes;
    total.names.push(code.name);
    total.chunks.add(code.chunk);
    bySource.set(source, total);
  }
  return [...bySource].map(([source, { bytes, names, chunks }]) => ({ source, bytes, names, chunks: [...chunks].sort() }))
    .sort((left, right) => right.bytes - left.bytes || left.source.localeCompare(right.source));
}

export function evaluateOfflineDeadCode(
  found: readonly OfflineDeadCode[],
  allowances: readonly OfflineDeadCodeAllowance[] = OFFLINE_DEAD_CODE_ALLOWANCES,
): string[] {
  const allowed = new Map(allowances.map((allowance) => [allowance.source, allowance.bytes]));
  const errors: string[] = [];
  let small = 0;
  for (const { source, bytes, names, chunks } of found) {
    const limit = allowed.get(source) ?? OFFLINE_DEAD_CODE_SOURCE_BYTES;
    if (bytes > limit) {
      errors.push(
        `Installed code only on-demand chunks reach: ${source} holds ${bytes.toString()} minified bytes in ${chunks.join(', ')} (limit ${limit.toString()}): ${names.slice(0, 6).join(', ')}. Every install stores them and nothing offline can run them. Move them to a file of their own and pin it into the on-demand chunk that calls them (MANUAL_CHUNK_SOURCE_PINS).`,
      );
    } else if (!allowed.has(source)) small += bytes;
  }
  if (small > OFFLINE_DEAD_CODE_SMALL_TOTAL_BYTES) {
    errors.push(
      `Small pieces of installed code only on-demand chunks reach total ${small.toString()} minified bytes (limit ${OFFLINE_DEAD_CODE_SMALL_TOTAL_BYTES.toString()}). Largest: ${found.filter((entry) => !allowed.has(entry.source)).slice(0, 8).map((entry) => `${entry.source} ${entry.bytes.toString()}`).join(', ')}.`,
    );
  }
  for (const { source } of allowances) {
    if (!found.some((entry) => entry.source === source)) errors.push(`${source} no longer holds unreached installed code: delete its entry in OFFLINE_DEAD_CODE_ALLOWANCES.`);
  }
  return errors;
}
