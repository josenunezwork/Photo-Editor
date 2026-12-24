#!/usr/bin/env node
// @ts-check
// Says, without a build, which import pulls later code into start-up or makes two chunks load each other.
//   node scripts/gate/boundary.mjs [base] [commit]     base defaults to origin/main; commit to the files on disk
//
// The build puts each pinned file (`manualChunkForPinnedSource` in vite.config.ts) in its chunk and places the rest by
// who can reach them. This repeats that placement from the static imports alone, for the branch and for the commit it
// left the base at, and reports only what the branch added: two harmless loops the real build does not have are on every
// tree. It models the standalone build and only our own files, and it counts no compressed bytes: the bundle budget does.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, posix, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { transform, build } from 'esbuild';

/**
 * @typedef {{ start: number, end: number, name?: string, dynamic: boolean }} Specifier
 * @typedef {{ from: string, names: string[] }} Named the file or specifier, and the names read from it ('*' for all, '!' for none)
 * @typedef {{ named: Named[], stars: string[], passes: Map<string, [string, string]>, own: Set<string>, later: string[], bytes: number }} Parsed
 * @typedef {{ now: Map<string, string>, later: string[], bytes: number }} Module `now`: each file it needs at once, and the specifier that names it
 * @typedef {{ files: Set<string>, read: (files: string[]) => Map<string, string> }} Tree
 * @typedef {{ from: string, to: string }} Import
 * @typedef {{ tree: Tree, entry: string, modules: Map<string, Module>, chunkOf: Map<string, string>, pinned: Set<string>, onDemand: Set<string>, links: Map<string, Map<string, Import[]>>, start: Set<string> }} Layout
 */

/** `import * as x`, or every name at once. */
const ALL = '*';
/** An import for its side effects. */
const NOTHING = '!';
const ENDINGS = ['', '.ts', '.tsx', '.mts', '.js', '.mjs', '.jsx', '.json', '/index.ts', '/index.tsx'];
/** The product's build constants, so code the build drops brings no imports. */
const DEFINE = {
  'import.meta.env.DEV': 'false',
  'import.meta.env.VITE_HOSTED_ACCESS_ENABLED': 'undefined',
  __AGENTIC_PROVIDERS__: 'false',
  __LOCAL_AI_COMPANION__: 'false',
  __LOCAL_MCP_INBOX__: 'false',
};
const FIX = 'Fix: move the shared helper to its own file and import that';

const require = createRequire(import.meta.url);
// vitest's own dependency, reached through it because this repo does not name it.
const lexer = createRequire(require.resolve('vitest/package.json'))('es-module-lexer');

/** @param {string} root @param {string[]} args @param {string} [input] */
function git(root, args, input) {
  const child = spawnSync('git', args, { cwd: root, input, maxBuffer: 1024 * 1024 * 1024 });
  if (child.status !== 0) throw new Error(`git ${args[0]}: ${child.stderr.toString().trim()}`);
  return child.stdout;
}
const names = (/** @type {Buffer} */ list) => new Set(list.toString().split('\0').filter(Boolean));

/** @param {string} root @returns {Tree} */
function diskTree(root) {
  return {
    files: names(git(root, ['ls-files', '-z', '-co', '--exclude-standard'])),
    read: files => new Map(files.map(file => [file, readFileSync(join(root, file), 'utf8')])),
  };
}

/** @param {string} root @param {string} commit @returns {Tree} */
function commitTree(root, commit) {
  return {
    files: names(git(root, ['ls-tree', '-r', '--name-only', '-z', commit])),
    read: files => {
      const out = git(root, ['cat-file', '--batch'], files.map(file => `${commit}:${file}\n`).join(''));
      const texts = new Map();
      let at = 0;
      for (const file of files) {
        const head = out.indexOf('\n', at), size = Number(out.toString('utf8', at, head).split(' ')[2]);
        texts.set(file, out.toString('utf8', head + 1, head + 1 + size));
        at = head + 1 + size + 1;
      }
      return texts;
    },
  };
}

/** A repo file; the specifier itself for a package; null for a worker, a raw file or one that is not there.
 * @param {Tree} tree @param {string} from @param {string} specifier */
function target(tree, from, specifier) {
  const path = specifier.startsWith('@/') ? `src/${specifier.slice(2)}` : specifier.startsWith('/src/') ? specifier.slice(1)
    : specifier.startsWith('.') ? posix.join(posix.dirname(from), specifier) : null;
  if (path === null) return specifier;
  if (path.includes('?')) return null;
  const ending = ENDINGS.find(end => tree.files.has(path + end));
  return ending === undefined ? null : path + ending;
}

