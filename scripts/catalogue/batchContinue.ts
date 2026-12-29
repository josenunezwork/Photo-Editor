import { join, sep } from 'node:path';
import { isRecord } from '@/lib/guards';
import type { RunVerdict } from '@/lib/run/contract';
import { GO_ON, LiveRun, readRunIn } from '../run/live';
import { REPLACED } from '../run/replaced';
import { batchJson, batchRead, missing, withBatchJournal, type BatchJournal } from './batchJournal';
import { BatchStoppedError } from './batchSupervisor';
import { emptyTallyWithHeld, tallyAlreadyDone, tallyFailed, tallyFinished, tallyText, type BatchTally } from './batchTally';
import type { TriagePhoto } from './batchTriage';
import { CatalogueUsageError } from './spec';
import { withdrawRemovedPhotos } from './withdrawPictures';

const SETTINGS_FILE = 'batch-settings.json';
const SETTINGS_SCHEMA = 'batch-settings-v1';

/** What the person chose, by the name they know it by. A file's contents are recorded as a digest under "… contents". */
export type BatchSettings = Readonly<Record<string, string | number | boolean | null>>;

export interface BatchContinueOptions {
  /** Continue although the recorded settings differ. */
  readonly resume?: boolean;
  /** Make every photo again, replacing each finished file only when its new one is ready. */
  readonly fresh?: boolean;
  readonly log?: (line: string) => void;
}

const shown = (value: BatchSettings[string]): string => value === null ? 'not set' : value === true ? 'on' : value === false ? 'off' : String(value);

/** Only settings both sides know are compared: one added by a later version is covered by each photo's own digest. */
function differences(saved: Readonly<Record<string, unknown>>, now: BatchSettings): string[] {
  return Object.entries(now).flatMap(([name, value]) => {
    if (!Object.hasOwn(saved, name) || saved[name] === value) return [];
    return [name.endsWith(' contents') ? name + ' changed' : `${name} was ${shown(saved[name] as BatchSettings[string])}, now ${shown(value)}`];
  });
}

async function savedSettings(root: string): Promise<Record<string, unknown> | null> {
  const bytes = await batchRead(join(root, SETTINGS_FILE)).catch(error => { if (!missing(error)) throw error; });
  if (!bytes) return null;
  try {
    const value: unknown = JSON.parse(bytes.toString('utf8'));
    return isRecord(value) && value.schema === SETTINGS_SCHEMA && isRecord(value.settings) ? value.settings : null;
  } catch { return null; }
}

/** What this run did with each photo; the review state is known only once the whole set is judged. */
export class BatchRun {
  private readonly photos = new Map<string, { reused: boolean; retries: number; failed: string | null }>();
  private judged: ReadonlyMap<string, TriagePhoto> = new Map();

  constructor(readonly fresh: boolean, private readonly answered: (photo: string) => void = () => {}) {}

  record(photo: string, outcome: { reused: boolean; retries: number; failed: string | null }): void {
    this.photos.set(photo, outcome);
    this.answered(photo);
  }

  judge(photos: readonly TriagePhoto[]): void {
    this.judged = new Map(photos.map(photo => [photo.photo, photo]));
  }

  /** `verdicts` are the answers in the run's record: its review list also calls some held photos ones to look at. */
  tally(verdicts?: ReadonlyMap<string, RunVerdict>): BatchTally {
    const tally = emptyTallyWithHeld();
    for (const [photo, { reused, retries, failed }] of [...this.photos].sort(([a], [b]) => a < b ? -1 : 1)) {
      const judged = this.judged.get(photo);
      const held = verdicts ? verdicts.get(photo) === 'held' : judged?.status === 'abstained';
      const needs = held ? 'held' : judged !== undefined && judged.status !== 'completed';
      if (failed !== null || judged?.status === 'failed') tallyFailed(tally, photo, failed ?? judged!.reasons.join('; '));
      else if (reused) tallyAlreadyDone(tally, needs);
      else tallyFinished(tally, photo, retries, needs);
    }
    return tally;
  }
}

/**
 * Runs `work` over an output folder that may already hold a run. Each photo is reused only when its journal row matches
 * its source bytes, its settings and its output bytes; the recorded settings only decide whether a person must first say
 * that a change of settings is meant.
 */
export async function withContinuedBatch<T, R>(
  root: string, binding: { readonly stage: string; readonly input: string }, settings: BatchSettings, options: BatchContinueOptions,
  work: (journal: BatchJournal<T>, run: BatchRun) => Promise<R>,
): Promise<R> {
  const log = options.log ?? ((line: string) => console.error(line));
  return withBatchJournal<T, R>(root, binding, true, async journal => {
    const finishedEarlier = [...journal.rows()].filter(row => row.status !== 'failed').map(row => row.key), holdsPhotos = finishedEarlier.length > 0;
    const saved = await savedSettings(root);
    const changed = saved ? differences(saved, settings) : [];
    if (holdsPhotos && changed.length && !options.resume && !options.fresh) {
      throw new CatalogueUsageError(`--out holds photos made with different settings (${changed.join('; ')}). Use --resume to continue with `
        + 'the new settings (photos they change are made again), --fresh to make every photo again, or another --out.');
    }
    await batchJson(root, SETTINGS_FILE, { schema: SETTINGS_SCHEMA, settings });
    const live = new LiveRun(log);
    // Here --fresh leaves the rows of earlier photos in the journal until each is made again.
    if (options.fresh) await live.goesOn(holdsPhotos ? GO_ON.startOver : GO_ON.withoutFresh);
    live.finishedEarlier(finishedEarlier);
    if (holdsPhotos && !options.fresh) log('Continuing the run in --out: finished photos are kept. Use --fresh to make every photo again.');
    const run = new BatchRun(options.fresh ?? false, photo => live.answered(photo));
    // With `--sam` the model works in this process's group, so a terminal's Ctrl+C ends it too and the photos at hand come out
    // worse. The photo workers have groups of their own: what they finish after a stop is as good as before it.
    const modelHere = !['none', undefined].includes(settings['--sam'] as string | undefined);
    journal.stopping = {
      beforePhoto: () => live.signal.throwIfAborted(),
      afterPhoto: failed => { if (failed || modelHere) live.signal.throwIfAborted(); },
    };
    const report = async (finished: boolean) => {
      const record = await readRunIn(root).catch(() => null);
      const tally = run.tally(finished && record ? new Map(record.photos.map(({ key, verdict }) => [key.split('/').join(sep), verdict])) : undefined);
      if (holdsPhotos && !saved && !options.fresh) {
        const made = tally.done + tally.retriedAndDone.length + tally.failed.length;
        log(`--out had no record of its settings, so each finished photo was checked by itself: ${tally.alreadyDone} kept, ${made} made again or new.`);
      }
      log(tallyText(tally, finished ? undefined : live.progress));
    };
    try {
      await live.open(root);
      // Before the work, never after it: what this run answers with stays, also when its photo leaves the folder meanwhile, and
      // a renamed photo finds its name free ("Blue_Mug.png" and "blue_mug.png" are one file on a Mac's disk).
      const withdrawn = await withdrawRemovedPhotos(root, binding.input, journal);
      if (withdrawn) log(`Pictures whose photo is no longer in the photo folder: ${withdrawn}, moved to ${REPLACED}/ in --out.`);
      const result = await work(journal, run);
      await live.end();
      await report(true);
      return result;
    } catch (error) {
      const reason = live.reason(error);
      await live.end(reason);
      if (reason instanceof BatchStoppedError) await report(false);
      throw reason;
    }
  });
}
