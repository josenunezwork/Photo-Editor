/**
 * The capture bank: a private folder of frozen replay captures that the frozen solver can replay as one capture
 * directory (`rehearseFrozenSolver --capture <bank> --only <capture ids>`).
 *
 *   npx vite-node scripts/engine-eval/captureBank.ts add --bank <dir> [--family <name>] [--engine-revision <sha>] <receipt dir>...
 *   npx vite-node scripts/engine-eval/captureBank.ts check <receipt dir>...
 *   npx vite-node scripts/engine-eval/captureBank.ts list --bank <dir> [--head <rev>]
 *
 * `add` copies every capture found in the named receipt directories (a scored run's output root or a live task's
 * `--out`), with each turn's recorded planner reply, and appends it to `manifest.json`. A live task's capture is
 * stamped `imageServicesAllowed` from its receipt when the receipt settles it (see `liveImageServices`). `check` only counts what `add` would take and what has no capture.
 * `list` prints counts by task family, by split and by age in landings. `--bank` falls back to ENGINE_CAPTURE_BANK.
 *
 * Captures are photo-derived, so the bank must sit outside any repository, or inside a path that repository git-ignores. Every path is refused when it, or what
 * it resolves to through symlinks, names held-out data. Receipt directories are named by the caller; the tool reads
 * the receipts in each one's own `runs/` folder and never searches for receipts or photos.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, lstat, mkdir, readdir, readFile, realpath, rename, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, normalize, relative, sep } from 'node:path';
import { parseArgs, promisify } from 'node:util';
import { isRecord } from '@/lib/guards';
import { GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION } from '../generalImageWorker/pythonToolContext';
import { developmentSplit, type DevelopmentSplit } from './developmentSplit';
import { assertCaptureDevelopmentPath, layerProgramContractDigest } from './frozenCapture';
import { readImageRgba } from './imageIo';
import type { RecordedFrozenReplayCapture } from './types';

const execFileAsync = promisify(execFile);

export type CaptureBankSplit = DevelopmentSplit;

export interface CaptureBankEntry {
  readonly captureId: string;
  readonly taskId: string;
  readonly taskFamily: string;
  /** sha256 of the source photo's decoded RGBA bytes: the same photo is the same value however it was encoded. */
  readonly sourceSha256: string;
  readonly engineRevision: string | null;
  readonly plannerProvider: string | null;
  readonly plannerModel: string | null;
  readonly contractDigest: string | null;
  /** When the capture was made (the record's own stamp, else the receipt file's time). */
  readonly date: string;
  readonly addedAt: string;
  readonly split: CaptureBankSplit;
  readonly programs: number;
  readonly mattes: number;
  readonly bytes: number;
}

export interface CaptureBankManifest {
  readonly schemaVersion: 1;
  readonly captures: readonly CaptureBankEntry[];
}

const sha256 = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');
const SAFE_SEGMENT = /^[a-zA-Z0-9._-]+$/;
const RUN_KEY = /^[a-z0-9-]+(?:__r[1-9][0-9]*)?(?:__p[0-9]{2})?$/i;

/** `path` with symlinks resolved in its deepest existing part; the rest (not yet created) is kept as written. */
async function resolveThroughSymlinks(path: string): Promise<string> {
  let existing = path;
  const rest: string[] = [];
  for (;;) {
    try { return join(await realpath(existing), ...rest.reverse()); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || dirname(existing) === existing) throw error;
      rest.push(basename(existing));
      existing = dirname(existing);
    }
  }
}

/** True when the repository at `repo` ignores `file` (git check-ignore; a tracked or unignored path is not ignored). */
async function repositoryIgnores(repo: string, file: string): Promise<boolean> {
  try {
    await execFileAsync('git', ['-C', repo, 'check-ignore', '-q', '--', relative(repo, file)]);
    return true;
  } catch {
    return false;
  }
}

