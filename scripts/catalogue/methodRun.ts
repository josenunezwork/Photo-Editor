import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, mkdtemp, open, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { availableParallelism, freemem, tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path';
import { isProductSubjectPrompt } from '@/lib/automation/generalImage/methodRecipeProtocol';
import { GENERAL_IMAGE_METHOD_RECIPE_LIMITS } from '@/lib/automation/generalImage/methodLocalCatalog';
import { isRecord } from '@/lib/guards';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { MAX_ARCHIVE_COMPRESSED_BYTES } from '@/lib/platform/archiveLimits';
import { parseImageMetadataDimensionsFromPrefix } from '@/lib/image/fastHeaderProbe';
import { isCatalogueSourceFileName } from './catalogueFolderInput';
import type { GeneralImageMethodCapabilityBinding } from '@/lib/automation/generalImage/methodRecipeTypes';
import { givenMethodRunAnswers, smallPhotosAnswerFits, type MethodRunAnswers, type StandsSmaller } from '@/lib/automation/generalImage/methodRunAnswers';
import type { SmallPhotoFraming } from '@/lib/automation/generalImage/methodSmallPhoto';
import type { Size } from '@/lib/marketplace/types';
import { BRAND_MARK_RULES, createBrandMarkLearner, serializeBrandMarkSet, type BrandMarkSet } from '@/lib/automation/generalImage/methodBrandMarks';
import { packCapabilitySetRasters } from '@/lib/automation/generalImage/methodCapabilitySessions';
import { buildCapabilityDefinitionFromBinding } from '@/lib/automation/generalImage/methodLocalRunner';
import { validBaselineFraction } from '@/lib/automation/generalImage/methodLocalFraming';
import { INTERNAL_METHOD_ERROR, resolveLocalMethodInvocation, type LocalMethodParameters } from '@/lib/automation/generalImage/methodInvocation';
import { LOCAL_CAPABILITY_MISMATCH } from '@/lib/automation/generalImage/methodLocalCompatibility';
import { startBrowserColorDecoder, type BrowserColorDecoder } from '../marketplaceBatch/decode';
import { applyLiteRtThreadsForWorkers } from '../marketplaceBatch/liteRtNode';
import { openNodeCapabilitySandbox } from './capabilityNodeSandbox';
import { openCatalogueSubjectSupport, reportMethodExecutionError } from './localMethod';
import { photoReadingCodeDigest } from '../methodLocalDigest/runCode';
import { assertMethodSubjectAdmission, methodSubjectAdmission, MethodSubjectAdmissionError, readMethodSubjectAdmission, STALE_METHOD_FILE } from './methodSubjectAdmission';
import type { KeptMethodWorkers } from './keptMethodWorkers';
import { methodRunSamWorkers, SAM_METHOD_WORKERS_PER_CHILD } from './samWorkerPlan';
import { methodWorkerCount, prepareMethodSetPhoto, shareMethodSegmenters, SHARED_SAM_MAX_WORKERS, type MethodWork, type MethodWorkResult } from './methodWorker';
import { shareObjectModels } from './sharedObjectModel';
import { runOrderedMethodBatch } from './methodBatch';
import { learnRecurringCatalogueCaptions } from './methodRecurringCaptions';
import { editableBeside, readRegularMethodFile as readOriginal } from './methodFileIO';
import { assertNewBrandMarkSavePath, readBrandMarkFile, savableBrandMarkSetIssue, writeBrandMarkFile } from './methodBrandMarkFile';
import { legacyMethodExceptionReport, methodExceptionReport } from './report';
import type { RunRoleProgramFilesResult } from './roleProgramCatalogue';
import { LIFESTYLE_SOURCE_HOLD, lifestyleSourceGroup, type CatalogueHoldReason } from './lifestyleSource';
import { refuseHeldOutPath } from './batchJournal';
import { BatchStoppedError, WorkerLostError } from './batchSupervisor';
import { methodRowVerdict, smallPhotosNote } from './methodVerdict';
import { isPhotoSet, standsSmallerReport, standsSmallerVerdict } from './standSmaller';
import { createRecoveringMethodWorker, METHOD_WORKER_LOST, MethodWorkerRecovery } from './methodWorkerRecovery';

type RoleMethodOptions = Pick<MethodRunOptions, 'method' | 'input' | 'out' | 'parameters' | 'sources' | 'brandMarks' | 'signal' | 'mattes'>;
type RolePhotoSummary = Omit<RunRoleProgramFilesResult['photos'][number], 'raster' | 'program'>;
export type RoleMethodSummary = Omit<RunRoleProgramFilesResult, 'photos'> & { readonly photos: readonly RolePhotoSummary[] };

const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
export const isDigest = (key: string) => /^[a-f0-9]{64}$/.test(key);
/** The editor's shared single-image list, limited to what the batch decoder reads (JPEG, PNG, WebP bytes), plus HEIC. */
const isSupportedInput = (name: string) => isCatalogueSourceFileName(name);
/**
 * How a run treats an output folder that may already hold one (methodContinue.ts). `resume` alone refuses any difference;
 * this keeps what still matches and makes the rest again.
 */
export interface MethodContinuation {
  /** Told of every changed setting before any photo is read; throws unless the change was accepted. */
  changed(changes: readonly string[]): void;
  /** The rows whose original, settings and outputs still match, and the reports as they are on disk. */
  read(input: string, numbers: ReadonlyMap<string, number>, maximumBytes: number, target: Size, matteDirectory?: string): Promise<{
    readonly previous: Map<string, MethodRunRow>; readonly reports: Map<MethodReportName, Uint8Array>;
    readonly receiptRows: readonly MethodRunRow[] | undefined;
  }>;
  /** Records these settings before photo work; when they differ from the recorded ones no earlier photo is kept. */
  bind(binding: Uint8Array, previous: Map<string, MethodRunRow>, reports: Map<MethodReportName, Uint8Array>): Promise<void>;
  /** Puts a verified output in place, keeping a different earlier file aside. */
  deliver(path: string, bytes: Uint8Array, digest: string): Promise<void>;
  /** Called once every photo has its row, before the reports. */
  finish(rows: readonly MethodRunRow[]): Promise<void>;
}
export interface MethodRunOptions {
  readonly method: unknown; readonly input: string; readonly out: string; readonly parameters?: LocalMethodParameters;
  readonly continuation?: MethodContinuation;
  /** What to do about photos whose worker died; a run without one makes its own. */
  readonly workerRecovery?: MethodWorkerRecovery;
  readonly resume?: boolean; readonly jobs?: number; readonly allowSmaller?: boolean;
  /** What a person answered once for the whole run. */
  readonly answers?: Pick<MethodRunAnswers, 'smallPhotos'>;
  /** Nobody answers for this run: a photo held for its size alone is finished at the size it can have, and waits for a look. */
  readonly standSmaller?: boolean;
  readonly keepCaptions?: boolean;
  readonly catalogueRelease?: boolean;
  /** Holds the photos that pass too, for this reason: their pictures are drafts to look at, which nothing packages. */
  readonly draftsOnly?: string;
  /** Approved output-height fraction for a run of the same product role and view. */
  readonly baseline?: number;
  /** An ordered collection of paths relative to input. Omit to enumerate the input directory. */
  readonly sources?: readonly string[];
  /**
   * Paths relative to input that the set scans (brand marks, recurring captions, capability set) learn from in place
   * of the run's own photos; must include every source. A release passes the whole folder so a held subset is not
   * left with too few witnesses. Omit to learn from the run's photos.
   */
  readonly witnessSources?: readonly string[];
  readonly signal?: AbortSignal;
  /** A directory of agent-supplied mattes named by the original file's sha256 (`--mattes`). */
  readonly mattes?: string;
  /** JSON file mapping an original SHA-256 or an input path to a product noun. */
  readonly subjectMap?: string;
  /**
   * Set-level brand marks: `'auto'` (default, learned across `--in`), `'off'`, or the path of a set saved with
   * `saveBrandMarks` from at least three different photos, for folders too small to learn from.
   */
  readonly brandMarks?: 'auto' | 'off' | (string & {});
  /** A new file to receive the set learned across `--in`; written once, after the run's reports. */
  readonly saveBrandMarks?: string;
  readonly onProgress?: (progress: { readonly completed: number; readonly count: number; readonly skipped: boolean; readonly row: MethodRunRow }) => void | Promise<void>;
  /** Called with what the run learned from the whole set, before any photo is made; not called when a finished run is only read again. */
  readonly onSetLearned?: (learned: MethodSetLearned) => void | Promise<void>;
  readonly captureProgram?: boolean;
  readonly onWorkResult?: (row: MethodRunRow, result: MethodWorkResult | undefined) => void | Promise<void>;
  /** Given this run's worker processes and their models when it succeeds, instead of ending them; what it held before ends first. */
  readonly keepWorkers?: KeptMethodWorkers;
  /** In-process execution is available for small hosts and deterministic tests. */
  readonly execute?: (work: MethodWork) => Promise<MethodWorkResult>;
}
export interface MethodSetLearned {
  readonly markSet?: BrandMarkSet; readonly captions?: { readonly digest: string | null; readonly overflow: boolean }; readonly capabilitySummariesDigest?: string;
}
export interface MethodRunRow {
  readonly source: string; readonly sourceSha256: string | null; readonly originalUnchanged: boolean | null;
  readonly status: 'written' | 'needs-check'; readonly failures: readonly string[];
  readonly holdReason?: CatalogueHoldReason;
  readonly outputs: readonly { readonly path: string; readonly sha256: string; readonly verified: true }[];
  readonly execution?: unknown;
  readonly thresholdDistance?: number | null;
  readonly fallback?: SmallPhotoFraming;
  readonly outputWidth?: number;
  readonly outputHeight?: number;
  /** Fraction of the output spanned by the product's limiting axis when kept at native size. */
  readonly outputFill?: number;
  readonly keptOwnSize?: true;
  /** What the run's answer about small photos did here: the product's scale, and its distance from the frame as a fraction of it. */
  readonly smallPhoto?: { readonly scale: number; readonly margin: number };
  /** Set on a small photo that a run without a person finished (`standSmaller`). Its picture is under `needs-check/`, and no pass. */
  readonly standsSmaller?: StandsSmaller;
  readonly processingMs?: number;
  /** The matte `--mattes` held for this photo; absent when it held none. */
  readonly matteSha256?: string;
  /** pass: use it. look: made, but a person should look at it. held: do not use it. Absent in rows from before 2026-12-22. */
  readonly verdict?: 'pass' | 'look' | 'held';
  /** Why the verdict is not pass, in plain words. */
  readonly reason?: string | null;
}

function countOwnSizeWrites(rows: readonly MethodRunRow[]) {
  return rows.filter(row => row.status === 'written' && row.keptOwnSize === true).length;
}

function methodLifestyleHoldGroups(rows: readonly MethodRunRow[]) {
  const photos = rows.filter(row => row.status === 'needs-check' && row.holdReason === LIFESTYLE_SOURCE_HOLD).map(row => row.source);
  return photos.length ? { holdGroups: [lifestyleSourceGroup(photos)] } : {};
}

/** Nothing without an answer, so that the receipt of such a run stays byte for byte what it was. */
function answersReport(rows: readonly MethodRunRow[], answers: MethodRunAnswers | undefined, baseline: number | undefined): { readonly answers?: MethodRunAnswers; readonly notes?: readonly string[] } {
  const note = answers && smallPhotosNote(rows, { answers, baseline });
  return answers ? { answers, ...(note ? { notes: [note] } : {}) } : {};
}

const RETRYABLE_METHOD_FAILURES = new Set([
  INTERNAL_METHOD_ERROR, 'execution-time-limit', 'local-segmenter-unavailable', 'local-object-model-unavailable',
]);

/** A hold that says nothing about the photo itself, so the next run tries it again. */
export function retryMethodHold(row: MethodRunRow, hasMattes: boolean) {
  return row.status === 'needs-check' && (row.outputs.length === 1
    || row.failures.some(failure => failure.startsWith('capability-') || failure.startsWith(METHOD_WORKER_LOST)
      || failure.split('; ').some(reason => RETRYABLE_METHOD_FAILURES.has(reason)))
    || (hasMattes && row.execution !== undefined && (row.outputs.length === 0 || heldBeforeChecks(row.execution))));
}
/** Held for its cutout or its logo before any check was measured, with or without a picture: another matte can change it. */
function heldBeforeChecks(execution: unknown) {
  const { checks } = execution as { readonly checks?: readonly { readonly status: string }[] };
  return !!checks?.every(check => check.status === 'unavailable');
}

export const METHOD_REPORT_NAMES = ['exceptions.json', 'needs-check.html', 'receipt.json'] as const;
export type MethodReportName = typeof METHOD_REPORT_NAMES[number];
const jsonBytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value, null, 2) + '\n');

