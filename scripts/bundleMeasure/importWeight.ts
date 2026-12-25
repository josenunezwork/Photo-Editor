/**
 * Import weight: what a branch adds to the files a person downloads the first time they use something, read from its source
 * imports and a stored build of main in seconds instead of a build. It warns; the bundle budget decides.
 *
 *   npx vite-node scripts/bundleMeasure/importWeight.ts --build <main's build folder> [--mode agentic] [--base main]
 *
 * Both sides are worked out the same way from the same stored build, so only their difference is a finding: one import of a
 * shared file can pull a whole bundle in, and that shows here. Not seen: what tree-shaking drops, a dependency's own size,
 * and imports a build plugin writes.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { posix, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import ts from 'typescript';
import type { CspBuildMode } from '@/lib/security/cspPolicy';
import { offlineTier } from '../offline-plan';
import { attributeChunkGzipBySourcemap } from './analyze-bundle.mjs';

const KB = 1000;
/** A first use that grows by less is ordinary work. */
export const REPORT_GROWTH_BYTES = 15 * KB;
/** The budget's own first-use limit (its test holds the two together); importing that script would run it. */
export const FIRST_USE_LIMIT_BYTES = 1_750 * KB;
/** Gzip size in a minified bundle against the same file transpiled alone; only for files main's build does not hold. */
const NEW_FILE_SHARE = 0.55;

export interface StoredChunk {
  readonly name: string;
  readonly installed: boolean;
  readonly gzipBytes: number;
  /** Gzip bytes by repository source path. */
  readonly sources: Readonly<Record<string, number>>;
  /** Names of the chunks this one loads with it. */
  readonly imports: readonly string[];
  /** Fetched on its own by an `import()`. */
  readonly root: boolean;
}

/** A source file's text on one side, or null when that side has no such file. */
export type ReadSource = (path: string) => string | null;

export interface WeightInput {
  readonly chunks: readonly StoredChunk[];
  readonly before: ReadSource;
  readonly after: ReadSource;
  /** Source files the branch changed, added or removed. */
  readonly changed: readonly string[];
  /** The branch's own chunk for a source, when it moved a pin; undefined keeps the stored one. */
  readonly movedTo?: (path: string) => { readonly name: string; readonly installed: boolean } | undefined;
}

export interface WeightGrowth {
  readonly root: string;
  readonly storedBytes: number;
  readonly growthBytes: number;
  /** Bundles this use did not load before, each with the import that brings it in. */
  readonly added: readonly { readonly chunk: string; readonly bytes: number; readonly via: string }[];
}

export interface WeightReport { readonly firstUses: readonly WeightGrowth[]; readonly installedGrowthBytes: number }

interface SourceFacts {
  readonly imports: readonly { readonly specifier: string; readonly names: readonly string[] | null }[];
  readonly reexports: ReadonlyMap<string, { readonly specifier: string; readonly name: string }>;
  readonly stars: readonly string[];
  /** Has code besides passing names on, so asking it for a name another file owns still loads it. */
  readonly ownCode: boolean;
}

const NOT_NAMED = /^\s*(?:type\s|\*)/u;
function names(list: string): { from: string; as: string }[] {
  return list.replace(/\/\/.*$/gmu, '').split(',').map(part => part.trim()).filter(part => part !== '' && !part.startsWith('type '))
    .map((part) => { const [from = '', as = from] = part.split(/\s+as\s+/u); return { from, as }; });
}