/**
 * Refuses `dir` (already resolved through symlinks) when any repository around it (a `.git` dir or file at any
 * ancestor) would not ignore every one of `files` (names inside `dir`), so none of them can be committed. Throws
 * `message` on refusal.
 */
export async function assertRepositoriesIgnore(dir: string, files: readonly string[], message: string): Promise<void> {
  for (let at = dir; ; at = dirname(at)) {
    const marker = await lstat(join(at, '.git')).catch(() => null);
    if (marker) {
      for (const file of files) if (!await repositoryIgnores(at, join(dir, file))) throw new Error(message);
    }
    if (dirname(at) === at) break;
  }
}

/**
 * A bank directory: development-only, and never inside a repository work tree unless every repository around it
 * git-ignores the bank (so nothing in it can be committed). Symlinks are resolved first, so a link into a repository
 * is judged by where it lands.
 */
async function bankDirectory(bank: string): Promise<string> {
  const absolute = await assertCaptureDevelopmentPath(bank);
  const real = await resolveThroughSymlinks(absolute);
  await assertCaptureDevelopmentPath(real);
  await assertRepositoriesIgnore(real, ['manifest.json'], 'The capture bank holds photo-derived files: keep it outside any repository, or in a path that repository git-ignores.');
  return real;
}

/** An ordinary file inside `root`, named by a receipt-relative path; never a symlink, never held-out. */
async function receiptFile(root: string, relativePath: string): Promise<string> {
  const clean = normalize(relativePath);
  if (isAbsolute(clean) || clean.split(sep).some(segment => segment === '..' || !SAFE_SEGMENT.test(segment))) {
    throw new Error(`Capture file path is not a plain receipt path: ${relativePath}`);
  }
  const target = join(root, clean);
  await assertCaptureDevelopmentPath(target);
  const stat = await lstat(target);
  if (!stat.isFile() || await realpath(target) !== target) throw new Error(`Capture file is not an ordinary file: ${relativePath}`);
  return target;
}

export interface ReceiptCapture {
  readonly runKey: string;
  readonly record: Record<string, unknown> & { readonly taskId: string; readonly capturedReplay: RecordedFrozenReplayCapture };
  readonly recordPath: string;
}

export interface ReceiptScan {
  readonly receiptDir: string;
  readonly captures: readonly ReceiptCapture[];
  /** Run keys of receipts that hold no replayable capture. */
  readonly withoutCapture: readonly string[];
}

/** Reads the receipts in one named receipt directory's `runs/` folder and sorts them by whether they can be banked. */
export async function scanReceiptDirectory(receiptDir: string): Promise<ReceiptScan> {
  const root = await realpath(await assertCaptureDevelopmentPath(receiptDir));
  await assertCaptureDevelopmentPath(root);
  const runsDir = join(root, 'runs');
  const names = (await readdir(runsDir).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [] as string[];
    throw error;
  })).filter(name => name.endsWith('.json')).sort();
  const captures: ReceiptCapture[] = [];
  const withoutCapture: string[] = [];
  for (const name of names) {
    const runKey = name.slice(0, -5);
    if (!RUN_KEY.test(runKey)) continue;
    const recordPath = await receiptFile(root, join('runs', name));
    const parsed: unknown = JSON.parse(await readFile(recordPath, 'utf8'));
    if (!isRecord(parsed) || parsed.schemaVersion !== 1 || typeof parsed.taskId !== 'string') continue;
    if (parsed.split === 'heldout' || parsed.split === 'holdout') throw new Error(`Receipt ${runKey} is held-out data.`);
    const capture = parsed.capturedReplay;
    if (!isRecord(capture) || !Array.isArray(capture.programs) || capture.programs.length === 0
      || !Array.isArray(capture.mattes) || !Array.isArray(capture.rankPicks) || typeof parsed.sourceFile !== 'string') {
      withoutCapture.push(runKey);
      continue;
    }
    captures.push({ runKey, recordPath, record: parsed as ReceiptCapture['record'] });
  }
  // A live task before captures existed leaves `receipt.json` and no `runs/` folder.
  if (names.length === 0 && await lstat(join(root, 'receipt.json')).then(stat => stat.isFile(), () => false)) withoutCapture.push('receipt');
  return { receiptDir: root, captures, withoutCapture };
}