export function assertMethodDestination(input: string, destination: string) {
  if (destination === input || destination.startsWith(input + sep) || input.startsWith(destination + sep)) throw new Error('Input and output must be separate.');
}
export async function verifyMethodOriginal(path: string, digest: string, maximumBytes: number) {
  if (hash(await readOriginal(path, maximumBytes)) !== digest) throw new Error('original-changed-during-run');
}
export async function writeVerified(path: string, bytes: Uint8Array, digest: string) {
  const file = await open(path, 'wx');
  try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
  if (hash(await readOriginal(path, bytes.byteLength)) !== digest) throw new Error('output-readback-hash-mismatch');
  const parent = await open(dirname(path), constants.O_RDONLY);
  try { await parent.sync(); } finally { await parent.close(); }
}
export async function exists(path: string) {
  try { return await lstat(path); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
}
export async function directory(path: string): Promise<void> {
  const info = await exists(path);
  if (info) { if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Output directories must not be symlinks.'); return; }
  await directory(dirname(path));
  try { await mkdir(path); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  const created = await lstat(path);
  if (!created.isDirectory() || created.isSymbolicLink()) throw new Error('Output directories must not be symlinks.');
}
async function canonicalDestination(path: string): Promise<string> {
  const info = await exists(path);
  if (info) {
    if (info.isSymbolicLink() || !info.isDirectory()) throw new Error('Output must be a regular directory.');
    return realpath(path);
  }
  return join(await canonicalDestination(dirname(path)), basename(path));
}
async function sourceEntries(root: string, prefix = ''): Promise<string[]> {
  const entries = await readdir(join(root, prefix), { withFileTypes: true });
  const nested = await Promise.all(entries.map(entry => {
    if (entry.name.startsWith('.')) return Promise.resolve([]);
    const rel = join(prefix, entry.name);
    refuseHeldOutPath(rel);
    return entry.isDirectory() ? sourceEntries(root, rel) : Promise.resolve([rel]);
  }));
  return nested.flat().sort();
}
async function readSubjectMap(path: string, input: string, inputArgument: string, entries: readonly string[], maximumBytes: number): Promise<Map<string, string>> {
  const raw: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await readOriginal(path, 1024 * 1024)));
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Subject map must be a JSON object.');
  const subjects = new Map<string, string>();
  const unmatched = new Map<string, string>();
  const unmatchedDigests = new Set<string>();
  for (const [key, noun] of Object.entries(raw)) {
    const digest = isDigest(key);
    const underInput = (root: string) => relative(root, resolve(root, key));
    const first = digest ? key : underInput(input);
    const outside = (value: string) => value === '..' || value.startsWith('..' + sep) || isAbsolute(value);
    const binding = outside(first) && isAbsolute(key) ? underInput(resolve(inputArgument)) : first;
    if (!isProductSubjectPrompt(noun) || !binding || outside(binding)
      || key.includes('\0') || subjects.has(binding)) throw new Error('Subject map needs unique input paths or SHA-256 keys and valid product nouns.');
    subjects.set(binding, noun);
    unmatched.set(binding, key);
    if (digest) unmatchedDigests.add(binding);
  }
  // Validate before creating the destination or dispatching a worker, including on resume.
  for (const name of entries) {
    if (!unmatched.size) break;
    if (!isSupportedInput(name) || (!unmatched.has(name) && !unmatchedDigests.size)) continue;
    const source = join(input, name);
    if (!(await exists(source))?.isFile()) continue;
    unmatched.delete(name);
    if (unmatchedDigests.size) {
      const bytes = await readOriginal(source, maximumBytes).catch(() => null);
      if (!bytes) continue;
      const digest = hash(bytes);
      unmatchedDigests.delete(digest);
      unmatched.delete(digest);
    }
  }
  if (unmatched.size) throw new Error('Unmatched --subject-map keys: ' + [...unmatched.values()].map(key => JSON.stringify(key)).join(', '));
  return subjects;
}
export async function readOutput(destination: string, path: string, maximumBytes = Number.MAX_SAFE_INTEGER) {
  if (!path || path !== relative(destination, resolve(destination, path)) || path.startsWith('..' + sep)) throw new Error('Invalid journal output path.');
  let parent = dirname(path);
  while (parent !== '.') {
    const info = await lstat(join(destination, parent));
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Invalid journal output directory.');
    parent = dirname(parent);
  }
  return readOriginal(join(destination, path), maximumBytes);
}
async function deliver(destination: string, path: string, bytes: Uint8Array, digest: string, resume: boolean) {
  await directory(dirname(join(destination, path)));
  if (resume && await exists(join(destination, path))) {
    if (hash(await readOutput(destination, path)) !== digest) throw new Error('existing-output-hash-mismatch');
    return;
  }
  await writeVerified(join(destination, path), bytes, digest);
}

export async function suppliedMatteDigest(directory: string | undefined, sourceSha256: string | null): Promise<string | undefined> {
  if (!directory || !sourceSha256) return undefined;
  return readOriginal(join(directory, sourceSha256 + '.png'), Number.MAX_SAFE_INTEGER).then(hash, () => undefined);
}

export function photoOutputBase(source: string, number: number, review: boolean) {
  return join(review ? 'needs-check' : '', dirname(source), `${String(number).padStart(4, '0')}-${basename(source)}`);
}

function numberMethodInputs(entries: readonly string[]) {
  const folderCounts = new Map<string, number>();
  return new Map(entries.map(source => {
    const folder = dirname(source);
    const number = (folderCounts.get(folder) ?? 0) + 1;
    folderCounts.set(folder, number);
    return [source, number];
  }));
}

function resumeMismatch(reason: string, source?: string) {
  const photo = source === undefined ? '' : ` for ${JSON.stringify(source)}`;
  return new Error(`existing-output-hash-mismatch: ${reason}${photo}. Start a fresh run with a new --out directory and omit --resume.`);
}

async function readMethodJournal(
  destination: string, journalPath: string, input: string, entries: ReadonlyMap<string, number>, maximumBytes: number,
  maximumOutputBytes = Number.MAX_SAFE_INTEGER,
) {
  const previous = new Map<string, MethodRunRow>();
  const reports = new Map<MethodReportName, Uint8Array>();
  for (const name of METHOD_REPORT_NAMES) {
    if (await exists(join(destination, name))) reports.set(name, await readOutput(destination, name));
  }
  const receiptBytes = reports.get('receipt.json');
  let receiptRows: readonly MethodRunRow[] | undefined;
  if (receiptBytes) {
    try {
      const receipt = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(receiptBytes));
      const ordered = [...entries.keys()];
      if (Array.isArray(receipt?.rows) && receipt.rows.length === ordered.length
        && receipt.rows.every((row: MethodRunRow | null, index: number) => row?.source === ordered[index])) {
        receiptRows = receipt.rows;
      }
    } catch { /* An unparseable receipt cannot witness a journal state. */ }
    if (!receiptRows) throw resumeMismatch('The input file list changed or the receipt is invalid');
  }
  const receiptRowJson = new Map(receiptRows?.map(row => [row.source, JSON.stringify(row)]));
  const matching = new Set<string>();
  let receiptWitnessed = receiptRowJson.size === 0;
  const bytes = await exists(journalPath) ? await readOriginal(journalPath, Number.MAX_SAFE_INTEGER) : new Uint8Array();
  const complete = bytes.lastIndexOf(10) + 1;
  for (const line of Buffer.from(bytes.subarray(0, complete)).toString('utf8').split('\n').filter(Boolean)) {
    let row: MethodRunRow;
    try { row = JSON.parse(line); }
    catch { throw resumeMismatch('Invalid journal row'); }
    if (!row || typeof row.source !== 'string' || !['written', 'needs-check'].includes(row.status)
      || (row.sourceSha256 !== null && (typeof row.sourceSha256 !== 'string' || !isDigest(row.sourceSha256)))
      || !Array.isArray(row.failures) || row.failures.some(reason => typeof reason !== 'string') || !Array.isArray(row.outputs)) {
      throw resumeMismatch('Invalid journal row');
    }
    if (!entries.has(row.source)) throw resumeMismatch('The input file list changed', row.source);
    if (previous.get(row.source)?.status === 'written') throw resumeMismatch('A published row was replaced in the journal', row.source);
    previous.set(row.source, row);
    if (!receiptWitnessed) {
      if (JSON.stringify(row) === receiptRowJson.get(row.source)) matching.add(row.source);
      else matching.delete(row.source);
      receiptWitnessed = matching.size === entries.size;
    }
  }
  if (reports.size && previous.size !== entries.size) {
    throw resumeMismatch('The input file list changed or the journal is incomplete');
  }
  if (!receiptWitnessed) throw resumeMismatch('The receipt does not match a complete journal state');
  const retainedRows = [...previous.values(), ...(receiptRows ?? []).filter(row =>
    JSON.stringify(previous.get(row.source)) !== receiptRowJson.get(row.source))];
  for (const row of retainedRows) {
    const { source } = row;
    const original = await readOriginal(join(input, source), maximumBytes).catch(() => null);
    if ((original && hash(original)) !== row.sourceSha256) throw resumeMismatch('resume-source-hash-mismatch', source);
    const number = entries.get(source)!;
    const accepted = photoOutputBase(source, number, false);
    const review = photoOutputBase(source, number, true);
    const expected = (base: string) => { const png = base + '-result.png'; return [png, editableBeside(png, row.outputs)?.path ?? png]; };
    const allowed = row.status === 'written' ? expected(accepted) : [...expected(review), ...expected(accepted)];
    if ((row.status === 'written' && (row.outputs.length !== 2 || row.originalUnchanged !== true || !original))
      || (!original && row.outputs.length > 0)) throw resumeMismatch('Invalid journal output', source);
    const seen = new Set<string>();
    for (const output of row.outputs) {
      if (!output || !allowed.includes(output.path) || seen.has(output.path) || output.verified !== true
        || typeof output.sha256 !== 'string' || !isDigest(output.sha256)) throw resumeMismatch('Invalid journal output', source);
      const outputBytes = await readOutput(destination, output.path, maximumOutputBytes).catch(() => null);
      if (!outputBytes || hash(outputBytes) !== output.sha256) throw resumeMismatch('resume-output-hash-mismatch', source);
      seen.add(output.path);
    }
  }
  return { previous, reports, receiptRows, truncateTo: complete === bytes.length ? undefined : complete };
}

