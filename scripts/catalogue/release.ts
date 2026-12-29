import { lstat, readdir } from 'node:fs/promises';
import { availableParallelism, freemem } from 'node:os';
import { dirname, join, posix, relative, resolve, sep } from 'node:path';
import { resolveLocalMethodInvocation } from '@/lib/automation/generalImage/methodInvocation';
import { LOCAL_CAPABILITY_MISMATCH } from '@/lib/automation/generalImage/methodLocalCompatibility';
import { GENERAL_IMAGE_METHOD_MARK_LIMITS } from '@/lib/automation/generalImage/methodRecipeTypes';
import { validBaselineFraction } from '@/lib/automation/generalImage/methodLocalFraming';
import { QUALITY_CHOICE_ON } from '@/lib/run/quality/choice';
import { handBuiltMethodVersion } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import { batchInput, batchLock, batchRead, missing, refuseHeldOutPath, verifyBatchArtifacts, whoHolds } from './batchJournal';
import { fileHeaderLongEdge, folderCanvasEdge, headerLongEdge, skippedEntries } from './auditSet';
import { folderOf, isCatalogueSourceFileName, NO_ORIGINALS, scanCatalogueFolder, type ReleaseSkipped } from './catalogueFolderInput';
import { canonical, hash } from './identity';
import { GROUND_NOT_PLAIN_HOLD, LIFESTYLE_SOURCE_HOLD, LOOSE_PIECE_HOLD } from './lifestyleSource';
import type { Options } from './args';
import type { ImageRow } from './report';
import { assertNewBrandMarkSavePath, readBrandMarkFile } from './methodBrandMarkFile';
import type { MethodRunOptions, MethodRunRow } from './methodRun';
import type { LocalMethodReceipt } from '@/lib/automation/generalImage/methodLocalRunner';
import { STALE_METHOD_FILE } from './methodSubjectAdmission';
import type { PaidOutlineOutcome } from './paidOutline';
import { releasePaidOutlines, type ReleasePaidOutline } from './releaseOutline';
import type { FinishedQuality, RunQuality } from '../quality/choose';
import { photosThatStay, runReleaseOutlines, type plannedReleaseQuality } from './releaseQuality';
import { keepingMethodWorkers, type KeptMethodWorkers } from './keptMethodWorkers';
import { decisiveReading, releasePersonHoldReason, type ReleasePersonReading } from './releasePersonCheck';
import { paidOutlineSpendCap } from './paidOutlineSpend';
import { MODEL_OUTLINE_NOTE, readReleaseDecisions, rowIn, standingDecision } from './releaseDecisions';
import { newReleaseWork, readReleaseWork, releaseEngine, releaseMethodRows, saveReleaseWork,
  type ReleaseMethodRow, type ReleaseSource } from './releaseReuse';
import { releasedToLook, releaseReady, releaseReadyLines, type ReleaseReady } from './releaseReady';
import { sayWhenStopped, type ReleasePlace } from './releaseStop';
import { isReleaseEntry, markRelease, refuseForeignRelease, refuseOtherForm, releaseRoot, RELEASE_STAGES, RELEASE_TREE_REPORT } from './releaseState';
import { FIRST_OUTLINE_FOLDER, FIRST_OUTLINE_HOLD, FIRST_OUTLINE_NOTE, firstOutlineLine, type FirstOutlines } from './firstOutlineDraft';
import type { runFirstOutlines } from './firstOutline';
import { acceptedSecondOutlines, runSecondOutline, SECOND_OUTLINE_FOLDER, SECOND_OUTLINE_NOTE, secondOutlineLine, secondOutlineModels, secondOutlineTotals, withAcceptedOutlines, type SecondOutlineModel, type SecondOutlineOutcome } from './secondOutline';
import { parseSpec } from './spec';
import { atomic, directory, inside, json, message, outputPath } from './storage';

export { RELEASE_USAGE } from './releaseUsage';
export type { ReleaseSkipped } from './catalogueFolderInput';

export interface ReleaseOptions {
  input: string; out: string; look?: string; concurrency?: number; jobs?: number; dryRun?: boolean;
  /** `--paid-outline`: the spend cap in micro-dollars. Absent, the release sends nothing anywhere. */
  paidOutlineCapMicros?: number;
  /** `--paid-outline-max`: the most photos one run may send. */
  paidOutlineMaxPhotos?: number;
  /** `--recursive`: one release per folder that holds originals, into the same relative folder under `out`. */
  recursive?: boolean;
  /** `--no-smaller`: hold a photo too small for the frame instead of releasing it on a smaller frame. */
  noSmaller?: boolean;
  /** `--brand-marks`: a saved brand-mark set file for folders too small to learn shared marks on their own. */
  brandMarks?: string;
  /** `--save-brand-marks`: save marks learned by Method from this flat folder to a new file. */
  saveBrandMarks?: string;
  /** `--baseline`: align product ground lines at this fraction of output height (0 < fraction <= 1). */
  baseline?: number;
  /** `--quality ask|mac`, and what came of the person's choice. With `quality`, it alone says what may be sent. */
  qualityFlag?: 'ask' | 'mac';
  quality?: RunQuality;
  plannedQuality?: Awaited<ReturnType<typeof plannedReleaseQuality>>;
}
/** The most this run may spend on sending photos; undefined when it sends none. */
const sendingCap = (options: ReleaseOptions) => options.quality ? options.quality.sending?.capMicros : options.paidOutlineCapMicros;

/**
 * Prepare checks that hold a photo for Method. `components` is here because a corner logo Prepare did not recognise
 * stays in the matte as a detached island: without it Prepare released the photo with the logo kept and the frame
 * fitted around product plus logo (batchrun 2026-12-08: 14 of 15 such releases carried components:warn, 0 of 25 clean
 * ones). Method, which removes logos, then handles the photo.
 */
export const RELEASE_BLOCKING_QC = ['segmentation', 'drift', 'halo', 'fill', 'centre', 'background', 'components'] as const;

/**
 * How far the fallback Look may enlarge a product to fill its frame. Measured on the folder's 24 MP originals reduced and
 * enlarged again with the Method's own linear resample: at 1.5x edges stay clean and fine texture keeps about a third of
 * its energy (0.43 at the old 1.25x); at 2x edges are visibly soft and texture falls to 0.14-0.22. 1.5x is also the most
 * a Look may ask for. A photo that needs more stays held, with the factor it needs in its reason.
 */
export const RELEASE_MAX_ENLARGEMENT = 1.5;

/** How far under the Look's share of the frame a released product may span before the report asks for a look. */
const RELEASE_REVIEW_GAP = 0.04;

const MAX_RELEASE_WORKERS = 8;
const GIB = 1024 ** 3;
/**
 * The least memory one release Method worker is given, whatever its photo size: its own process at peak, without the
 * SAM 3.1 child, which the run's workers now share (`SHARED_SAM_RESERVE_BYTES`, set aside once). Measured 2026-12-10
 * with `top` footprint on 12 synthetic textured 1000x1000 photos that needed SAM 3.1 and the object model: each worker
 * process peaked at 1.90 GiB (4 and 8 jobs). Rounded up to a quarter GiB, it equals Method's own 2 GiB floor.
 */
export const RELEASE_METHOD_WORKER_MIN_BYTES = 2 * GIB;
function workerNumber(name: string, value: number | undefined, max: number): number | undefined {
  if (value === undefined) return undefined;
  if (!Number.isSafeInteger(value) || value < 1 || value > max) throw new Error(`${name} must be an integer from 1 to ${max}.`);
  return value;
}
/** What the default worker count is sized from; absent fields mean this machine now and a photo size nobody read. */
export interface ReleaseWorkerSizing {
  /** The folder's largest original in pixels, from headers; undefined (any size unreadable) keeps the largest estimate. */
  readonly largestSourcePixels?: () => Promise<number | undefined>;
  readonly available?: number;
  readonly cores?: number;
}
/**
 * Explicit numbers are returned as given. Otherwise one count for both stages (`samWorkerPlan`): as many shared SAM 3.1
 * children as fit after 1 GiB of headroom, each with Method's group of workers at the per-worker estimate for the
 * folder's largest original (never below the measured worker floor), capped by the cores and `MAX_RELEASE_WORKERS`.
 */
