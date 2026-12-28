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
  /** Pixels of the photo or of its result, whichever is larger. */
  readonly pixels: number;
}

/** The pictures a look's run drew for the photos of one export. The caller disposes it when the export has settled. */
export interface KeptMethodPictures {
  /** The run's own picture while the photo's saved version is still the one Keep made; null for every other photo. */
  readonly read: (ref: LibraryDocumentRef, current: () => boolean | Promise<boolean>) => Promise<PixelBuffer | null>;
  /** Ids of the photos `read` knew as kept but could not draw as Keep checked them: their saved picture goes out, and the person is told. */
  readonly undrawn: ReadonlySet<string>;
  readonly dispose: () => void;
}

/** Only a PNG at the photo's own size shows the picture pixel for pixel; every other export resamples or compresses it. */
export function exportsKeptPicturesExactly(settings: BatchExportSettings): boolean {
  return settings.format === 'png' && settings.sourceChoice !== 'originals' && !settings.canvas
    && resolveBatchExportLongEdgePx(settings) === null;
}

async function findKeptResults(project: Pick<LibraryProject, 'id' | 'createdAt'>, refs: readonly LibraryDocumentRef[]) {
  const [{ automationJobsDatabase }, { projectMethodJobs }, { projectMethodSource }] = await Promise.all([
    import('@/lib/automation/project/jobs/database'),
    import('@/lib/automation/project/jobs/projectMethodCoverage'),
    import('@/lib/automation/project/jobs/projectMethodTypes'),
  ]);
  const byId = new Map(refs.map(ref => [ref.id, ref]));
  const found = new Map<string, KeptResult>();
  for (const job of projectMethodJobs((await automationJobsDatabase.list()).jobs, project)) {
    const targets = job.plan.projectMethod?.targets;
    if (!targets?.some(target => byId.has(target.documentRefId))) continue;
    for (const { documentRefId, ordinal, methodKeep, methodResult } of (await automationJobsDatabase.listItems(job.id)).items) {
      const publication = methodKeep?.state === 'kept' ? methodKeep.publication : undefined;
      // An edit saved after Keep moves the photo's head, so its picture is the edited one.
      const ref = documentRefId === undefined ? undefined : byId.get(documentRefId);
      const target = targets[ordinal];
      if (!ref || !target || !publication || !methodResult || !matchesProjectPhotoHead(ref,
        { tileDocumentId: publication.headTileDocumentId, revisionAtAdd: publication.documentRevision })) continue;
      const source = projectMethodSource(target);
      found.set(ref.id, { job, ordinal, payloadDigest: publication.rasterPayloadDigest ?? methodResult.payloadDigest,
        pixels: Math.max(source.width * source.height, ref.width * ref.height) });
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
  let results = null as ReturnType<typeof prepare> | null;
  let pool = null as ProjectMethodBatchPool | null;
  let closed = false;
  let running = 0;
  let runningBytes = 0;
  let waiting: (() => void)[] = [];
  const undrawn = new Set<string>();

  const prepare = async () => {
    const [kept, { ProjectMethodBatchPool, browserProjectBatchPoolLimits, projectBatchWorkerPeakBytes, typicalProjectBatchPixels }] = await Promise.all([
      findKeptResults(project, refs), import('@/lib/automation/project/jobs/projectMethodBatchPool'),
    ]);
    const { keepWorkers, poolBudgetBytes } = browserProjectBatchPoolLimits(typicalProjectBatchPixels([...kept.values()].map(({ pixels }) => pixels)), kept.size);
    if (!closed && kept.size > 0) pool = new ProjectMethodBatchPool(keepWorkers);
    return { kept, keepWorkers, poolBudgetBytes, peakBytes: projectBatchWorkerPeakBytes };
  };

  const draw = async ({ job, ordinal, payloadDigest }: KeptResult): Promise<PixelBuffer | null> => {
    const { automationJobsDatabase } = await import('@/lib/automation/project/jobs/database');
    let record = await automationJobsDatabase.readMethodCandidate(job.id, ordinal);
    if (record?.candidate.deferredRaster) {
      const drawn = await pool?.materialize(job.plan, record);
      record = drawn?.kind === 'full' ? drawn.record : null;
    }
    if (record?.payloadDigest !== payloadDigest) return null;
    const { width, height, rgba } = record.candidate.preview;
    return { width, height, data: rgba };
  };

  /**
   * Small photos are drawn side by side; one that would pass Keep's memory budget waits until it can be drawn alone.
   * The pool has no queue: it refuses a drawing while all its workers are busy, so the count is held here too.
   */
  const drawInTurn = async (result: KeptResult, current: () => boolean | Promise<boolean>,
    { keepWorkers, poolBudgetBytes, peakBytes }: Awaited<ReturnType<typeof prepare>>) => {
    const bytes = peakBytes(result.pixels);
    while (running >= keepWorkers || running > 0 && runningBytes + bytes > poolBudgetBytes) {
      await new Promise<void>(resolve => { waiting.push(resolve); });
    }
    running += 1;
    runningBytes += bytes;
    try {
      return !closed && await current() ? await draw(result) : null;
    } finally {
      running -= 1;
      runningBytes -= bytes;
      const next = waiting;
      waiting = [];
      for (const resume of next) resume();
    }
  };

  return {
    read: async (ref, current) => {
      if (closed || ref.source.kind !== 'snapshot') return null;
      try {
        const prepared = await (results ??= prepare());
        const result = prepared.kept.get(ref.id);
        if (!result) return null;
        const picture = await drawInTurn(result, current, prepared).catch(() => null);
        // A stopped export draws nothing either, but nothing failed.
        if (picture) undrawn.delete(ref.id);
        else if (!closed && await current()) undrawn.add(ref.id);
        return picture;
      } catch {
        return null;
      }
    },
    undrawn,
    dispose: () => {
      closed = true;
      pool?.dispose();
    },
  };
}