/** By text, so a file the branch did not touch is read once for both trees. @type {Map<string, Promise<Parsed>>} */
const parsedTexts = new Map();
/** @param {string} file @param {string} text */
function parse(file, text) {
  const key = `${file.endsWith('x')}${text}`;
  const known = parsedTexts.get(key);
  if (known) return known;
  const parsed = parseText(file, text);
  parsedTexts.set(key, parsed);
  return parsed;
}

/** @param {string} file @param {string} text @returns {Promise<Parsed>} */
async function parseText(file, text) {
  /** @type {Parsed} */
  const out = { named: [], stars: [], passes: new Map(), own: new Set(), later: [], bytes: text.length };
  if (!/\.[cm]?[jt]sx?$/.test(file)) return out;
  // Drops types and dead branches, and prints every import and export in one shape.
  const { code } = await transform(text, { loader: file.endsWith('x') ? 'tsx' : 'ts', jsx: 'automatic', target: 'esnext', minify: true, define: DEFINE, logLevel: 'silent' });
  out.bytes = code.length;
  let rest = '', from = 0;
  for (const found of lexer.parse(code)[0]) {
    if (!found.n) continue;
    if (found.d >= 0) out.later.push(found.n);
    if (found.d !== -1) continue;
    const statement = code.slice(found.ss, found.se);
    rest += code.slice(from, found.ss);
    from = found.se;
    const pairs = (/\{([^}]*)\}/.exec(statement)?.[1] ?? '').split(',').filter(Boolean).map(name => name.trim().split(/\s+as\s+/));
    if (/^export\s*\*\s*from/.test(statement)) out.stars.push(found.n);
    else if (statement.startsWith('export')) {
      for (const [name, as] of pairs) out.passes.set(as ?? name, [found.n, name]);
      if (/^export\s*\*/.test(statement)) out.named.push({ from: found.n, names: [ALL] });
    } else {
      const read = pairs.map(([name]) => name);
      if (/\*\s*as/.test(statement)) read.push(ALL);
      if (/^import\s*[\w$]+\s*(?:,|from)/.test(statement)) read.push('default');
      out.named.push({ from: found.n, names: read.length ? read : [NOTHING] });
    }
  }
  rest += code.slice(from);
  for (const [, list] of rest.matchAll(/export\{([^}]*)\}/g)) for (const name of list.split(',')) out.own.add(name.trim().split(/\s+as\s+/).at(-1) ?? '');
  for (const [, name] of rest.matchAll(/export (?:async )?(?:const|let|var|function\*?|class) ?([\w$]+)/g)) out.own.add(name);
  return out;
}

/** Every file the page can reach, from its entry. @param {Tree} tree @param {string} entry */
async function readModules(tree, entry) {
  /** @type {Map<string, Parsed>} */
  const parsed = new Map();
  for (let next = [entry]; next.length;) {
    const texts = tree.read(next);
    const read = await Promise.all(next.map(async file => /** @type {const} */ ([file, await parse(file, texts.get(file) ?? '')])));
    /** @type {Set<string>} */
    const found = new Set();
    for (const [file, module] of read) {
      parsed.set(file, module);
      for (const specifier of [...module.named.map(one => one.from), ...module.stars, ...[...module.passes.values()].map(([from]) => from), ...module.later]) {
        const to = target(tree, file, specifier);
        if (to && tree.files.has(to)) found.add(to);
      }
    }
    next = [...found].filter(file => !parsed.has(file));
  }

  /** The file that defines a name: the build skips a file that only passes it on.
   * @param {string} file @param {string} name @param {Set<string>} seen @returns {string} */
  const home = (file, name, seen) => {
    const module = parsed.get(file);
    if (!module || seen.has(file)) return file;
    seen.add(file);
    const passed = module.passes.get(name);
    if (passed) {
      const to = target(tree, file, passed[0]);
      return to ? home(to, passed[1], seen) : file;
    }
    if (module.own.has(name)) return file;
    for (const star of module.stars) {
      const to = target(tree, file, star);
      const at = to && home(to, name, new Set(seen));
      if (at && parsed.get(at)?.own.has(name)) return at;
    }
    return file;
  };
  /** @type {Map<string, Module>} */
  const modules = new Map();
  for (const [file, module] of parsed) {
    /** @type {Map<string, string>} */
    const now = new Map();
    for (const { from, names: read } of module.named) {
      const direct = target(tree, file, from);
      if (!direct || !parsed.has(direct)) continue;
      for (const name of read) {
        const to = name === ALL || name === NOTHING ? direct : home(direct, name, new Set());
        if (parsed.has(to) && !now.has(to)) now.set(to, from);
      }
    }
    modules.set(file, { now, later: module.later.map(one => target(tree, file, one)).filter(to => to !== null && parsed.has(to)).map(String), bytes: module.bytes });
  }
  // A file read only to pass a name on is not in the product.
  const used = new Set([entry]);
  for (const file of used) for (const to of [...modules.get(file)?.now.keys() ?? [], ...modules.get(file)?.later ?? []]) used.add(to);
  return new Map([...modules].filter(([file]) => used.has(file)));
}