export async function releaseWorkers(options: Pick<ReleaseOptions, 'concurrency' | 'jobs'>, sizing: ReleaseWorkerSizing = {}): Promise<{ concurrency: number; jobs: number }> {
  const concurrency = workerNumber('--concurrency', options.concurrency, 8);
  const jobs = workerNumber('--jobs', options.jobs, 32);
  if (concurrency !== undefined && jobs !== undefined) return { concurrency, jobs };
  const { methodWorkerMemoryEstimate } = await import('./methodWorker');
  const { samWorkerPlan, SAM_METHOD_CHILD_BYTES, SAM_METHOD_WORKERS_PER_CHILD } = await import('./samWorkerPlan');
  const perWorker = Math.max(RELEASE_METHOD_WORKER_MIN_BYTES, methodWorkerMemoryEstimate(await sizing.largestSourcePixels?.()));
  // Measured 2026-12-10 (w-samscale, 16 synthetic photos that all needed SAM 3.1, median of 3 interleaved, MPS): 4
  // workers on one child 204.6 s, 6 on one 191.2 s, 8 on one 180.6 s, 8 on two 151.7 s, 4 on four 129.9 s. More
  // children, not more workers per child, made runs faster. The plan uses the ratio Method groups its workers by
  // (`SAM_METHOD_WORKERS_PER_CHILD`, which says why it stays 4 with Core ML on).
  const { workers: derived } = samWorkerPlan({
    available: sizing.available ?? process.availableMemory?.() ?? freemem(), cores: sizing.cores ?? availableParallelism(),
    perWorkerBytes: perWorker, childBytes: SAM_METHOD_CHILD_BYTES, ratio: SAM_METHOD_WORKERS_PER_CHILD, maxWorkers: MAX_RELEASE_WORKERS,
  });
  return { concurrency: concurrency ?? derived, jobs: jobs ?? derived };
}
/** A folder's own sizing: its originals' headers, read only when a count is left to derive. */
async function folderWorkers(options: ReleaseOptions, input: string, sources: readonly { source: string }[], machine?: ReleaseDependencies['machine']) {
  return releaseWorkers(options, { ...machine?.(), largestSourcePixels: async () => {
    const { largestSourcePixels } = await import('./methodRun');
    return largestSourcePixels(input, sources.map(({ source }) => source));
  } });
}
type PrepareRow = Pick<ImageRow, 'sourceImage' | 'listingId' | 'imageId' | 'status' | 'complete' | 'approvedForRelease' | 'sourceSha256'> & {
  holdReason?: ImageRow['holdReason'];
  outputs: readonly { path: string; sha256: string }[];
  exceptions: readonly { reason: string; blocking: boolean }[];
  marketplace?: ImageRow['marketplace'];
};
/** One stderr line per Method photo, in the same shape as `method run --json` progress. */
export function methodProgressLine(progress: { completed: number; count: number; skipped: boolean; row: MethodRunRow }): void {
  const { row } = progress;
  const reason = row.status === 'written' ? '' : ` (${reasonText(row.holdReason ?? row.failures[0] ?? row.status)})`;
  console.error(`Method [${progress.completed}/${progress.count}] ${progress.skipped ? 'resumed ' : ''}${row.status} ${JSON.stringify(row.source)}${reason}`);
}
interface ReleaseDependencies {
  prepare: (options: Options) => Promise<readonly PrepareRow[]>;
  method: (options: MethodRunOptions) => Promise<readonly MethodRunRow[]>;
  /** Called with `--paid-outline`, and without a cap when an earlier run left paid answers to read. */
  outline?: (options: Parameters<typeof runReleaseOutlines>[0]) => Promise<PaidOutlineOutcome>;
  /** The models that may outline a photo again when its own outline failed; without it none does. */
  secondOutlines?: () => Promise<readonly SecondOutlineModel[]>;
  /** Gives photos held for their outline a picture to look at; without it none gets one. */
  firstOutlines?: typeof runFirstOutlines;
  /** The person check over the originals about to be released, whatever stage released them. */
  personCheck?: (options: { input: string; method: unknown; sources: readonly string[]; jobs: number; kept?: KeptMethodWorkers }) => Promise<ReadonlyMap<string, ReleasePersonReading>>;
  /** The version of the code and models that make the pictures; without it no work of an earlier run is proven or recorded. */
  engine?: (method: unknown) => Promise<string>;
  /** Free memory and cores for the default worker count; absent, this machine now. */
  machine?: () => { available?: number; cores?: number };
}
/** For the line said after a stop; a process runs one release. */
let place: ReleasePlace | null = null;
const dependencies: ReleaseDependencies = {
  engine: releaseEngine,
  secondOutlines: secondOutlineModels,
  firstOutlines: async options => (await import('./firstOutline')).runFirstOutlines(options),
  prepare: async options => {
    const { runCatalogue } = await import('./run');
    const manifest = await runCatalogue(options, line => {
      if (place && /^product-\d+ image \d+: /u.test(line)) place.done++;
      console.error(line);
    });
    if (!manifest) throw new Error('Prepare did not complete.');
    return manifest.rows;
  },
  method: async options => {
    const { runMethodFiles } = await import('./methodRun');
    // Method is the long stage (seconds per photo); without these lines a 300-photo release prints nothing for minutes.
    console.error(`Method: ${options.sources?.length ?? 0} held original(s), ${options.jobs ?? 'default'} worker(s).`);
    return (await runMethodFiles({ ...options, onProgress: progress => {
      // Counted here: `completed` is the photo's place in the list, and later ones can be done first.
      place = { stage: 'Method', done: place?.stage === 'Method' && place.count === progress.count && place.done < place.count ? place.done + 1 : 1, count: progress.count };
      methodProgressLine(progress);
    } })).rows;
  },
  outline: options => runReleaseOutlines(options),
  personCheck: async options => {
    const { runReleasePersonCheck, releasePersonWorkerCount } = await import('./releasePersonCheck');
    const started = performance.now();
    console.error(`Person check: ${options.sources.length} photo(s), ${options.kept?.readers.length ? "on Method's open models" : `up to ${releasePersonWorkerCount(options.jobs, options.sources.length)} worker(s)`}.`);
    try { return await runReleasePersonCheck(options.input, options.method, options.sources, options.jobs, { kept: options.kept }); }
    finally { console.error(`Person check: done in ${((performance.now() - started) / 1000).toFixed(1)} s.`); }
  },
};

export function parseReleaseArgs(args: readonly string[], qualityChoice = QUALITY_CHOICE_ON): ReleaseOptions {
  const values = new Map<string, string>();
  for (let i = 0; i < args.length; i++) {
    const key = args[i]!;
    if (key === '--') continue;
    if (key === '--dry-run' || key === '--paid-outline' || key === '--recursive' || key === '--no-smaller') {
      if (values.has(key)) throw new Error('Unknown, repeated or missing argument: ' + key);
      values.set(key, 'true');
      continue;
    }
    const value = args[++i];
    if (!['--in', '--out', '--look', '--concurrency', '--jobs', '--spend-cap', '--paid-outline-max', '--brand-marks', '--save-brand-marks', '--baseline', ...(qualityChoice ? ['--quality'] : [])].includes(key) || values.has(key) || !value || value.startsWith('--')) {
      throw new Error('Unknown, repeated or missing argument: ' + key);
    }
    if (key === '--concurrency' || key === '--jobs' || key === '--paid-outline-max') {
      if (!/^[1-9]\d{0,2}$/u.test(value)) throw new Error(key + ' must be a positive integer.');
      values.set(key, value);
    } else if (key === '--baseline') {
      const parsed = Number(value);
      if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/u.test(value) || !validBaselineFraction(parsed)) {
        throw new Error('--baseline must be a fraction greater than 0 and at most 1.');
      }
      values.set(key, value);
    } else if (key === '--quality') {
      // There is no `best`: a yes is given to the words, not typed by whoever starts the command.
      if (value !== 'ask' && value !== 'mac') throw new Error('--quality is ask (choose again, in a terminal) or mac (send nothing in this run).');
      values.set(key, value);
    } else values.set(key, key === '--spend-cap' ? value : refuseHeldOutPath(resolve(value)));
  }
  if (!values.has('--in') || !values.has('--out')) throw new Error('--in and --out are required.');
  if ((values.has('--spend-cap') || values.has('--paid-outline-max')) && !values.has('--paid-outline')) throw new Error('--spend-cap and --paid-outline-max are only for --paid-outline.');
  if (values.has('--quality') && (values.has('--paid-outline') || values.has('--recursive'))) throw new Error('--quality cannot be combined with --paid-outline or --recursive.');
  // Each folder keeps its own spend ledger, so one cap could not bound a recursive run.
  if (values.has('--paid-outline') && values.has('--recursive')) throw new Error('--paid-outline cannot be combined with --recursive; release each folder on its own.');
  if (values.has('--brand-marks') && values.has('--save-brand-marks')) throw new Error('--save-brand-marks saves marks learned from this run and cannot be combined with --brand-marks.');
  if (values.has('--save-brand-marks') && values.has('--recursive')) throw new Error('--save-brand-marks cannot be combined with --recursive; save marks from one flat folder, then pass --brand-marks FILE with --recursive.');
  return { input: values.get('--in')!, out: values.get('--out')!, ...(values.has('--look') ? { look: values.get('--look')! } : {}),
    ...(values.has('--concurrency') ? { concurrency: Number(values.get('--concurrency')) } : {}),
    ...(values.has('--jobs') ? { jobs: Number(values.get('--jobs')) } : {}), ...(values.has('--dry-run') ? { dryRun: true } : {}),
    ...(values.has('--paid-outline') ? { paidOutlineCapMicros: paidOutlineSpendCap(values.get('--spend-cap')) } : {}),
    ...(values.has('--paid-outline-max') ? { paidOutlineMaxPhotos: Number(values.get('--paid-outline-max')) } : {}),
    ...(values.has('--recursive') ? { recursive: true } : {}), ...(values.has('--no-smaller') ? { noSmaller: true } : {}),
    ...(values.has('--brand-marks') ? { brandMarks: values.get('--brand-marks')! } : {}),
    ...(values.has('--save-brand-marks') ? { saveBrandMarks: values.get('--save-brand-marks')! } : {}),
    ...(values.has('--baseline') ? { baseline: Number(values.get('--baseline')) } : {}),
    ...(values.has('--quality') ? { qualityFlag: values.get('--quality') as 'ask' | 'mac' } : {}) };
}

function sourceName(source: string): string {
  refuseHeldOutPath(source);
  const path = posix.normalize(source);
  if (path === '.' || path.startsWith('/') || path === '..' || path.startsWith('../') || path.includes('\\')) throw new Error('Invalid source path.');
  return path;
}

/** Prepare reads PNG and JPEG only (it refuses the rest as `unsupported-extension`); Method reads every admitted format. */
const PREPARE_READS = /\.(png|jpe?g)$/iu;

/** Originals Method takes over: Prepare holds, plus admitted formats Prepare cannot read (WebP, HEIC, `.jpe`). */
export function heldReleaseSources(rows: readonly PrepareRow[]): string[] {
  if (rows.some(row => !row.complete)) throw new Error('Use a completed Prepare manifest.');
  const released = new Set(rows.filter(row => row.approvedForRelease).map(row => sourceName(row.sourceImage)));
  return [...new Set(rows.filter(row => !row.approvedForRelease && (row.status === 'held' || !PREPARE_READS.test(row.sourceImage)))
    .map(row => sourceName(row.sourceImage)).filter(source => !released.has(source)))].sort();
}

/**
 * True when Prepare finished a picture that passed every check and handed it on only because its product needs more
 * enlargement than the Look allows. A paid outline cannot make the photo larger, so it is never sent; and if Method
 * cannot finish it either, this picture is released for review rather than leaving the photo with no result.
 */
function heldForEnlargementOnly(row: PrepareRow): boolean {
  const blocking = row.exceptions.filter(entry => entry.blocking);
  return !row.holdReason && row.status === 'held' && row.outputs.length > 0
    && blocking.length === 1 && blocking[0]!.reason.startsWith('enlargement(');
}

interface ReleaseRow {
  source: string;
  status: 'released' | 'held';
  route: 'prepare' | 'method' | null;
  listingIds: string[];
  imageIds: string[];
  sourceSha256: string | null;
  outputs: { path: string; sha256: string }[];
  /**
   * The finished picture of a held photo, from the last stage that made one. It is not released: it is here so a person
   * can look at it and accept it. `width` and `height` are its frame, when the stage recorded one.
   */
  draft?: { stage: 'prepare' | 'method' | 'outline' | 'second-outline' | 'first-outline'; outputs: { path: string; sha256: string }[]; width?: number; height?: number };
  /** The draft was cut out by another on-device model (`secondOutline.ts`): which one, and what a person must look for. */
  secondOutline?: { model: string; note: string };
  /** The draft shows the likeliest thing in the photo, which nobody pointed at (`firstOutline.ts`). */
  firstOutline?: { note: string };
  reasons: string[];
  prepareReasons: string[];
  methodReasons: string[];
  /** What a person should check on a released picture or a model-outlined draft, in words: a kept logo, a product the photo itself cuts off, or the outline. */
  advisory?: string;
  /** The draft's product outline came from the paid provider; everything else about it was made on device. */
  paidOutline?: true;
  /**
   * The released picture is on a smaller frame, was enlarged only to the limit or kept at native scale, or shows its
   * product well under the share the Look asks for. `fill` is the share of the frame the product spans, when it is less than the Look asks;
   * `review` marks a photo that looks clearly different from its neighbours.
   */
  smaller?: { width: number; height: number; note: string; fill?: number; review?: true };
  /** The released picture enlarges its product past the Look's limit. */
  overEnlarged?: { note: string; review: true };
  /** The released picture could not reach `--baseline` inside the Look's margin and was clamped. */
  baselineClamped?: true;
  /** The release person check, on a row it held or whose person mask SAM 3.1 set aside. */
  personCheck?: ReleasePersonReading;
}

// Stage errors can carry a browser stack with the dev server's port, so a resumed run on another
// port would report a different reason for the same photo; keep only the first line.
// The browser's "page.evaluate: Error: " wrapper is plumbing, not part of what went wrong.
function reasonText(reason: string): string {
  return reason.split('\n', 1)[0]!.trim().replace(/^page\.evaluate: (?:Error: )?/u, '');
}

