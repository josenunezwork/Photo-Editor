import { lstat, readdir } from 'node:fs/promises';
import { join, posix, resolve } from 'node:path';
import { resolveLocalMethodInvocation } from '@/lib/automation/generalImage/methodInvocation';
import { parseImageMetadataDimensionsFromPrefix } from '@/lib/image/fastHeaderProbe';
import { handBuiltMethodVersion } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import { batchInput, batchLock, batchRead, missing, refuseHeldOutPath } from './batchJournal';
import { canonical, hash } from './identity';
import type { Options } from './args';
import type { ImageRow } from './report';
import type { MethodRunOptions, MethodRunRow } from './methodRun';
import { parseSpec } from './spec';
import { atomic, directory, inside, message, outputPath } from './storage';

export { RELEASE_USAGE } from './releaseUsage';

export interface ReleaseOptions { input: string; out: string; look?: string; concurrency?: number; jobs?: number; dryRun?: boolean }

const MAX_RELEASE_WORKERS = 8;
function workerNumber(name: string, value: number | undefined, max: number): number | undefined {
  if (value === undefined) return undefined;
  if (!Number.isSafeInteger(value) || value < 1 || value > max) throw new Error(`${name} must be an integer from 1 to ${max}.`);
  return value;
}
/** Defaults follow the Method runner's own cores-and-memory budget, capped so a big machine stays responsive. */
export async function releaseWorkers(options: Pick<ReleaseOptions, 'concurrency' | 'jobs'>): Promise<{ concurrency: number; jobs: number }> {
  const concurrency = workerNumber('--concurrency', options.concurrency, 8);
  const jobs = workerNumber('--jobs', options.jobs, 32);
  if (concurrency !== undefined && jobs !== undefined) return { concurrency, jobs };
  const { methodWorkerCount } = await import('./methodWorker');
  const derived = Math.min(MAX_RELEASE_WORKERS, methodWorkerCount(undefined));
  return { concurrency: concurrency ?? derived, jobs: jobs ?? derived };
}
type PrepareRow = Pick<ImageRow, 'sourceImage' | 'listingId' | 'imageId' | 'status' | 'complete' | 'approvedForRelease' | 'sourceSha256'> & {
  holdReason?: ImageRow['holdReason'];
  outputs: readonly { path: string; sha256: string }[];
  exceptions: readonly { reason: string; blocking: boolean }[];
};
interface ReleaseDependencies {
  prepare: (options: Options) => Promise<readonly PrepareRow[]>;
  method: (options: MethodRunOptions) => Promise<readonly MethodRunRow[]>;
}
const dependencies: ReleaseDependencies = {
  prepare: async options => {
    const { runCatalogue } = await import('./run');
    const manifest = await runCatalogue(options, line => console.error(line));
    if (!manifest) throw new Error('Prepare did not complete.');
    return manifest.rows;
  },
  method: async options => {
    const { runMethodFiles } = await import('./methodRun');
    return (await runMethodFiles(options)).rows;
  },
};

export function parseReleaseArgs(args: readonly string[]): ReleaseOptions {
  const values = new Map<string, string>();
  for (let i = 0; i < args.length; i++) {
    const key = args[i]!;
    if (key === '--') continue;
    if (key === '--dry-run') {
      if (values.has(key)) throw new Error('Unknown, repeated or missing argument: ' + key);
      values.set(key, 'true');
      continue;
    }
    const value = args[++i];
    if (!['--in', '--out', '--look', '--concurrency', '--jobs'].includes(key) || values.has(key) || !value || value.startsWith('--')) {
      throw new Error('Unknown, repeated or missing argument: ' + key);
    }
    if (key === '--concurrency' || key === '--jobs') {
      if (!/^[1-9]\d{0,2}$/u.test(value)) throw new Error(key + ' must be a positive integer.');
      values.set(key, value);
    } else values.set(key, refuseHeldOutPath(resolve(value)));
  }
  if (!values.has('--in') || !values.has('--out')) throw new Error('--in and --out are required.');
  return { input: values.get('--in')!, out: values.get('--out')!, ...(values.has('--look') ? { look: values.get('--look')! } : {}),
    ...(values.has('--concurrency') ? { concurrency: Number(values.get('--concurrency')) } : {}),
    ...(values.has('--jobs') ? { jobs: Number(values.get('--jobs')) } : {}), ...(values.has('--dry-run') ? { dryRun: true } : {}) };
}

function sourceName(source: string): string {
  refuseHeldOutPath(source);
  const path = posix.normalize(source);
  if (path === '.' || path.startsWith('/') || path === '..' || path.startsWith('../') || path.includes('\\')) throw new Error('Invalid source path.');
  return path;
}