/** What a file loads with it. Types load nothing, and neither does `import()`. */
export function readFacts(source: string): SourceFacts {
  const imports: { specifier: string; names: string[] | null }[] = [];
  const reexports = new Map<string, { specifier: string; name: string }>();
  const stars: string[] = [];
  const ownCode = source.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gmu, '')
    .replace(/^(?:import|export)\s[^;'"()=]*?(?:from\s*)?(['"])[^'"]+\1;?/gmu, '').trim() !== '';
  for (const match of source.matchAll(/^(import|export)\s+(?!type\b)(?:([^;'"()=]*?)\s*from\s*)?(['"])([^'"]+)\3/gmu)) {
    const [, verb, clause = '', , specifier = ''] = match;
    const braces = /\{([^}]*)\}/u.exec(clause);
    if (verb === 'export') {
      if (braces) for (const { from, as } of names(braces[1]!)) reexports.set(as, { specifier, name: from });
      else if (clause.startsWith('*')) stars.push(specifier);
      continue;
    }
    const whole = clause === '' || /\*/u.test(clause) || (!NOT_NAMED.test(clause) && /^\w/u.test(clause));
    const named = braces ? names(braces[1]!).map(({ from }) => from) : [];
    if (whole) imports.push({ specifier, names: null });
    if (named.length > 0) imports.push({ specifier, names: named });
  }
  return { imports, reexports, stars, ownCode };
}

/** Transpiled first, so a comment or a type weighs nothing. */
function gzipOf(path: string, source: string): number {
  return gzipSync(ts.transpileModule(source, {
    fileName: path, compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX, removeComments: true },
  }).outputText).length;
}

/** One side's sources: who loads whom, by file. */
class SourceGraph {
  private readonly facts = new Map<string, SourceFacts | null>();
  private readonly loaded = new Map<string, readonly string[]>();
  constructor(private readonly read: ReadSource) {}

  private factsOf(path: string): SourceFacts | null {
    let facts = this.facts.get(path);
    if (facts === undefined) {
      const source = this.read(path);
      facts = source === null ? null : readFacts(source);
      this.facts.set(path, facts);
    }
    return facts;
  }

  hasOwnCode(path: string): boolean { return this.factsOf(path)?.ownCode ?? false; }

