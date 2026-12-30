import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isRecord } from '@/lib/guards';
import { batchRead, missing, verifyBatchArtifacts } from './batchJournal';
import { canonical, hash } from './identity';
import type { MethodRunRow, MethodSetLearned } from './methodRun';
import type { ReleasePersonReading } from './releasePersonCheck';
import { atomic, directory } from './storage';
import { exists } from '../run/replaced';

export const RELEASE_WORK = 'release-work.json';
export const METHOD_UPDATES = 'method-updates';
const WORK_SCHEMA = 'catalogue-release-work-v1';
const MAX_WORK_BYTES = 64 * 1024 ** 2;

export interface ReleaseSource { readonly source: string; readonly sha256: string }
interface MethodPart {
  readonly folder: string;
  readonly inputs: string;
  readonly sources: readonly string[];
  done?: true;
  learned?: string;
}
export interface ReleaseWork {
  readonly schema: typeof WORK_SCHEMA;
  readonly engine: string;
  prepareAgain?: true | string[];
  method: MethodPart[];
  lastNumber?: number;
  people: Record<string, ReleasePersonReading>;
  finished?: string;
  secondOutlines?: string;
}
export type ReleaseMethodRow = MethodRunRow & { readonly folder?: string };

export const newReleaseWork = (engine: string, prepareAgain: boolean): ReleaseWork =>
  ({ schema: WORK_SCHEMA, engine, ...(prepareAgain ? { prepareAgain: true as const } : {}), method: [], people: {} });

export async function readReleaseWork(out: string): Promise<ReleaseWork | null> {
  const bytes = await batchRead(join(out, RELEASE_WORK), MAX_WORK_BYTES).catch(error => { if (missing(error)) return null; throw error; });
  if (!bytes) return null;
  try {
    const value: unknown = JSON.parse(bytes.toString('utf8'));
    if (isRecord(value) && value.schema === WORK_SCHEMA && typeof value.engine === 'string' && Array.isArray(value.method) && isRecord(value.people)) {
      return value as unknown as ReleaseWork;
    }
  } catch { /* Damaged. */ }
  return newReleaseWork('damaged', true);
}
export const saveReleaseWork = (out: string, work: ReleaseWork) => atomic(out, RELEASE_WORK, work);

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const ENTRIES = ['run.ts', 'editorRuntime.ts', 'batchPhotoWorker.ts', 'releaseQualifyWorker.ts', 'methodRun.ts', 'methodWorker.ts', 'releasePersonCheck.ts', 'firstOutline.ts'];

