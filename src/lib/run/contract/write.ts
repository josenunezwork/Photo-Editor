import { readRunPhotos, readRunRecord, runTotals } from './read';
import {
  PHOTOS_FILE, RUN_CONTRACT, RUN_EXIT, RUN_FILE,
  type RunCost, type RunExitCode, type RunPhoto, type RunRecord,
} from './types';
import { checkRunPhotoToWrite, checkRunRecordToWrite, finishedExitCode, type Checked } from './validate';

/** Where the two files are kept. The writer is alone in the folder: the tool holds its own lock around it. */
export interface RunFolder {
  /** The whole file, or null when there is none. */
  read(name: string): Promise<string | null>;
  /** All or nothing: after a crash the file is the old one or the new one. */
  replace(name: string, text: string): Promise<void>;
  /** Adds to the end and returns only when it is on disk. */
  append(name: string, text: string): Promise<void>;
  /** Puts a copy of a record aside before another run replaces it. It says itself when it cannot: the new run still starts. */
  keep?(runId: string, files: Readonly<Record<string, string>>): Promise<void>;
}

export interface RunStart extends Pick<RunRecord, 'runId' | 'tool' | 'toolVersion' | 'details' | 'leftOut' | 'answers'> {
  readonly kind: 'make' | 'check';
  readonly settings: string;
  /** Digest of `runInputText`. */
  readonly inputSha256: string;
  /** The key of every photo this run sets out to do, in the order they should be listed. */
  readonly photos: readonly string[];
}

const MEANING: Readonly<Record<RunExitCode, string>> = {
  0: 'Finished. Every photo passed.', 2: 'Finished. Some photos need you.', 1: 'Did not finish.', 64: 'Bad arguments. Nothing was started.',
};
const line = (value: unknown): string => JSON.stringify(value) + '\n';
function valid<T>(result: Checked<T>, what: string): T {
  if (!result.ok) throw new Error(`${what}: ${result.problem}`);
  return result.value;
}

/** The exact text `inputs.sha256` is taken over, so that every tool names the same photos the same way. */
export function runInputText(photos: readonly { readonly key: string; readonly sha256: string | null }[]): string {
  return photos.map(({ key, sha256 }) => [key, sha256] as const).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(line).join('');
}

function addCosts(costs: readonly (RunCost | undefined)[]): RunCost | undefined {
  const paid = costs.filter(cost => cost !== undefined);
  if (!paid.length) return undefined;
  const sum = (pick: (cost: RunCost) => number | undefined) => paid.reduce((total, cost) => total + (pick(cost) ?? 0), 0);
  const unsure = sum(cost => cost.unsureUsdMicros);
  return { usdMicros: sum(cost => cost.usdMicros), requests: sum(cost => cost.requests), ...(unsure ? { unsureUsdMicros: unsure } : {}) };
}

/**
 * Writes one run. `run.json` says `running` before any line changes and `finished` only after every photo's line is on
 * disk, so a caller that finds `finished` never reads a mix of two runs.
 */
export class RunWriter {
  private readonly answered = new Set<string>();
  private tail: Promise<void> = Promise.resolve();
  private closed = false;

  private constructor(
    private readonly folder: RunFolder, private readonly planned: ReadonlySet<string>, private readonly lines: Map<string, RunPhoto>,
    private run: RunRecord, private readonly now: () => Date,
  ) {}

  /** Starts a run, or continues the one in this folder. A `run.json` that is not ours stops it, and stays as it is. */
  static async open(folder: RunFolder, start: RunStart, now: () => Date = () => new Date()): Promise<RunWriter> {
    const planned = new Set(start.photos);
    if (!planned.size) throw new Error('A run needs at least one photo');
    if (planned.size !== start.photos.length) throw new Error('Two photos in this run have the same key');
    const [oldRun, oldPhotos] = [await folder.read(RUN_FILE), await folder.read(PHOTOS_FILE)];
    if (oldRun === null && oldPhotos !== null) throw new Error(`${PHOTOS_FILE} is here without ${RUN_FILE}, so no run made it`);
    const before = oldRun === null ? null : valid(readRunRecord(oldRun), 'This folder holds something else');
    const old = readRunPhotos(oldPhotos ?? '');
    // Lines are a report of work the tool can repeat or look up, so a damaged file starts again instead of ending the run.
    const lines = new Map((old.ok ? old.value : []).filter(photo => planned.has(photo.key)).map(photo => [photo.key, photo]));
    const continued = before && before.state !== 'finished' && before.tool === start.tool && before.settings.sha256 === start.settings;
    if (before && !continued) await folder.keep?.(before.runId, { [PHOTOS_FILE]: oldPhotos ?? '', [RUN_FILE]: oldRun! });
    const writer = new RunWriter(folder, planned, lines, {
      contract: RUN_CONTRACT, runId: continued ? before.runId : start.runId, tool: start.tool, toolVersion: start.toolVersion, kind: start.kind,
      state: 'running', startedAt: continued ? before.startedAt : now().toISOString(), finishedAt: null,
      settings: { sha256: start.settings }, inputs: { sha256: start.inputSha256, photos: planned.size }, totals: runTotals(lines.values()),
      exit: null, ...(start.details ? { details: start.details } : {}),
      ...(start.leftOut?.length ? { leftOut: start.leftOut } : {}), ...(start.answers ? { answers: start.answers } : {}),
    }, now);
    await writer.save({});
    await writer.saveLines();
    return writer;
  }