export function heldReleaseSources(rows: readonly PrepareRow[]): string[] {
  if (rows.some(row => !row.complete)) throw new Error('Use a completed Prepare manifest.');
  const released = new Set(rows.filter(row => row.approvedForRelease).map(row => sourceName(row.sourceImage)));
  return [...new Set(rows.filter(row => row.status === 'held' && !row.approvedForRelease)
    .map(row => sourceName(row.sourceImage)).filter(source => !released.has(source)))].sort();
}

interface ReleaseRow {
  source: string;
  status: 'released' | 'held';
  route: 'prepare' | 'method' | null;
  listingIds: string[];
  imageIds: string[];
  sourceSha256: string | null;
  outputs: { path: string; sha256: string }[];
  reasons: string[];
  prepareReasons: string[];
  methodReasons: string[];
  advisory?: 'logo kept: removal unsafe';
}

// Stage errors can carry a browser stack with the dev server's port, so a resumed run on another
// port would report a different reason for the same photo; keep only the first line.
function reasonText(reason: string): string {
  return reason.split('\n', 1)[0]!.trim();
}

// Qualification reasons carry per-photo measurements in brackets, which would give every photo its
// own group; group by the check and leave the measurements in the row's reasons.
function reasonGroup(reason: string): string {
  const check = reason.replace(/\(.*\)$/su, '');
  if (check.includes('room-scene')) return 'room-scene';
  if (check.includes('source-enlargement-required') || check === 'source-too-small' || check === 'enlargement'
    || check === 'qualification:enlargement') return 'source-too-small';
  return check;
}

export function combineReleaseReport(prepared: readonly PrepareRow[], method: readonly MethodRunRow[], error?: string) {
  const expected = heldReleaseSources(prepared);
  const actual = method.map(row => sourceName(row.source));
  if (new Set(actual).size !== actual.length || actual.some(source => !expected.includes(source))
    || (!error && canonical([...actual].sort()) !== canonical(expected))) throw new Error('Method coverage does not match the held originals.');
  const bySource = new Map<string, PrepareRow[]>();
  for (const row of prepared) {
    const source = sourceName(row.sourceImage);
    bySource.set(source, [...(bySource.get(source) ?? []), row]);
  }
  const rows: ReleaseRow[] = [...bySource.entries()].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([source, entries]) => {
    const approved = entries.find(row => row.approvedForRelease);
    const fallback = method.find(row => sourceName(row.source) === source);
    const written = fallback?.status === 'written' ? fallback : undefined;
    const prepareReasons = [...new Set(entries.flatMap(row => [
      ...(row.holdReason ? [row.holdReason] : []), ...row.exceptions.filter(e => e.blocking).map(e => e.reason),
      ...(!row.approvedForRelease && !row.exceptions.some(e => e.blocking) ? ['prepare:' + row.status] : []),
    ].map(reasonText)))];
    const methodReasons = fallback?.status === 'needs-check'
      ? [...new Set([...(fallback.holdReason ? [fallback.holdReason] : []), ...fallback.failures].map(reasonText))] : [];
    const execution = written?.execution as { catalogueLogo?: { status?: string } } | undefined;
    return {
      source, status: approved || written ? 'released' : 'held', route: approved ? 'prepare' : written ? 'method' : null,
      listingIds: [...new Set(entries.map(row => row.listingId))], imageIds: entries.map(row => row.imageId),
      sourceSha256: approved?.sourceSha256 ?? fallback?.sourceSha256 ?? entries[0]!.sourceSha256,
      outputs: approved ? approved.outputs.map(output => ({ path: 'prepared/' + output.path, sha256: output.sha256 }))
        : written ? written.outputs.map(output => ({ path: 'method/' + output.path, sha256: output.sha256 })) : [],
      reasons: approved || written ? [] : [...new Set([...prepareReasons, ...methodReasons, ...(error && !fallback ? ['run-incomplete'] : [])])],
      prepareReasons, methodReasons,
      ...(!approved && execution?.catalogueLogo?.status === 'kept-unsafe' ? { advisory: 'logo kept: removal unsafe' as const } : {}),
    };
  });
  const groups = new Map<string, string[]>();
  for (const row of rows.filter(row => row.status === 'held')) for (const group of new Set(row.reasons.map(reasonGroup))) {
    groups.set(group, [...(groups.get(group) ?? []), row.source]);
  }
  const held = rows.filter(row => row.status === 'held').length;
  return { schema: 'catalogue-release-v1', complete: !error, localOnly: true, providerRequests: 0, providerSpend: 0,
    count: rows.length, released: rows.length - held, held, logoKeptUnsafe: rows.filter(row => row.advisory).length,
    exitCode: error ? 1 : held ? 2 : 0, ...(error ? { error } : {}),
    holdGroups: [...groups].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([reason, photos]) => ({ reason, count: photos.length, photos })), rows };
}