export async function releaseEngine(method: unknown): Promise<string> {
  try {
    const [{ build }, { openCatalogueSubjectSupport }, { methodSubjectAdmission }] = await Promise.all([
      import('esbuild'), import('./localMethod'), import('./methodSubjectAdmission')]);
    const raw = new Set<string>();
    const bundled = await build({
      absWorkingDir: ROOT, entryPoints: ENTRIES.map(name => 'scripts/catalogue/' + name), bundle: true, write: false, metafile: true, format: 'esm',
      platform: 'node', outdir: 'out', packages: 'external', alias: { '@': resolve(ROOT, 'src') }, logLevel: 'silent',
      minifyWhitespace: true, legalComments: 'none',
      plugins: [{ name: 'release-data-files', setup(builder) {
        // Go evaluates esbuild onResolve filters, so do not add the JS /u flag.
        builder.onResolve({ filter: /\?/ }, async args => {
          const found = await builder.resolve(args.path.split('?')[0]!, { kind: args.kind, resolveDir: args.resolveDir, importer: args.importer });
          return found.errors.length ? { errors: found.errors } : { path: found.path, namespace: 'data' };
        });
        const data = (args: { path: string }) => { raw.add(args.path); return { contents: 'export default ""', loader: 'js' as const }; };
        builder.onLoad({ filter: /./, namespace: 'data' }, data);
        builder.onLoad({ filter: /\.(wasm|glsl|frag|vert|png|jpe?g|webp|css|svg|tflite|onnx|woff2|py|txt)$/ }, data);
      } }],
    });
    for (const input of Object.keys(bundled.metafile.inputs)) {
      if (!/\.(ts|tsx|mjs|js)$/u.test(input) || input.startsWith('data:')) continue;
      const path = resolve(ROOT, input);
      for (const [, target] of (await readFile(path, 'utf8')).matchAll(/new URL\(\s*['"`]([^'"`$]+\.\w+)['"`]\s*,\s*import\.meta\.url/gu)) {
        const file = resolve(dirname(path), target!);
        if (!file.includes('/node_modules/')) raw.add(file);
      }
    }
    const files = await Promise.all([...raw, join(ROOT, 'package-lock.json')].sort().map(async path => [path.slice(ROOT.length), hash(await readFile(path))]));
    const subject = await openCatalogueSubjectSupport({ method });
    try {
      return hash(canonical({ code: bundled.outputFiles.map(file => hash(file.contents)), files, node: process.versions.node, arch: process.arch,
        models: methodSubjectAdmission(subject.support) }));
    } finally { await subject.close(); }
  } catch (error) {
    console.error('The version of this tool could not be read, so no earlier photo is reused: ' + (error instanceof Error ? error.message.split('\n', 1)[0] : String(error)));
    return 'unknown:' + crypto.randomUUID();
  }
}

async function savedRows(out: string, part: MethodPart): Promise<Map<string, MethodRunRow>> {
  const rows = new Map<string, MethodRunRow>();
  const bytes = await batchRead(join(out, part.folder, 'rows.ndjson'), Number.MAX_SAFE_INTEGER).catch(() => null);
  for (const line of bytes?.toString('utf8').split('\n') ?? []) {
    try {
      const row = JSON.parse(line) as MethodRunRow;
      if (part.sources.includes(row.source) && Array.isArray(row.outputs) && Array.isArray(row.failures)) rows.set(row.source, row);
    } catch { /* A torn line only costs its photo being made again. */ }
  }
  return rows;
}

function learnedDigest({ markSet, captions, capabilitySummariesDigest }: MethodSetLearned): string {
  return hash(canonical({
    marks: markSet?.templates.map(({ corner, patchRgba, patchInk, scaleAnchors }) => ({ corner, patch: hash(patchRgba), ink: hash(patchInk),
      anchors: scaleAnchors.map(({ count: _count, ...place }) => place) })) ?? null,
    overlays: markSet?.overlayTemplates?.map(({ space, boxFraction, patchRgba, patchMask }) => ({ space, boxFraction, patch: hash(patchRgba), mask: hash(patchMask) })) ?? [],
    captions: captions ? { digest: captions.digest, overflow: captions.overflow } : null, set: capabilitySummariesDigest ?? null }));
}

export async function releaseMethodRows(options: {
  readonly out: string; readonly work: ReleaseWork; readonly sources: readonly ReleaseSource[]; readonly held: readonly string[];
  readonly run: (part: { readonly out: string; readonly sources: string[]; readonly onSetLearned: (learned: MethodSetLearned) => Promise<void> }) => Promise<readonly MethodRunRow[]>;
}): Promise<ReleaseMethodRow[]> {
  const { out, work, sources, held } = options;
  const { retryMethodHold } = await import('./methodRun');
  const inputs = hash(canonical(sources)), digests = new Map(sources.map(item => [item.source, item.sha256]));
  const rows = new Map<string, { row: ReleaseMethodRow; part: MethodPart }>();
  const again = new Set<string>();
  const run = async (part: MethodPart) => {
    const made = await options.run({ out: join(out, part.folder), sources: [...part.sources],
      onSetLearned: async learned => { part.learned = learnedDigest(learned); await saveReleaseWork(out, work); } });
    part.done = true;
    await saveReleaseWork(out, work);
    for (const row of made) rows.set(row.source, { row: { ...row, folder: part.folder }, part });
  };
  const start = async (names: readonly string[]) => {
    let folder = 'method';
    for (let n = 1; await exists(join(out, folder)); n++) folder = `${METHOD_UPDATES}/${n}`;
    if (folder !== 'method') await directory(join(out, METHOD_UPDATES));
    const part: MethodPart = { folder, inputs, sources: [...names] };
    work.method.push(part);
    await saveReleaseWork(out, work);
    await run(part);
  };

  const last = work.method.at(-1);
  const interrupted = last && !last.done && last.inputs === inputs ? last : undefined;
  for (const part of work.method) for (const [source, row] of await savedRows(out, part)) {
    if (row.sourceSha256 !== digests.get(source) || !await verifyBatchArtifacts(join(out, part.folder), row.outputs)) continue;
    if (retryMethodHold(row, false)) { again.add(source); continue; }
    rows.set(source, { row: { ...row, folder: part.folder }, part });
  }
  if (interrupted) await run(interrupted);
  const need = held.filter(source => !rows.has(source));
  if (need.length) {
    if (last?.inputs === inputs && need.every(source => again.has(source) && last.sources.includes(source))) await run(last);
    else await start(need);
  }
  const knows = () => work.method.find(part => part.inputs === inputs && part.done);
  if (held.length && !knows()) {
    console.error('Method: the folder changed, so 1 kept photo is made again to learn the logos and captions it shares now.');
    await start(held.slice(0, 1));
  }
  const now = knows()?.learned;
  const other = held.filter(source => {
    const { part } = rows.get(source)!;
    return part.inputs !== inputs && (now === undefined || part.learned !== now);
  });
  if (other.length) {
    console.error(`Method: the logos or captions shared across the folder changed, so ${other.length} kept photo(s) are checked and made again.`);
    await start(other);
  }
  return held.map(source => rows.get(source)!.row);
}
