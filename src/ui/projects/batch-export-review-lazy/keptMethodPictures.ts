import type { ProjectMethodBatchPool } from '@/lib/automation/project/jobs/projectMethodBatchPool';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { PixelBuffer } from '@/lib/export/exportFormats';
import { resolveBatchExportLongEdgePx, type BatchExportSettings } from '@/lib/library/batchExportSettings';
import { matchesProjectPhotoHead } from '@/lib/library/projectPhotoHead';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';

interface KeptResult {
  readonly job: AutomationJobRecord;
  readonly ordinal: number;
  /** Digest of the full-size result that Keep checked and put into the project. */
  readonly payloadDigest: string;
}

/** The pictures a look's run drew for the photos of one export. The caller disposes it when the export has settled. */
export interface KeptMethodPictures {
  /** The run's own picture while the photo's saved version is still the one Keep made; null for every other photo. */
  readonly read: (ref: LibraryDocumentRef, current: () => boolean | Promise<boolean>) => Promise<PixelBuffer | null>;
  readonly dispose: () => void;
}

/** Only a PNG at the photo's own size shows the picture pixel for pixel; every other export resamples or compresses it. */
export function exportsKeptPicturesExactly(settings: BatchExportSettings): boolean {
  return settings.format === 'png' && settings.sourceChoice !== 'originals' && !settings.canvas
    && resolveBatchExportLongEdgePx(settings) === null;
}

async function findKeptResults(project: Pick<LibraryProject, 'id' | 'createdAt'>, refs: readonly LibraryDocumentRef[]) {
  const [{ automationJobsDatabase }, { projectMethodJobs }] = await Promise.all([
    import('@/lib/automation/project/jobs/database'),
    import('@/lib/automation/project/jobs/projectMethodCoverage'),
  ]);
  const byId = new Map(refs.map(ref => [ref.id, ref]));
  const found = new Map<string, KeptResult>();
  for (const job of projectMethodJobs((await automationJobsDatabase.list()).jobs, project)) {
    if (!job.plan.projectMethod?.targets.some(target => byId.has(target.documentRefId))) continue;
    for (const { documentRefId, ordinal, methodKeep, methodResult } of (await automationJobsDatabase.listItems(job.id)).items) {
      const publication = methodKeep?.state === 'kept' ? methodKeep.publication : undefined;
      // An edit saved after Keep moves the photo's head, so its picture is the edited one.
      if (documentRefId === undefined || !publication || !methodResult || !matchesProjectPhotoHead(byId.get(documentRefId),
        { tileDocumentId: publication.headTileDocumentId, revisionAtAdd: publication.documentRevision })) continue;
      found.set(documentRefId, { job, ordinal, payloadDigest: publication.rasterPayloadDigest ?? methodResult.payloadDigest });
    }
  }
  return found;
}

/**
 * Keep saves layers, and the graphics card shrinks a photo with another filter than the run that drew the result. The
 * command line writes the run's picture, so an exact export draws that one again instead of reading the saved layers.
 * A result that no longer draws to the digest Keep checked, or cannot be drawn at all, is null: the saved picture goes out.
 */
export function openKeptMethodPictures(project: Pick<LibraryProject, 'id' | 'createdAt'>, refs: readonly LibraryDocumentRef[]): KeptMethodPictures {
  let results = null as Promise<ReadonlyMap<string, KeptResult>> | null;
  let pool = null as ProjectMethodBatchPool | null;
  let closed = false;
  let turn: Promise<unknown> = Promise.resolve();

  const draw = async ({ job, ordinal, payloadDigest }: KeptResult): Promise<PixelBuffer | null> => {
    const { automationJobsDatabase } = await import('@/lib/automation/project/jobs/database');
    let record = await automationJobsDatabase.readMethodCandidate(job.id, ordinal);
    if (record?.candidate.deferredRaster) {
      const { ProjectMethodBatchPool } = await import('@/lib/automation/project/jobs/projectMethodBatchPool');
      if (closed) return null;
      pool ??= new ProjectMethodBatchPool(1);
      const drawn = await pool.materialize(job.plan, record);
      record = drawn.kind === 'full' ? drawn.record : null;
    }
    if (record?.payloadDigest !== payloadDigest) return null;
    const { width, height, rgba } = record.candidate.preview;
    return { width, height, data: rgba };
  };

  return {
    read: (ref, current) => {
      // One at a time: a 24-megapixel result holds its photo, cutout and picture while it is drawn.
      const next = turn.then(async () => {
        if (closed || ref.source.kind !== 'snapshot' || !await current()) return null;
        const kept = (await (results ??= findKeptResults(project, refs))).get(ref.id);
        return kept ? await draw(kept) : null;
      }).catch(() => null);
      turn = next;
      return next;
    },
    dispose: () => {
      closed = true;
      pool?.dispose();
    },
  };
}