async function readManifest(bank: string): Promise<CaptureBankManifest> {
  const text = await readFile(join(bank, 'manifest.json'), 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (text === null) return { schemaVersion: 1, captures: [] };
  const parsed: unknown = JSON.parse(text);
  if (!isRecord(parsed) || parsed.schemaVersion !== 1 || !Array.isArray(parsed.captures)) throw new Error('The capture bank manifest is not readable.');
  return parsed as unknown as CaptureBankManifest;
}

export async function readCaptureBankManifest(bank: string): Promise<CaptureBankManifest> {
  return readManifest(await bankDirectory(bank));
}

const stringOrNull = (value: unknown): string | null => typeof value === 'string' && value.length > 0 ? value : null;

/**
 * Whether the live task's planner was offered the image service, read from the live task's own `receipt.json` beside
 * `runs/` (only for a `live-task` capture, one task per receipt directory). The receipt's `imageRouteAvailable` is read
 * when the task ended, after any spend, so only two readings are certain: open at the end (it was open at the plan
 * turn), or closed with no image allowance and no image spend (the task never had the service). Anything else is
 * null: the record stays unstamped and the replay keeps its default.
 */
async function liveImageServices(receiptDir: string, record: ReceiptCapture['record']): Promise<boolean | null> {
  if (record.captureKind !== 'live-task') return null;
  const path = join(receiptDir, 'receipt.json');
  await assertCaptureDevelopmentPath(path);
  const parsed: unknown = await readFile(path, 'utf8').then(text => JSON.parse(text) as unknown, () => null);
  if (!isRecord(parsed) || !isRecord(parsed.diagnostics)) return null;
  const open = parsed.diagnostics.imageRouteAvailable;
  if (open === true) return true;
  return open === false && parsed.maxImageCostMicros === 0 && parsed.imageCostMicros === 0 ? false : null;
}

export interface CaptureBankAddResult {
  readonly added: readonly CaptureBankEntry[];
  /** Capture ids already in the bank (the same capture named twice). */
  readonly duplicates: readonly string[];
  readonly withoutCapture: readonly string[];
}

/**
 * Copies every capture in the named receipt directories into the bank and appends them to its manifest. The capture
 * id is a digest of the capture's content, so adding the same receipt twice changes nothing.
 */
export async function addCapturesToBank(input: {
  readonly bank: string;
  readonly receiptDirs: readonly string[];
  readonly family?: string | null;
  readonly engineRevision?: string | null;
  readonly now?: () => Date;
}): Promise<CaptureBankAddResult> {
  const bank = await bankDirectory(input.bank);
  if (input.family != null && !SAFE_SEGMENT.test(input.family)) throw new Error('Invalid --family value.');
  // Every receipt is checked before the first byte is written.
  const scans: ReceiptScan[] = [];
  for (const receiptDir of input.receiptDirs) scans.push(await scanReceiptDirectory(receiptDir));
  await mkdir(join(bank, 'runs'), { recursive: true, mode: 0o700 });
  const manifest = await readManifest(bank);
  const known = new Set(manifest.captures.map(entry => entry.captureId));
  const added: CaptureBankEntry[] = [];
  const duplicates: string[] = [];
  for (const scan of scans) {
    for (const { runKey, record, recordPath } of scan.captures) {
      const prefix = `runs/${runKey}/`;
      const capture = record.capturedReplay;
      const paths = [
        record.sourceFile as string,
        ...(typeof record.resultFile === 'string' ? [record.resultFile] : []),
        ...capture.programs.flatMap(entry => [entry.file, ...(typeof entry.replyFile === 'string' ? [entry.replyFile] : [])]),
        ...capture.mattes.flatMap(entry => [entry.file, ...(entry.authoredFile ? [entry.authoredFile] : [])]),
        ...(capture.atlasMetaFile ? [capture.atlasMetaFile] : []),
      ];
      const files: { readonly from: string; readonly rest: string; readonly sha256: string; readonly bytes: number }[] = [];
      for (const path of [...new Set(paths)].sort()) {
        if (!path.startsWith(prefix)) throw new Error(`Capture ${runKey} names a file outside its own run folder: ${path}`);
        const from = await receiptFile(scan.receiptDir, path);
        const bytes = await readFile(from);
        files.push({ from, rest: path.slice(prefix.length), sha256: sha256(bytes), bytes: bytes.byteLength });
      }
      const source = await readImageRgba(await receiptFile(scan.receiptDir, record.sourceFile as string));
      const sourceSha256 = sha256(source.data);
      const rebase = (path: string, id: string) => `runs/${id}/${path.slice(prefix.length)}`;
      const rebased = (id: string): RecordedFrozenReplayCapture => ({
        ...capture,
        ...(capture.atlasMetaFile ? { atlasMetaFile: rebase(capture.atlasMetaFile, id) } : {}),
        programs: capture.programs.map(entry => ({
          ...entry, file: rebase(entry.file, id), ...(typeof entry.replyFile === 'string' ? { replyFile: rebase(entry.replyFile, id) } : {}),
        })),
        mattes: capture.mattes.map(entry => ({
          ...entry, file: rebase(entry.file, id), ...(entry.authoredFile ? { authoredFile: rebase(entry.authoredFile, id) } : {}),
        })),
      });
      const captureId = `cap-${sha256(JSON.stringify([
        record.taskId, record.prompt ?? null, rebased('_'), files.map(file => [file.rest, file.sha256]),
      ])).slice(0, 20)}`;
      if (known.has(captureId)) { duplicates.push(captureId); continue; }
      known.add(captureId);
      const runDir = join(bank, 'runs', captureId);
      for (const file of files) {
        const target = join(runDir, file.rest);
        await mkdir(dirname(target), { recursive: true, mode: 0o700 });
        // A clone where the file system has one, so a banked copy of a receipt still on disk costs no space.
        await copyFile(file.from, target, constants.COPYFILE_FICLONE);
      }
      const now = (input.now?.() ?? new Date()).toISOString();
      const entry: CaptureBankEntry = {
        captureId,
        taskId: record.taskId,
        taskFamily: input.family ?? stringOrNull(record.category) ?? (record.captureKind === 'live-task' ? 'live-task' : 'unknown'),
        sourceSha256,
        engineRevision: input.engineRevision ?? stringOrNull(record.engineRevision),
        plannerProvider: stringOrNull(record.plannerProvider),
        plannerModel: stringOrNull(record.plannerModel),
        contractDigest: stringOrNull(record.contractDigest),
        date: stringOrNull(record.capturedAt) ?? stringOrNull(record.finishedAt) ?? (await lstat(recordPath)).mtime.toISOString(),
        addedAt: now,
        split: developmentSplit(sourceSha256),
        programs: capture.programs.length,
        mattes: capture.mattes.length,
        bytes: files.reduce((sum, file) => sum + file.bytes, 0),
      };
      const imageServices = typeof record.imageServicesAllowed === 'boolean' ? null : await liveImageServices(scan.receiptDir, record);
      const banked = {
        ...record,
        ...(imageServices === null ? {} : { imageServicesAllowed: imageServices }),
        runKey: captureId,
        sourceFile: rebase(record.sourceFile as string, captureId),
        resultFile: typeof record.resultFile === 'string' ? rebase(record.resultFile, captureId) : null,
        capturedReplay: rebased(captureId),
        bank: { originRunKey: runKey, sourceSha256, split: entry.split, taskFamily: entry.taskFamily },
      };
      await writeFile(join(bank, 'runs', `${captureId}.json`), `${JSON.stringify(banked, null, 2)}\n`, { mode: 0o600 });
      added.push(entry);
    }
  }
  if (added.length > 0) {
    const next: CaptureBankManifest = { schemaVersion: 1, captures: [...manifest.captures, ...added] };
    const temporary = join(bank, `manifest.json.${process.pid}.tmp`);
    await writeFile(temporary, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
    await rename(temporary, join(bank, 'manifest.json'));
  }
  return { added, duplicates, withoutCapture: scans.flatMap(scan => scan.withoutCapture.map(key => `${scan.receiptDir}: ${key}`)) };
}

export const CAPTURE_AGE_BUCKETS = ['0', '1-10', '11-50', 'over 50', 'unknown'] as const;
export type CaptureAgeBucket = typeof CAPTURE_AGE_BUCKETS[number];

export function captureAgeBucket(landings: number | null): CaptureAgeBucket {
  if (landings === null || !Number.isFinite(landings) || landings < 0) return 'unknown';
  return landings === 0 ? '0' : landings <= 10 ? '1-10' : landings <= 50 ? '11-50' : 'over 50';
}

export interface CaptureBankSummary {
  readonly total: number;
  readonly bytes: number;
  readonly photos: number;
  readonly byFamily: Readonly<Record<string, number>>;
  readonly bySplit: Readonly<Record<CaptureBankSplit, number>>;
  readonly photosBySplit: Readonly<Record<CaptureBankSplit, number>>;
  readonly byAge: Readonly<Record<CaptureAgeBucket, number>>;
  readonly byContract: Readonly<{ current: number; other: number; unstamped: number }>;
}

/**
 * Counts by family, split and age. Age is the number of landings on the main line between the capture's engine
 * revision and the head, from `landingsSince`; a capture with no revision, or one git does not know, is "unknown".
 */
export async function summarizeCaptureBank(
  manifest: CaptureBankManifest,
  landingsSince: (revision: string) => Promise<number | null>,
  currentContractDigest: string | null = null,
): Promise<CaptureBankSummary> {
  const byFamily: Record<string, number> = {};
  const bySplit = { tune: 0, check: 0 };
  const photos = { tune: new Set<string>(), check: new Set<string>() };
  const byAge = Object.fromEntries(CAPTURE_AGE_BUCKETS.map(bucket => [bucket, 0])) as Record<CaptureAgeBucket, number>;
  const byContract = { current: 0, other: 0, unstamped: 0 };
  const ages = new Map<string, number | null>();
  for (const entry of manifest.captures) {
    byFamily[entry.taskFamily] = (byFamily[entry.taskFamily] ?? 0) + 1;
    bySplit[entry.split] += 1;
    photos[entry.split].add(entry.sourceSha256);
    const revision = entry.engineRevision?.replace(/-dirty$/, '') ?? null;
    if (revision !== null && !ages.has(revision)) ages.set(revision, await landingsSince(revision));
    byAge[captureAgeBucket(revision === null ? null : ages.get(revision) ?? null)] += 1;
    byContract[entry.contractDigest === null ? 'unstamped' : entry.contractDigest === currentContractDigest ? 'current' : 'other'] += 1;
  }
  return {
    total: manifest.captures.length,
    bytes: manifest.captures.reduce((sum, entry) => sum + entry.bytes, 0),
    photos: photos.tune.size + photos.check.size,
    byFamily: Object.fromEntries(Object.entries(byFamily).sort(([a], [b]) => a.localeCompare(b))),
    bySplit,
    photosBySplit: { tune: photos.tune.size, check: photos.check.size },
    byAge,
    byContract,
  };
}

export function formatCaptureBankSummary(summary: CaptureBankSummary): string {
  const pairs = (record: Readonly<Record<string, number>>) => Object.entries(record).map(([key, count]) => `${key} ${String(count)}`).join(', ') || 'none';
  return [
    `captures: ${String(summary.total)} of ${String(summary.photos)} source photos, ${(summary.bytes / (1024 * 1024)).toFixed(1)} MiB`,
    `by family: ${pairs(summary.byFamily)}`,
    `by split: tune ${String(summary.bySplit.tune)} (${String(summary.photosBySplit.tune)} photos), check ${String(summary.bySplit.check)} (${String(summary.photosBySplit.check)} photos)`,
    `by age in landings: ${pairs(summary.byAge)}`,
    `by program contract: current ${String(summary.byContract.current)}, other ${String(summary.byContract.other)}, unstamped ${String(summary.byContract.unstamped)}`,
  ].join('\n');
}

/** Landings on the main line between a revision and the head; null when git does not know the revision. */
export function gitLandingsSince(head: string, cwd: string = process.cwd()): (revision: string) => Promise<number | null> {
  return async revision => {
    if (!/^[0-9a-f]{7,64}$/.test(revision)) return null;
    try {
      const { stdout } = await execFileAsync('git', ['rev-list', '--count', '--first-parent', `${revision}..${head}`], { cwd });
      const count = Number(stdout.trim());
      return Number.isSafeInteger(count) ? count : null;
    } catch { return null; }
  };
}

export async function runCaptureBankCli(args: readonly string[], write: (text: string) => void = text => { process.stdout.write(text); }): Promise<number> {
  const { values, positionals } = parseArgs({
    args: args.filter(arg => arg !== '--'),
    allowPositionals: true,
    options: {
      bank: { type: 'string' },
      family: { type: 'string' },
      'engine-revision': { type: 'string' },
      head: { type: 'string', default: 'HEAD' },
    },
  });
  const [command, ...receiptDirs] = positionals;
  const bank = values.bank ?? process.env.ENGINE_CAPTURE_BANK ?? null;
  if (command === 'check') {
    if (receiptDirs.length === 0) throw new Error('Name at least one receipt directory.');
    let addable = 0, without = 0;
    for (const receiptDir of receiptDirs) {
      const scan = await scanReceiptDirectory(receiptDir);
      addable += scan.captures.length;
      without += scan.withoutCapture.length;
      write(`${receiptDir}: ${String(scan.captures.length)} with a capture, ${String(scan.withoutCapture.length)} without\n`);
    }
    write(`receipts that can be added: ${String(addable)}; receipts with no capture: ${String(without)}\n`);
    return 0;
  }
  if (!bank) throw new Error('Supply --bank <directory> or set ENGINE_CAPTURE_BANK.');
  if (command === 'add') {
    if (receiptDirs.length === 0) throw new Error('Name at least one receipt directory.');
    const result = await addCapturesToBank({ bank, receiptDirs, family: values.family ?? null, engineRevision: values['engine-revision'] ?? null });
    for (const entry of result.added) write(`added ${entry.captureId} ${entry.taskFamily} ${entry.split} ${entry.taskId}\n`);
    write(`added ${String(result.added.length)}, already banked ${String(result.duplicates.length)}, receipts with no capture ${String(result.withoutCapture.length)}\n`);
    return 0;
  }
  if (command === 'list') {
    const manifest = await readCaptureBankManifest(bank);
    write(`${formatCaptureBankSummary(await summarizeCaptureBank(manifest, gitLandingsSince(values.head), layerProgramContractDigest(GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION)))}\n`);
    return 0;
  }
  throw new Error('Use: captureBank.ts add|check|list (see the file header).');
}

/**
 * vite-node does not put the script path in argv, so this file cannot tell by path that it is the entry. It runs
 * as a command only when the first argument is one of its commands; importing it from another tool does nothing.
 */
export function isCaptureBankCommand(args: readonly string[]): boolean {
  return ['add', 'check', 'list'].includes(args.find(arg => arg !== '--') ?? '');
}

if (!process.env.VITEST && isCaptureBankCommand(process.argv.slice(2))) process.exitCode = await runCaptureBankCli(process.argv.slice(2));
