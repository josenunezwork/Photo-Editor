import { createHash } from 'node:crypto';
import { lstat, mkdir, readdir, realpath, rmdir } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, normalize, sep } from 'node:path';
import { isRecord } from '@/lib/guards';
import { PROJECT_FILE_EXTENSIONS } from '@/lib/project/projectFileKinds';
import { methodAnswer } from '../run/answers';
import { GO_ON, LiveRun } from '../run/live';
import { openRunRecord, photoDigests, type OpenRunRecord } from '../run/record';
import { REPLACED, replaceOutput, setAside as setAsideFor, type MadeFor } from '../run/replaced';
import { batchLock, batchRead, batchWrite, clearPendingBatchWrites, missing } from './batchJournal';
import { BatchStoppedError } from './batchSupervisor';
import { emptyTallyWithHeld, tallyAlreadyDone, tallyFailed, tallyFinished, tallyText, type BatchTally } from './batchTally';
import { editableBeside, readRegularMethodFile } from './methodFileIO';
import {
  isDigest, METHOD_REPORT_NAMES, photoOutputBase, readOutput, resolveMethodPaths, retryMethodHold,
  runMethodFiles, suppliedMatteDigest, type MethodContinuation, type MethodReportName, type MethodRunOptions, type MethodRunRow,
} from './methodRun';
import { methodRowVerdict } from './methodVerdict';
import { methodExceptionReport } from './report';
import { MethodWorkerRecovery } from './methodWorkerRecovery';
import { CatalogueUsageError } from './spec';

const LOCKS = '.batch-locks';
const PENDING = '.batch-pending';
const JOURNAL = 'rows.ndjson';
const BINDING = 'run.json';

const hash = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');
const absent = <T>(read: Promise<T>): Promise<T | undefined> => read.catch((error: unknown) => {
  if (!missing(error)) throw error;
  return undefined;
});

export interface MethodContinueOptions {
  /** Continue although a setting changed; every photo depends on the settings, so each is made again. */
  readonly resume?: boolean;
  /** Make every photo again. */
  readonly fresh?: boolean;
  readonly log?: (line: string) => void;
}

/** A row that could not be parsed counts as damage, which only costs the photo being made again. */
function parseJournal(bytes: Uint8Array | undefined): { rows: Map<string, MethodRunRow>; damaged: boolean } {
  const rows = new Map<string, MethodRunRow>();
  let damaged = false;
  const lines = Buffer.from(bytes ?? []).toString('utf8').split('\n');
  // Without its newline the last append was interrupted.
  if (lines.pop()) damaged = true;
  for (const line of lines) {
    if (!line) continue;
    try {
      const row = JSON.parse(line) as MethodRunRow;
      // The folders of these photos are searched for earlier outputs, so a path may not lead out of --out.
      if (typeof row.source !== 'string' || isAbsolute(row.source) || normalize(row.source) !== row.source || row.source.split(sep)[0] === '..' || !['written', 'needs-check'].includes(row.status)
        || !Array.isArray(row.failures) || row.failures.some(reason => typeof reason !== 'string') || !Array.isArray(row.outputs) || !row.outputs.every(isRecord)) throw new Error('row');
      // The strict reader (method package) refuses a journal that replaces a written row.
      if (rows.get(row.source)?.status === 'written') damaged = true;
      rows.set(row.source, row);
    } catch { damaged = true; }
  }
  return { rows, damaged };
}

/** Refuses a folder no Method run made; `true` when it holds a run. */
async function holdsRun(root: string, input: string): Promise<boolean> {
  const refuse = (what: string) => new CatalogueUsageError(`--out already holds ${what}. Nothing in it was changed. Use a new or empty folder.`);
  const names = (await readdir(root)).filter(name => ![LOCKS, PENDING, '.DS_Store'].includes(name));
  if (names.includes(BINDING)) {
    let binding: unknown;
    try { binding = JSON.parse((await batchRead(join(root, BINDING))).toString('utf8')); } catch { /* refused below */ }
    if (!isRecord(binding) || binding.schema !== 'local-method-journal-v1') throw refuse('a run.json that no method run made');
    if (binding.input !== input) throw refuse('a run of a different photo folder');
    return true;
  }
  // A run whose shared-mark check failed leaves only its reports.
  const receipt: unknown = names.includes('receipt.json')
    ? await batchRead(join(root, 'receipt.json')).then(bytes => JSON.parse(bytes.toString('utf8')) as unknown).catch(() => undefined) : undefined;
  const failedReports = isRecord(receipt) && receipt.schema === 'local-method-files-v1' && 'preparationError' in receipt;
  const foreign = names.find(name => !(failedReports && (METHOD_REPORT_NAMES as readonly string[]).includes(name)));
  if (foreign !== undefined) throw refuse(`files that no method run made (for example ${foreign})`);
  return false;
}

