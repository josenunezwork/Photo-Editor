// @ts-check
// Path-scoped selection for the script test groups (engine worker, offline pipelines). Vitest's own related
// selection follows imports only; script tests also spawn CLIs, Python helpers and fixtures by path, so this
// graph adds every quoted literal that names an existing file and keeps two folder-wide fallbacks.
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';

const MODULE = /\.(?:[cm]?[jt]sx?|py)$/;
// A whole statement that imports or re-exports types only; the compiler erases it, so it is not a runtime edge. A mixed
// `import { type A, b }` keeps its edge.
const TYPE_ONLY = /\b(?:import|export)\s+type\s+(?:\{[^}]*\}|\*(?:\s+as\s+[\w$]+)?|[\w$]+)\s+from\s*(['"`])[^'"`\n]*\1/g;
const EXTENSIONS = ['.ts', '.tsx', '.mts', '.mjs', '.js', '.json', '/index.ts', '/index.tsx'];
const isTest = (/** @type {string} */ file) => /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(file);
const isProcessTest = (/** @type {string} */ file) => /\.process\.test\.[cm]?[jt]sx?$/.test(file);

/** The top-level pipeline folder (`scripts/<name>/`) of a file, or null for a file outside one. @param {string} file */
export function pipelineFolder(file) {
  const match = /^scripts\/([^/]+)\//.exec(file);
  return match ? `scripts/${match[1]}/` : null;
}

/**
 * Repository files a source names: literal imports (relative, `@/`, `/src/`) with their extension candidates, and, in
 * tests and test helpers, any quoted literal ending in a file extension that exists beside the file or from the
 * repository root (a spawned CLI, a Python helper, a fixture). Type-only imports and re-exports are not edges; a Python
 * file's `import x` / `from x import y` name the sibling modules it loads (see pythonImports). Absent import candidates
 * are kept so a deleted dependency still selects its consumers.
 * @param {string} file @param {string} source @param {string} root
 */
export function referencedFiles(file, source, root) {
  const found = new Set();
  const inside = (/** @type {string} */ path) => path && !path.startsWith('..') && !path.startsWith('/');
  if (file.endsWith('.py')) {
    for (const path of pythonImports(file, source, root)) if (inside(path)) found.add(path);
  } else {
    source = source.replace(TYPE_ONLY, '');
  }
  for (const match of source.matchAll(/['"`]((?:@\/|\.{1,2}\/|\/src\/)[^'"`\s$]+)['"`]/g)) {
    const specifier = match[1].split('?')[0];
    const path = specifier.startsWith('@/') ? `src/${specifier.slice(2)}`
      : specifier.startsWith('/src/') ? specifier.slice(1)
        : relative(root, resolve(root, dirname(file), specifier));
    if (!inside(path)) continue;
    for (const candidate of [path, ...EXTENSIONS.map(extension => path + extension)]) found.add(candidate);
  }
  // Only tests and test helpers start files by path; a source's own path lists (digest and closure inventories, which
  // the mandatory guards read from disk) are not dependencies of the code that imports it. The one exception is a
  // Python program a source starts beside itself by a joined path (`join(here, 'helper.py')`); `new URL('./x.py', …)` is
  // a relative literal above.
  if (!/test/i.test(basename(file))) {
    for (const match of source.matchAll(/\bjoin\(\s*[\w.]+\s*,\s*['"`]([\w-]+\.py)['"`]/g)) {
      const path = relative(root, resolve(root, dirname(file), match[1]));
      if (inside(path) && existsSync(resolve(root, path))) found.add(path);
    }
    return found;
  }
  for (const match of source.matchAll(/['"`]([\w@][\w./@-]*\.(?:[cm]?[jt]sx?|json|py|sh|wasm|onnx|txt|csv|md))['"`]/g)) {
    for (const path of [relative(root, resolve(root, dirname(file), match[1])), relative(root, resolve(root, match[1]))]) {
      if (inside(path) && existsSync(resolve(root, path))) found.add(path);
    }
  }
  return found;
}

/**
 * Repository modules a Python file imports: `import a.b, c as d` and `from a.b import c` resolve to `a/b.py` (and
 * `a/b/__init__.py`, and the submodule `a/b/c.py`) beside the file, where the scripts run with their own folder on the
 * path; leading dots climb from the file's package. Standard-library and installed names resolve to absent files and
 * select nothing. Candidates are kept whether or not they exist, like the module imports above.
 * @param {string} file @param {string} source @param {string} root
 * @returns {string[]}
 */
export function pythonImports(file, source, root) {
  /** @type {string[]} */
  const found = [];
  const here = dirname(file);
  const addModule = (/** @type {string} */ base, /** @type {string} */ dotted) => {
    const path = relative(root, resolve(root, base, ...dotted.split('.')));
    found.push(`${path}.py`, `${path}/__init__.py`);
  };
  for (const match of source.matchAll(/^[ \t]*import[ \t]+([\w. \t,]+)/gm)) {
    for (const part of match[1].split(',')) {
      const name = part.trim().split(/\s+/)[0];
      if (/^[A-Za-z_][\w.]*$/.test(name)) addModule(here, name);
    }
  }
  for (const match of source.matchAll(/^[ \t]*from[ \t]+(\.*)([\w.]*)[ \t]+import[ \t]+\(?([\w \t,]*)/gm)) {
    const [, dots, name, names] = match;
    const base = dots.length > 1 ? join(here, ...Array(dots.length - 1).fill('..')) : here;
    if (name) addModule(base, name);
    for (const part of names.split(',')) {
      const imported = part.trim().split(/\s+/)[0];
      if (/^[A-Za-z_]\w*$/.test(imported)) addModule(base, name ? `${name}.${imported}` : imported);
    }
  }
  return found;
}

/**
 * Select the script tests a change can affect.
 * - A test whose reference closure reaches a changed file runs.
 * - Process tests (`*.process.test.*`) in every pipeline folder whose code reaches a changed file run, because they
 *   start that code by a path the graph may not see.
 * - A changed file no candidate test reaches selects every candidate test in its own pipeline folder and in the
 *   folders of the code that reaches it (computed paths, directory reads, Python no test names or imports).
 * @param {{ tests: string[], changed: string[], sources?: string[], root: string }} input
 *   tests: candidate test files; sources: non-test files of the groups (seeds for folder ownership)
 * @returns {{ selected: string[], reasons: Map<string, string> }}
 */
export function relatedScriptTests({ tests, changed, sources = [], root }) {
  /** @type {Map<string, Set<string>>} */
  const edges = new Map();
  const pending = [...tests, ...sources];
  for (let file; (file = pending.pop()) !== undefined;) {
    if (edges.has(file)) continue;
    const absolute = resolve(root, file);
    const readable = MODULE.test(file) && existsSync(absolute);
    const next = readable ? referencedFiles(file, readFileSync(absolute, 'utf8'), root) : new Set();
    edges.set(file, next);
    for (const target of next) if (!edges.has(target) && existsSync(resolve(root, target))) pending.push(target);
  }
  /** @type {Map<string, string[]>} */
  const reverse = new Map();
  for (const [from, targets] of edges) for (const target of targets) {
    if (!reverse.has(target)) reverse.set(target, []);
    reverse.get(target)?.push(from);
  }
  const candidates = new Set(tests);
  /** @type {Map<string, string>} */
  const reasons = new Map();
  const add = (/** @type {string} */ test, /** @type {string} */ reason) => { if (candidates.has(test) && !reasons.has(test)) reasons.set(test, reason); };
  const inFolders = (/** @type {Set<string>} */ folders, /** @type {(file: string) => boolean} */ keep) => tests.filter(test => keep(test) && folders.has(pipelineFolder(test) ?? ''));
  for (const file of changed) {
    const ancestors = new Set([file]);
    const queue = [file];
    for (let current; (current = queue.pop()) !== undefined;) for (const parent of reverse.get(current) ?? []) {
      if (!ancestors.has(parent)) { ancestors.add(parent); queue.push(parent); }
    }
    const reachingTests = [...ancestors].filter(path => candidates.has(path));
    for (const test of reachingTests) add(test, `references ${file}`);
    const folders = new Set([...ancestors].filter(path => !isTest(path)).map(pipelineFolder).filter(folder => folder !== null));
    for (const test of inFolders(folders, isProcessTest)) add(test, `process test beside code that reaches ${file}`);
    if (!reachingTests.length) for (const test of inFolders(folders, () => true)) add(test, `no test references ${file}; its folder runs`);
  }
  return { selected: [...reasons.keys()].sort(), reasons };
}