/** Bind a delivery to a completed receipt, its journal, and the files the runner verified. */
export async function openCompletedMethodRun(options: Pick<MethodRunOptions, 'input' | 'out'>) {
  const { input, destination, existing } = await resolveMethodPaths(options);
  if (!existing) throw new Error('--out must name a completed method run directory.');
  const maxMetadataBytes = 64 * 1024 * 1024;
  const receipt: unknown = JSON.parse(new TextDecoder().decode(await readOutput(destination, 'receipt.json', maxMetadataBytes)));
  const binding: unknown = JSON.parse(new TextDecoder().decode(await readOutput(destination, 'run.json', maxMetadataBytes)));
  if (!isRecord(receipt) || receipt.schema !== 'local-method-files-v1' || !Array.isArray(receipt.rows)
    || receipt.localOnly !== true || receipt.providerRequests !== 0 || receipt.providerSpend !== 0
    || typeof receipt.methodDigest !== 'string' || !isDigest(receipt.methodDigest)
    || !isRecord(binding) || binding.schema !== 'local-method-journal-v1'
    || binding.methodDigest !== receipt.methodDigest || binding.input !== input) {
    throw new Error('The method receipt does not match this completed local run and input folder.');
  }
  const entries = await resolveMethodSourceEntries(input, binding.sources);
  const journalPath = join(destination, 'rows.ndjson');
  const journalInfo = await exists(journalPath);
  if (!journalInfo?.isFile() || journalInfo.size > maxMetadataBytes) throw new Error('The method journal is missing or too large.');
  const { previous, truncateTo } = await readMethodJournal(
    destination, journalPath, input, numberMethodInputs(entries), GENERAL_IMAGE_METHOD_RECIPE_LIMITS.bytes,
    MAX_ARCHIVE_COMPRESSED_BYTES,
  );
  if (truncateTo !== undefined || previous.size !== entries.length) throw new Error('The method journal is incomplete.');
  const rows = entries.map(source => previous.get(source)!);
  const written = rows.filter(row => row.status === 'written').length;
  const needsCheck = rows.length - written;
  const ownSizeCountMatches = receipt.keptOwnSize === undefined
    ? rows.every(row => row.keptOwnSize === undefined)
    : receipt.keptOwnSize === countOwnSizeWrites(rows);
  if (receipt.count !== rows.length || receipt.written !== written || receipt.needsCheck !== needsCheck
    || !ownSizeCountMatches || JSON.stringify(receipt.rows) !== JSON.stringify(rows)) {
    throw new Error('The method receipt does not match its journal.');
  }
  return {
    input, destination, rows, written, needsCheck, methodDigest: receipt.methodDigest,
    async readResult(output: MethodRunRow['outputs'][number]) {
      const bytes = await readOutput(destination, output.path, MAX_ARCHIVE_COMPRESSED_BYTES);
      if (hash(bytes) !== output.sha256) throw new Error(`A method output changed: ${JSON.stringify(output.path)}.`);
      return bytes;
    },
    async readSource(row: MethodRunRow) {
      const bytes = await readOriginal(join(input, row.source), GENERAL_IMAGE_METHOD_RECIPE_LIMITS.bytes);
      if (hash(bytes) !== row.sourceSha256) throw new Error(`An original changed: ${JSON.stringify(row.source)}.`);
      return bytes;
    },
  };
}

function thresholdDistance(result: MethodWorkResult, invocation: Awaited<ReturnType<typeof resolveLocalMethodInvocation>>) {
  if (!('checks' in result.receipt)) return null;
  let distance = 0;
  for (const check of result.receipt.checks.filter(check => check.required && check.status !== 'pass')) {
    const definition = invocation.method.artifact.checks.find(item => item.metric === check.metric);
    if (!definition || check.value === null) return null;
    const binding = 'maximum' in definition ? definition.maximum : 'tolerance' in definition ? definition.tolerance : 0;
    const threshold = typeof binding === 'number' ? binding : invocation.parameters[binding.parameter] as number;
    distance = Math.max(distance, Math.max(0, check.value - threshold) / Math.max(Math.abs(threshold), 0.000001));
  }
  return distance;
}
async function methodReportArtifacts(input: string, destination: string,
  receipt: { readonly methodDigest: string; readonly rows: readonly MethodRunRow[]; readonly keptOwnSize: number }, target: Size) {
  const { legacyMethodContactSheet, methodContactSheet } = await import('./proofSheet');
  const { methodDigest, rows } = receipt;
  // Resume verifies exact report bytes against the journal, including reports written before this advice was available.
  const reports = [methodExceptionReport(methodDigest, rows, target),
    methodExceptionReport(methodDigest, rows, target, 'before-margin-review'),
    methodExceptionReport(methodDigest, rows, target, 'before-local-review'),
    methodExceptionReport(methodDigest, rows, undefined, 'before-local-review')];
  const receiptVersions = [jsonBytes(receipt)];
  // Old receipts witness the same journal rows but predate the own-size total.
  if (rows.every(row => row.keptOwnSize === undefined)) {
    receiptVersions.push(jsonBytes({ ...receipt, keptOwnSize: undefined }));
  }
  return {
    'exceptions.json': [...reports.map(jsonBytes), jsonBytes(legacyMethodExceptionReport(methodDigest, rows))],
    'needs-check.html': [...reports.map(report => methodContactSheet(rows, report, input, destination)), legacyMethodContactSheet(rows)]
      .map(html => new TextEncoder().encode(html)),
    'receipt.json': receiptVersions,
  };
}

type MethodReportArtifacts = Awaited<ReturnType<typeof methodReportArtifacts>>;

function matchesMethodReport(bytes: Uint8Array, accepted: readonly Uint8Array[]) {
  const digest = hash(bytes);
  return accepted.some(candidate => digest === hash(candidate));
}