/** Says how much earlier runs left behind, since the folder is hidden and only the person may delete it. */
async function logReplaced(root: string, log: (line: string) => void): Promise<void> {
  const entries = await absent(readdir(join(root, REPLACED), { recursive: true, withFileTypes: true })) ?? [];
  const files = entries.filter(entry => entry.isFile());
  if (!files.length) return;
  let bytes = 0;
  for (const file of files) bytes += (await lstat(join(file.parentPath, file.name))).size;
  log(`Replaced files of earlier runs: ${files.length} (${(bytes / 1e6).toFixed(1)} MB), kept in ${join(basename(root), REPLACED)}. `
    + 'Delete that folder when you no longer need them.');
}

const RUN_OUTPUT_ENDINGS = ['.png', ...PROJECT_FILE_EXTENSIONS] as const;
const isRunOutput = (name: string) => /^\d{4,}-./u.test(name) && RUN_OUTPUT_ENDINGS.some(ending => name.endsWith('-result' + ending));

/**
 * What the run-v1 record needs from a run: its photos, when its first file is there, and which photos lost a file at the end.
 * `finished` are the photos that the journal has as finished at that moment.
 */
interface RecordHooks {
  photos(names: readonly string[], finished: readonly string[]): Promise<void>;
  bound(finished: readonly string[]): Promise<void>;
  setAside(photo: string): void;
}
const finishedIn = (rows: ReadonlyMap<string, MethodRunRow>) => [...rows.values()].filter(row => !retryMethodHold(row, false)).map(row => row.source);