/** Says how much enlargement a too-small photo needs, so the owner knows what to supply. */
function enlargementReason(failure: string, execution: unknown): string {
  const needs = (execution as { requiredEnlargement?: unknown } | undefined)?.requiredEnlargement;
  return failure === 'source-enlargement-required' && typeof needs === 'number'
    ? `source-enlargement-required(needs=${needs.toFixed(2)}x,limit=${((execution as { enlargementLimit?: number }).enlargementLimit ?? RELEASE_MAX_ENLARGEMENT).toFixed(2)}x: supply a larger photo, or pass a --look with a smaller size)` : failure;
}

// Qualification reasons carry per-photo measurements in brackets, which would give every photo its
// own group; group by the check and leave the measurements in the row's reasons.
function reasonGroup(reason: string): string {
  const check = reason.replace(/\(.*\)$/su, '');
  if (check.includes('room-scene')) return 'room-scene';
  // Each decoder names the file differently ("source.jpg", "source.png"), so a damaged folder made one group per extension.
  if (/unable to decode image|could not be decoded/iu.test(check)) return 'source-unreadable';
  if (check.includes('source-enlargement-required') || check === 'source-too-small' || check === 'enlargement'
    || check === 'qualification:enlargement') return 'source-too-small';
  return check;
}

/** The Look's frame and size rules, so a release can say how a picture differs from them. */
export interface ReleaseFrame {
  readonly width: number; readonly height: number;
  /** The share of the frame the Look's margin leaves. */
  readonly fill?: number;
  /** The most the Look allows a product to be enlarged. */
  readonly limit?: number;
}

/** What the released picture did to its product, read from the record of the picture itself and not from its route. */
interface ReleasedSize { readonly width?: number; readonly height?: number; readonly scale?: number; readonly fill?: number }

function preparedSize(row: PrepareRow): ReleasedSize {
  const canvasChoice = row.marketplace?.canvasChoice, metrics = row.marketplace?.metrics;
  return { ...(canvasChoice ? { width: canvasChoice.width, height: canvasChoice.height, scale: canvasChoice.scale } : {}),
    ...(metrics ? { fill: metrics.fillLongest } : {}) };
}

function methodSize(row: MethodRunRow): ReleasedSize {
  const transform = (row.execution as LocalMethodReceipt | undefined)?.derived?.transform;
  if (!transform) return { width: row.outputWidth, height: row.outputHeight, fill: row.outputFill };
  const { canvas: { width, height }, placedBox: box, scale } = transform;
  return { width, height, scale, fill: Math.max((box.right - box.left) / width, (box.bottom - box.top) / height) };
}

/** Says how far past the limit the released picture enlarged its product, and what stopped Method from finishing it within. */
function overEnlargedRelease(size: ReleasedSize, frame: ReleaseFrame | undefined, held: PrepareRow | undefined, methodReasons: readonly string[]): ReleaseRow['overEnlarged'] {
  const [, needs, most] = /needs=([\d.]+)x,limit=([\d.]+)x/u.exec(held?.exceptions.find(entry => entry.blocking)?.reason ?? '') ?? [];
  const scale = size.scale ?? Number(needs), limit = frame?.limit ?? Number(most);
  if (!held && !(scale > limit + 1e-6)) return undefined;
  return { review: true, note: `enlarged ${scale.toFixed(2)}x, past the ${limit.toFixed(2)}x limit: check that it is sharp enough`
    + (held ? ' and that no old background is left at its edge or in an opening, such as a handle' : '')
    + (methodReasons.length ? ` (not finished within the limit: ${methodReasons.join('; ')})` : '') };
}

/** Says when the released picture has a smaller frame than the Look's, or shows its product smaller than the Look asks. */
function smallerRelease(size: ReleasedSize, row: MethodRunRow | undefined, frame: ReleaseFrame | undefined): ReleaseRow['smaller'] {
  const { width, height } = size;
  if (width === undefined || height === undefined) return undefined;
  const smallerFrame = frame ? width < frame.width || height < frame.height : row?.fallback === 'smaller-frame';
  // A product shown well under its neighbours' share, or on a frame cut to its own size, needs a look. The plain
  // smaller frame of a small original does not: the product keeps its share there.
  const under = size.fill !== undefined && frame?.fill !== undefined && size.fill < frame.fill - RELEASE_REVIEW_GAP;
  const tooSmall = row?.fallback !== undefined || row?.keptOwnSize === true;
  if (!smallerFrame && !under && !tooSmall) return undefined;
  const of = frame ? `the ${frame.width}x${frame.height} frame` : 'the frame';
  const shown = under ? size.fill : row?.outputFill;
  const fill = shown !== undefined ? { fill: shown } : {};
  const spans = shown !== undefined ? ` (product spans ${Math.round(shown * 100)}% of it)` : '';
  const review = under || (smallerFrame && row?.fallback !== 'smaller-frame') ? { review: true as const } : {};
  // Another rule, such as keeping clear of a corner logo, can also show a product smaller; the source is not to blame there.
  const why = tooSmall || smallerFrame ? ': source too small' : ': less than the Look asks for';
  if (smallerFrame) return { width, height, note: `released at ${width}x${height}, smaller than ${of}${spans}${why}`, ...fill, ...review };
  // A product cut off at one edge can stay at native scale although Method was asked to enlarge it to the limit.
  const enlarged = row?.fallback === 'limited-enlargement' && !(size.scale !== undefined && size.scale <= 1 + 1e-6);
  const how = !tooSmall ? '' : enlarged ? ' enlarged only to the limit' : ' at native scale, not enlarged';
  return { width, height, note: `released in ${of}${how}${spans}${why}`, ...fill, ...review };
}

const LOGO_KEPT = 'logo kept: removal unsafe', LOGO_SEEN = 'something like a logo was in the photo: check that none of it is left', CUT_OFF = 'the photo cuts the product off at the ';
/**
 * Says at which sides Prepare saw the product run out of its original (`prepareRenderNotes`), whichever stage finished the
 * picture. Not where Method finished it with an outline of its own that stays clear of the border: Prepare's outline, which
 * it refused, held backdrop, and that is what ran out of the photo.
 */
