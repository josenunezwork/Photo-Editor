import { join } from 'node:path';
import { isRecord } from '@/lib/guards';
import { batchJson, batchRead, missing, withBatchJournal, type BatchJournal } from './batchJournal';
import { BatchStoppedError } from './batchSupervisor';
import { emptyTally, tallyAlreadyDone, tallyFailed, tallyFinished, tallyText, type BatchTally } from './batchTally';
import type { TriagePhoto } from './batchTriage';
import { CatalogueUsageError } from './spec';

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

  constructor(readonly fresh: boolean) {}

  record(photo: string, outcome: { reused: boolean; retries: number; failed: string | null }): void {
    this.photos.set(photo, outcome);
  }

  judge(photos: readonly TriagePhoto[]): void {
    this.judged = new Map(photos.map(photo => [photo.photo, photo]));
  }

  tally(): BatchTally {
    const tally = emptyTally();
    for (const [photo, { reused, retries, failed }] of [...this.photos].sort(([a], [b]) => a < b ? -1 : 1)) {
      const judged = this.judged.get(photo);
      const needsReview = judged !== undefined && judged.status !== 'completed';
      if (failed !== null || judged?.status === 'failed') tallyFailed(tally, photo, failed ?? judged!.reasons.join('; '));
      else if (reused) tallyAlreadyDone(tally, needsReview);
      else tallyFinished(tally, photo, retries, needsReview);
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
    const holdsPhotos = [...journal.rows()].some(row => row.status !== 'failed');
    const saved = await savedSettings(root);
    const changed = saved ? differences(saved, settings) : [];
    if (holdsPhotos && changed.length && !options.resume && !options.fresh) {
      throw new CatalogueUsageError(`--out holds photos made with different settings (${changed.join('; ')}). Use --resume to continue with `
        + 'the new settings (photos they change are made again), --fresh to make every photo again, or another --out.');
    }
    await batchJson(root, SETTINGS_FILE, { schema: SETTINGS_SCHEMA, settings });
    if (holdsPhotos && !options.fresh) log('Continuing the run in --out: finished photos are kept. Use --fresh to make every photo again.');
    const run = new BatchRun(options.fresh ?? false);
    const report = () => {
      const tally = run.tally();
      if (holdsPhotos && !saved && !options.fresh) {
        const made = tally.done + tally.retriedAndDone.length + tally.failed.length;
        log(`--out had no record of its settings, so each finished photo was checked by itself: ${tally.alreadyDone} kept, ${made} made again or new.`);
      }
      log(tallyText(tally));
    };
    try {
      const result = await work(journal, run);
      report();
      return result;
    } catch (error) {
      if (error instanceof BatchStoppedError) report();
      throw error;
    }
  });
}