async function openContinuation(root: string, options: MethodContinueOptions, log: (line: string) => void, record: RecordHooks, onlySome: boolean): Promise<MethodContinuation> {
  let accepted = false;
  /** Folders an earlier run may have delivered into, for photos that are no longer in the input. */
  const folders = new Set<string>();
  let journalChanged = false;
  const recorded = parseJournal(await absent(batchRead(join(root, JOURNAL))));
  const holdsPhotos = finishedIn(recorded.rows).length > 0;
  /** The photo each output path belongs to, by its row or, for one that a killed run left without a row, by its name. */
  const photoOf = new Map([...recorded.rows.values()].flatMap(row => row.outputs.map(output => [output.path, row.source] as const)));
  const madeFor: MadeFor = path => photoOf.get(path) ?? null;
  const moved = (path: string) => { const photo = madeFor(path, ''); if (photo !== null) record.setAside(photo); };
  const setAside = async (path: string) => { await setAsideFor(root, path, madeFor); moved(path); };

  async function stillMatches(row: MethodRunRow, input: string, number: number, maximumBytes: number, matteDirectory?: string): Promise<boolean> {
    const original = await readRegularMethodFile(join(input, row.source), maximumBytes).catch(() => null);
    if ((original && hash(original)) !== row.sourceSha256) return false;
    if (await suppliedMatteDigest(matteDirectory, row.sourceSha256) !== row.matteSha256) return false;
    const base = photoOutputBase(row.source, number, row.status !== 'written');
    if (row.status === 'written' ? row.outputs.length !== 2 : !original && row.outputs.length > 0) return false;
    const png = base + '-result.png', editable = editableBeside(png, row.outputs)?.path ?? png;
    const seen = new Set<string>();
    for (const output of row.outputs) {
      if (![png, editable].includes(output.path) || seen.has(output.path) || !isDigest(output.sha256)) return false;
      seen.add(output.path);
      const bytes = await readOutput(root, output.path).catch(() => null);
      if (!bytes || hash(bytes) !== output.sha256) return false;
    }
    return true;
  }

  return {
    changed(found) {
      // Another Look brings its own parameters, which the person did not change by hand.
      const changes = found.filter(change => change !== '--parameters changed' || !found.includes('The Look changed'));
      if (!changes.length || options.fresh) return;
      if (!holdsPhotos) { accepted = true; return; }
      if (options.resume) {
        accepted = true;
        log(`Settings changed (${changes.join('; ')}): every photo is made again.`);
        return;
      }
      throw new CatalogueUsageError(`--out holds photos made with different settings (${changes.join('; ')}). Nothing in it was changed. `
        + 'Use --resume to make the photos again with the new settings, --fresh to make every photo again, or another --out.');
    },

    async read(input, numbers, maximumBytes, target, matteDirectory) {
      // Whoever names one photo to make it again does not mean that the pictures of all the others go.
      const dropped = onlySome ? [...recorded.rows.values()].filter(row => row.status === 'written' && !numbers.has(row.source)).length : 0;
      if (dropped) throw new CatalogueUsageError(`--out holds ${dropped === 1 ? '1 finished picture' : `${dropped} finished pictures`} of photos that --sources leaves out, and a run keeps only its own photos. `
        + 'Nothing in it was changed. Use a new --out for the photos in --sources.');
      await record.photos([...numbers.keys()], finishedIn(recorded.rows));
      for (const [name, number] of numbers) for (const held of [false, true]) {
        for (const ending of RUN_OUTPUT_ENDINGS) photoOf.set(`${photoOutputBase(name, number, held)}-result${ending}`, name);
      }
      const reports = new Map<MethodReportName, Uint8Array>();
      for (const name of METHOD_REPORT_NAMES) {
        const bytes = await absent(readOutput(root, name));
        if (bytes) reports.set(name, bytes);
      }
      const previous = new Map<string, MethodRunRow>();
      const { rows, damaged } = recorded;
      journalChanged = damaged;
      for (const row of rows.values()) folders.add(dirname(row.source));
      if (!options.fresh && !accepted) {
        for (const row of rows.values()) {
          const number = numbers.get(row.source);
          if (number === undefined || !await stillMatches(row, input, number, maximumBytes, matteDirectory)) { journalChanged = true; continue; }
          if (!row.verdict) journalChanged = true;
          previous.set(row.source, row.verdict ? row : { ...row, ...methodRowVerdict(row, target) });
        }
        if (previous.size) log('Continuing the run in --out: finished photos are kept. Use --fresh to make every photo again.');
      }
      let receiptRows: readonly MethodRunRow[] | undefined;
      if (!journalChanged) {
        try {
          const receipt: unknown = JSON.parse(new TextDecoder().decode(reports.get('receipt.json')));
          if (isRecord(receipt) && Array.isArray(receipt.rows)) receiptRows = receipt.rows as MethodRunRow[];
        } catch { /* The full path writes a new one. */ }
      }
      return { previous, reports, receiptRows };
    },

    async bind(binding, previous, reports) {
      const saved = await absent(batchRead(join(root, BINDING)));
      const same = saved !== undefined && hash(saved) === hash(binding);
      if (saved && !same && previous.size) {
        previous.clear();
        log('The marks or captions shared across --in are not the ones the earlier photos were made with '
          + '(photos were added, removed or changed), so every photo is made again.');
      }
      const restarted = recorded.rows.size > 0 && previous.size === 0;
      if (journalChanged || recorded.rows.size !== previous.size) {
        // Before the settings, so an interruption between the two never leaves old photos under new settings.
        await batchWrite(root, JOURNAL, [...previous.values()].map(row => JSON.stringify(row) + '\n').join(''));
      }
      if (!same || restarted) {
        // They describe files that are about to be replaced.
        for (const name of reports.keys()) await setAside(name);
        reports.clear();
      }
      if (!same) await batchWrite(root, BINDING, binding);
      await record.bound(finishedIn(previous));
    },

    async deliver(path, bytes, digest) {
      if (await replaceOutput(root, path, bytes, madeFor)) moved(path);
      if (hash(await readOutput(root, path)) !== digest) throw new Error('output-readback-hash-mismatch');
    },

    async finish(rows) {
      const current = new Set(rows.flatMap(row => row.outputs.map(output => output.path)));
      for (const row of rows) folders.add(dirname(row.source));
      for (const folder of folders) for (const parent of [folder, join('needs-check', folder)]) {
        const path = join(root, parent);
        if (await absent(realpath(path)) !== path) continue;
        for (const name of await readdir(path)) {
          const path = join(parent, name);
          if (!isRunOutput(name) || current.has(path) || !(await lstat(join(root, path))).isFile()) continue;
          await setAside(path);
        }
      }
    },
  };
}

