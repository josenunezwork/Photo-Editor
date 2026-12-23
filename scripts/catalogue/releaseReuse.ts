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

/** What a release folder keeps so that a later run can prove which of its finished work still stands. */
export const RELEASE_WORK = 'release-work.json';
/** Later Method runs of the same release; the first one stays in `method`. Nothing in an earlier one is changed. */
export const METHOD_UPDATES = 'method-updates';
const WORK_SCHEMA = 'catalogue-release-work-v1';
const MAX_WORK_BYTES = 64 * 1024 ** 2;

export interface ReleaseSource { readonly source: string; readonly sha256: string }
interface MethodPart {
  readonly folder: string;
  /** Digest of every photo in the folder when it ran: shared logos and captions are learned from all of them. */
  readonly inputs: string;
  readonly sources: readonly string[];
  done?: true;
  /** Digest of the shared logos and captions each of these photos is checked with; absent when the run did not say. */
  learned?: string;
}
export interface ReleaseWork {
  readonly schema: typeof WORK_SCHEMA;
  /** The code and models that made everything recorded here (`releaseEngine`). */
  readonly engine: string;
  /** Prepare must make every photo again, or the ones with these listing ids: their earlier work is not proven. */
  prepareAgain?: true | string[];
  method: MethodPart[];
  /** The highest photo number ever given out: a removed photo's number, and the work kept under it, is not used again. */
  lastNumber?: number;
  /** Person-check readings by the original's SHA-256. */
  people: Record<string, ReleasePersonReading>;
  /** SHA-256 of the report of a run that left nothing to try again. */
  finished?: string;
  /** The models the last run could give a photo a second outline with (`secondOutline.ts`); absent when it had none. */
  secondOutlines?: string;
}
/** A Method row and the folder, relative to the release, its outputs are in. */
export type ReleaseMethodRow = MethodRunRow & { readonly folder?: string };

export const newReleaseWork = (engine: string, prepareAgain: boolean): ReleaseWork =>
  ({ schema: WORK_SCHEMA, engine, ...(prepareAgain ? { prepareAgain: true as const } : {}), method: [], people: {} });

/** Null when the folder has no record. A damaged one matches no engine, so nothing is reused on its word. */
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
const ENTRIES = ['run.ts', 'editorRuntime.ts', 'batchPhotoWorker.ts', 'releaseQualifyWorker.ts', 'methodRun.ts', 'methodWorker.ts', 'releasePersonCheck.ts'];

/**
 * The version of everything that decides a release's pictures and holds: the bundled code of both stages, the editor
 * page and the person check without its comments, the data files it loads, the installed packages, Node, and the models
 * this machine would use. Anything unread gives an identity no other run has, so nothing is reused.
 */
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
        // Go reads these filters, so no `u` flag. `./x.worker?worker&url`, `./x.glsl?raw`, and files that are not code: their bytes count, not what a bundler makes of them.
        builder.onResolve({ filter: /\?/ }, async args => {
          const found = await builder.resolve(args.path.split('?')[0]!, { kind: args.kind, resolveDir: args.resolveDir, importer: args.importer });
          return found.errors.length ? { errors: found.errors } : { path: found.path, namespace: 'data' };
        });
        const data = (args: { path: string }) => { raw.add(args.path); return { contents: 'export default ""', loader: 'js' as const }; };
        builder.onLoad({ filter: /./, namespace: 'data' }, data);
        builder.onLoad({ filter: /\.(wasm|glsl|frag|vert|png|jpe?g|webp|css|svg|tflite|onnx|woff2|py|txt)$/ }, data);
      } }],
    });
    // Workers, WebAssembly and models are opened by address, which no bundler follows.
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

/** A reading worth keeping: the check answered, and SAM 3.1 did not fail to. */
export const decisiveReading = (reading: ReleasePersonReading): boolean => reading.verdict !== 'unavailable' && reading.samSeesPerson !== null;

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

/**
 * One digest of everything a run learned or was given that a photo is checked against: logos, overlays, captions and set
 * summaries. How many photos carry each one is left out, so one more photo with a known logo changes nothing.
 */
function learnedDigest({ markSet, captions, capabilitySummariesDigest }: MethodSetLearned): string {
  return hash(canonical({
    marks: markSet?.templates.map(({ corner, patchRgba, patchInk, scaleAnchors }) => ({ corner, patch: hash(patchRgba), ink: hash(patchInk),
      anchors: scaleAnchors.map(({ count: _count, ...place }) => place) })) ?? null,
    overlays: markSet?.overlayTemplates?.map(({ space, boxFraction, patchRgba, patchMask }) => ({ space, boxFraction, patch: hash(patchRgba), mask: hash(patchMask) })) ?? [],
    captions: captions ? { digest: captions.digest, overflow: captions.overflow } : null, set: capabilitySummariesDigest ?? null }));
}

/**
 * Method's rows for the held photos. A finished row is kept while its original, its output files and (by `work.engine`)
 * the code that made it are the same; the rest go to a Method run of their own beside the earlier ones. When the folder
 * now teaches other shared logos or captions than a kept row was made with, that photo is made again too. Only a Method run
 * learns them, so when no held photo needs one, a kept photo is made again to find out.
 */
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
    // Before the run: a killed one is found and continued.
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
    // The same photos, only with holds worth another try: that run tries them again itself.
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
