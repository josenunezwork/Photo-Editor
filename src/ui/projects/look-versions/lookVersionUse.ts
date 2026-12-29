import type { AutomationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { PROJECT_METHOD_JOB_KIND } from '@/lib/automation/project/jobs/projectMethodTypes';
import { isTerminalAutomationJob, type AutomationJobItem, type AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { matchesProjectPhotoHead } from '@/lib/library/projectPhotoHead';
import type { LibraryDocumentRef } from '@/lib/library/types';

export interface LookVersionUse {
  /** Photos whose current kept result was made with this version (an undone Keep does not count). */
  readonly kept: number;
  /** Photos with a result made with this version that is newer than their kept result and not kept. */
  readonly drafts: number;
  /** An unfinished run uses this version, or one of its runs could not be read. */
  readonly running: boolean;
}

const CONTENT_DIGEST_HEX = /^[a-f0-9]{64}$/;

function runDigest(job: AutomationJobRecord): string | null {
  const versionJson = job.plan.projectMethod?.versionJson;
  if (!versionJson) return null;
  try {
    const parsed = JSON.parse(versionJson) as { contentDigest?: unknown } | null;
    return typeof parsed?.contentDigest === 'string' && CONTENT_DIGEST_HEX.test(parsed.contentDigest) ? parsed.contentDigest : null;
  } catch { return null; }
}

const isKept = (item: AutomationJobItem) => Boolean(item.methodKeep && item.methodKeep.state !== 'undone');
// Read after `isKept`: a result whose Keep was undone is a draft again, and Keep Again may keep it.
const isDraft = (item: AutomationJobItem) => item.status === 'succeeded' && Boolean(item.methodResult);

/**
 * Per content digest of one look: photos kept with it (not undone), drafts made with it, and whether an unfinished run
 * uses it. Null when the runs cannot be read.
 *
 * Runs are chosen the way `readReferencedProjectMethodDigests` chooses them, and read newest first. A photo's kept
 * result is the one in the newest run where its Keep stands; a draft counts only from a run newer than that Keep (an
 * older draft was made from a head the Keep replaced), and only the newest such draft. A photo kept and drafted with
 * the same version counts once, as kept. A run whose items cannot be read counts as running, so the Looks dialog
 * offers no delete it cannot account for. Reads only; writes nothing.
 */
export async function readLookVersionUse(projectId: string, methodId: string,
  database?: Pick<AutomationJobsDatabase, 'list' | 'listItems'>): Promise<ReadonlyMap<string, LookVersionUse> | null> {
  return (await readLookRuns(projectId, methodId, database))?.use ?? null;
}

export interface LookKeptPublicationHead {
  readonly headTileDocumentId: string;
  readonly documentRevision: number;
}

/**
 * Per photo whose kept result came from this look: the content digest of the version that made it, chosen exactly as
 * `readLookVersionUse` counts kept photos. Null when the runs cannot be read. Reads only; writes nothing.
 */
export async function readLookKeptPhotos(projectId: string, methodId: string,
  database?: Pick<AutomationJobsDatabase, 'list' | 'listItems'>): Promise<ReadonlyMap<string, string> | null> {
  return (await readLookRuns(projectId, methodId, database))?.keptWith ?? null;
}

/**
 * Per photo whose kept result came from this look: the head that Keep published, so the Apply step can tell which kept
 * photos were later changed by hand (their current head moved past the Keep's publication). Reads only; writes nothing.
 */
export async function readLookKeptPublications(projectId: string, methodId: string,
  database?: Pick<AutomationJobsDatabase, 'list' | 'listItems'>): Promise<ReadonlyMap<string, LookKeptPublicationHead> | null> {
  return (await readLookRuns(projectId, methodId, database))?.keptPublications ?? null;
}

async function readLookRuns(projectId: string, methodId: string, database?: Pick<AutomationJobsDatabase, 'list' | 'listItems'>)
  : Promise<{
    readonly use: ReadonlyMap<string, LookVersionUse>;
    readonly keptWith: ReadonlyMap<string, string>;
    readonly keptPublications: ReadonlyMap<string, LookKeptPublicationHead>;
  } | null> {
  try {
    // Loaded on demand so the Looks screen does not carry the jobs store until it asks.
    const jobs = database ?? (await import('@/lib/automation/project/jobs/database')).automationJobsDatabase;
    const listed = await jobs.list();
    // A damaged run record may be a run of this look; say so rather than count around it.
    if (listed.corruptCount > 0) return null;
    const runs = listed.jobs.flatMap(job => {
      if (job.plan.kind !== PROJECT_METHOD_JOB_KIND || job.plan.target.kind !== 'project'
        || job.plan.target.projectId !== projectId || job.plan.recipeId !== methodId) return [];
      const digest = runDigest(job);
      return digest ? [{ job, digest }] : [];
    }).sort((a, b) => b.job.createdAt - a.job.createdAt || (a.job.id < b.job.id ? 1 : a.job.id > b.job.id ? -1 : 0));
    const running = new Set<string>();
    const keptWith = new Map<string, string>();
    const keptPublications = new Map<string, LookKeptPublicationHead>();
    const draftWith = new Map<string, string>();
    const settled = new Set<string>();
    const digests = new Set<string>();
    for (const { job, digest } of runs) {
      digests.add(digest);
      if (!isTerminalAutomationJob(job.status)) running.add(digest);
      let items: readonly AutomationJobItem[];
      try {
        const read = await jobs.listItems(job.id);
        if (read.corruptCount > 0) { running.add(digest); continue; }
        items = read.items;
      } catch { running.add(digest); continue; }
      for (const item of items) {
        const photo = item.documentRefId;
        if (settled.has(photo)) continue;
        if (isKept(item)) {
          keptWith.set(photo, digest);
          const pub = item.methodKeep?.publication;
          if (pub) keptPublications.set(photo, { headTileDocumentId: pub.headTileDocumentId, documentRevision: pub.documentRevision });
          settled.add(photo);
          if (draftWith.get(photo) === digest) draftWith.delete(photo);
        } else if (isDraft(item) && !draftWith.has(photo)) {
          draftWith.set(photo, digest);
        }
      }
    }
    const use = new Map<string, { kept: number; drafts: number; running: boolean }>();
    for (const digest of digests) use.set(digest, { kept: 0, drafts: 0, running: running.has(digest) });
    for (const digest of keptWith.values()) use.get(digest)!.kept++;
    for (const digest of draftWith.values()) use.get(digest)!.drafts++;
    return { use, keptWith, keptPublications };
  } catch { return null; }
}

/** Kept photos made with any version but `newestDigest`; `sameButName` names digests that differ from the newest only by name. */
export function keptToRedo(use: ReadonlyMap<string, LookVersionUse>, newestDigest: string, sameButName?: ReadonlySet<string>): number {
  let total = 0;
  for (const [digest, entry] of use) if (digest !== newestDigest && !sameButName?.has(digest)) total += entry.kept;
  return total;
}

/** Of `ids`, the photos kept with a version other than `appliedDigest` or a `sameButName` digest: what applying it redoes. */
export function keptToRedoAmong(keptWith: ReadonlyMap<string, string>, ids: readonly string[], appliedDigest: string,
  sameButName?: ReadonlySet<string>): number {
  let total = 0;
  for (const id of new Set(ids)) {
    const digest = keptWith.get(id);
    if (digest !== undefined && digest !== appliedDigest && !sameButName?.has(digest)) total++;
  }
  return total;
}

/** Of the photos `keptToRedoAmong` counts, those whose current head moved past the Keep's publication (changed by hand). */
export function keptHandEditedAmong(
  keptWith: ReadonlyMap<string, string>,
  keptPublications: ReadonlyMap<string, LookKeptPublicationHead>,
  documents: ReadonlyMap<string, LibraryDocumentRef>,
  ids: readonly string[],
  appliedDigest: string,
  sameButName?: ReadonlySet<string>,
): number {
  let total = 0;
  for (const id of new Set(ids)) {
    const digest = keptWith.get(id);
    if (digest === undefined || digest === appliedDigest || sameButName?.has(digest)) continue;
    const pub = keptPublications.get(id);
    const ref = documents.get(id);
    if (pub && ref && !matchesProjectPhotoHead(ref, { tileDocumentId: pub.headTileDocumentId, revisionAtAdd: pub.documentRevision })) {
      total++;
    }
  }
  return total;
}

export interface ApplyKeptSnapshot {
  readonly digest: string;
  readonly keptWith: ReadonlyMap<string, string>;
  readonly keptPublications: ReadonlyMap<string, LookKeptPublicationHead>;
  readonly sameButName: ReadonlySet<string>;
}

/** Reads standing Keeps, published heads, and rename-only version digests for the Apply step. */
export async function readApplyKeptSnapshot<V extends { readonly methodId: string; readonly version: number; readonly contentDigest: string }>(
  projectId: string,
  applied: V,
  others: readonly V[],
  isRenameOnly: (earlier: V, later: V) => Promise<boolean>,
  readKept: typeof readLookKeptPhotos = readLookKeptPhotos,
  readPubs: typeof readLookKeptPublications | undefined = readLookKeptPublications,
): Promise<ApplyKeptSnapshot | null> {
  const [keptWith, keptPublications, renameOnly] = await Promise.all([
    readKept(projectId, applied.methodId),
    typeof readPubs === 'function' ? readPubs(projectId, applied.methodId).catch(() => null) : Promise.resolve(null),
    Promise.all(others.map(async other => await (other.version < applied.version
      ? isRenameOnly(other, applied) : isRenameOnly(applied, other)) ? other.contentDigest : null)),
  ]);
  return keptWith ? { digest: applied.contentDigest, keptWith, keptPublications: keptPublications ?? new Map(),
    sameButName: new Set(renameOnly.filter((digest): digest is string => digest !== null)) } : null;
}