  private resolve(from: string, specifier: string): string | null {
    if (specifier.includes('?')) return null;
    const base = specifier.startsWith('@/') ? `src/${specifier.slice(2)}`
      : specifier.startsWith('.') ? posix.join(posix.dirname(from), specifier) : null;
    if (base === null) return null;
    const candidates = /\.tsx?$/u.test(base) ? [base] : [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`];
    return candidates.find(candidate => this.factsOf(candidate) !== null) ?? null;
  }

  /** The file a name really comes from: a file that only passes it on is not loaded for it. */
  private origin(path: string, name: string, seen = new Set<string>()): string | null {
    if (seen.has(path)) return null;
    seen.add(path);
    const facts = this.factsOf(path);
    if (!facts) return null;
    const passed = facts.reexports.get(name);
    if (passed) {
      const target = this.resolve(path, passed.specifier);
      return target ? this.origin(target, passed.name, seen) ?? target : path;
    }
    if (facts.stars.length === 0 || new RegExp(`\\bexport\\b[^;=(]*\\b${name.replace(/\$/gu, '\\$')}\\b`, 'u').test(this.read(path) ?? '')) return path;
    for (const star of facts.stars) {
      const target = this.resolve(path, star);
      const found = target ? this.origin(target, name, seen) : null;
      if (found && new RegExp(`\\bexport\\b[^;=(]*\\b${name.replace(/\$/gu, '\\$')}\\b`, 'u').test(this.read(found) ?? '')) return found;
    }
    return path;
  }

  loads(path: string): readonly string[] {
    const known = this.loaded.get(path);
    if (known) return known;
    const found = new Set<string>();
    const facts = this.factsOf(path);
    for (const { specifier, names: wanted } of facts?.imports ?? []) {
      const target = this.resolve(path, specifier);
      if (!target) continue;
      if (wanted === null) found.add(target);
      else {
        for (const name of wanted) found.add(this.origin(target, name) ?? target);
        if (this.factsOf(target)?.ownCode) found.add(target);
      }
    }
    const list = [...found];
    this.loaded.set(path, list);
    return list;
  }
}

interface Side {
  readonly weight: ReadonlyMap<string, number>;
  readonly edges: ReadonlyMap<string, ReadonlyMap<string, string>>;
  readonly installed: ReadonlySet<string>;
}

function describeSide(input: WeightInput, side: 'before' | 'after'): Side {
  const read = input[side];
  const graph = new SourceGraph(read);
  const changed = new Set(input.changed);
  const installed = new Set(input.chunks.filter(chunk => chunk.installed).map(chunk => chunk.name));
  const home = new Map<string, string>();
  const weight = new Map<string, number>();
  const add = (chunk: string, bytes: number) => weight.set(chunk, (weight.get(chunk) ?? 0) + bytes);
  const place = (path: string, fallback: string): string => {
    const moved = side === 'after' ? input.movedTo?.(path) : undefined;
    if (moved?.installed) installed.add(moved.name);
    return moved?.name ?? fallback;
  };
  for (const chunk of input.chunks) {
    let attributed = 0;
    for (const [path, bytes] of Object.entries(chunk.sources)) {
      attributed += bytes;
      const source = path.startsWith('src/') ? read(path) : null;
      if (path.startsWith('src/') && source === null && changed.has(path)) continue;
      const target = place(path, chunk.name);
      let now = bytes;
      if (side === 'after' && changed.has(path) && source !== null) {
        const old = input.before(path);
        if (old !== null) now *= gzipOf(path, source) / Math.max(1, gzipOf(path, old));
      }
      if (source !== null) home.set(path, target);
      add(target, now);
    }
    add(chunk.name, Math.max(0, chunk.gzipBytes - attributed));
  }
  const edges = new Map<string, Map<string, string>>();
  const queue = [...home.keys()];
  for (let at = 0; at < queue.length; at += 1) {
    const path = queue[at]!;
    const chunk = home.get(path)!;
    for (const target of graph.loads(path)) {
      // Main's build does not hold it: a pin decides, else it is taken to land beside the first file that loads it.
      if (!home.has(target)) {
        // Code main already has but its build left out: the bundler folded its constants into their readers, so nothing loads it.
        if (!changed.has(target) && graph.hasOwnCode(target)) continue;
        home.set(target, place(target, chunk));
        add(home.get(target)!, gzipOf(target, read(target) ?? '') * NEW_FILE_SHARE);
        queue.push(target);
      }
      const other = home.get(target)!;
      if (other === chunk) continue;
      let out = edges.get(chunk);
      if (!out) edges.set(chunk, out = new Map());
      // The changed file is the one to name when several files make the same edge.
      if (!out.has(other) || (changed.has(path) && !changed.has(out.get(other)!.split(' -> ')[0]!))) out.set(other, `${path} -> ${target}`);
    }
  }
  return { weight, edges, installed };
}

function reach(side: Side, root: string): Map<string, string> {
  const found = new Map([[root, '']]);
  for (const chunk of found.keys()) for (const [next, via] of side.edges.get(chunk) ?? []) if (!found.has(next)) found.set(next, via);
  return found;
}

export function compareImportWeight(input: WeightInput): WeightReport {
  const before = describeSide(input, 'before');
  const after = describeSide(input, 'after');
  const byName = new Map(input.chunks.map(chunk => [chunk.name, chunk]));
  const total = (side: Side, chunks: Iterable<string>) => {
    let sum = 0;
    for (const chunk of chunks) if (!side.installed.has(chunk)) sum += side.weight.get(chunk) ?? 0;
    return sum;
  };
  const stored = (root: string) => {
    const seen = new Set([root]);
    let sum = 0;
    for (const name of seen) {
      const chunk = byName.get(name);
      if (!chunk) continue;
      if (!chunk.installed) sum += chunk.gzipBytes;
      for (const next of chunk.imports) seen.add(next);
    }
    return sum;
  };
  const firstUses = input.chunks.filter(chunk => chunk.root && !chunk.installed).map(({ name }): WeightGrowth => {
    const old = reach(before, name);
    const now = reach(after, name);
    return {
      root: name,
      storedBytes: stored(name),
      growthBytes: total(after, now.keys()) - total(before, old.keys()),
      added: [...now].filter(([chunk]) => !old.has(chunk) && !after.installed.has(chunk))
        .map(([chunk, via]) => ({ chunk, bytes: after.weight.get(chunk) ?? 0, via }))
        .sort((a, b) => b.bytes - a.bytes),
    };
  }).sort((a, b) => b.growthBytes - a.growthBytes);
  const installedSum = (side: Side) => [...side.installed].reduce((sum, chunk) => sum + (side.weight.get(chunk) ?? 0), 0);
  return { firstUses, installedGrowthBytes: installedSum(after) - installedSum(before) };
}

const kb = (bytes: number) => `${(bytes / KB).toFixed(1)} kB`;

/** The lines a person reads. The first word is `OK` or `WARN`; nothing here fails a hand-in. */
export function reportLines(report: WeightReport, limits: { readonly firstUse: number }): string[] {
  const grown = report.firstUses.filter(use => use.growthBytes >= REPORT_GROWTH_BYTES
    || (use.storedBytes <= limits.firstUse && use.storedBytes + use.growthBytes > limits.firstUse));
  const installed = report.installedGrowthBytes >= REPORT_GROWTH_BYTES;
  if (grown.length === 0 && !installed) return ['OK import weight: no first use grows by more than about 15 kB.'];
  const lines: string[] = [];
  for (const use of grown.slice(0, 5)) {
    const next = use.storedBytes + use.growthBytes;
    lines.push(`WARN import weight: first use of ${use.root} grows by about ${kb(use.growthBytes)}, ${kb(use.storedBytes)} to ${kb(next)}${
      next > limits.firstUse ? `, over the ${kb(limits.firstUse)} limit` : ` (limit ${kb(limits.firstUse)})`}.`);
    for (const { chunk, bytes, via } of use.added.slice(0, 3)) lines.push(`  now loads ${chunk} (${kb(bytes)}) through ${via}`);
  }
  if (grown.length > 5) lines.push(`  and ${(grown.length - 5).toString()} more first uses.`);
  if (installed) lines.push(`WARN import weight: the installed app grows by about ${kb(report.installedGrowthBytes)}.`);
  lines.push('  An estimate from the imports; `npm run build` and the bundle budget give the real numbers.');
  return lines;
}

interface ManifestEntry { readonly file: string; readonly imports?: readonly string[]; readonly isDynamicEntry?: boolean; readonly isEntry?: boolean }
/** `assets/` is stored with the app by its folder; the table decides the rest. */
const isInstalled = (file: string) => file.startsWith('assets/') || offlineTier(file) === 'install';
export const chunkNameOf = (file: string) => posix.basename(file).replace(/-[\w-]{8}\.js$/u, '');

/** Null when the folder is not a build with its manifest and source maps. */
export function readStoredBuild(dir: string): StoredChunk[] | null {
  const manifestPath = resolve(dir, '.vite/manifest.json');
  if (!existsSync(manifestPath)) return null;
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, ManifestEntry>;
  const entries = [...new Map(Object.values(manifest).filter(entry => entry.file.endsWith('.js')).map(entry => [entry.file, entry])).values()];
  // Two files can share a name; the second and later keep their hash.
  const nameOf = new Map<string, string>();
  const taken = new Set<string>();
  for (const { file } of entries) {
    const short = chunkNameOf(file);
    nameOf.set(file, taken.has(short) ? file : short);
    taken.add(short);
  }
  const chunks: StoredChunk[] = [];
  for (const entry of entries) {
    const path = resolve(dir, entry.file);
    if (!existsSync(path) || !existsSync(`${path}.map`)) return null;
    const code = readFileSync(path, 'utf8');
    const gzipBytes = gzipSync(code).length;
    chunks.push({
      name: nameOf.get(entry.file)!,
      installed: isInstalled(entry.file),
      gzipBytes,
      sources: attributeChunkGzipBySourcemap(code, JSON.parse(readFileSync(`${path}.map`, 'utf8')) as object, gzipBytes),
      imports: (entry.imports ?? []).flatMap(key => nameOf.get(manifest[key]?.file ?? '') ?? []),
      root: entry.isDynamicEntry === true,
    });
  }
  return chunks;
}

const COUNTED = /^src\/.*\.tsx?$/u;
const NOT_COUNTED = /\.(?:test|spec|d)\.tsx?$|held?out/iu;

async function main(argv: readonly string[]): Promise<void> {
  const option = (name: string) => { const at = argv.indexOf(name); return at < 0 ? undefined : argv[at + 1]; };
  const root = process.cwd();
  const build = option('--build');
  const chunks = build && !/held?out/iu.test(build) ? readStoredBuild(resolve(root, build)) : null;
  if (!chunks) { console.log('SKIP import weight: no stored build of main with its manifest and source maps.'); return; }
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] });
  const base = git('merge-base', option('--base') ?? 'main', 'HEAD').trim();
  const touched = [
    ...git('diff', '--name-only', '--no-renames', '-z', base, '--', 'src', 'vite.config.ts', 'scripts/chunk-policy.ts', 'scripts/image-engine-program-paths.ts').split('\0'),
    ...git('ls-files', '--others', '--exclude-standard', '-z', '--', 'src').split('\0'),
  ];
  const changed = touched.filter(path => COUNTED.test(path) && !NOT_COUNTED.test(path));
  const pinsMoved = touched.includes('vite.config.ts') || touched.includes('scripts/chunk-policy.ts') || touched.includes('scripts/image-engine-program-paths.ts');
  if (changed.length === 0 && !pinsMoved) { console.log('OK import weight: no source file changed.'); return; }

  const cache = new Map<string, string | null>();
  const after: ReadSource = (path) => {
    let text = cache.get(path);
    if (text === undefined) {
      const file = resolve(root, path);
      text = COUNTED.test(path) && !NOT_COUNTED.test(path) && existsSync(file) ? readFileSync(file, 'utf8') : null;
      cache.set(path, text);
    }
    return text;
  };
  const old = new Map(changed.map((path) => {
    try { return [path, git('show', `${base}:${path}`)] as const; } catch { return [path, null] as const; }
  }));
  const mode = (option('--mode') ?? 'standalone') as CspBuildMode;
  const { manualChunkForPinnedSource, emittedChunkFileName } = await import('../../vite.config');
  const stored = new Set(chunks.flatMap(chunk => Object.keys(chunk.sources)));
  const report = compareImportWeight({
    chunks, changed, after,
    before: path => (old.has(path) ? old.get(path)! : after(path)),
    movedTo: (path) => {
      if (!pinsMoved && stored.has(path)) return undefined;
      const name = manualChunkForPinnedSource(`/repo/${path}`, mode);
      return name === undefined ? undefined
        : { name, installed: isInstalled(emittedChunkFileName(name).replace('[name]', name).replace('[hash]', 'AAAAAAAA')) };
    },
  });
  for (const line of reportLines(report, { firstUse: FIRST_USE_LIMIT_BYTES })) console.log(line);
}

// Its test imports this file under vitest.
if (!process.env.VITEST) {
  const started = Date.now();
  main(process.argv.slice(2)).catch((error: unknown) => {
    // It advises a hand-in, so a fault in it is a line to read, never a stop.
    console.log(`SKIP import weight: ${error instanceof Error ? error.message.split('\n')[0]! : String(error)}`);
  }).finally(() => console.log(`import weight took ${((Date.now() - started) / 1000).toFixed(1)} s`));
}