function cutOffByPhoto(entries: readonly PrepareRow[], written: MethodRunRow | undefined): string {
  if ((written?.execution as LocalMethodReceipt | undefined)?.subject?.borderContact === 0) return '';
  const measured = entries.flatMap(row => row.exceptions.map(entry => /product-touches-photo-edge\((.*),limit=/u.exec(entry.reason)?.[1] ?? ''));
  const sides = [...new Set(measured.flatMap(sizes => sizes.match(/top|right|bottom|left/gu) ?? []))];
  return sides.length ? CUT_OFF + sides.join(' and ') : '';
}

const PICTURE = /\.(png|jpe?g|webp)$/iu;
const STAGE_FOLDER = { prepare: 'prepared/', method: 'method/', outline: 'outline/', 'second-outline': 'second-outline/', 'first-outline': 'first-outline/' } as const;

/** The first of these that finished a picture, given last stage first. */
function heldDraft(made: readonly (readonly [stage: keyof typeof STAGE_FOLDER, outputs: readonly { path: string; sha256: string }[] | undefined, size?: ReleasedSize, folder?: string])[]): ReleaseRow['draft'] {
  for (const [stage, outputs, { width, height } = {}, folder = STAGE_FOLDER[stage]] of made) {
    if (!outputs?.some(output => PICTURE.test(output.path))) continue;
    return { stage, outputs: outputs.map(output => ({ path: folder + output.path, sha256: output.sha256 })),
      ...(width !== undefined && height !== undefined ? { width, height } : {}) };
  }
  return undefined;
}

/**
 * The hold groups a held row is listed under. A row needing a larger original is listed only under source-too-small,
 * and a room scene the Method saw as a busy scene only under room-scene, so each counts once where its fix lies.
 * room-scene without the busy-scene route keeps every group: a product on a vignette can be mis-tagged a room scene,
 * and hiding it there would hide a fixable not-separated hold.
 */
function holdGroupsOf(row: ReleaseRow, method: MethodRunRow | undefined): string[] {
  const groups = [...new Set(row.reasons.map(reasonGroup))];
  const route = (method?.execution as { subjectAdmission?: { route?: unknown } } | undefined)?.subjectAdmission?.route;
  if (groups.includes('room-scene') && route === 'busy-scene') return ['room-scene'];
  if (groups.includes('source-too-small')) return ['source-too-small'];
  if (groups.includes(LOOSE_PIECE_HOLD)) return groups.filter(group => group !== 'more-than-one-product');
  return groups;
}

export function combineReleaseReport(prepared: readonly PrepareRow[], method: readonly ReleaseMethodRow[], error?: string,
  skipped: readonly ReleaseSkipped[] = [], outline?: ReleasePaidOutline, frame?: ReleaseFrame,
  person?: ReadonlyMap<string, ReleasePersonReading>, again?: SecondOutlineOutcome, quality?: RunQuality['record'], first?: FirstOutlines) {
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
    const made = fallback?.status === 'written' ? fallback : undefined;
    const methodFolder = (fallback?.folder ?? 'method') + '/';
    const enlargedOnly = entries.find(heldForEnlargementOnly);
    // With --no-smaller a keep-size Look still shrinks the product inside Method and names no fallback. Prepare's
    // full-size picture is what that option asks for.
    const written = enlargedOnly && made?.keptOwnSize && !made.fallback ? undefined : made;
    const sent = outline?.summary.photos.find(photo => photo.source === source && photo.status !== 'admitted');
    const named = (reason: string) => reason === GROUND_NOT_PLAIN_HOLD && first?.people?.has(source) ? LIFESTYLE_SOURCE_HOLD : reason;
    const prepareReasons = [...new Set(entries.flatMap(row => [
      ...(row.holdReason ? [row.holdReason] : []), ...row.exceptions.filter(e => e.blocking).map(e => e.reason),
      ...(!row.approvedForRelease && !row.exceptions.some(e => e.blocking) ? ['prepare:' + row.status] : []),
    ].map(reason => named(reasonText(reason)))))];
    const methodReasons = fallback?.status === 'needs-check'
      ? [...new Set([...(fallback.holdReason ? [fallback.holdReason] : []), ...fallback.failures.map(failure => enlargementReason(failure, fallback.execution)),
        ...(sent ? ['paid-outline-' + sent.status + (sent.reason ? ': ' + sent.reason : '')] : [])].map(reason => named(reasonText(reason))))] : [];
    // Once the check ran, a released row it has no reading for is held, never released unchecked.
    const finished = approved ?? (written ? undefined : enlargedOnly);
    const reading = finished || written ? person && (person.get(source) ?? { verdict: 'unavailable', error: 'not checked' }) : undefined;
    // A person or hand in the original: held as a lifestyle photo, whichever stage would have released it.
    const personHold = releasePersonHoldReason(reading);
    const released = Boolean(finished || written) && !personHold;
    const size = !released ? undefined : finished ? preparedSize(finished) : methodSize(written!);
    const overEnlarged = size && overEnlargedRelease(size, frame, approved ? undefined : finished, methodReasons);
    const smaller = size && smallerRelease(size, finished ? undefined : written, frame);
    // `second` and `tried` are only ever drafts, also when they passed every Method check. Never let one into `made`: no check says that such a cut-out is whole.
    const second = outline?.rows.find(row => sourceName(row.source) === source);
    const drafted = finished ?? entries.find(row => row.outputs.length > 0);
    // A paid answer found in another output folder comes after the second try: that picture goes first, unless a person accepted the other.
    const tried = second?.outputs.length && !again?.summary.photos.some(photo => photo.source === source && photo.status === 'kept') ? undefined : again?.shown.get(source);
    const guess = first?.shown.get(source);
    const draft = released ? undefined : heldDraft([
      // A photo held only by the person check already has the picture its stage would have released.
      ...(finished ? [['prepare', finished.outputs, preparedSize(finished)] as const] : []),
      // Before the paid one only when a person accepted it.
      ['second-outline', tried?.row.outputs, tried && methodSize(tried.row), tried && tried.folder + '/'],
      ['outline', second?.outputs, second && methodSize(second), `outline/${second?.folder ?? 'method'}/`], ['method', fallback?.outputs, fallback && methodSize(fallback), methodFolder],
      // Only ever a draft, like the second outline, and never a reason to release.
      ['first-outline', guess?.row.outputs, guess && methodSize(guess.row), guess && guess.folder + '/'],
      ['prepare', drafted?.outputs, drafted && preparedSize(drafted)],
    ]);
    const outlined = draft?.stage === 'outline';
    const execution = (outlined ? second : written)?.execution as { catalogueLogo?: { status?: string; logoSeen?: string }; logoSeen?: string; baseline?: { status?: string } } | undefined;
    const baselineClamped = released && (finished
      ? finished.exceptions.some(e => e.reason === 'baseline-clamped')
      : execution?.baseline?.status === 'clamped') ? true : undefined;
    const logoSeen = execution?.catalogueLogo?.status === 'kept-no-mark' ? execution.catalogueLogo.logoSeen : execution?.logoSeen;
    const advisory = released || outlined ? [outlined ? MODEL_OUTLINE_NOTE : '', !approved && execution?.catalogueLogo?.status === 'kept-unsafe' ? LOGO_KEPT : '',
      !approved && logoSeen && logoSeen !== 'none' && logoSeen !== 'filled-corner' ? LOGO_SEEN : '',
      cutOffByPhoto(entries, finished ? undefined : written)].filter(Boolean).join('; ') : '';
    return {
      source, status: released ? 'released' : 'held', route: !released ? null : finished ? 'prepare' : 'method',
      listingIds: [...new Set(entries.map(row => row.listingId))], imageIds: entries.map(row => row.imageId),
      sourceSha256: finished?.sourceSha256 ?? fallback?.sourceSha256 ?? entries[0]!.sourceSha256,
      outputs: !released ? [] : finished ? finished.outputs.map(output => ({ path: 'prepared/' + output.path, sha256: output.sha256 }))
        : written!.outputs.map(output => ({ path: methodFolder + output.path, sha256: output.sha256 })),
      ...(draft ? { draft } : {}),
      ...(tried && draft?.stage === 'second-outline' ? { secondOutline: { model: tried.model, note: SECOND_OUTLINE_NOTE } } : {}),
      ...(draft?.stage === 'first-outline' ? { firstOutline: { note: FIRST_OUTLINE_NOTE } } : {}),
      // Prepare's format refusal is not a reason to show once Method has taken the photo over.
      reasons: personHold ? [personHold] : released ? [] : [...new Set([...prepareReasons.filter(reason => !fallback || reason !== 'unsupported-extension'),
        ...methodReasons, ...(error && !fallback ? ['run-incomplete'] : [])])],
      prepareReasons, methodReasons,
      ...(advisory ? { advisory } : {}),
      ...(outlined ? { paidOutline: true as const } : {}),
      ...(smaller ? { smaller } : {}),
      ...(overEnlarged ? { overEnlarged } : {}),
      ...(baselineClamped ? { baselineClamped } : {}),
      ...(reading && reading.verdict !== 'clear' ? { personCheck: reading } : {}),
    };
  });
  const groups = new Map<string, string[]>();
  for (const row of rows.filter(row => row.status === 'held')) for (const group of holdGroupsOf(row, method.find(m => sourceName(m.source) === row.source))) {
    groups.set(group, [...(groups.get(group) ?? []), row.source]);
  }
  const held = rows.filter(row => row.status === 'held').length;
  const skippedPhotos = skipped.filter(entry => entry.photo).length;
  const releasedWith = (note: string) => rows.filter(row => row.status === 'released' && row.advisory?.includes(note)).length;
  const baselineClampedCount = rows.filter(row => row.baselineClamped).length;
  // Without --paid-outline these three stay exactly as they always were; with it they say what was sent and spent (USD).
  const provider = outline ? { localOnly: false, providerRequests: outline.summary.sent, providerSpend: outline.summary.spend.thisRunMicros / 1_000_000 }
    : { localOnly: true, providerRequests: 0, providerSpend: 0 };
  return { schema: 'catalogue-release-v1', complete: !error, ...provider,
    count: rows.length, released: rows.length - held, held, skippedPhotos, logoKeptUnsafe: releasedWith(LOGO_KEPT), productCutOff: releasedWith(CUT_OFF),
    releasedSmaller: rows.filter(row => row.smaller).length,
    releasedOverEnlarged: rows.filter(row => row.overEnlarged).length,
    releasedForReview: rows.filter(row => row.smaller?.review || row.overEnlarged).length,
    releasedToLook: releasedToLook(rows),
    ...(baselineClampedCount ? { baselineClamped: baselineClampedCount } : {}),
    exitCode: error ? 1 : held || skippedPhotos ? 2 : 0, ...(error ? { error } : {}), skipped: [...skipped],
    holdGroups: [...groups].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([reason, photos]) => ({ reason, count: photos.length, photos })), rows,
    ...(outline ? { paidOutline: outline.summary } : {}), ...(again ? { secondOutline: again.summary } : {}), ...(first ? { firstOutline: first.summary } : {}),
    ...(quality ? { quality: { ...quality, ...(outline && quality.choice !== 'this-mac' ? { sent: outline.summary.photos.filter(photo => photo.left).map(photo => photo.source),
      spentMicros: outline.summary.spend.thisRunMicros } : {}) } satisfies FinishedQuality } : {}) };
}

const baselineClampedLine = (count: number) =>
  `  baseline: ${count} released photo(s) were clamped by the Look's margin and did not reach --baseline; adjust --baseline or the Look's margin so each product fits inside the frame.`;

/** A few plain lines for the terminal; stdout keeps the full JSON report. */
export function releaseSummaryText(report: ReturnType<typeof combineReleaseReport> & { readonly ready?: ReleaseReady | null }, path: string): string {
  const lines = [`${report.complete ? 'Release complete' : 'Release INCOMPLETE'}: ${report.released} of ${report.count} photos released`
    + (report.releasedSmaller ? ` (${report.releasedSmaller} released smaller)` : '')
    + (report.releasedForReview ? `, ${report.releasedForReview} of them to review for size` : '') + `, ${report.held} held`
    + (report.skippedPhotos ? `, ${report.skippedPhotos} not read` : '') + (report.logoKeptUnsafe ? `, ${report.logoKeptUnsafe} with a logo kept` : '')
    + (report.productCutOff ? `, ${report.productCutOff} to check because the photo cuts the product off` : '') + '.'];
  if (report.baselineClamped) lines.push(baselineClampedLine(report.baselineClamped));
  // A run under the quality choice says in its own sentences what was sent and why not (`releaseQualityLines`).
  const groups = report.holdGroups.filter(group => !report.quality || !group.reason.startsWith('paid-outline-'));
  for (const group of groups.sort((a, b) => b.count - a.count).slice(0, 6)) lines.push(`  held ${group.count}: ${group.reason}`);
  for (const entry of report.skipped.filter(item => item.photo)) lines.push(`  not read: ${entry.source} (${entry.reason})`);
  if (report.paidOutline) {
    const paid = report.paidOutline;
    const dollars = (micros: number, digits: number) => '$' + (micros / 1_000_000).toFixed(digits);
    if (!report.quality) lines.push(`  paid outline: ${paid.sent} sent, ${paid.admitted} admitted, ${paid.refused} refused, ${paid.cached} reused, ${paid.notSent} not sent; `
      + `${dollars(paid.spend.thisRunMicros, 4)} this run, ${dollars(paid.spend.ledgerMicros, 4)} of the ${dollars(paid.spend.capMicros, 2)} cap in all.`);
    const drafts = report.rows.filter(row => row.paidOutline).length;
    if (drafts && (!report.quality || report.quality.choice === 'this-mac')) lines.push(`  ${drafts} held with a draft cut out this way: look at each with catalogue:review. Only one you accept is packaged.`);
  }
  if (report.secondOutline) lines.push('  ' + secondOutlineLine(report.secondOutline) + '.');
  if (report.firstOutline) lines.push('  ' + firstOutlineLine(report.firstOutline) + '.');
  if (report.error) lines.push('  ' + report.error);
  lines.push(...releaseReadyLines(report, dirname(path)), `Report: ${path} (exit ${report.exitCode})`);
  return lines.join('\n');
}

/**
 * The square edge of the fallback Look when no `--look` is given, from each original's long edge (null when its header
 * could not be read). It is `deriveSetTarget`'s canvas rule, the same one the set audit uses (`folderCanvasEdge`):
 * the largest standard size no longer than the 25th-percentile qualifying source, so a folder of 1000 px originals
 * gets 1000 and not a 2000 px frame every photo would have to be enlarged into. Unreadable headers are ignored when at least one is readable; 2000 only when none is.
 */
export function releaseFallbackEdge(longEdges: readonly (number | null)[]): number {
  return folderCanvasEdge(longEdges);
}

/** An original's long edge from its header, or null when the header does not say. */
export function releaseLongEdge(bytes: Uint8Array): number | null {
  return headerLongEdge(bytes);
}

async function inventory(input: string, edges?: (number | null)[]): Promise<ReleaseSource[]> {
  // Fixture banks require explicit filenames; a folder CLI must never discover a research bank.
  if (/(^|\/)fixtures(\/|$)/u.test(input)) throw new Error('Stage explicitly named fixture files outside the fixture bank first.');
  const entries = await readdir(input, { withFileTypes: true });
  const sources: ReleaseSource[] = [];
  for (const entry of entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
    if (entry.name.startsWith('.')) continue;
    refuseHeldOutPath(entry.name);
    if (!isCatalogueSourceFileName(entry.name)) continue;
    if (!entry.isFile()) throw new Error('Source images must be regular files.');
    const bytes = await batchRead(join(input, entry.name), 128 * 1024 ** 2);
    sources.push({ source: entry.name, sha256: hash(bytes) });
    edges?.push(releaseLongEdge(bytes));
  }
  if (!sources.length) throw new Error(NO_ORIGINALS);
  return sources;
}

/** What a recursive release hands each folder's run: the tree's shared canvas edge and the entries it must leave alone. */
interface ReleaseFolder {
  /** Relative to the tree's input, `''` for the input folder itself. */
  readonly folder: string;
  /** Number of readable originals directly in this folder. */
  readonly count: number;
  /** The fallback Look's edge for the whole tree, so every folder of one catalogue gets the same frame. */
  readonly edge?: number;
  /** This folder's own unreadable entries, relative to it. */
  readonly skipped: readonly ReleaseSkipped[];
  /** Output entries that belong to nested folder runs or the tree report, not to this run. */
  readonly nested: readonly string[];
}