/** Square edges the fallback Look picks from, largest first. */
const RELEASE_FALLBACK_EDGES = [2000, 1600, 1200, 1000] as const;
/** The Method stage's default enlargement ceiling (`HAND_BUILT_MAX_ENLARGEMENT_DEFAULT`). */
const RELEASE_FALLBACK_ENLARGEMENT = 1.25;

/**
 * The square edge of the fallback Look when no `--look` is given, from each original's shorter edge (null when its
 * header could not be read). 2000 stays whenever the median original reaches it within the Method stage's 1.25x
 * ceiling, and whenever a size is unknown. Otherwise the frame is the largest standard square the median original fills
 * without enlargement, so the photos Prepare holds are not all refused by Method as source-enlargement-required.
 */
export function releaseFallbackEdge(shorterEdges: readonly (number | null)[]): number {
  if (!shorterEdges.length || shorterEdges.some(edge => edge === null)) return RELEASE_FALLBACK_EDGES[0];
  const sorted = (shorterEdges as readonly number[]).slice().sort((a, b) => a - b);
  const median = sorted[(sorted.length - 1) >> 1]!;
  if (median * RELEASE_FALLBACK_ENLARGEMENT >= RELEASE_FALLBACK_EDGES[0]) return RELEASE_FALLBACK_EDGES[0];
  return RELEASE_FALLBACK_EDGES.find(edge => edge <= median) ?? RELEASE_FALLBACK_EDGES[RELEASE_FALLBACK_EDGES.length - 1];
}

/** An original's shorter edge from its header, or null when the header does not say. */
export function releaseShorterEdge(bytes: Uint8Array): number | null {
  const size = parseImageMetadataDimensionsFromPrefix(bytes, bytes.byteLength);
  return size ? Math.min(size.width, size.height) : null;
}

async function inventory(input: string, edges?: (number | null)[]) {
  // Fixture banks require explicit filenames; a folder CLI must never discover a research bank.
  if (/(^|\/)fixtures(\/|$)/u.test(input)) throw new Error('Stage explicitly named fixture files outside the fixture bank first.');
  const entries = await readdir(input, { withFileTypes: true });
  const sources: { source: string; sha256: string }[] = [];
  for (const entry of entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
    refuseHeldOutPath(entry.name);
    if (!/\.(png|jpe?g)$/iu.test(entry.name)) continue;
    if (!entry.isFile()) throw new Error('Source images must be regular files.');
    const bytes = await batchRead(join(input, entry.name), 128 * 1024 ** 2);
    sources.push({ source: entry.name, sha256: hash(bytes) });
    edges?.push(releaseShorterEdge(bytes));
  }
  if (!sources.length) throw new Error('Input needs PNG/JPEG originals in a flat folder.');
  return sources;
}

async function resolveRelease(options: ReleaseOptions) {
  const requestedInput = refuseHeldOutPath(resolve(options.input));
  if (/(^|\/)fixtures(\/|$)/u.test(requestedInput)) throw new Error('Stage explicitly named fixture files outside the fixture bank first.');
  const input = await batchInput(requestedInput);
  const out = refuseHeldOutPath(await outputPath(refuseHeldOutPath(resolve(options.out))));
  if (inside(input, out) || inside(out, input)) throw new Error('Input and output must be separate.');
  const edges: (number | null)[] = [];
  const sources = await inventory(input, edges);
  const edge = releaseFallbackEdge(edges);
  const raw: unknown = options.look ? JSON.parse((await batchRead(options.look, 4 * 1024 ** 2)).toString('utf8'))
    : (await handBuiltMethodVersion({ name: 'Catalogue fallback', request: '', size: { width: edge, height: edge },
      background: '#ffffff', margin: 0.075, shadow: 'keep', logos: { policy: 'remove' } })).definition;
  const invocation = await resolveLocalMethodInvocation(raw);
  if (invocation.method.artifact.logos?.policy !== 'remove') throw new Error('The release Look must use logos: remove.');
  const target = invocation.method.artifact.targetProfile;
  const frame = invocation.method.artifact.helpers.find(helper => helper.op === 'frame-subject');
  if (!frame || frame.op !== 'frame-subject') throw new Error('The release Look needs frame-subject.');
  const margin = typeof frame.margin === 'number' ? frame.margin : invocation.parameters[frame.margin.parameter];
  const spec = parseSpec({ version: 1, background: target.background, shadow: target.shadow === 'add' ? 'rebuild' : target.shadow === 'remove' ? 'none' : 'keep',
    sizes: [{ name: 'square', width: target.width, height: target.height }], format: 'jpeg', quality: 95,
    framing: { rule: 'centre', margin }, mark: null, filename: '{listingId}-{n}.{ext}',
    blockingQc: ['segmentation', 'drift', 'halo', 'fill', 'centre', 'background'], stages: { separation: 'editor', tone: 'match' } });
  const listings = { listings: sources.map(({ source }, i) => ({ id: `product-${i + 1}`, title: `Product ${i + 1}`, images: [{ path: source }] })) };
  // Worker numbers are deliberately not part of the binding: a resumed run may use different ones.
  const binding = { schema: 'catalogue-release-run-v1', input, sources, method: invocation.method, spec, listings };
  const existed = await lstat(out).catch(error => { if (!missing(error)) throw error; });
  if (existed && (!existed.isDirectory() || existed.isSymbolicLink())) throw new Error('Unsafe release output directory.');
  return { input, out, sources, invocation, spec, listings, binding, existed: Boolean(existed) };
}