/** Settings are the recorded binding without the names of folders and photos, and without what a damaged scan leaves in it. */
async function openMethodRecord(root: string, input: string, names: readonly string[]): Promise<OpenRunRecord> {
  const { input: _input, sources: _sources, witnessSources: _witnesses, unscanned: _unscanned, ...settings } = JSON.parse((await batchRead(join(root, BINDING))).toString('utf8')) as Record<string, unknown>;
  return openRunRecord(root, { tool: 'method run', version: 'local-method-journal-v1', kind: 'make', settings, details: ['receipt.json', 'exceptions.json', 'needs-check.html'],
    photos: await photoDigests(names.map(key => ({ key, path: join(input, key) }))) });
}

const recordedPhoto = (row: MethodRunRow) => ({
  key: row.source, sha256: row.sourceSha256, ms: row.processingMs,
  answer: methodAnswer(row, row.status === 'written' ? methodExceptionReport('', [row]).exceptions[0]?.reason : undefined),
  outputs: row.outputs.map(({ path, sha256 }) => path.endsWith('.png')
    ? { path, sha256, role: 'picture', ...(row.outputWidth && row.outputHeight ? { width: row.outputWidth, height: row.outputHeight } : {}) } : { path, sha256, role: 'project' }),
});

/**
 * `method run` over an output folder that may already hold a run: a photo is kept only while its original, the settings
 * and its output files are the ones on record. Everything else about the run is `runMethodFiles`.
 */
export async function continueMethodRun(options: Omit<MethodRunOptions, 'resume' | 'continuation' | 'workerRecovery' | 'signal'>, how: MethodContinueOptions = {}) {
  const log = how.log ?? ((line: string) => console.error(line));
  const { input, destination: root, existing } = await resolveMethodPaths(options);
  if (existing) await holdsRun(root, input);
  // The first folder this call makes, so that a refused run leaves none behind.
  const made = existing ? undefined : await mkdir(root, { recursive: true });
  let release: (() => Promise<void>) | undefined;
  const live = new LiveRun(log);
  try {
    release = await batchLock(root);
    // Now, because the search for shared marks reads every photo before the record can be opened. A new folder waits for its first file.
    if (await holdsRun(root, input)) await live.open(root);
    await clearPendingBatchWrites(root);
    const tally: BatchTally = emptyTallyWithHeld();
    const recovery = new MethodWorkerRecovery(log);
    let names: readonly string[] = [];
    let opening = undefined as Promise<OpenRunRecord> | undefined;
    const opened = () => opening ??= live.open(root).then(() => openMethodRecord(root, input, names));
    const moved = new Set<string>();
    try {
      const receipt = await runMethodFiles({
        ...options, signal: live.signal, workerRecovery: recovery, continuation: await openContinuation(root, how, log, {
          photos: async (found, finished) => { names = found; live.finishedEarlier(finished); await live.expects(found); },
          bound: async finished => {
            live.finishedEarlier(finished);
            // The journal has started over: from now on --fresh would make this run's own photos again.
            if (how.fresh) await live.goesOn(GO_ON.withoutFresh);
            await opened();
          },
          setAside: photo => { moved.add(photo); },
        }, options.sources !== undefined),
        onProgress: async progress => {
          const { row } = progress;
          const needs = row.verdict === 'held' ? 'held' : row.verdict !== 'pass';
          if (retryMethodHold(row, false)) tallyFailed(tally, row.source, row.reason ?? null);
          else if (progress.skipped) tallyAlreadyDone(tally, needs);
          else tallyFinished(tally, row.source, recovery.retried.get(row.source) ?? 0, needs);
          await (await opened()).photo(recordedPhoto(row));
          moved.delete(row.source);
          live.answered(row.source);
          await options.onProgress?.(progress);
        },
      });
      // Their earlier files were set aside only after their own line was written.
      if (opening) for (const row of receipt.rows) if (moved.has(row.source)) await (await opening).photo(recordedPhoto(row));
      await (await opening)?.finish();
      await live.end();
      log(tallyText(tally));
      await logReplaced(root, log);
      return { receipt, tally };
    } catch (error) {
      const reason = live.reason(error);
      await (await opening)?.stop(reason);
      await live.end(reason);
      if (reason instanceof BatchStoppedError) log(tallyText(tally, live.progress));
      throw reason;
    }
  } catch (error) {
    await live.end(error);
    throw error;
  } finally {
    await release?.();
    // Only folders that are empty by now: a finished run keeps none of the run's own bookkeeping, a refused one nothing.
    for (const name of [LOCKS, PENDING]) await rmdir(join(root, name)).catch(() => undefined);
    if (made) for (let path = root; path.length >= made.length; path = dirname(path)) {
      if (!await rmdir(path).then(() => true, () => false)) break;
    }
  }
}
