import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import type { MethodRunRow } from './methodRun';
import type { PaidOutlineOutcome, PaidOutlineSummary } from './paidOutline';
import { newReleaseWork, readReleaseWork, releaseMethodRows, type ReleaseMethodRow, type ReleaseSource } from './releaseReuse';
import { directory } from './storage';

/** What paid outlines did for a release: their summary, and Method's rows for the photos whose outline was admitted. */
export interface ReleasePaidOutline { readonly summary: PaidOutlineSummary; readonly rows: readonly ReleaseMethodRow[] }

/** The folder of a release that holds the replies, their spending record and the pictures made with them. */
export const PAID_OUTLINE_FOLDER = 'outline';

type Part = Parameters<Parameters<typeof releaseMethodRows>[0]['run']>[0];

/**
 * The paid outlines of a release: those already paid for, read again also by a run that sends nothing, and with a cap the new
 * ones. Method then runs over every photo with an admitted outline. That list changes from run to run (a higher limit, an
 * added photo), and one Method folder refuses another list, so the runs are kept and proven the way Method's own are.
 */
export async function releasePaidOutlines(options: {
  readonly out: string; readonly engine: string | undefined; readonly sources: readonly ReleaseSource[];
  /** The run sends photos; without it a record that cannot be read costs only the drafts, not the release. */
  readonly sending: boolean;
  readonly outline: () => Promise<PaidOutlineOutcome>;
  /** Told before Method runs, so a Method failure still leaves what was sent and spent in the report. */
  readonly bought: (summary: PaidOutlineSummary) => void;
  readonly method: (part: Part & { readonly mattes: string }) => Promise<readonly MethodRunRow[]>;
}): Promise<ReleasePaidOutline | undefined> {
  const root = join(options.out, PAID_OUTLINE_FOLDER);
  if (!options.sending && !await lstat(root).catch(() => null)) return undefined;
  const paid = await options.outline().catch((error: unknown) => {
    if (options.sending) throw error;
    console.error('Paid outline: the answers saved in this folder could not be read, so their drafts are left out: ' + (error instanceof Error ? error.message : String(error)));
    return null;
  });
  if (!paid || !options.sending && !paid.summary.photos.length) return undefined;
  options.bought(paid.summary);
  if (!paid.admittedSources.length) return { summary: paid.summary, rows: [] };
  await directory(root);
  const engine = options.engine ?? 'unknown:' + crypto.randomUUID();
  const saved = await readReleaseWork(root);
  const work = saved?.engine === engine ? saved : newReleaseWork(engine, false);
  return { summary: paid.summary, rows: await releaseMethodRows({ out: root, work, sources: options.sources, held: paid.admittedSources,
    run: part => options.method({ ...part, mattes: paid.mattes }) }) };
}