async function resolveRelease(options: ReleaseOptions, tree?: ReleaseFolder) {
  const requestedInput = refuseHeldOutPath(resolve(options.input));
  if (/(^|\/)fixtures(\/|$)/u.test(requestedInput)) throw new Error('Stage explicitly named fixture files outside the fixture bank first.');
  const input = await batchInput(requestedInput);
  const out = refuseHeldOutPath(await outputPath(refuseHeldOutPath(resolve(options.out))));
  if (inside(input, out) || inside(out, input)) throw new Error('Input and output must be separate.');
  if (options.brandMarks !== undefined && options.saveBrandMarks !== undefined) {
    throw new Error('--save-brand-marks saves marks learned from this run and cannot be combined with --brand-marks.');
  }
  if (options.baseline !== undefined && !validBaselineFraction(options.baseline)) {
    throw new Error('--baseline must be a fraction greater than 0 and at most 1.');
  }
  const brandMarksPath = options.brandMarks !== undefined ? refuseHeldOutPath(resolve(options.brandMarks)) : undefined;
  const importedMarks = brandMarksPath !== undefined ? await readBrandMarkFile(brandMarksPath) : undefined;
  const saveBrandMarksPath = options.saveBrandMarks !== undefined
    ? await assertNewBrandMarkSavePath(refuseHeldOutPath(resolve(options.saveBrandMarks)), [input, out]) : undefined;
  const edges: (number | null)[] = [];
  const sources = await inventory(input, edges);
  const skipped = tree ? [...tree.skipped] : await skippedEntries(input);
  const saved = await savedBinding(out);
  // A photo added or replaced later does not resize the ones already made.
  const edge = tree?.edge ?? saved?.edge ?? releaseFallbackEdge(edges);
  const raw: unknown = options.look ? JSON.parse((await batchRead(options.look, 4 * 1024 ** 2)).toString('utf8'))
    : (await handBuiltMethodVersion({ name: 'Catalogue fallback', request: '', size: { width: edge, height: edge },
      background: '#ffffff', margin: 0.075, shadow: 'keep', maxEnlargement: RELEASE_MAX_ENLARGEMENT, logos: { policy: 'remove' } })).definition;
  const invocation = await resolveLocalMethodInvocation(raw).catch(error => {
    if (error instanceof Error && error.message === LOCAL_CAPABILITY_MISMATCH) throw new Error(STALE_METHOD_FILE);
    throw error;
  });
  if (invocation.method.artifact.logos?.policy === 'replace') {
    throw new Error('The release Look must use logos: remove (Prepare cannot stamp a replacement logo). To run a replace-logo Look, use `npm run method -- run --method LOOK --in DIR --out DIR`.');
  }
  if (invocation.method.artifact.logos?.policy !== 'remove') throw new Error('The release Look must use logos: remove. Make it again with `npm run method -- create … --remove-logo`; the photos need no logo for that.');
  const target = invocation.method.artifact.targetProfile;
  const frame = invocation.method.artifact.helpers.find(helper => helper.op === 'frame-subject');
  if (!frame || frame.op !== 'frame-subject') throw new Error('The release Look needs frame-subject.');
  const margin = typeof frame.margin === 'number' ? frame.margin : invocation.parameters[frame.margin.parameter];
  const limit = invocation.method.artifact.maxEnlargement ?? GENERAL_IMAGE_METHOD_MARK_LIMITS.defaultEnlargement;
  const spec = parseSpec({ version: 1, background: target.background, shadow: target.shadow === 'add' ? 'rebuild' : target.shadow === 'remove' ? 'none' : 'keep',
    sizes: [{ name: 'square', width: target.width, height: target.height }], format: 'jpeg', quality: 95,
    framing: { rule: 'centre', margin,
      ...(options.baseline !== undefined ? { baseline: { fraction: options.baseline, role: 'product', view: 'catalogue' } } : {}) },
    mark: null, filename: '{listingId}-{n}.{ext}',
    blockingQc: [...RELEASE_BLOCKING_QC], stages: { separation: 'editor', tone: 'match' },
    // One limit for both stages: past it Prepare hands the photo to Method, which finishes it within the limit. Method
    // cannot do that and keep a ground line, so a baseline release has no limit in Prepare and its report marks what is past it.
    ...(options.baseline === undefined ? { maxEnlargement: limit } : {}) });
  // A photo keeps its number for the life of the release: its file names come from it, and an added photo must not move them.
  const numbers = new Map(saved?.numbers);
  let next = Math.max(0, saved && (await readReleaseWork(out))?.lastNumber || 0, ...numbers.values());
  for (const { source } of sources) if (!numbers.has(source)) numbers.set(source, ++next);
  const listings = { listings: sources.map(({ source }) => ({ id: `product-${numbers.get(source)}`, title: `Product ${numbers.get(source)}`,
    images: [{ path: source, ...(options.baseline !== undefined ? { role: 'product', view: 'catalogue' } : {}) }] })) };
  // Worker numbers are deliberately not part of the binding: a resumed run may use different ones.
  const lastNumber = next;
  const binding = { schema: 'catalogue-release-run-v1', input, sources, method: invocation.method, spec, listings,
    ...(options.noSmaller ? {} : { allowSmaller: true as const }),
    ...(importedMarks ? { brandMarksDigest: importedMarks.digest } : {}),
    ...(options.baseline !== undefined ? { baseline: options.baseline } : {}) };
  const existed = await lstat(out).catch(error => { if (!missing(error)) throw error; });
  if (existed && (!existed.isDirectory() || existed.isSymbolicLink())) throw new Error('Unsafe release output directory.');
  return { input, out, sources, skipped, invocation, spec, listings, lastNumber, binding, existed: Boolean(existed),
    brandMarksPath, importedMarks, saveBrandMarksPath, limit,
    frame: { width: target.width, height: target.height },
    look: { background: target.background, margin, shadow: target.shadow, allowSmaller: !options.noSmaller,
      ...(options.baseline !== undefined ? { baseline: options.baseline } : {}) } };
}

/** What a saved run says about itself that the next one must repeat, or null for a new folder. */
async function savedBinding(out: string): Promise<{ readonly numbers: readonly (readonly [string, number])[]; readonly edge?: number } | null> {
  const bytes = await batchRead(join(out, 'release-run.json')).catch(error => { if (missing(error) || (error as NodeJS.ErrnoException).code === 'ENOTDIR') return null; throw error; });
  if (!bytes) return null;
  const run = JSON.parse(bytes.toString('utf8')) as { listings?: { listings?: { id: string; images: { path: string }[] }[] }; spec?: { sizes?: { width?: unknown }[] } };
  const numbers = (run.listings?.listings ?? []).flatMap(({ id, images }) => {
    const number = /^product-([1-9]\d*)$/u.exec(id)?.[1];
    return number && images[0] ? [[images[0].path, Number(number)] as const] : [];
  });
  const edge = run.spec?.sizes?.[0]?.width;
  return { numbers, ...(typeof edge === 'number' ? { edge } : {}) };
}

interface ReleaseChanges { readonly added: readonly string[]; readonly removed: readonly string[]; readonly modified: readonly string[] }

function formatChangedSources(label: string, names: readonly string[]): string {
  const shown = names.slice(0, 3).join(', ');
  return names.length > 3 ? `${label} ${shown} (+${names.length - 3} more)` : `${label} ${shown}`;
}

/** The Look without the digests that only name the tool version its helpers and checks came from. */
function withoutImplementationDigests(method: unknown): unknown {
  const { artifact, ...rest } = (method ?? {}) as { artifact?: Record<string, unknown> };
  const plain = (entries: unknown) => Array.isArray(entries)
    ? entries.map(({ digest: _digest, ...entry }: Record<string, unknown>) => entry) : entries;
  return { ...rest, artifact: { ...artifact, helpers: plain(artifact?.helpers), checks: plain(artifact?.checks) } };
}

/**
 * A resumed run must be the same release over the same folder; only its photos may differ, and those are returned (null
 * when none do). A run saved before the smaller-frame default (or with --no-smaller) says so.
 */
function assertSameRelease(
  saved: unknown,
  binding: {
    readonly input: string;
    readonly sources: readonly { readonly source: string; readonly sha256: string }[];
    readonly method: unknown;
    readonly spec: unknown;
    readonly allowSmaller?: boolean;
    readonly brandMarksDigest?: string;
    readonly baseline?: number;
  },
): ReleaseChanges | null {
  if (canonical(saved) === canonical(binding)) return null;
  const withoutSmaller = (value: unknown) => {
    const { allowSmaller: _allowSmaller, ...rest } = (value ?? {}) as Record<string, unknown>;
    return canonical(rest);
  };
  const savedRecord = (saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {}) as Record<string, unknown>;
  const savedSmaller = savedRecord.allowSmaller === true;
  // Releases saved before Prepare had an enlargement limit carry none; the person changed nothing.
  const { maxEnlargement: ruleNow, ...specBefore } = (binding.spec ?? {}) as Record<string, unknown>;
  const savedSpec = (savedRecord.spec && typeof savedRecord.spec === 'object' ? savedRecord.spec : {}) as Record<string, unknown>;
  const olderRules = ruleNow !== undefined && savedRecord.spec !== undefined && savedSpec.maxEnlargement === undefined;
  // An older version also carries other digests for the same helpers and checks, which is no change to the Look either.
  const sameLook = canonical(withoutImplementationDigests(savedRecord.method)) === canonical(withoutImplementationDigests(binding.method));
  const olderTool = sameLook && canonical(savedRecord.method) !== canonical(binding.method);
  const unchanged = (spec: unknown) => sameLook && canonical({ ...savedRecord, method: null }) === canonical({ ...binding, method: null, spec });
  if (olderTool && unchanged(binding.spec)) {
    throw new Error('This --out was started by an older version of this tool. Your photos and settings have not changed, and nothing in this folder was touched. '
      + 'Run the same command with a new, empty --out; the old folder stays usable as it is.');
  }
  if (olderRules && unchanged(specBefore)) {
    throw new Error('This --out was started by an older version of this tool, before releases limited how far a small product is enlarged. '
      + 'Your photos and settings have not changed, and nothing in this folder was touched. Run the same command with a new, empty --out; the old folder stays usable as it is.');
  }
  if (withoutSmaller(saved) === withoutSmaller(binding)) {
    throw new Error(`This --out was released ${savedSmaller ? 'with' : 'without'} smaller frames; `
      + `${savedSmaller ? 'drop --no-smaller' : 'pass --no-smaller'} to resume it, or use a fresh --out.`);
  }
  const reasons: string[] = [], photos: string[] = [];
  let changes = null as ReleaseChanges | null;
  if (savedRecord.input !== binding.input) reasons.push('--in changed');
  if (Array.isArray(savedRecord.sources)) {
    const savedSources = new Map<string, string>();
    for (const item of savedRecord.sources) {
      if (item && typeof item === 'object' && typeof (item as { source?: unknown }).source === 'string' && typeof (item as { sha256?: unknown }).sha256 === 'string') {
        savedSources.set((item as { source: string }).source, (item as { sha256: string }).sha256);
      }
    }
    const currentSources = new Map(binding.sources.map(item => [item.source, item.sha256]));
    const added = [...currentSources.keys()].filter(name => !savedSources.has(name)).sort();
    const removed = [...savedSources.keys()].filter(name => !currentSources.has(name)).sort();
    const modified = [...currentSources.entries()].filter(([name, digest]) => savedSources.has(name) && savedSources.get(name) !== digest).map(([name]) => name).sort();
    if (added.length) photos.push(formatChangedSources('added', added));
    if (removed.length) photos.push(formatChangedSources('removed', removed));
    if (modified.length) photos.push(formatChangedSources('modified', modified));
    if (photos.length) changes = { added, removed, modified };
  } else {
    reasons.push('sources changed');
  }
  const specWithoutBaseline = (value: unknown) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    const record = value as Record<string, unknown>;
    if (!record.framing || typeof record.framing !== 'object' || Array.isArray(record.framing)) return value;
    const { baseline: _baseline, ...framing } = record.framing as Record<string, unknown>;
    return { ...record, framing };
  };
  // --baseline and older releases have no enlargement limit; neither is a change to the Look.
  const comparedSpec = savedSpec.maxEnlargement === undefined ? specBefore : binding.spec;
  if (!sameLook || canonical(specWithoutBaseline(savedRecord.spec)) !== canonical(specWithoutBaseline(comparedSpec))) {
    reasons.push('Look or settings changed');
  }
  if (olderRules && savedRecord.baseline === undefined) reasons.push('it was started by an older version of this tool with different size rules');
  else if (olderTool) reasons.push('it was started by an older version of this tool');
  if (savedRecord.brandMarksDigest !== binding.brandMarksDigest) reasons.push('--brand-marks changed');
  if (savedRecord.baseline !== binding.baseline) reasons.push('--baseline changed');
  if (savedSmaller !== (binding.allowSmaller === true)) reasons.push('smaller-frame setting changed');
  if (!reasons.length && changes) return changes;
  reasons.unshift(...photos);
  throw new Error(reasons.length
    ? `Release sources or Look changed (${reasons.join('; ')}); use a fresh --out.`
    : 'Release sources or Look changed; use a fresh --out.');
}