async function publishMethodReports(destination: string, artifacts: MethodReportArtifacts, verified: ReadonlyMap<MethodReportName, Uint8Array>) {
  // The receipt publishes last so it always names the previous complete state until both review aids land.
  for (const name of METHOD_REPORT_NAMES) {
    const before = verified.get(name);
    const next = artifacts[name][0]!;
    if (!before) {
      await writeVerified(join(destination, name), next, hash(next));
      continue;
    }
    if (hash(await readOutput(destination, name)) !== hash(before)) throw resumeMismatch('A report changed during the run', name);
    if (matchesMethodReport(before, artifacts[name])) continue;
    const staging = await mkdtemp(join(destination, '.method-report-'));
    try {
      const temporary = join(staging, name);
      await writeVerified(temporary, next, hash(next));
      if (hash(await readOutput(destination, name)) !== hash(before)) throw resumeMismatch('A report changed during the run', name);
      await rename(temporary, join(destination, name));
      const parent = await open(destination, constants.O_RDONLY);
      try { await parent.sync(); } finally { await parent.close(); }
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  }
}

function formatPreparationError(error: unknown): string {
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  const cleaned = raw
    .replace(/[\r\n\t]+/gu, ' ')
    .replace(/\b(?:Bearer|Basic)\s+\S+/giu, '[redacted]')
    .replace(/data:[^,\s]+,\S+/giu, '[redacted]')
    .replace(/\s+/gu, ' ')
    .trim();
  if (!cleaned) return 'Unexpected brand-mark preparation error';
  return cleaned.length > 240 ? `${cleaned.slice(0, 237)}…` : cleaned;
}
type MethodWorkerSlot = ReturnType<typeof createRecoveringMethodWorker> | undefined;

async function prepareRunSet(
  brandMarks: boolean,
  capabilityTiles: boolean,
  maximumBytes: number,
  input: string,
  entries: readonly string[],
  workers: readonly MethodWorkerSlot[],
  signal?: AbortSignal,
) {
  // Workers already downscale to the standard learning size before sending rasters.
  const learner = brandMarks ? createBrandMarkLearner({ maxEdge: null }) : undefined;
  const tiles: Uint8Array[] = [];
  if (!learner && !capabilityTiles) return {};
  let decoder: Promise<BrowserColorDecoder> | undefined;
  let unreadablePhotos = 0;
  try {
    await runOrderedMethodBatch(entries, workers, async (name, worker) => {
      signal?.throwIfAborted();
      if (!isSupportedInput(name)) return undefined;
      const path = join(input, name);
      if (!(await exists(path))?.isFile()) return undefined;
      const bytes = await readOriginal(path, maximumBytes).catch(() => null);
      if (!bytes) return null;
      const photo = { bytes, brandMarks, capabilityTiles };
      return worker ? worker.prepare(photo, name)
        : prepareMethodSetPhoto(photo, () => decoder ??= startBrowserColorDecoder());
    }, photo => {
      // Undefined is an unsupported entry, while null records an unreadable regular photo.
      if (photo === null) unreadablePhotos++;
      if (photo?.markRaster) learner?.add(photo.markRaster);
      if (photo?.tile) tiles.push(photo.tile);
    });
  } finally {
    await (await decoder)?.close();
  }
  const marks = learner?.finish();
  return {
    markSet: marks && (unreadablePhotos > 0 ? { ...marks, unreadablePhotos } : marks),
    setRasters: packCapabilitySetRasters(tiles),
  };
}

async function reduceRunCapabilitySet(
  setCapabilities: readonly GeneralImageMethodCapabilityBinding[],
  setRasters: ReturnType<typeof packCapabilitySetRasters> | undefined,
): Promise<Readonly<Record<string, Uint8Array>> | undefined> {
  if (!setRasters) return undefined;
  const summaries: Record<string, Uint8Array> = {};
  for (const binding of setCapabilities) {
    const def = await buildCapabilityDefinitionFromBinding(binding);
    const session = openNodeCapabilitySandbox(def);
    try {
      const { summary } = await session.reduceSet(setRasters);
      summaries[binding.capabilityId] = summary;
    } catch (error) {
      throw new Error(`Capability "${binding.name}" failed while summarizing the input set: ${formatPreparationError(error)}`);
    } finally {
      await session.close();
    }
  }
  return summaries;
}

const SOURCE_HEADER_BYTES = 512 * 1024;
/** Pixel count of the largest photo, read from file headers; undefined when any photo's size cannot be read. */
export async function largestSourcePixels(input: string, entries: readonly string[]): Promise<number | undefined> {
  const prefix = new Uint8Array(SOURCE_HEADER_BYTES);
  let largest = 0;
  for (const name of entries) {
    if (!isSupportedInput(name)) continue;
    try {
      const file = await open(join(input, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const info = await file.stat();
        // The run holds anything that is not a regular file without decoding it.
        if (!info.isFile()) continue;
        const { bytesRead } = await file.read(prefix, 0, prefix.byteLength, 0);
        const size = parseImageMetadataDimensionsFromPrefix(prefix.subarray(0, bytesRead), info.size);
        if (!size) return undefined;
        largest = Math.max(largest, size.width * size.height);
      } finally { await file.close(); }
    } catch { return undefined; }
  }
  return largest || undefined;
}

export async function resolveMethodPaths(options: Pick<MethodRunOptions, 'input' | 'out'>) {
  refuseHeldOutPath(options.input);
  refuseHeldOutPath(options.out);
  if ((await lstat(options.input)).isSymbolicLink()) throw new Error('Input directory must not be a symlink.');
  const input = refuseHeldOutPath(await realpath(options.input));
  if (!(await lstat(input)).isDirectory()) throw new Error('Input must be a directory.');
  const destination = refuseHeldOutPath(await canonicalDestination(refuseHeldOutPath(resolve(options.out))));
  assertMethodDestination(input, destination);
  return { input, destination, existing: await exists(destination) };
}

async function resolveMethodSourceEntries(input: string, sources: unknown): Promise<string[]> {
  if (sources === undefined) {
    const found = await sourceEntries(input);
    if (!found.length) throw new Error(`No supported photos found in ${input}. Add PNG, JPEG, WebP, HEIC or DNG files and run again.`);
    return found;
  }
  if (!Array.isArray(sources) || !sources.length || new Set(sources).size !== sources.length) {
    throw new Error('Invalid method source set.');
  }
  const entries: string[] = [];
  for (const name of sources) {
    if (typeof name !== 'string' || !name || name.includes('\0') || isAbsolute(name)
      || normalize(name) !== name || name.split(sep).includes('..')) throw new Error('Invalid method source path.');
    refuseHeldOutPath(name);
    const path = refuseHeldOutPath(join(input, name));
    if (await realpath(path) !== path || !(await lstat(path)).isFile()) throw new Error('Invalid method source path.');
    entries.push(name);
  }
  return entries;
}

async function resolveMethodInputs(options: MethodRunOptions, input: string, destination: string) {
  if (options.baseline !== undefined && !validBaselineFraction(options.baseline)) throw new Error('--baseline must be a fraction greater than 0 and at most 1.');
  if (!smallPhotosAnswerFits(options.answers?.smallPhotos, options.baseline)) {
    throw new Error("--small-photos finish cannot be combined with --baseline, which places the product inside the Look's own margin. Use larger or keep-size.");
  }
  if (options.standSmaller && (givenMethodRunAnswers(options.answers) || options.allowSmaller || options.catalogueRelease || options.baseline !== undefined || options.draftsOnly !== undefined)) {
    throw new Error('A run that finishes small photos unasked takes no other rule for them.');
  }
  const invocation = await resolveLocalMethodInvocation(options.method, options.parameters).catch(error => {
    if (error instanceof Error && error.message === LOCAL_CAPABILITY_MISMATCH) throw new Error(STALE_METHOD_FILE);
    throw error;
  });
  const entries = await resolveMethodSourceEntries(input, options.sources);
  const witnesses = options.witnessSources === undefined ? entries : await resolveMethodSourceEntries(input, options.witnessSources);
  if (witnesses !== entries && entries.some(name => !witnesses.includes(name))) throw new Error('Method witness sources must include every source.');
  const maximumBytes = invocation.method.artifact.limits.bytes;
  const subjects = options.subjectMap
    ? await readSubjectMap(options.subjectMap, input, options.input, entries, maximumBytes) : undefined;
  const learnsMarks = options.brandMarks === undefined || options.brandMarks === 'auto';
  const importedMarks = learnsMarks || options.brandMarks === 'off' ? undefined : await readBrandMarkFile(options.brandMarks!);
  if (options.saveBrandMarks !== undefined && !learnsMarks) {
    throw new Error('--save-brand-marks saves marks learned from this folder, so it needs --brand-marks auto.');
  }
  const saveMarksPath = options.saveBrandMarks === undefined ? undefined
    : await assertNewBrandMarkSavePath(options.saveBrandMarks, [input, destination]);
  const matteDirectory = options.mattes ? await realpath(options.mattes) : undefined;
  if (matteDirectory && !(await lstat(matteDirectory)).isDirectory()) throw new Error('--mattes must be a directory.');
  return { invocation, entries, witnesses, maximumBytes, subjects, matteDirectory, importedMarks, saveMarksPath };
}

const answersSetting = (options: MethodRunOptions) => {
  const answers = givenMethodRunAnswers(options.answers);
  return answers ? { answers } : {};
};

export async function planMethodFiles(options: MethodRunOptions) {
  methodWorkerCount(options.jobs);
  const { input, destination, existing } = await resolveMethodPaths(options);
  if (existing) throw new Error('Dry run requires a new --out directory.');
  const { invocation, entries, maximumBytes } = await resolveMethodInputs(options, input, destination);
  const photos = [];
  for (const source of entries) {
    let reason: string | null = null;
    if (!isSupportedInput(source)) {
      reason = 'unsupported-input-format';
    } else {
      const info = await exists(join(input, source));
      if (!info?.isFile()) reason = 'source-not-a-regular-file';
      else if (info.size > maximumBytes) reason = 'source-exceeds-byte-limit';
    }
    photos.push({ source, status: reason ? 'needs-check' : 'planned', reason, outputPath: null });
  }
  const needsCheck = photos.filter(photo => photo.status === 'needs-check').length;
  return {
    methodDigest: invocation.methodDigest,
    parameters: invocation.parameters,
    ...(options.baseline !== undefined ? { baseline: options.baseline } : {}),
    ...answersSetting(options),
    count: photos.length,
    planned: photos.length - needsCheck,
    written: 0,
    needsCheck,
    photos,
  };
}

export function runRoleProgramMethodFiles(options: RoleMethodOptions, dryRun: boolean, mode: 'summary'): Promise<RoleMethodSummary | null>;
export function runRoleProgramMethodFiles(options: RoleMethodOptions, dryRun?: boolean): Promise<RunRoleProgramFilesResult | null>;
export async function runRoleProgramMethodFiles(
  options: RoleMethodOptions,
  dryRun = false,
  mode: 'full' | 'summary' = 'full',
): Promise<RunRoleProgramFilesResult | RoleMethodSummary | null> {
  const { input, destination, existing } = await resolveMethodPaths(options);
  if (existing) throw new Error('Layer programs require a fresh --out directory.');
  const invocation = await resolveLocalMethodInvocation(options.method, options.parameters).catch(error => {
    if (error instanceof Error && error.message === LOCAL_CAPABILITY_MISMATCH) throw new Error(STALE_METHOD_FILE);
    throw error;
  });
  if (invocation.method.artifact.capabilities?.length || invocation.method.artifact.logos?.policy === 'replace') {
    return runAdmittedRoleProgramMethodFiles(options, invocation, input, destination, dryRun, mode);
  }
  const { compileMethodV6ToRoleProgram } = await import('@/lib/automation/generalImage/roleProgram');
  const { runRoleProgramCatalogueDirectory } = await import('./roleProgramCatalogue');
  const program = compileMethodV6ToRoleProgram(invocation.method, {
    parameters: invocation.parameters,
    sourceMethodDigest: invocation.methodDigest,
  });
  // This route learns marks itself and has no way to take a saved set, so it refuses one rather than ignore it.
  if (options.brandMarks !== undefined && options.brandMarks !== 'auto' && options.brandMarks !== 'off') {
    throw new Error('--layer-program supports --brand-marks auto or off unless the look replaces the logo.');
  }
  const matteDirectory = options.mattes ? await realpath(options.mattes) : undefined;
  if (matteDirectory && !(await lstat(matteDirectory)).isDirectory()) throw new Error('--mattes must be a directory.');
  return runRoleProgramCatalogueDirectory({
    programOrMethod: program,
    input,
    outDir: destination,
    photoNames: options.sources,
    parameters: invocation.parameters,
    learnBrandMarks: options.brandMarks !== 'off',
    matteMethod: invocation.method,
    matteDirectory,
    signal: options.signal,
    dryRun,
    log: console.log,
  });
}

async function runAdmittedRoleProgramMethodFiles(
  options: RoleMethodOptions,
  invocation: Awaited<ReturnType<typeof resolveLocalMethodInvocation>>,
  input: string,
  destination: string,
  dryRun: boolean,
  mode: 'full' | 'summary',
): Promise<RunRoleProgramFilesResult | RoleMethodSummary | null> {
  const { compileMethodV6ToRoleProgram, digestRoleProgram } = await import('@/lib/automation/generalImage/roleProgram');
  const { buildCataloguePartAtlas, createFallbackCataloguePorts, measureOutsideMatteDelta } = await import('@/lib/automation/generalImage/catalogueLayerRunner');
  const { measureCataloguePhoto, summarizeCatalogueSet, detectCatalogueOutliers, planCatalogueOutlierEscalation } = await import('@/lib/automation/generalImage/catalogueSetSummary');
  const template = compileMethodV6ToRoleProgram(invocation.method, { parameters: invocation.parameters, sourceMethodDigest: invocation.methodDigest });
  const entries = options.sources?.length ? options.sources.map(name => refuseHeldOutPath(name)) : (await readdir(input, { withFileTypes: true }))
    .filter(entry => !entry.name.startsWith('.') && entry.isFile() && isSupportedInput(entry.name))
    .map(entry => refuseHeldOutPath(entry.name)).sort();
  if (!entries.length || new Set(entries).size !== entries.length || entries.some(name => basename(name) !== name || !isSupportedInput(name))) {
    throw new Error('Provide a nonempty set of distinct photo filenames from the input directory.');
  }
  const names = entries.map(name => basename(name).replace(/\.[^.]+$/, '').toLowerCase());
  if (new Set(names).size !== names.length) throw new Error('Catalogue output names would collide.');
  if (dryRun) {
    console.log(JSON.stringify({ type: 'dry-run', photos: entries, providerCalls: 0, spendMicros: 0 }));
    return null;
  }
  const scratch = await mkdtemp(join(tmpdir(), 'gimpshop-role-method-'));
  try {
    const scratchRun = join(scratch, 'run');
    const templateDigest = await digestRoleProgram(template);
    const ports = createFallbackCataloguePorts();
    const photos: RolePhotoSummary[] = [];
    const fullPhotos = new Map<string, Pick<RunRoleProgramFilesResult['photos'][number], 'program' | 'raster'>>();
    const staged = new Map<string, { path: string; sha256: string }>();
    const failedInputs: RunRoleProgramFilesResult['failedInputs'][number][] = [];
    const writtenFiles: string[] = [];
    const receipt = await runMethodFiles({ ...options, input, out: scratchRun, sources: entries, captureProgram: true,
      onWorkResult: async (row, result) => {
      options.signal?.throwIfAborted();
      const captured = result?.captured;
      const output = row.outputs.find(item => item.path.endsWith('-result.png') && item.verified);
      if (row.status !== 'written' || !captured || !output || !row.sourceSha256 || !row.originalUnchanged) {
        failedInputs.push({ photo: row.source, reason: row.failures.join('; ') || 'source-could-not-be-decoded' });
        return;
      }
      const source = { width: captured.source.width, height: captured.source.height, data: captured.source.rgba };
      const atlas = buildCataloguePartAtlas(source, row.sourceSha256, { subjectMask: captured.subjectMask });
      const person = atlas.getMask({ part: 'person' }, 'working');
      const personDetected = person !== null && person.some(value => value >= 128);
      const cornerMarksDetected = atlas.listParts().filter(id => id === 'corner-marks' || id.startsWith('corner-mark')).length;
      const measurement = measureCataloguePhoto({ photoId: row.source, sourceSha256: row.sourceSha256, source,
        rendered: captured.raster, atlas,
        expectedBg: template.reframe?.kind === 'frame' && typeof template.reframe.padding !== 'string'
          ? template.reframe.padding : [255, 255, 255],
        outsideMatteMaxDelta: measureOutsideMatteDelta(source, captured.raster, captured.program, atlas, ports.resolveMatte),
        cornerMarksDetected, personDetected, enlargementScale: captured.scale, ...captured.placement });
      const doubts = row.failures.map((failure, index) => ({ layerId: `method-check-${index}`, primitive: 'intent' as const,
        about: 'intent' as const, box: null, from: 'measured' as const, gating: true, note: failure }));
      photos.push({ photoId: row.source, sourceSha256: row.sourceSha256, outputSha256: await sha256Bytes(captured.raster.data),
        verdict: { state: 'clean', doubts },
        measurement, degradations: [], outlier: null, tokensUsed: 0, providerCalls: 0 });
      staged.set(row.source, { path: output.path, sha256: output.sha256 });
      if (mode === 'full') fullPhotos.set(row.source, { program: captured.program, raster: captured.raster });
    } });
    options.signal?.throwIfAborted();
    await mkdir(destination);
    const published: RolePhotoSummary[] = [];
    for (const photo of photos) {
      options.signal?.throwIfAborted();
      const output = staged.get(photo.photoId)!;
      let bytes: Uint8Array;
      try {
        await verifyMethodOriginal(join(input, photo.photoId), photo.sourceSha256, invocation.method.artifact.limits.bytes);
        bytes = await readOutput(scratchRun, output.path);
        if (hash(bytes) !== output.sha256) throw new Error('output-readback-hash-mismatch');
      } catch (error) {
        failedInputs.push({ photo: photo.photoId, reason: error instanceof Error ? error.message : 'output-verification-failed' });
        continue;
      }
      const outputPath = join(destination, `${photo.photoId.replace(/\.[^.]+$/, '')}-result.png`);
      await writeFile(outputPath, bytes, { flag: 'wx' });
      writtenFiles.push(outputPath);
      published.push(photo);
    }
    const targetReframe = template.reframe?.kind === 'frame'
      ? { width: template.reframe.width, height: template.reframe.height, margin: template.reframe.margin } : null;
    const learnedBrandMarkTemplates = typeof receipt.brandMarks === 'object' && 'templates' in receipt.brandMarks
      ? receipt.brandMarks.templates : 0;
    const provisional = summarizeCatalogueSet({ templateDigest, photos: published, learnedBrandMarkTemplates, targetReframe });
    const outliers = detectCatalogueOutliers({ template, summary: provisional, photos: published });
    const finalized = published.map(photo => {
      const outlier = outliers.find(item => item.photoId === photo.photoId) ?? null;
      if (!outlier) return photo;
      return { ...photo, outlier, verdict: { state: outlier.severity === 'escalate' ? 'partial' as const
        : photo.verdict.state === 'clean' ? 'look' as const : photo.verdict.state, doubts: [...photo.verdict.doubts, ...outlier.doubts] } };
    });
    const summary = summarizeCatalogueSet({ templateDigest, photos: finalized, learnedBrandMarkTemplates, targetReframe });
    const escalationPlan = planCatalogueOutlierEscalation(outliers, null);
    const summaryPath = join(destination, 'set-summary.json');
    options.signal?.throwIfAborted();
    await writeFile(summaryPath, JSON.stringify({ templateDigest, summary, outliers, escalationPlan, failedInputs,
      tokensUsed: 0, providerCalls: 0, spendMicros: 0 }, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' });
    writtenFiles.push(summaryPath);
    const result = { templateDigest, summary, photos: finalized, outliers, escalationPlan, failedInputs, writtenFiles,
      tokensUsed: 0 as const, providerCalls: 0 as const, spendMicros: 0 as const };
    if (mode === 'summary') return result;
    return { ...result, photos: finalized.map(photo => ({ ...photo, ...fullPhotos.get(photo.photoId)! })) };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

/**
 * Whether a run's workers share one object model per group: only a forked run of more than one worker whose support
 * has the object model. `--jobs 1` and in-process runs keep their own session; GIMPSHOP_SHARED_OBJECT_MODEL=off keeps
 * one per worker (for measuring the two side by side).
 */
export function methodRunSharesObjectModel(input: { readonly workers: number; readonly inProcess: boolean; readonly objectModel: boolean; readonly env: NodeJS.ProcessEnv }) {
  return !input.inProcess && input.workers > 1 && input.objectModel && input.env.GIMPSHOP_SHARED_OBJECT_MODEL !== 'off';
}

/**
 * How many processes run the object model for `workers` forked Method workers: one per shared group of
 * SHARED_SAM_MAX_WORKERS when the run shares it (`methodRunSharesObjectModel`), otherwise one per worker.
 */
export function methodRunObjectModelProcesses(workers: number, sharedObjectModel: boolean) {
  return sharedObjectModel ? Math.ceil(workers / SHARED_SAM_MAX_WORKERS) : workers;
}

export async function runMethodFiles(options: MethodRunOptions) {
  // An explicit job count is final and is refused before any path is read; the automatic count waits for the sources.
  const requestedJobs = options.jobs === undefined ? undefined : methodWorkerCount(options.jobs);
  const workers: MethodWorkerSlot[] = [];
  // The run's subject support, kept open so its first workers ask its one SAM 3.1 child (started on the first request).
  const shared: { subject?: Awaited<ReturnType<typeof openCatalogueSubjectSupport>> } = {};
  // Up to SAM_METHOD_WORKERS_PER_CHILD workers share one child, the ratio `methodRunSamWorkers` plans with; a larger
  // count (the automatic one, as many children as fit up to SAM_METHOD_MAX_WORKERS workers, or an explicit --jobs, which
  // groups by the same ratio) starts one more per group.
  let segmenters = null as ReturnType<typeof shareMethodSegmenters> | undefined | null;
  // The same groups share one object model (IS-Net) each, started on the group's first object-model photo. A run of
  // one worker keeps its own, as do in-process runs and GIMPSHOP_SHARED_OBJECT_MODEL=off.
  let objectModels = null as ReturnType<typeof shareObjectModels> | undefined | null;
  // Processes fork lazily and inherit the environment, so the object-model thread count set before the first one
  // holds for the whole run: the cores split across the processes that run the model (`methodRunObjectModelProcesses`).
  let restoreThreads = () => {};
  const recovery = options.workerRecovery ?? new MethodWorkerRecovery();
  const close = async () => {
    await Promise.all(workers.map(worker => worker?.close()));
    await segmenters?.close();
    await objectModels?.close();
    await shared.subject?.close();
  };
  let kept = false;
  await options.keepWorkers?.close();
  try {
    const result = await runMethodFilesWithWorkers(options, requestedJobs, count => {
      if (segmenters === null) {
        const port = shared.subject?.support.segmenter;
        segmenters = port ? shareMethodSegmenters(port, () => openCatalogueSubjectSupport({ method: options.method }), SAM_METHOD_WORKERS_PER_CHILD) : undefined;
      }
      if (objectModels === null) {
        objectModels = methodRunSharesObjectModel({ workers: count, inProcess: Boolean(options.execute), objectModel: Boolean(shared.subject?.support.objectModel), env: process.env })
          ? shareObjectModels(SHARED_SAM_MAX_WORKERS) : undefined;
      }
      if (!workers.length && !options.execute) {
        restoreThreads();
        restoreThreads = applyLiteRtThreadsForWorkers(methodRunObjectModelProcesses(count, Boolean(objectModels)));
      }
      while (workers.length < count) {
        const segmenter = segmenters?.forWorker(workers.length);
        const objectModel = objectModels?.forWorker(workers.length);
        workers.push(options.execute ? undefined : createRecoveringMethodWorker({ ...(segmenter ? { segmenter } : {}), ...(objectModel ? { objectModel } : {}) }, recovery, Boolean(options.continuation)));
      }
      return workers;
    }, shared, recovery);
    const readers = workers.flatMap(worker => worker ? [worker.person] : []);
    if (options.keepWorkers && readers.length) { objectModels?.spare(); options.keepWorkers.keep({ readers, close }); kept = true; }
    return result;
  } finally {
    restoreThreads();
    if (!kept) await close();
  }
}

/** The journal is synced before progress is published. Output files are immutable across interrupted runs. */
async function runMethodFilesWithWorkers(
  options: MethodRunOptions,
  requestedJobs: number | undefined,
  openWorkers: (count: number) => readonly MethodWorkerSlot[],
  shared: { subject?: Awaited<ReturnType<typeof openCatalogueSubjectSupport>> },
  recovery: MethodWorkerRecovery,
) {
  options.signal?.throwIfAborted();
  const { input, destination, existing } = await resolveMethodPaths(options);
  const { continuation } = options;
  const changes: string[] = [];
  if (existing && !options.resume && !continuation) throw new Error('Destination exists. Use --resume to verify and continue.');
  const bindingPath = join(destination, 'run.json');
  let savedBinding: Uint8Array | undefined;
  if (existing) {
    try { savedBinding = await readOriginal(bindingPath, Number.MAX_SAFE_INTEGER); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      if (!continuation && (await readdir(destination)).length) throw new MethodSubjectAdmissionError(['run.json is missing']);
    }
  }
  let savedBindingValue: Record<string, unknown> | undefined;
  if (savedBinding) {
    try {
      const parsed: unknown = JSON.parse(new TextDecoder().decode(savedBinding));
      if (isRecord(parsed)) savedBindingValue = parsed;
    } catch { /* Handled by binding validation below. */ }
  }
  const savedAdmission = savedBinding && !continuation ? readMethodSubjectAdmission(savedBinding) : undefined;
  if (savedBinding && (savedBindingValue?.allowSmaller ?? false) !== (options.allowSmaller ?? false)) {
    if (!continuation) throw resumeMismatch('The smaller-frame setting changed');
    changes.push('--allow-smaller changed');
  }
  // Opening support only constructs lazy ports, so checking the binding does not start a model or download one.
  // The caller closes it after the workers, so the run's workers share this support's one SAM 3.1 child.
  const subject = shared.subject = options.execute ? undefined : await openCatalogueSubjectSupport(options);
  const subjectAdmission = methodSubjectAdmission(subject?.support);
  // An upgraded implementation can also invalidate the saved method. Explain the run mismatch first.
  if (savedAdmission) assertMethodSubjectAdmission(savedAdmission, subjectAdmission);
  if (savedBinding && continuation) {
    try { assertMethodSubjectAdmission(readMethodSubjectAdmission(savedBinding), subjectAdmission); }
    catch (error) {
      if (!(error instanceof MethodSubjectAdmissionError)) throw error;
      changes.push(...error.changes);
    }
  }
  const { invocation, entries, witnesses, maximumBytes, subjects, matteDirectory, importedMarks, saveMarksPath } = await resolveMethodInputs(options, input, destination);
  const photoReadingCode = photoReadingCodeDigest([...entries, ...(options.witnessSources ? witnesses : [])]);
  const subjectMapDigest = subjects && hash(new TextEncoder().encode(JSON.stringify([...subjects].sort(([a], [b]) => a.localeCompare(b)))));
  const learnBrandMarks = options.brandMarks !== 'off' && !importedMarks;
  const setCapabilities = (invocation.method.artifact.capabilities ?? []).filter(
    binding => binding.inputKind === 'photo-and-set-summary',
  );
  const learnsCaptions = !options.keepCaptions && invocation.method.artifact.marginText === undefined;
  const answers = givenMethodRunAnswers(options.answers);
  const sortedParameters = Object.fromEntries(Object.entries(invocation.parameters).sort(([a], [b]) => a.localeCompare(b)));
  const currentCatalogueRelease = options.catalogueRelease
    ? { revision: 1, logos: invocation.method.artifact.logos?.policy ?? 'keep', fallback: 'keep-native-only' } : undefined;
  // Check static run.json fields before hashing the journal or starting workers, so --in/--sources/Look changes fail fast with the exact cause.
  if (savedBinding) {
    if (!savedBindingValue) throw resumeMismatch('The look, settings or prepared inputs changed (run.json is invalid)');
    const sameJson = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
    const mismatches: string[] = [];
    if (savedBindingValue.methodDigest !== invocation.methodDigest) mismatches.push('The Look changed');
    if (savedBindingValue.input !== input) mismatches.push('--in changed');
    if (!sameJson(savedBindingValue.parameters, sortedParameters)) mismatches.push('--parameters changed');
    if (!sameJson(savedBindingValue.sources, options.sources ? entries : undefined)) mismatches.push('--sources changed');
    if (!sameJson(savedBindingValue.witnessSources, options.witnessSources ? witnesses : undefined)) mismatches.push('--witness-sources changed');
    if (!sameJson(savedBindingValue.answers, answers) || (savedBindingValue.standSmaller === true) !== (options.standSmaller === true)) mismatches.push('--small-photos changed');
    if (savedBindingValue.photoReadingCode !== photoReadingCode) mismatches.push('The code that reads these photo formats changed');
    if (savedBindingValue.draftsOnly !== options.draftsOnly) mismatches.push('Only one of the two runs makes drafts only');
    if (savedBindingValue.baseline !== options.baseline) mismatches.push('--baseline changed');
    if (!sameJson(savedBindingValue.catalogueRelease, currentCatalogueRelease)) mismatches.push('--catalogue-release changed');
    if (savedBindingValue.subjectMapDigest !== subjectMapDigest) mismatches.push('--subject-map changed');
    const savedBrandMode = savedBindingValue.brandMarks === 'off' ? 'off' : savedBindingValue.brandMarks === 'file' ? 'file' : 'auto';
    const currentBrandMode = options.brandMarks === 'off' ? 'off' : importedMarks ? 'file' : 'auto';
    if (savedBrandMode !== currentBrandMode) mismatches.push('--brand-marks changed');
    else if (currentBrandMode === 'file' && savedBindingValue.brandMarksDigest !== importedMarks!.digest) mismatches.push('--brand-marks file changed');
    if (isRecord(savedBindingValue.recurringCaptions) !== learnsCaptions && savedBindingValue.methodDigest === invocation.methodDigest) {
      mismatches.push('--keep-captions changed');
    }
    if (continuation) continuation.changed([...changes, ...mismatches]);
    else if (mismatches.length) throw resumeMismatch(`The look, settings or prepared inputs changed (${mismatches.join('; ')})`);
  }
  const target = invocation.method.artifact.targetProfile;
  const { compileMethodV6ToRoleProgram } = await import('@/lib/automation/generalImage/roleProgram');
  const roleProgram = compileMethodV6ToRoleProgram(invocation.method, {
    parameters: invocation.parameters,
    sourceMethodDigest: invocation.methodDigest,
  });
  const numbers = numberMethodInputs(entries);
  const journalPath = join(destination, 'rows.ndjson');
  const { previous, reports, receiptRows, truncateTo } = continuation
    ? { ...await continuation.read(input, numbers, maximumBytes, target, matteDirectory), truncateTo: undefined }
    : existing && options.resume
    ? await readMethodJournal(destination, journalPath, input, numbers, maximumBytes)
    : { previous: new Map<string, MethodRunRow>(), reports: new Map<MethodReportName, Uint8Array>(), receiptRows: undefined, truncateTo: undefined };
  /** The fields of `run.json` in their saved order; the three arguments are the ones that cost a pass over the set. */
  const makeBinding = (prepared: {
    readonly recurringCaptions?: unknown; readonly brandMarksDigest?: string; readonly capabilitySummariesDigest?: string;
  }) => ({ schema: 'local-method-journal-v1', methodDigest: invocation.methodDigest,
    ...(currentCatalogueRelease ? { catalogueRelease: currentCatalogueRelease } : {}),
    ...(prepared.recurringCaptions ? { recurringCaptions: prepared.recurringCaptions } : {}),
    parameters: sortedParameters, input,
    ...(options.sources ? { sources: entries } : {}),
    ...(options.witnessSources ? { witnessSources: witnesses } : {}),
    ...(options.allowSmaller ? { allowSmaller: true } : {}),
    ...(options.draftsOnly !== undefined ? { draftsOnly: options.draftsOnly } : {}),
    ...(answers ? { answers } : {}),
    ...(options.standSmaller ? { standSmaller: true } : {}),
    ...(photoReadingCode ? { photoReadingCode } : {}),
    ...(options.baseline !== undefined ? { baseline: options.baseline } : {}),
    ...(subjectMapDigest ? { subjectMapDigest } : {}),
    ...(options.brandMarks === 'off' ? { brandMarks: 'off' as const }
      : importedMarks ? { brandMarks: 'file' as const, brandMarksDigest: prepared.brandMarksDigest }
        : prepared.brandMarksDigest ? { brandMarksDigest: prepared.brandMarksDigest } : {}),
    ...(prepared.capabilitySummariesDigest ? { capabilitySummariesDigest: prepared.capabilitySummariesDigest } : {}),
    // Keeps such a run from counting as finished: the next one scans again and, if that succeeds, makes every photo again.
    ...(recovery.unscanned.size ? { unscanned: [...recovery.unscanned].sort() } : {}),
    subjectAdmission });
  type AutoBrandMarksReceipt = {
    readonly mode: 'auto'; readonly photos: number; readonly distinctPhotos?: number; readonly unreadablePhotos?: number;
    readonly templates: number; readonly checked?: false; readonly notCheckedReason?: 'too-few-photos';
  };
  type BrandMarksReceipt = 'off' | AutoBrandMarksReceipt | {
    readonly mode: 'file'; readonly source: string; readonly digest: string; readonly photos: number; readonly templates: number;
  };
  const importedMarksReceipt = importedMarks && {
    mode: 'file' as const, source: importedMarks.source, digest: importedMarks.digest,
    photos: importedMarks.markSet.photos, templates: importedMarks.markSet.templates.length,
  };
  const makeReceipt = (rows: readonly MethodRunRow[], brandMarks: BrandMarksReceipt) => ({
    schema: 'local-method-files-v1', methodDigest: invocation.methodDigest, parameters: invocation.parameters,
    ...(options.baseline !== undefined ? { baseline: options.baseline } : {}),
    brandMarks, localOnly: true, providerRequests: 0, providerSpend: 0, count: rows.length,
    written: rows.filter(row => row.status === 'written').length,
    needsCheck: rows.filter(row => row.status === 'needs-check').length, keptOwnSize: countOwnSizeWrites(rows), rows,
    ...methodLifestyleHoldGroups(rows),
    ...answersReport(rows, answers, options.baseline),
    ...standsSmallerReport(rows, options.standSmaller),
  });

  /**
   * A finished run whose saved binding, journal and three reports already agree needs no worker, no set preparation
   * and no caption scan. The journal read has just proved every original and output byte, so the values learned
   * from the set are the saved ones; every other binding field is recomputed, and the reports are rebuilt from the
   * journal and compared byte for byte. Any disagreement returns null and the full path decides.
   */
  const resumeCompletedRun = async () => {
    if (!savedBinding || !receiptRows || truncateTo !== undefined || saveMarksPath
      || reports.size !== METHOD_REPORT_NAMES.length) return null;
    // Only the run's own photos were read, not the others the marks and captions were learned from.
    if (continuation && options.witnessSources) return null;
    let saved: unknown, savedReceipt: unknown;
    try {
      saved = JSON.parse(new TextDecoder().decode(savedBinding));
      savedReceipt = JSON.parse(new TextDecoder().decode(reports.get('receipt.json')!));
    } catch { return null; }
    if (!isRecord(saved) || !isRecord(savedReceipt) || learnsCaptions !== isRecord(saved.recurringCaptions)) return null;
    const expected = makeBinding({
      ...(learnsCaptions ? { recurringCaptions: saved.recurringCaptions } : {}),
      ...(importedMarks ? { brandMarksDigest: importedMarks.digest }
        : typeof saved.brandMarksDigest === 'string' ? { brandMarksDigest: saved.brandMarksDigest } : {}),
      ...(typeof saved.capabilitySummariesDigest === 'string' ? { capabilitySummariesDigest: saved.capabilitySummariesDigest } : {}),
    });
    if (hash(new TextEncoder().encode(JSON.stringify(expected) + '\n')) !== hash(savedBinding)) return null;
    const learned = savedReceipt.brandMarks;
    const brandMarks: BrandMarksReceipt | null = options.brandMarks === 'off' ? 'off' : importedMarksReceipt
      ?? (isRecord(learned) && learned.mode === 'auto' && typeof learned.photos === 'number'
        && typeof learned.templates === 'number' ? learned as AutoBrandMarksReceipt : null);
    if (!brandMarks) return null;
    const rows = entries.map(name => previous.get(name)!);
    const receipt = makeReceipt(rows, brandMarks);
    const artifacts = await methodReportArtifacts(input, destination, receipt, target);
    for (const [name, bytes] of reports) if (!matchesMethodReport(bytes, artifacts[name])) return null;
    for (const [index, row] of rows.entries()) {
      options.signal?.throwIfAborted();
      if (row.sourceSha256 !== null) {
        await verifyMethodOriginal(join(input, row.source), row.sourceSha256, maximumBytes).catch(() => {
          throw resumeMismatch('resume-source-hash-mismatch', row.source);
        });
      }
      await options.onProgress?.({ completed: index + 1, count: rows.length, skipped: true, row });
    }
    return receipt;
  };
  const photosLeft = () => entries.filter(name => {
    const prior = previous.get(name);
    return !prior || retryMethodHold(prior, matteDirectory !== undefined);
  }).length;
  if (photosLeft() === 0 && entries.length > 0) {
    const completed = await resumeCompletedRun();
    if (completed) return completed;
  }
  // Workers start only now. The set scans (marks, captions, capability set) visit every photo, so the pool is sized to
  // the set; photo work is dispatched to no more of those workers than there are photos left to run. An explicit job
  // count caps both.
  const scanWorkers = openWorkers(Math.max(1, Math.min(witnesses.length,
    requestedJobs ?? (subjectAdmission.sam31.enabled
      ? methodRunSamWorkers({ available: process.availableMemory?.() ?? freemem(), cores: availableParallelism(), largestSourcePixels: await largestSourcePixels(input, witnesses) }).workers
      : methodWorkerCount(undefined, undefined, undefined, await largestSourcePixels(input, witnesses))))));
  let preparedSet: Awaited<ReturnType<typeof prepareRunSet>>;
  try {
    preparedSet = await prepareRunSet(learnBrandMarks, setCapabilities.length > 0, maximumBytes, input, witnesses, scanWorkers, options.signal);
  } catch (error) {
    options.signal?.throwIfAborted();
    if (!learnBrandMarks || error instanceof BatchStoppedError || error instanceof WorkerLostError) throw error;
    const preparationError = formatPreparationError(error);
    const failedRows: MethodRunRow[] = entries.map(name => ({
      source: name,
      sourceSha256: null,
      originalUnchanged: null,
      status: 'needs-check',
      failures: ['mark-check-failed'],
      outputs: [],
      verdict: 'held',
      reason: 'The shared corner marks could not be checked, so no photo was made.',
    }));
    const failedReceipt = {
      schema: 'local-method-files-v1',
      methodDigest: invocation.methodDigest,
      parameters: invocation.parameters,
      brandMarks: { mode: 'auto' as const, status: 'failed' as const, error: preparationError },
      preparationError,
      localOnly: true,
      providerRequests: 0,
      providerSpend: 0,
      count: failedRows.length,
      written: 0,
      needsCheck: failedRows.length,
      keptOwnSize: 0,
      rows: failedRows,
    };
    // An earlier run's finished photos keep their own reports.
    if (continuation && previous.size) throw new Error(`Brand-mark preparation failed: ${preparationError}`);
    await directory(destination);
    const artifacts = await methodReportArtifacts(input, destination, failedReceipt, target);
    if (reports.size && !continuation) throw resumeMismatch('Brand-mark preparation failed while resuming a completed run');
    await publishMethodReports(destination, artifacts, reports);
    throw new Error(`Brand-mark preparation failed: ${preparationError}`);
  }
  const { setRasters } = preparedSet;
  const markSet = importedMarks?.markSet ?? preparedSet.markSet;
  const recurringCaptions = learnsCaptions
    ? await learnRecurringCatalogueCaptions(input, witnesses, maximumBytes, markSet, options.signal, scanWorkers) : null;
  const captionMethod = recurringCaptions?.setting ? { ...invocation.method,
    artifact: { ...invocation.method.artifact, marginText: recurringCaptions.setting } } : undefined;
  const brandMarksDigest = importedMarks?.digest ?? (markSet && hash(new TextEncoder().encode(serializeBrandMarkSet(markSet))));
  const unsavable = saveMarksPath && savableBrandMarkSetIssue(markSet);
  if (unsavable) throw new Error(`--save-brand-marks needs marks shared by at least ${BRAND_MARK_RULES.minimumWitnesses} different photos, but ${unsavable}.`);
  const capabilitySetSummaries = await reduceRunCapabilitySet(setCapabilities, setRasters);
  const capabilitySummariesDigest = capabilitySetSummaries
    ? hash(new TextEncoder().encode(JSON.stringify(
        Object.entries(capabilitySetSummaries)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([id, bytes]) => [id, hash(bytes)]),
      )))
    : undefined;
  await options.onSetLearned?.({ ...(markSet ? { markSet } : {}), ...(recurringCaptions ? { captions: recurringCaptions.receipt } : {}),
    ...(capabilitySummariesDigest ? { capabilitySummariesDigest } : {}) });
  const binding = makeBinding({
    ...(recurringCaptions ? { recurringCaptions: recurringCaptions.receipt } : {}),
    ...(brandMarksDigest ? { brandMarksDigest } : {}),
    ...(capabilitySummariesDigest ? { capabilitySummariesDigest } : {}),
  });
  const bindingBytes = new TextEncoder().encode(JSON.stringify(binding) + '\n');
  const bindingDigest = hash(bindingBytes);
  if (continuation) {
    await directory(destination);
    await continuation.bind(bindingBytes, previous, reports);
  } else if (savedBinding) {
    if (hash(savedBinding) !== bindingDigest) {
      const sameJson = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
      const dynamicMismatches: string[] = [];
      if (savedBindingValue) {
        const expectedBrandMarksDigest = options.brandMarks === 'off' ? undefined : brandMarksDigest;
        if (!sameJson(savedBindingValue.brandMarksDigest, expectedBrandMarksDigest)) dynamicMismatches.push('brandMarksDigest changed');
        if (!sameJson(savedBindingValue.recurringCaptions, recurringCaptions?.receipt)) dynamicMismatches.push('recurringCaptions changed');
        if (!sameJson(savedBindingValue.capabilitySummariesDigest, capabilitySummariesDigest)) dynamicMismatches.push('capabilitySummariesDigest changed');
      }
      throw resumeMismatch(dynamicMismatches.length
        ? `The look, settings or prepared inputs changed (${dynamicMismatches.join('; ')})`
        : 'The look, settings or prepared inputs changed');
    }
  } else {
    await directory(destination);
    await writeVerified(bindingPath, bindingBytes, bindingDigest);
  }
  const markDistinctPhotos = markSet ? (markSet.distinctPhotos ?? markSet.photos) : 0;
  const markUnreadablePhotos = markSet?.unreadablePhotos ?? 0;
  const marksNotChecked = !!markSet && markSet.templates.length === 0 && markDistinctPhotos < BRAND_MARK_RULES.minimumWitnesses;
  const brandMarksReceipt: BrandMarksReceipt = options.brandMarks === 'off' ? 'off' : importedMarksReceipt ?? {
    mode: 'auto' as const,
    photos: markSet!.photos,
    ...(markUnreadablePhotos > 0 || marksNotChecked ? { distinctPhotos: markDistinctPhotos } : {}),
    ...(markUnreadablePhotos > 0 ? { unreadablePhotos: markUnreadablePhotos } : {}),
    templates: markSet!.templates.length,
    ...(marksNotChecked ? { checked: false as const, notCheckedReason: 'too-few-photos' as const } : {}),
  };
  const receiptFor = (rows: readonly MethodRunRow[]) => makeReceipt(rows, brandMarksReceipt);

  if (reports.size && !continuation) {
    const latest = await methodReportArtifacts(input, destination, receiptFor(entries.map(name => previous.get(name)!)), target);
    const committed = receiptRows && await methodReportArtifacts(input, destination, receiptFor(receiptRows), target);
    for (const [name, bytes] of reports) {
      const accepted = name === 'receipt.json' ? committed?.[name] ?? [] : [...latest[name], ...(committed?.[name] ?? [])];
      if (!matchesMethodReport(bytes, accepted)) throw resumeMismatch('A report does not match the journal', name);
    }
    // Complete an interrupted report update before a new attempt can append anything else.
    if (reports.size !== METHOD_REPORT_NAMES.length || [...reports].some(([name, bytes]) => !matchesMethodReport(bytes, latest[name]))) {
      await publishMethodReports(destination, latest, reports);
      for (const name of METHOD_REPORT_NAMES) reports.set(name, await readOutput(destination, name));
    }
  }
  if (truncateTo !== undefined) {
    // A killed append can leave only an incomplete final record; committed rows remain intact.
    const file = await open(journalPath, constants.O_WRONLY | constants.O_NOFOLLOW);
    try { await file.truncate(truncateTo); await file.sync(); } finally { await file.close(); }
  }
  const journal = await open(journalPath, constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | constants.O_NOFOLLOW);
  const rows: MethodRunRow[] = new Array(entries.length), hasOthers = isPhotoSet(entries);
  const run = {
    method: invocation.method,
    ...(options.catalogueRelease ? { catalogueRelease: true } : {}),
    ...(captionMethod ? { captionMethod } : {}),
    roleProgram,
    ...(options.captureProgram ? { captureProgram: true } : {}),
    parameters: invocation.parameters,
    ...(options.baseline !== undefined ? { baseline: options.baseline } : {}),
    ...(options.allowSmaller ? { allowSmaller: true } : {}),
    ...(answers ? { answers } : {}),
    ...(options.standSmaller ? { standSmaller: true } : {}),
    ...(matteDirectory ? { matteDirectory } : {}),
    ...(markSet ? { markSet } : {}),
    ...(capabilitySetSummaries ? { capabilitySetSummaries } : {}),
  };

  type PreparedPhoto =
    | { readonly kind: 'prior'; readonly row: MethodRunRow }
    | { readonly kind: 'new'; readonly sourceSha256: string; readonly result: MethodWorkResult; readonly distance: number | null; readonly started: number; readonly matteSha256: string | undefined }
    | { readonly kind: 'failed'; readonly sourceSha256: string | null; readonly error: unknown; readonly started: number; readonly matteSha256: string | undefined };

  const preparePhoto = async (name: string, worker: MethodWorkerSlot): Promise<PreparedPhoto> => {
    options.signal?.throwIfAborted();
    const prior = previous.get(name);
    if (prior && !retryMethodHold(prior, matteDirectory !== undefined)) return { kind: 'prior', row: prior };
    const path = join(input, name);
    let sourceSha256: string | null = null;
    let matteSha256: string | undefined;
    const started = performance.now();
    try {
      const bytes = await readOriginal(path, maximumBytes);
      sourceSha256 = hash(bytes);
      matteSha256 = await suppliedMatteDigest(matteDirectory, sourceSha256);
      if (!isSupportedInput(name)) throw new Error('unsupported-input-format');
      const subjectOverride = subjects?.get(sourceSha256) ?? subjects?.get(name);
      const photo = { bytes, ...(subjectOverride ? { subjectOverride } : {}) };
      try {
        const result = worker ? await worker.execute(photo, { run, subjectAdmission }, name) : await options.execute!({ ...run, ...photo });
        return { kind: 'new', sourceSha256, result, distance: thresholdDistance(result, invocation), started, matteSha256 };
      } catch (error) {
        if (error instanceof MethodSubjectAdmissionError || error instanceof BatchStoppedError) throw error;
        if (error instanceof WorkerLostError) throw new Error(`${METHOD_WORKER_LOST}: ${error.message}`);
        if (!(error instanceof Error) || error.message !== INTERNAL_METHOD_ERROR) reportMethodExecutionError(error);
        throw new Error(INTERNAL_METHOD_ERROR);
      }
    } catch (error) {
      if (error instanceof MethodSubjectAdmissionError || error instanceof BatchStoppedError) throw error;
      return { kind: 'failed', sourceSha256, error, started, matteSha256 };
    }
  };

  // No check of the signal here: a stopped run starts no new photo, and still writes down those that were in hand.
  const publishPhoto = async (photo: PreparedPhoto, source: string, index: number) => {
    if (photo.kind === 'prior') {
      const digest = photo.row.sourceSha256;
      if (digest !== null) {
        await verifyMethodOriginal(join(input, source), digest, maximumBytes).catch(() => {
          throw resumeMismatch('resume-source-hash-mismatch', source);
        });
      }
      rows[index] = photo.row;
      await options.onProgress?.({ completed: index + 1, count: entries.length, skipped: true, row: photo.row });
      return;
    }
    const path = join(input, source);
    const { sourceSha256 } = photo;
    const outputs: MethodRunRow['outputs'][number][] = [];
    let originalUnchanged: boolean | null = null;
    let execution: unknown;
    let row: MethodRunRow;
    try {
      if (photo.kind === 'failed') throw photo.error;
      const { result } = photo;
      execution = result.receipt;
      await verifyMethodOriginal(path, photo.sourceSha256, maximumBytes);
      originalUnchanged = true;
      // Numbering is per folder, so unrelated products do not move existing output paths.
      const written = result.status === 'checks-passed' && options.draftsOnly === undefined;
      const outputBase = photoOutputBase(source, numbers.get(source)!, !written);
      for (const output of result.outputs) {
        const outputPath = `${outputBase}-${output.name}`;
        await verifyMethodOriginal(path, photo.sourceSha256, maximumBytes);
        if (continuation) {
          await directory(dirname(join(destination, outputPath)));
          await continuation.deliver(outputPath, output.bytes, output.sha256);
        } else await deliver(destination, outputPath, output.bytes, output.sha256, !!options.resume);
        outputs.push({ path: outputPath, sha256: output.sha256, verified: true });
      }
      await verifyMethodOriginal(path, photo.sourceSha256, maximumBytes);
      const published = result.status === 'checks-passed' && outputs.length === 2;
      row = { source, sourceSha256, originalUnchanged, status: written ? 'written' : 'needs-check',
        failures: [...result.receipt.failures, ...(result.status === 'checks-passed' && !written ? [options.draftsOnly!] : [])], outputs, execution, thresholdDistance: photo.distance,
        ...(result.status === 'needs-check' && result.holdReason ? { holdReason: result.holdReason } : {}),
        ...(options.sources ? { processingMs: Math.round(performance.now() - photo.started) } : {}),
        ...(result.fallback && outputs.length === 2 ? { fallback: result.fallback, outputWidth: result.outputWidth, outputHeight: result.outputHeight } : {}),
        ...(published && result.outputFill !== undefined ? { outputFill: result.outputFill } : {}),
        ...(published && result.keptOwnSize ? { keptOwnSize: result.keptOwnSize } : {}),
        ...(published && result.smallPhoto ? { smallPhoto: result.smallPhoto } : {}),
        ...(result.standsSmaller && outputs.length === 2 ? { standsSmaller: result.standsSmaller } : {}),
      };
    } catch (error) {
      if (sourceSha256) {
        try { await verifyMethodOriginal(path, sourceSha256, maximumBytes); originalUnchanged = true; }
        catch { originalUnchanged = false; }
      }
      row = { source, sourceSha256, originalUnchanged, status: 'needs-check',
        failures: [error instanceof Error ? error.message : 'local-execution-failed'], outputs,
        ...(options.sources ? { processingMs: Math.round(performance.now() - photo.started) } : {}),
        ...(execution === undefined ? {} : { execution }) };
    }
    const matteSha256 = photo.matteSha256;
    row = { ...row, ...(matteSha256 ? { matteSha256 } : {}), ...(standsSmallerVerdict(row, hasOthers) ?? methodRowVerdict(row, target)) };
    rows[index] = row;
    const line = JSON.stringify(row);
    const skipped = line === JSON.stringify(previous.get(source));
    if (!skipped) {
      await journal.writeFile(line + '\n');
      await journal.sync();
    }
    await options.onWorkResult?.(row, photo.kind === 'new' ? photo.result : undefined);
    await options.onProgress?.({ completed: index + 1, count: entries.length, skipped, row });
  };

  try {
    const photoWorkers = scanWorkers.slice(0, Math.max(1, Math.min(photosLeft() || entries.length, scanWorkers.length)));
    await runOrderedMethodBatch(entries, photoWorkers, preparePhoto, publishPhoto);
  } finally {
    await journal.close();
  }
  await continuation?.finish(rows);
  const receipt = receiptFor(rows);
  await publishMethodReports(destination, await methodReportArtifacts(input, destination, receipt, target), reports);
  // Saved last, so an interrupted or refused run never leaves a set behind for another folder to trust.
  if (saveMarksPath && markSet) await writeBrandMarkFile(saveMarksPath, markSet);
  return receipt;
}