/** Runs the tree's own vite.config.ts and scripts/chunk-policy.ts, so this file holds no list of names.
 * @param {string} root @param {Tree} tree */
async function readPolicy(root, tree) {
  const read = (/** @type {string} */ file) => tree.read([file]).get(file) ?? '';
  const contents = "export { manualChunkForPinnedSource as pin } from './vite.config.ts'; export * as policy from './scripts/chunk-policy.ts';";
  const bundle = await build({
    stdin: { contents, loader: 'ts', resolveDir: root }, bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'silent',
    define: { 'import.meta.dirname': JSON.stringify(root), 'import.meta.url': JSON.stringify(pathToFileURL(join(root, 'vite.config.ts')).href) },
    plugins: [{
      name: 'tree',
      setup(setup) {
        setup.onResolve({ filter: /.*/ }, ({ path, importer }) => {
          const file = target(tree, tree.files.has(importer) ? importer : 'vite.config.ts', path);
          return file && tree.files.has(file) ? { path: file, namespace: 'tree' } : { path, external: true };
        });
        setup.onLoad({ filter: /.*/, namespace: 'tree' }, ({ path }) => ({ contents: read(path), loader: path.endsWith('.json') ? 'json' : path.endsWith('x') ? 'tsx' : 'ts' }));
      },
    }],
  });
  const folder = join(root, 'node_modules/.cache/boundary');
  const file = join(folder, `${process.pid}-${parsedTexts.size}.mjs`);
  mkdirSync(folder, { recursive: true });
  writeFileSync(file, bundle.outputFiles[0].text);
  try {
    const { pin, policy } = await import(pathToFileURL(file).href);
    if (typeof pin !== 'function') throw new Error('vite.config.ts no longer exports manualChunkForPinnedSource, which scripts/gate/boundary.mjs reads');
    const onDemand = Object.entries(policy).filter(([name, value]) => /_ON_DEMAND_CHUNK_NAMES$/.test(name) && Array.isArray(value)).flatMap(([, value]) => value);
    return { pin: /** @type {(id: string) => string | undefined} */ (pin), onDemand: new Set(/** @type {string[]} */ (onDemand)) };
  } finally {
    rmSync(file, { force: true });
  }
}

/** Which chunk holds each file. A pinned chunk loads whole, so it counts as an entry; every other file goes with the
 * files that the same entries still have to fetch, which is Rollup's published rule.
 * @param {Map<string, Module>} modules @param {string} entry @param {(id: string) => string | undefined} pin */
