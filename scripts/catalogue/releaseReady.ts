/** How many photos of a finished release `catalogue:package` takes as they are, and how many wait for a person: one number for the last line and the package. */
import { readReleaseDecisions, releaseReviewMarks, rowIn, standingDecision, type DecidableRow } from './releaseDecisions';
import { releaseRoot } from './releaseState';
import { namedAccepts } from './reviewPack/report';
import { readReleaseShown, shownFiles } from './showProduct/record';
import { shellQuote } from './storage';

export interface ReleaseReady {
  /** What `catalogue:package` takes. */
  readonly ready: number;
  /** Released, but left out until a person has looked. */
  readonly toLook: number;
  /** Held photos among `ready`: a person accepted their draft. */
  readonly accepted: number;
  /** Left out because a person said no. */
  readonly rejected: number;
}

/** Without a person's answers. Every mark counts here, whatever its reason, as `catalogue:package` leaves all of them out. */
export const releasedToLook = (rows: readonly Parameters<typeof releaseReviewMarks>[0][]): number =>
  rows.filter(row => row.status === 'released' && releaseReviewMarks(row).length).length;

/**
 * With the answers given so far. Undefined when there is none, null when they cannot be read: the release is finished all the same, and
 * `catalogue:package` says what is wrong with them. The rule is `packageCatalogueRelease`'s.
 */
export const releaseReady = (...given: Parameters<typeof countReady>): Promise<ReleaseReady | null | undefined> => countReady(...given).catch(() => null);

async function countReady(out: string, folders: readonly { readonly folder: string; readonly path: string; readonly rows: readonly DecidableRow[] }[]): Promise<ReleaseReady | undefined> {
  const root = await releaseRoot(out), decisions = await readReleaseDecisions(root), named = await namedAccepts(root);
  if (!decisions.length && !named.size) return undefined;
  const count = { ready: 0, toLook: 0, accepted: 0, rejected: 0 };
  for (const { folder, path, rows } of folders) {
    const shown = await readReleaseShown(path);
    for (const item of rows) {
      const held = item.status !== 'released';
      const shownOutputs = held ? shownFiles(shown.photos, { source: item.source, sourceSha256: item.sourceSha256 ?? null }, shown.methodDigest) : undefined;
      const row = rowIn(folder, shownOutputs ? { ...item, shownOutputs } : item);
      const answer = standingDecision(row, decisions), clear = answer !== null && answer !== 'changed' && !answer.disputed;
      if (answer !== null && answer !== 'changed' && answer.decision === 'accept' || held && named.has(row.source)) {
        count.ready++;
        if (held) count.accepted++;
      } else if (clear) count.rejected++;
      else if (!held && (answer || releaseReviewMarks(row).length)) count.toLook++;
      else if (!held) count.ready++;
    }
  }
  return count;
}

/** The lines after the held ones: what can be packed now, and where a person sees the rest. */
export function releaseReadyLines(report: { readonly complete: boolean; readonly released: number; readonly held: number; readonly releasedToLook: number; readonly ready?: ReleaseReady | null }, folder: string): string[] {
  if (!report.complete || report.ready === null) return [];
  const { ready, toLook, accepted, rejected } = report.ready ?? { ready: report.released - report.releasedToLook, toLook: report.releasedToLook, accepted: 0, rejected: 0 };
  const left = [...toLook ? [`${toLook} released but left out until you have looked`] : [], ...rejected ? [`${rejected} left out because you said no`] : []];
  return [...left.length || accepted ? [`  ${ready} ready for catalogue:package${accepted ? ` (${accepted} held, accepted by you)` : ''}${left.map(text => ', ' + text).join('')}.`] : [],
    ...report.held || toLook ? [`  See the photos that need you: npm run catalogue:review -- --release ${shellQuote(folder)}`] : []];
}