const refuseSavedForm = async (options: ReleaseOptions) =>
  refuseOtherForm(refuseHeldOutPath(await outputPath(refuseHeldOutPath(resolve(options.out)))), options.recursive ? 'recursive' : 'flat');

/** Validates everything a release would, writes nothing to the output folder, and returns the plan. */
export async function planCatalogueRelease(options: ReleaseOptions) {
  await refuseSavedForm(options);
  if (options.recursive) return planReleaseTree(options);
  return planReleaseFolder(options);
}

async function planReleaseFolder(options: ReleaseOptions, tree?: ReleaseFolder) {
  const run = await resolveRelease(options, tree);
  let resumes = false;
  let changes = null as ReleaseChanges | null;
  if (run.existed) {
    const saved = await batchRead(join(run.out, 'release-run.json')).catch(error => { if (!missing(error)) throw error; });
    if (saved) {
      changes = assertSameRelease(JSON.parse(saved.toString('utf8')), run.binding);
      resumes = true;
    } else await refuseForeignRelease(run.out, tree?.nested ?? null);
  }
  const bytes = (await Promise.all(run.sources.map(async ({ source }) => (await lstat(join(run.input, source))).size))).reduce((a, b) => a + b, 0);
  const paid = options.paidOutlineCapMicros !== undefined, { plannedQuality } = options;
  const skippedPhotos = run.skipped.filter(entry => entry.photo).length;
  // How many photos would be sent is known only after Method has run; the run prints it before the first call.
  return { schema: 'catalogue-release-plan-v1', dryRun: true, localOnly: !(paid || plannedQuality?.mayBeSent), providerRequests: 0, providerSpend: 0,
    count: run.sources.length, skipped: run.skipped, skippedPhotos,
    frame: run.frame, look: run.look, sourceBytes: bytes, resumesExistingRun: resumes, ...(changes ? { changedPhotos: changes } : {}),
    stages: paid ? ['prepare', 'method', 'paid-outline', 'method'] : ['prepare', 'method'],
    ...(await folderWorkers(options, run.input, run.sources)), report: join(run.out, 'report.json'),
    ...(run.importedMarks ? { brandMarks: { source: run.importedMarks.source, digest: run.importedMarks.digest, templates: run.importedMarks.markSet.templates.length } } : {}),
    ...(plannedQuality ? { quality: plannedQuality } : {}),
    ...(paid ? { paidOutline: { spendCapMicros: options.paidOutlineCapMicros, sends: 'held photos with no on-device outline, one 1K copy each' } } : {}) };
}

export async function runCatalogueRelease(options: ReleaseOptions & { recursive: true }, ports?: ReleaseDependencies): Promise<ReleaseTreeReport>;
export async function runCatalogueRelease(options: ReleaseOptions & { recursive?: false }, ports?: ReleaseDependencies): Promise<ReturnType<typeof combineReleaseReport> & { readonly ready?: ReleaseReady | null }>;
export async function runCatalogueRelease(options: ReleaseOptions, ports: ReleaseDependencies = dependencies) {
  // Said before the photos are read, which takes a minute for some hundred of them. The run's own lock still decides.
  const taken = refuseHeldOutPath(resolve(options.out));
  if ((await whoHolds(taken)).length) await (await batchLock(taken))();
  await refuseSavedForm(options);
  place = null;
  const quiet = sayWhenStopped(() => place);
  try {
    if (options.recursive) return await runReleaseTree(options, ports);
    const report = await runReleaseFolder(options, ports);
    const ready = report.complete ? await releaseReady(options.out, [{ folder: '', path: options.out, rows: report.rows }]) : undefined;
    return ready === undefined ? report : { ...report, ready };
  } finally { quiet(); }
}

/** The report of a finished run, when it and every file it names are still what that run wrote. */
async function finishedReport(out: string, sha256: string | undefined, skipped: readonly ReleaseSkipped[]): Promise<ReturnType<typeof combineReleaseReport> | null> {
  const bytes = sha256 === undefined ? null : await batchRead(join(out, 'report.json')).catch(() => null);
  if (!bytes || hash(bytes) !== sha256) return null;
  const report = JSON.parse(bytes.toString('utf8')) as ReturnType<typeof combineReleaseReport>;
  if (canonical(report.skipped) !== canonical(skipped)) return null;
  return await verifyBatchArtifacts(out, report.rows.flatMap(row => [...row.outputs, ...(row.draft?.outputs ?? [])])) ? report : null;
}

/**
 * Held photos whose draft a person has accepted: the present one (`rows` are without second outlines), or a second outline
 * of an earlier run. Another picture in its place would throw that answer away.
 */
async function acceptedDrafts(out: string, rows: readonly ReleaseRow[]) {
  const root = await releaseRoot(out), answers = await readReleaseDecisions(root), folder = relative(root, out).split(sep).join('/');
  const accepts = (row: ReleaseRow) => {
    const answer = row.draft && standingDecision(rowIn(folder, row), answers);
    return Boolean(answer && answer !== 'changed' && answer.decision === 'accept');
  };
  const present = rows.filter(accepts).map(row => row.source);
  const seconds = await acceptedSecondOutlines(out, rows.filter(row => row.status === 'held' && !present.includes(row.source)),
    (row, outputs) => accepts({ ...row, draft: { stage: 'second-outline', outputs: [...outputs] } }));
  const firsts = await acceptedSecondOutlines(out, rows.filter(row => row.status === 'held' && !present.includes(row.source) && !seconds.has(row.source)),
    (row, outputs) => accepts({ ...row, draft: { stage: 'first-outline', outputs: [...outputs] } }), FIRST_OUTLINE_FOLDER, FIRST_OUTLINE_HOLD);
  return { present, seconds, firsts };
}

/** Whether running again could change nothing: no failed photo, no hold worth another try, no check that could not answer. */
async function settled(report: ReturnType<typeof combineReleaseReport>, prepared: readonly PrepareRow[], method: readonly MethodRunRow[]): Promise<boolean> {
  if (!report.complete || report.paidOutline?.photos.length || report.secondOutline?.models.some(model => model.failed) || report.firstOutline?.failed || prepared.some(row => row.status === 'error' && PREPARE_READS.test(row.sourceImage))
    || report.rows.some(row => row.personCheck && !decisiveReading(row.personCheck))) return false;
  const { retryMethodHold } = await import('./methodRun');
  return !method.some(row => retryMethodHold(row, false));
}

async function runReleaseFolder(options: ReleaseOptions, ports: ReleaseDependencies, tree?: ReleaseFolder) {
  const { kept, stages } = keepingMethodWorkers(ports);
  try { return await releaseFolderStages(options, stages, tree); } finally { await kept.close(); }
}