function placeFiles(modules, entry, pin) {
  const at = (/** @type {string} */ file) => /** @type {Module} */ (modules.get(file));
  /** @type {Map<string, string[]>} */
  const askedBy = new Map();
  for (const [file, module] of modules) for (const to of module.later) askedBy.set(to, [...askedBy.get(to) ?? [], file]);
  /** @type {Map<string, string>} */
  const chunkOf = new Map();
  /** @type {Map<string, string[]>} */
  const groups = new Map();
  for (const file of modules.keys()) {
    const chunk = pin(`/${file}`);
    if (!chunk) continue;
    chunkOf.set(file, chunk);
    groups.set(chunk, [...groups.get(chunk) ?? [], file]);
  }
  const lazy = [...askedBy.keys()].filter(file => file !== entry).sort();
  const roots = [[entry], ...lazy.map(file => [file]), ...groups.values()];
  const groupAt = new Map([...groups.keys()].map((chunk, index) => [chunk, 1 + lazy.length + index]));

  /** The roots that need each file. @type {Map<string, number[]>} */
  const needs = new Map([...modules.keys()].map(file => [file, []]));
  roots.forEach((files, root) => {
    const seen = new Set(files);
    for (const file of seen) {
      needs.get(file)?.push(root);
      for (const mate of groups.get(chunkOf.get(file) ?? '') ?? []) seen.add(mate);
      for (const to of at(file).now.keys()) seen.add(to);
    }
  });
  /** @type {Map<string, { roots: number[], files: string[] }>} */
  const atoms = new Map();
  for (const [file, by] of needs) {
    if (chunkOf.has(file)) continue;
    const atom = atoms.get(by.join()) ?? { roots: by, files: [] };
    atom.files.push(file);
    atoms.set(by.join(), atom);
  }
  // A bit per atom: what a root loads, and what is surely loaded before a lazy root is asked for.
  /** @type {bigint[]} */
  const loads = roots.map(() => 0n);
  /** @type {bigint[]} */
  const before = roots.map((_, root) => root > 0 && root <= lazy.length ? -1n : 0n);
  [...atoms.values()].forEach((atom, bit) => { for (const root of atom.roots) loads[root] |= 1n << BigInt(bit); });
  /** @type {Map<number, Set<number>>} */
  const askers = new Map();
  lazy.forEach((file, index) => {
    const by = (askedBy.get(file) ?? []).flatMap(asker => needs.get(asker) ?? []), group = groupAt.get(chunkOf.get(file) ?? '');
    askers.set(index + 1, new Set(by));
    if (group === undefined) return;
    before[group] = -1n;
    askers.set(group, new Set([...askers.get(group) ?? [], ...by]));
  });
  for (let moved = true; moved;) {
    moved = false;
    for (const [root, by] of askers) {
      let left = before[root];
      for (const asker of by) left &= loads[asker] | before[asker];
      if (left !== before[root]) { before[root] = left; moved = true; }
    }
  }
  /** @type {Map<string, string[]>} */
  const placed = new Map();
  [...atoms.values()].forEach((atom, bit) => {
    const still = atom.roots.filter(root => !(before[root] >> BigInt(bit) & 1n)).join();
    placed.set(still, [...placed.get(still) ?? [], ...atom.files]);
  });
  for (const files of placed.values()) {
    const name = files.find(file => file === entry) ?? files.find(file => askedBy.has(file)) ?? files.reduce((big, file) => at(file).bytes > at(big).bytes ? file : big);
    for (const file of files) chunkOf.set(file, `the chunk of ${name}`);
  }
  return { chunkOf, pinned: new Set(groups.keys()) };
}

/** @param {string} root @param {Tree} tree @returns {Promise<Layout>} */
async function layout(root, tree) {
  const entry = /<script type="module" src="\/([^"]+)"/.exec(tree.read(['index.html']).get('index.html') ?? '')?.[1];
  if (!entry) throw new Error('index.html names no module script');
  const [modules, { pin, onDemand }] = await Promise.all([readModules(tree, entry), readPolicy(root, tree)]);
  const { chunkOf, pinned } = placeFiles(modules, entry, pin);
  /** @type {Layout['links']} */
  const links = new Map();
  for (const [from, module] of modules) {
    const chunk = chunkOf.get(from) ?? '';
    for (const to of module.now.keys()) {
      const other = chunkOf.get(to) ?? '';
      if (other === chunk) continue;
      const out = links.get(chunk) ?? new Map();
      out.set(other, [...out.get(other) ?? [], { from, to }]);
      links.set(chunk, out);
    }
  }
  return { tree, entry, modules, chunkOf, pinned, onDemand, links, start: reach(links, chunkOf.get(entry) ?? '') };
}

/** @param {Layout['links']} links @param {string} from @param {Set<string>} [closed] chunks not to enter */
function reach(links, from, closed = new Set()) {
  const seen = new Set([from]);
  for (const chunk of seen) for (const next of links.get(chunk)?.keys() ?? []) if (!closed.has(next)) seen.add(next);
  return seen;
}

/** @param {Layout} head @param {Import} edge */
function where(head, { from, to }) {
  const specifier = head.modules.get(from)?.now.get(to) ?? to;
  const at = (head.tree.read([from]).get(from) ?? '').split('\n').findIndex(line => line.includes(`'${specifier}'`) || line.includes(`"${specifier}"`));
  return `${from}${at < 0 ? '' : `:${at + 1}`} imports ${to}`;
}
/** @param {Layout} base @param {Import} edge */
const isNew = (base, { from, to }) => !base.modules.get(from)?.now.has(to);
/** The import the branch added when there is one: that is the one to change. @param {Layout} base @param {Import[]} edges */
const blamed = (base, edges) => edges.find(edge => isNew(base, edge)) ?? edges[0];