  /** A run that goes on after a stop keeps the name it had. */
  get runId(): string { return this.run.runId; }

  /**
   * The earlier answer for this photo when it still holds: same file, same settings, and not `failed`. The tool must
   * first have checked that the listed outputs are still there with the same digests; this cannot see them.
   */
  reuse(key: string, sourceSha256: string, settings: string = this.run.settings.sha256): RunPhoto | null {
    const photo = this.lines.get(key);
    if (!photo || photo.verdict === 'failed' || photo.source.sha256 !== sourceSha256 || photo.settings !== settings) return null;
    this.answered.add(key);
    return photo;
  }

  /** Adds this photo's answer. A second call for the same key replaces the first. */
  async record(photo: Omit<RunPhoto, 'settings'> & { readonly settings?: string }): Promise<void> {
    const entry = { settings: this.run.settings.sha256, ...photo };
    if (this.closed) throw new Error('This run has ended');
    valid(checkRunPhotoToWrite(entry), `The answer for ${entry.key}`);
    if (!this.planned.has(entry.key)) throw new Error(`${entry.key} is not a photo of this run`);
    if (this.run.kind === 'make' && entry.verdict === 'pass' && !entry.outputs.length) throw new Error(`${entry.key} passed but has no file`);
    const write = this.tail.then(async () => {
      await this.folder.append(PHOTOS_FILE, line(entry));
      this.lines.set(entry.key, entry);
      this.answered.add(entry.key);
    });
    // After a failed append the end of the file is unknown, and another line could join a broken one: all later calls fail.
    this.tail = write;
    await write;
  }

  /** Ends a run in which every photo has its answer. `otherCost` is money no single photo carries. */
  async finish(otherCost?: RunCost): Promise<RunRecord> {
    await this.tail;
    if (this.closed) throw new Error('This run has ended');
    const open = [...this.planned].filter(key => !this.answered.has(key));
    if (open.length) throw new Error(`${open.length} photo(s) have no answer yet, for example ${open[0]!}`);
    const code = finishedExitCode(runTotals(this.lines.values()));
    return this.end({ state: 'finished', exit: { code, meaning: MEANING[code] } }, otherCost);
  }

  /** Ends a run that cannot go on. The answers so far stay, and the next run in this folder can use them. */
  async stop(problem: string, otherCost?: RunCost): Promise<RunRecord> {
    await this.tail.catch(() => {});
    if (this.closed) throw new Error('This run has ended');
    return this.end({ state: 'stopped', problem, exit: { code: RUN_EXIT.didNotFinish, meaning: MEANING[RUN_EXIT.didNotFinish] } }, otherCost);
  }

  private async end(change: Partial<RunRecord>, otherCost: RunCost | undefined): Promise<RunRecord> {
    this.closed = true;
    await this.saveLines();
    const cost = addCosts([...[...this.lines.values()].map(photo => photo.cost), otherCost]);
    await this.save({ ...change, finishedAt: this.now().toISOString(), totals: runTotals(this.lines.values()), ...(cost ? { cost } : {}) });
    return this.run;
  }

  /** One line per photo, in the run's order, whatever retries and earlier runs left behind. */
  private saveLines(): Promise<void> {
    return this.folder.replace(PHOTOS_FILE, [...this.planned].flatMap(key => this.lines.has(key) ? [line(this.lines.get(key))] : []).join(''));
  }

  private async save(change: Partial<RunRecord>): Promise<void> {
    this.run = valid(checkRunRecordToWrite({ ...this.run, ...change }), RUN_FILE);
    await this.folder.replace(RUN_FILE, JSON.stringify(this.run, null, 2) + '\n');
  }
}