async function releaseFolderStages(options: ReleaseOptions, ports: ReleaseDependencies, tree?: ReleaseFolder) {
  if (await lstat(join(resolve(options.out), 'release-run.json')).catch(() => null)) console.error('Going on with this release: what is finished is checked first, which can take a minute.');
  const { input, out, sources, skipped, invocation, spec, listings, lastNumber, binding, existed, frame: size, limit, brandMarksPath, saveBrandMarksPath } = await resolveRelease(options, tree);
  const frame: ReleaseFrame = { ...size, fill: 1 - 2 * spec.framing.margin, limit };
  const smaller = options.noSmaller ? {} : { allowSmaller: true };
  const brandMarksOption = brandMarksPath ? { brandMarks: brandMarksPath } : {};
  const baselineOption = options.baseline !== undefined ? { baseline: options.baseline } : {};
  const workers = await folderWorkers(options, input, sources, ports.machine);
  if (!existed) await directory(out);
  // The tree holds the lock and the state of its own top folder: that folder being done does not finish the release.
  const top = tree?.folder === '';
  const mark = async (state: 'working' | 'complete') => { if (!top) await markRelease(out, 'flat', state); };
  const unlock = top ? async () => {} : await batchLock(out);
  try {
    if (!tree) await refuseOtherForm(out, 'flat');
    const saved = await batchRead(join(out, 'release-run.json')).catch(error => { if (!missing(error)) throw error; });
    const changes = saved ? assertSameRelease(JSON.parse(saved.toString('utf8')), binding) : null;
    if (!saved) await refuseForeignRelease(out, tree?.nested ?? null);
    const engine = await ports.engine?.(invocation.method);
    let work = saved ? await readReleaseWork(out) : engine === undefined ? null : newReleaseWork(engine, false);
    // A folder from before this record existed goes on as it did, its stages checking themselves, until a photo changes.
    if (saved && (work ? work.engine !== engine : changes)) {
      console.error('This release was started by another version of this tool, or one that did not record it: every photo is made again.');
      work = newReleaseWork(engine ?? 'unknown:' + crypto.randomUUID(), true);
    } else if (changes) {
      console.error(`Continuing this release: ${changes.modified.length} photo(s) replaced, ${changes.added.length} added, ${changes.removed.length} removed. The others are kept.`);
    }
    const cap = sendingCap(options);
    const secondOutlines = await ports.secondOutlines?.() ?? [];
    const secondIdentity = secondOutlines.map(model => model.identity).join('\n') || undefined;
    // A model set up or taken away since this release finished: only the second try and the report are made again.
    if (work && saved && !changes && !saveBrandMarksPath && work.secondOutlines === secondIdentity) {
      const finished = await finishedReport(out, work.finished, skipped);
      // A photo that is still held could be sent now, whatever was chosen when the release finished.
      if (finished && (cap === undefined || !finished.held)) {
        console.error('Nothing changed since this release finished; every photo is kept.');
        await mark('complete');
        // What an earlier run was allowed and sent is not said of this one.
        return options.quality ? { ...finished, quality: { ...options.quality.record, ...(options.quality.sending ? { sent: [], spentMicros: 0 } : {}) } } : finished;
      }
    }
    let prepared: readonly PrepareRow[] = sources.map(({ source, sha256 }, i) => ({ sourceImage: source, listingId: listings.listings[i]!.id,
      imageId: source, complete: true, approvedForRelease: false, status: 'error', sourceSha256: sha256, outputs: [], exceptions: [] }));
    await mark('working');
    // In this order: a run killed between two of these never leaves a finished report, or older work, beside new photos.
    if (saved) await atomic(out, 'report.json', combineReleaseReport(prepared, [], 'Release in progress.', skipped));
    if (work) await saveReleaseWork(out, Object.assign(work, { lastNumber }));
    if (!saved || changes) await atomic(out, 'release-run.json', binding);
    await atomic(out, 'listings.json', listings);
    await atomic(out, 'spec.json', spec);
    await atomic(out, 'remove-logo.look.json', invocation.method);
    if (!saved) await atomic(out, 'report.json', combineReleaseReport(prepared, [], 'Release in progress.', skipped));
    let method: readonly ReleaseMethodRow[] = [];
    let outline: ReleasePaidOutline | undefined;
    let again = null as SecondOutlineOutcome | null;
    let first = null as FirstOutlines | null;
    let failure: string | undefined;
    let answersRead = true;
    /** The person check's readings by path, asked for only where this release has no sure one yet. What is known stays in `readings` when the check fails. */
    const readPeople = async (asked: readonly { readonly path: string; readonly sha256: string }[], readings = new Map<string, ReleasePersonReading>()) => {
      for (const { path, sha256 } of asked) { const known = work?.people[sha256]; if (known) readings.set(path, known); }
      const unread = asked.filter(({ path }) => !readings.has(path));
      if (unread.length) for (const [path, reading] of await ports.personCheck!({ input: unread.some(({ path }) => path.startsWith('/')) ? '/' : input, method: invocation.method, sources: unread.map(({ path }) => path), jobs: workers.jobs })) {
        readings.set(path, reading);
        if (work && decisiveReading(reading)) work.people[unread.find(item => item.path === path)!.sha256] = reading;
      }
      return readings;
    };
    try {
      const prepare = (only: string[], fresh: boolean) => { place = { stage: 'Prepare', done: 0, count: only.length || sources.length }; return ports.prepare({ listings: join(out, 'listings.json'), assets: input, spec: join(out, 'spec.json'),
        out: join(out, 'prepared'), ...(fresh ? { resume: false, fresh: true as const } : { resume: true }), dryRun: false, only, shard: null, concurrency: workers.concurrency }); };
      let candidate: readonly PrepareRow[] | undefined;
      let failed: PrepareRow[] = [];
      if (work?.prepareAgain) {
        const ids = work.prepareAgain === true ? null : work.prepareAgain.filter(id => listings.listings.some(listing => listing.id === id));
        const made = !ids || ids.length ? await prepare(ids ?? [], true) : [];
        // One that failed stays marked: Prepare may still hold a picture of it from before, and must not take that as proven.
        failed = made.filter(row => row.status === 'error' && PREPARE_READS.test(row.sourceImage) && (!ids || ids.includes(row.listingId)));
        if (failed.length) work.prepareAgain = [...new Set(failed.map(row => row.listingId))]; else delete work.prepareAgain;
        await saveReleaseWork(out, work);
        if (!ids) candidate = made;
      }
      candidate ??= (await prepare([], false)).map(row => failed.find(item => item.imageId === row.imageId) ?? row);
      if (canonical([...new Set(candidate.map(row => sourceName(row.sourceImage)))].sort()) !== canonical(sources.map(row => row.source))) {
        throw new Error('Prepare coverage does not match the input originals.');
      }
      const held = heldReleaseSources(candidate);
      prepared = candidate;
      await atomic(out, 'prepare-held-sources.json', held);
      const runMethod = (part: Pick<MethodRunOptions, 'out' | 'onSetLearned'> & { sources: string[] }) => ports.method({ method: invocation.method, input, ...part, witnessSources: sources.map(({ source }) => source), catalogueRelease: true, resume: true, jobs: workers.jobs,
        ...smaller, ...brandMarksOption, ...baselineOption, ...(saveBrandMarksPath ? { saveBrandMarks: saveBrandMarksPath } : {}) });
      if (held.length) method = work ? await releaseMethodRows({ out, work, sources, held, run: runMethod }) : await runMethod({ out: join(out, 'method'), sources: held });
      else if (saveBrandMarksPath) {
        console.error('--save-brand-marks: Prepare released every photo, so Method did not run and no brand-mark file was written.');
      }
      if (cap !== undefined && !ports.outline) throw new Error('Paid outline is not available.');
      const report = () => combineReleaseReport(prepared, method, undefined, skipped, outline, frame, undefined, again ?? undefined).rows;
      const enlargementOnly = new Set(prepared.filter(heldForEnlargementOnly).map(row => sourceName(row.sourceImage)));
      /** With no limit it sends nothing and only reads the answers already paid for. */
      const paidOutlines = (limit: number | undefined, accepted: Iterable<string> = []) => releasePaidOutlines({ out, engine, sources, sending: limit !== undefined,
        bought: summary => { outline = { summary, rows: [] }; },
        outline: () => ports.outline!({ input, out, rows: method.filter(row => !enlargementOnly.has(sourceName(row.source))), ...(limit !== undefined ? { capMicros: limit } : {}), chosen: options.quality !== undefined,
          ...(limit !== undefined && options.quality?.sending ? { quality: options.quality.sending, stay: photosThatStay(report(), accepted) } : {}),
          ...(options.paidOutlineMaxPhotos !== undefined ? { maxPhotos: options.paidOutlineMaxPhotos } : {}) })
          // While they cannot be read, a photo may have a paid picture: nothing takes its place, and the release does not count as finished.
          .catch((error: unknown) => { answersRead = false; throw error; }),
        method: part => ports.method({ method: invocation.method, input, ...part, witnessSources: sources.map(({ source }) => source),
          catalogueRelease: true, resume: true, jobs: workers.jobs, ...smaller, ...brandMarksOption, ...baselineOption }) });
      // Under the quality choice only a photo this computer has no picture of may leave, so there the free second outline goes first.
      const chosen = options.quality?.sending !== undefined;
      if (ports.outline) outline = await paidOutlines(chosen ? undefined : cap);
      const secondTry = method.length > 0 && Boolean(secondOutlines.length || await lstat(join(out, SECOND_OUTLINE_FOLDER)).catch(() => null));
      if (secondTry || chosen || ports.firstOutlines && ports.personCheck && method.length) {
        const rows = report();
        // While the answers cannot be read no picture they may be about is replaced, and the release does not count as finished.
        const accepted = await acceptedDrafts(out, rows).catch(() => { answersRead = false; return { present: rows.map(row => row.source), seconds: new Map(), firsts: new Map() }; });
        // A picture Prepare could cut out and held for something else stays: it may be the right one. So does one from an outline the person paid for.
        const done = rows.filter(row => row.status === 'released' || row.draft?.stage === 'outline' || row.draft?.stage === 'prepare' && !row.prepareReasons.some(reason => reason.startsWith('segmentation:')));
        const finished = new Set([...done.map(row => row.source), ...accepted.present, ...accepted.seconds.keys(), ...accepted.firsts.keys()]);
        if (secondTry) again = withAcceptedOutlines(await runSecondOutline({ input, out, models: secondOutlines, binding: { engine, binding }, log: line => console.error(line),
          rows: answersRead ? method.filter(row => !finished.has(sourceName(row.source))) : [],
          method: part => ports.method({ method: invocation.method, input, ...part, witnessSources: sources.map(({ source }) => source),
            catalogueRelease: true, resume: true, jobs: workers.jobs, ...smaller, ...brandMarksOption, ...baselineOption }) }), accepted.seconds);
        if (chosen) outline = await paidOutlines(cap, [...accepted.present, ...accepted.seconds.keys(), ...accepted.firsts.keys()]);
        const people = new Set<string>();
        // Last, and only for a photo no other stage has a picture of.
        const wanting = new Set(report().filter(row => row.status === 'held' && row.draft?.stage !== 'outline' && row.draft?.stage !== 'second-outline').map(row => row.source));
        if (answersRead && ports.firstOutlines && ports.personCheck) first = await ports.firstOutlines({ input, out, everySource: sources.map(({ source }) => source), look: invocation.method, engine, binding, log: line => console.error(line),
          rows: method.filter(row => wanting.has(sourceName(row.source)) && !finished.has(sourceName(row.source))),
          withoutPerson: async photos => {
            const at = (source: string) => join(input, source), digests = new Map(sources.map(item => [item.source, item.sha256]));
            const pieces = await Promise.all(photos.map(async ({ piece }) => ({ path: piece, sha256: hash(await batchRead(piece)) })));
            // With the photos about to be released, so that the models are opened once.
            const releasing = report().filter(row => row.status === 'released').map(row => row.source);
            const readings = await readPeople([...pieces, ...[...photos.map(({ source }) => source), ...releasing].map(source => ({ path: at(source), sha256: digests.get(source)! }))]);
            for (const { source } of photos) { const reading = readings.get(at(source)); if (reading && decisiveReading(reading) && reading.verdict === 'person') people.add(source); }
            const alone = (path: string) => { const reading = readings.get(path); return reading !== undefined && decisiveReading(reading) && reading.verdict !== 'person'; };
            // In the piece the larger model's own no is enough: a mask beside the product is fur there more often than hair.
            return new Set(photos.filter(({ source, piece }) => alone(at(source)) && (alone(piece) || readings.get(piece)?.samSeesPerson === false)).map(({ source }) => source));
          },
          method: part => ports.method({ method: invocation.method, input, ...part, catalogueRelease: true, resume: true, jobs: workers.jobs, ...smaller, ...baselineOption }) });
        if (accepted.firsts.size) first = { summary: first?.summary ?? { asked: 0, shown: 0 }, shown: new Map([...first?.shown ?? [], ...accepted.firsts]) };
        if (first && people.size) first = { ...first, people };
      }
      if (canonical(await inventory(input)) !== canonical(sources)) throw new Error('Originals changed during the release run.');
    } catch (error) { failure = message(error); }
    // Runs on every row about to be released, also when a later stage failed; a check that fails holds them all.
    let person = undefined as Map<string, ReleasePersonReading> | undefined;
    if (ports.personCheck) {
      let releasing: string[] = [];
      try {
        releasing = combineReleaseReport(prepared, method, failure, skipped, outline, frame).rows.filter(row => row.status === 'released').map(row => row.source);
        if (releasing.length) { const digests = new Map(sources.map(item => [item.source, item.sha256])); await readPeople(releasing.map(source => ({ path: source, sha256: digests.get(source)! })), person = new Map()); }
      } catch (error) {
        const reason = message(error).split('\n', 1)[0]!;
        person = new Map(releasing.map(source => [source, person?.get(source) ?? { verdict: 'unavailable' as const, error: reason }]));
      }
    }
    let report: ReturnType<typeof combineReleaseReport>;
    try { report = combineReleaseReport(prepared, method, failure, skipped, outline, frame, person, again ?? undefined, options.quality?.record, first ?? undefined); }
    catch (error) { report = combineReleaseReport(prepared, [], message(error), skipped, undefined, frame, undefined, undefined, options.quality?.record); }
    await atomic(out, 'report.json', report);
    if (work) {
      delete work.finished;
      // A photo swapped while it was being checked would leave its answer under the other one's name.
      if (canonical(await inventory(input).catch(() => null)) !== canonical(sources)) work.people = {};
      else if (answersRead && await settled(report, prepared, method)) work.finished = hash(json(report));
      if (secondIdentity) work.secondOutlines = secondIdentity; else delete work.secondOutlines;
      await saveReleaseWork(out, work);
    }
    if (report.complete) await mark('complete');
    return report;
  } finally { await unlock(); }
}