/** @param {Layout} head @param {Layout} base @returns {string[]} */
function startProblems(head, base) {
  const later = new Set([...head.start].filter(chunk => head.pinned.has(chunk) && !base.start.has(chunk) && (base.pinned.has(chunk) || head.onDemand.has(chunk))));
  if (!later.size) return [];
  const open = reach(head.links, head.chunkOf.get(head.entry) ?? '', later);
  return [...later].flatMap(chunk => {
    const edges = [...open].flatMap(from => head.links.get(from)?.get(chunk) ?? []);
    if (!edges.length) return [];
    // What this chunk alone would bring: its files, and those only it leads to.
    const brought = [...reach(head.links, chunk)].filter(other => !open.has(other));
    const files = [...head.chunkOf].filter(([, at]) => brought.includes(at)).map(([file]) => file);
    const size = files.reduce((sum, file) => sum + (head.modules.get(file)?.bytes ?? 0), 0);
    const fresh = edges.filter(edge => isNew(base, edge));
    const shown = (fresh.length ? fresh : edges).slice(0, 3).map(edge => where(head, edge)).join('; ');
    return [`start-up: ${shown}, which is in "${chunk}" and loads later. All of it, ${files.length} files (${Math.round(size / 1000)} kB before compression), would load at start. ${FIX}.`];
  });
}

/** Chunks that load each other, directly or through others. @param {Layout} layout */
function loops({ links }) {
  const reaches = new Map([...links.keys()].map(chunk => [chunk, reach(links, chunk)]));
  const placed = new Set();
  /** @type {string[][]} */
  const found = [];
  for (const [chunk, out] of reaches) {
    if (placed.has(chunk)) continue;
    const loop = [...out].filter(other => reaches.get(other)?.has(chunk));
    for (const other of loop) placed.add(other);
    if (loop.length > 1) found.push(loop);
  }
  return found;
}

/** @param {Layout} head @param {Layout} base @returns {string[]} */
function loopProblems(head, base) {
  // An unpinned chunk has no name of its own, so a loop is known by its pinned ones and how many chunks it has.
  const key = (/** @type {Layout} */ of, /** @type {string[]} */ loop) => `${loop.length} ${loop.filter(chunk => of.pinned.has(chunk)).sort().join()}`;
  const old = new Set(loops(base).map(loop => key(base, loop)));
  return loops(head).filter(loop => !old.has(key(head, loop))).map(loop => {
    const inside = new Set(loop);
    const edges = loop.flatMap(from => [...head.links.get(from) ?? []].filter(([to]) => inside.has(to)).map(([to, imports]) => ({ from, to, edge: blamed(base, imports) })));
    // The shortest way round, through an import the branch added if there is one.
    const rounds = edges.map(first => {
      const steps = new Map([[first.to, [first]]]);
      for (const [at, way] of steps) for (const step of edges) if (step.from === at && !steps.has(step.to)) steps.set(step.to, [...way, step]);
      return steps.get(first.from) ?? [first];
    });
    const [round] = rounds.sort((a, b) => Number(isNew(base, b[0].edge)) - Number(isNew(base, a[0].edge)) || a.length - b.length);
    return `chunks load each other: ${round.map(step => `${where(head, step.edge)} ("${step.from}" to "${step.to}")`).join('; ')}. ${FIX}.`;
  });
}

/** @param {{ root: string, base: string, commit?: string }} options */
export async function boundaryProblems({ root, base, commit }) {
  await lexer.init;
  const left = git(root, ['merge-base', base, commit ?? 'HEAD']).toString().trim();
  const head = await layout(root, commit ? commitTree(root, commit) : diskTree(root));
  const before = await layout(root, commitTree(root, left));
  return { problems: [...startProblems(head, before), ...loopProblems(head, before)], files: head.modules.size, atStart: [...head.chunkOf.values()].filter(chunk => head.start.has(chunk)).length, left };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const started = performance.now();
  const root = git(process.cwd(), ['rev-parse', '--show-toplevel']).toString().trim();
  const { problems, files, atStart, left } = await boundaryProblems({ root, base: process.argv[2] ?? 'origin/main', commit: process.argv[3] });
  for (const problem of problems) console.error(problem);
  if (!problems.length) console.log(`boundary: ok; ${files} files, ${atStart} at start-up, compared with ${left.slice(0, 10)} in ${((performance.now() - started) / 1000).toFixed(1)}s`);
  process.exitCode = problems.length ? 1 : 0;
}