/** Validates everything a release would, writes nothing to the output folder, and returns the plan. */
export async function planCatalogueRelease(options: ReleaseOptions) {
  const run = await resolveRelease(options);
  let resumes = false;
  if (run.existed) {
    const saved = await batchRead(join(run.out, 'release-run.json')).catch(error => { if (!missing(error)) throw error; });
    if (saved) {
      if (canonical(JSON.parse(saved.toString('utf8'))) !== canonical(run.binding)) throw new Error('Release sources or Look changed; use a fresh --out.');
      resumes = true;
    } else if ((await readdir(run.out)).some(name => name !== '.batch-locks')) throw new Error('Destination is not a release run; use a fresh --out.');
  }
  const bytes = (await Promise.all(run.sources.map(async ({ source }) => (await lstat(join(run.input, source))).size))).reduce((a, b) => a + b, 0);
  return { schema: 'catalogue-release-plan-v1', dryRun: true, localOnly: true, providerRequests: 0, providerSpend: 0,
    count: run.sources.length, sourceBytes: bytes, resumesExistingRun: resumes, stages: ['prepare', 'method'],
    ...(await releaseWorkers(options)), report: join(run.out, 'report.json') };
}

export async function runCatalogueRelease(options: ReleaseOptions, ports: ReleaseDependencies = dependencies) {
  const { input, out, sources, invocation, spec, listings, binding, existed } = await resolveRelease(options);
  const workers = await releaseWorkers(options);
  if (!existed) await directory(out);
  const unlock = await batchLock(out);
  try {
    const saved = await batchRead(join(out, 'release-run.json')).catch(error => { if (!missing(error)) throw error; });
    if (saved) {
      if (canonical(JSON.parse(saved.toString('utf8'))) !== canonical(binding)) throw new Error('Release sources or Look changed; use a fresh --out.');
    } else {
      const unexpected = (await readdir(out)).filter(name => name !== '.batch-locks');
      if (unexpected.length) throw new Error('Destination is not a release run; use a fresh --out.');
      await atomic(out, 'release-run.json', binding);
    }
    await atomic(out, 'listings.json', listings);
    await atomic(out, 'spec.json', spec);
    await atomic(out, 'remove-logo.look.json', invocation.method);
    let prepared: readonly PrepareRow[] = sources.map(({ source, sha256 }, i) => ({ sourceImage: source, listingId: `product-${i + 1}`,
      imageId: source, complete: true, approvedForRelease: false, status: 'error', sourceSha256: sha256, outputs: [], exceptions: [] }));
    await atomic(out, 'report.json', combineReleaseReport(prepared, [], 'Release in progress.'));
    let method: readonly MethodRunRow[] = [];
    let failure: string | undefined;
    try {
      const candidate = await ports.prepare({ listings: join(out, 'listings.json'), assets: input, spec: join(out, 'spec.json'),
        out: join(out, 'prepared'), resume: true, dryRun: false, only: [], shard: null, concurrency: workers.concurrency });
      if (canonical([...new Set(candidate.map(row => sourceName(row.sourceImage)))].sort()) !== canonical(sources.map(row => row.source))) {
        throw new Error('Prepare coverage does not match the input originals.');
      }
      const held = heldReleaseSources(candidate);
      prepared = candidate;
      await atomic(out, 'prepare-held-sources.json', held);
      if (held.length) method = await ports.method({ method: invocation.method, input, out: join(out, 'method'),
        sources: held, witnessSources: sources.map(({ source }) => source), catalogueRelease: true, resume: true, jobs: workers.jobs });
      if (canonical(await inventory(input)) !== canonical(sources)) throw new Error('Originals changed during the release run.');
    } catch (error) { failure = message(error); }
    let report: ReturnType<typeof combineReleaseReport>;
    try { report = combineReleaseReport(prepared, method, failure); }
    catch (error) { report = combineReleaseReport(prepared, [], message(error)); }
    await atomic(out, 'report.json', report);
    return report;
  } finally { await unlock(); }
}