export { RELEASE_TREE_REPORT };
export type ReleaseTreeReport = ReturnType<typeof combineReleaseTree> & { readonly ready?: ReleaseReady | null };

/**
 * Splits a recursive release into one flat release per folder that holds originals. Outputs keep the input's relative
 * layout: photos in `in/a/b` are released into `out/a/b`, with that folder's `report.json`. Entries the tree cannot read
 * are listed once, by path relative to `in`, including those in folders with no readable originals.
 */
async function releaseTree(options: ReleaseOptions) {
  if (options.saveBrandMarks !== undefined) {
    throw new Error('--save-brand-marks cannot be combined with --recursive; save marks from one flat folder, then pass --brand-marks FILE with --recursive.');
  }
  const requested = refuseHeldOutPath(resolve(options.input));
  if (/(^|\/)fixtures(\/|$)/u.test(requested)) throw new Error('Stage explicitly named fixture files outside the fixture bank first.');
  const input = await batchInput(requested);
  if (/(^|\/)fixtures(\/|$)/u.test(input)) throw new Error('Stage explicitly named fixture files outside the fixture bank first.');
  const out = refuseHeldOutPath(await outputPath(refuseHeldOutPath(resolve(options.out))));
  if (inside(input, out) || inside(out, input)) throw new Error('Input and output must be separate.');
  const { images, skipped } = await scanCatalogueFolder(input, { recursive: true });
  if (!images.length) throw new Error(NO_ORIGINALS);
  let edge: number | undefined;
  const names = [...new Set(images.map(folderOf))].sort();
  // As in a flat folder, photos added or replaced later do not resize the ones already made.
  if (!options.look) for (const name of names) edge ??= (await savedBinding(join(out, name)))?.edge;
  if (!options.look && edge === undefined) {
    const edges: (number | null)[] = [];
    for (const image of images) edges.push(await fileHeaderLongEdge(join(input, image)));
    edge = releaseFallbackEdge(edges);
  }
  const below = (folder: string, path: string) => folder ? path.slice(folder.length + 1) : path;
  const under = (folder: string, path: string) => folder === '' || path.startsWith(folder + '/');
  const folders: ReleaseFolder[] = names.map(folder => ({
    folder, count: images.filter(image => folderOf(image) === folder).length,
    ...(edge !== undefined ? { edge } : {}),
    skipped: skipped.filter(entry => folderOf(entry.source.replace(/\/$/u, '')) === folder).map(entry => ({ ...entry, source: below(folder, entry.source) })),
    nested: [...new Set(names.filter(other => other !== folder && under(folder, other)).map(other => below(folder, other).split('/')[0]!))],
  }));
  for (const folder of folders) {
    const conflict = folder.nested.find(isReleaseEntry);
    if (conflict) {
      const where = folder.folder ? `folder "${folder.folder}"` : 'the input root';
      throw new Error(`Recursive release cannot combine photos in ${where} with a subfolder named "${conflict}" because it collides with the "${conflict}" ${RELEASE_STAGES.has(conflict) ? 'stage directory' : 'file or folder the release writes there'}.`);
    }
  }
  return { input, out, folders, skipped };
}

const folderOptions = (options: ReleaseOptions, input: string, out: string, folder: string): ReleaseOptions =>
  ({ ...options, recursive: false, input: folder ? join(input, folder) : input, out: folder ? join(out, folder) : out });

async function planReleaseTree(options: ReleaseOptions) {
  const tree = await releaseTree(options);
  const plans = [];
  for (const folder of tree.folders) plans.push({ folder, plan: await planReleaseFolder(folderOptions(options, tree.input, tree.out, folder.folder), folder) });
  const skippedPhotos = tree.skipped.filter(entry => entry.photo).length;
  const firstPlan = plans[0]!.plan;
  return { schema: 'catalogue-release-plan-v1', dryRun: true, recursive: true, localOnly: true, providerRequests: 0, providerSpend: 0,
    count: plans.reduce((sum, { plan }) => sum + plan.count, 0), skipped: tree.skipped, skippedPhotos,
    frame: firstPlan.frame, look: firstPlan.look,
    sourceBytes: plans.reduce((sum, { plan }) => sum + plan.sourceBytes, 0), stages: ['prepare', 'method'],
    // Each folder is sized on its own originals; the tree's numbers are the most any one folder runs.
    concurrency: Math.max(...plans.map(({ plan }) => plan.concurrency)), jobs: Math.max(...plans.map(({ plan }) => plan.jobs)),
    report: join(tree.out, RELEASE_TREE_REPORT),
    ...(firstPlan.brandMarks ? { brandMarks: firstPlan.brandMarks } : {}),
    folders: plans.map(({ folder, plan }) => ({ folder: folder.folder || '.', count: plan.count, resumesExistingRun: plan.resumesExistingRun, report: plan.report,
      concurrency: plan.concurrency, jobs: plan.jobs })) };
}

async function runReleaseTree(options: ReleaseOptions, ports: ReleaseDependencies) {
  const tree = await releaseTree(options);
  // Every folder is checked before any is started, so a refused one never leaves new results beside older ones.
  for (const folder of tree.folders) {
    try { await planReleaseFolder(folderOptions(options, tree.input, tree.out, folder.folder), folder); }
    catch (error) { throw new Error(`Folder ${folder.folder || '.'}: ${message(error)} No folder was started.`); }
  }
  await directory(tree.out);
  const unlock = await batchLock(tree.out);
  try {
    await refuseOtherForm(tree.out, 'recursive');
    await markRelease(tree.out, 'recursive', 'working');
    const results: { folder: string; report: ReturnType<typeof combineReleaseReport> }[] = [];
    for (let index = 0; index < tree.folders.length; index++) {
      const folder = tree.folders[index]!;
      console.error(`Folder [${index + 1}/${tree.folders.length}]: ${folder.folder || '.'} (${folder.count} photos)`);
      let path = tree.out;
      for (const part of folder.folder ? folder.folder.split('/') : []) await directory(path = join(path, part));
      results.push({ folder: folder.folder, report: await runReleaseFolder(folderOptions(options, tree.input, tree.out, folder.folder), ports, folder) });
    }
    const report = combineReleaseTree(results, tree.skipped);
    await atomic(tree.out, RELEASE_TREE_REPORT, report);
    if (report.complete) await markRelease(tree.out, 'recursive', 'complete');
    const ready = report.complete ? await releaseReady(tree.out, results.map(({ folder, report: { rows } }) => ({ folder, path: join(tree.out, folder), rows }))) : undefined;
    return ready === undefined ? report : { ...report, ready };
  } finally { await unlock(); }
}

/** One report over every folder's run; paths are relative to the tree's input and output. */
export function combineReleaseTree(results: readonly { folder: string; report: ReturnType<typeof combineReleaseReport> }[], skipped: readonly ReleaseSkipped[]) {
  const at = (folder: string, path: string) => folder ? folder + '/' + path : path;
  const sum = (pick: (report: ReturnType<typeof combineReleaseReport>) => number) => results.reduce((total, { report }) => total + pick(report), 0);
  const held = sum(report => report.held);
  const skippedPhotos = skipped.filter(entry => entry.photo).length;
  const complete = results.every(({ report }) => report.complete);
  const again = secondOutlineTotals(results.flatMap(({ report }) => report.secondOutline ?? []));
  const groups = new Map<string, string[]>();
  for (const { folder, report } of results) for (const group of report.holdGroups) {
    groups.set(group.reason, [...(groups.get(group.reason) ?? []), ...group.photos.map(photo => at(folder, photo))]);
  }
  const baselineClamped = sum(report => report.baselineClamped ?? 0);
  return { schema: 'catalogue-release-tree-v1', complete, localOnly: true, providerRequests: 0, providerSpend: 0,
    count: sum(report => report.count), released: sum(report => report.released), held, skippedPhotos,
    logoKeptUnsafe: sum(report => report.logoKeptUnsafe), productCutOff: sum(report => report.productCutOff), releasedSmaller: sum(report => report.releasedSmaller),
    releasedOverEnlarged: sum(report => report.releasedOverEnlarged), releasedForReview: sum(report => report.releasedForReview),
    releasedToLook: sum(report => report.releasedToLook),
    ...(baselineClamped ? { baselineClamped } : {}),
    exitCode: !complete ? 1 : held || skippedPhotos ? 2 : 0, skipped: [...skipped],
    holdGroups: [...groups].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([reason, photos]) => ({ reason, count: photos.length, photos })),
    folders: results.map(({ folder, report }) => ({ folder: folder || '.', report: at(folder, 'report.json'), count: report.count,
      released: report.released, held: report.held, exitCode: report.exitCode, ...(report.error ? { error: report.error } : {}) })), ...(again ? { secondOutline: again } : {}) };
}

/** The terminal lines for a recursive release: the totals, then one line per folder that did not fully release. */
export function releaseTreeSummaryText(report: ReleaseTreeReport, path: string): string {
  const lines = [`${report.complete ? 'Release complete' : 'Release INCOMPLETE'}: ${report.released} of ${report.count} photos released in `
    + `${report.folders.length} folder(s)` + (report.releasedSmaller ? ` (${report.releasedSmaller} released smaller)` : '')
    + (report.releasedForReview ? `, ${report.releasedForReview} of them to review for size` : '') + `, ${report.held} held` + (report.skippedPhotos ? `, ${report.skippedPhotos} not read` : '')
    + (report.logoKeptUnsafe ? `, ${report.logoKeptUnsafe} with a logo kept` : '')
    + (report.productCutOff ? `, ${report.productCutOff} to check because the photo cuts the product off` : '') + '.'];
  if (report.baselineClamped) lines.push(baselineClampedLine(report.baselineClamped));
  for (const group of [...report.holdGroups].sort((a, b) => b.count - a.count).slice(0, 6)) lines.push(`  held ${group.count}: ${group.reason}`);
  for (const entry of report.skipped.filter(item => item.photo)) lines.push(`  not read: ${entry.source} (${entry.reason})`);
  if (report.secondOutline) lines.push('  ' + secondOutlineLine(report.secondOutline) + '.');
  for (const folder of report.folders.filter(item => item.error)) lines.push(`  ${folder.folder}: ${folder.error}`);
  lines.push(...releaseReadyLines(report, dirname(path)), `Report: ${path} (exit ${report.exitCode})`);
  return lines.join('\n');
}
