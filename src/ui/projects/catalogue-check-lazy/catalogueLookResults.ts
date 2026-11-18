import { projectMethodJobs, projectMethodPhotos } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { matchesProjectPhotoHead } from '@/lib/library/projectPhotoHead';
import { projectMethodSource } from '@/lib/automation/project/jobs/projectMethodTypes';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { AutomationJobsDatabase } from '@/lib/automation/project/jobs/database';
import type { LibraryProject } from '@/lib/library/types';

export interface CatalogueLookResult {
  readonly jobId: string;
  readonly ordinal: number;
  readonly candidateId: string;
  readonly digest: string;
  readonly keptOperation?: string;
  readonly fileRevision?: string;
}

export async function readCatalogueLookResults(project: LibraryProject, jobs: readonly AutomationJobRecord[],
  database: Pick<AutomationJobsDatabase, 'listItems'>, signal: AbortSignal) {
  const results = new Map<string, { time: number; result: CatalogueLookResult }>();
  const refs = new Map(projectMethodPhotos(project).map(photo => [photo.id, photo]));
  for (const job of projectMethodJobs(jobs, project)) {
    signal.throwIfAborted();
    const { items } = await database.listItems(job.id);
    const scope = job.plan.projectMethod!;
    for (const item of items) {
      const target = scope.targets[item.ordinal];
      const photo = refs.get(item.documentRefId);
      if (!item.methodResult || !photo || target?.documentRefId !== photo.id) continue;
      const keep = item.methodKeep;
      const kept = keep?.state === 'kept' && photo.source.kind === 'snapshot'
        && photo.source.tileDocumentId === keep.publication?.headTileDocumentId;
      const prepared = !keep && matchesProjectPhotoHead(photo, { tileDocumentId: target.headTileDocumentId, revisionAtAdd: target.revisionAtAdd })
        && (photo.versions?.length ?? 0) === target.versionCount;
      if (!kept && !prepared) continue;
      const time = item.endedAt ?? job.createdAt;
      const prior = results.get(photo.id);
      if (prior && prior.time >= time) continue;
      results.set(photo.id, { time, result: {
        jobId: job.id, ordinal: item.ordinal, candidateId: item.methodResult.candidateId, digest: item.methodResult.payloadDigest,
        ...(kept ? { keptOperation: keep.operationId } : {}),
        ...(photo.source.kind === 'handle' ? { fileRevision: projectMethodSource(target).revision } : {}),
      } });
    }
  }
  return new Map([...results].map(([id, entry]) => [id, entry.result]));
}
