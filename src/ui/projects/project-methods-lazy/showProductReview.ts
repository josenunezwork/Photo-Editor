import type { AutomationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { rememberEncodedCandidate } from '@/lib/automation/project/jobs/projectMethodCandidateCodec';
import { ProjectMethodBatchPool } from '@/lib/automation/project/jobs/projectMethodBatchPool';
import { projectMethodSourceInput, type ProjectMethodReadPermission } from '@/lib/automation/project/jobs/projectMethodSourceReader';
import { methodShownOutlineDigest } from '@/lib/automation/project/jobs/projectMethodTypes';
import { deleteShownOutlines, readShownOutline, saveShownOutline, type ShownOutline, type ShownOutlineKey } from '@/lib/library/shownOutlineStore';
import type { LibraryProject } from '@/lib/library/types';
import type { ProjectMethodSourceReader } from './projectMethodFlow';
import { heldReviewPhoto, heldReviewRow, openReviewCapabilities, reviewMarkSet, type ReviewStillHeld } from './projectMethodReviewResolve';

interface ShownPhotoInput {
  readonly jobId: string;
  readonly ordinal: number;
  readonly documentRefId: string;
  readonly project: LibraryProject;
  readonly database: Pick<AutomationJobsDatabase, 'load' | 'listItems' | 'readProjectMethodMarkSetJson' | 'stageReviewedMethodCandidate'>;
  readonly readSource: ProjectMethodSourceReader;
  readonly signal: AbortSignal;
}

const keyOf = ({ project, documentRefId }: ShownPhotoInput): ShownOutlineKey =>
  ({ projectId: project.id, projectCreatedAt: project.createdAt, photoId: documentRefId });

/** The held photo's own pixels, and the outline a person showed for it before, if any. Null when it cannot be shown now. */
export async function openHeldPhoto(input: ShownPhotoInput) {
  const held = await heldReviewPhoto(input, methodShownOutlineDigest);
  if (!held) return null;
  return { source: held.source, shown: await readShownOutline(keyOf(input), held.expected) };
}

/**
 * Stores the outline with the photo and makes the photo again with the run's own look and all its checks, in the worker
 * that makes every photo of a run. `null`: it went on to Ready to keep. A stopped or broken try leaves what was there before.
 */
export async function runWithShownOutline(input: ShownPhotoInput & { readonly outline: ShownOutline; readonly ensureReadPermission: ProjectMethodReadPermission }): Promise<ReviewStillHeld | null> {
  const { jobId, ordinal, documentRefId, project, database, readSource, signal, outline, ensureReadPermission } = input;
  const held = await heldReviewRow(input, methodShownOutlineDigest);
  if (!held) return 'moved-on';
  const { job, version, scope, expected, failure } = held, key = keyOf(input), before = await readShownOutline(key, expected);
  const pool = new ProjectMethodBatchPool(1), stop = () => pool.dispose(signal.reason);
  signal.addEventListener('abort', stop, { once: true });
  let capabilities: Awaited<ReturnType<typeof openReviewCapabilities>> = null, done = false;
  try {
    await saveShownOutline(key, expected.pixelDigest, outline);
    const markSet = await reviewMarkSet(job, project, database, readSource, signal);
    capabilities = await openReviewCapabilities(version.definition, project, readSource, undefined, signal);
    const sessions = capabilities?.sessions ?? new Map<string, never>();
    pool.configure({ jobId, plan: job.plan, markSet, useBrowserSubject: !scope.offlineOnly, reviewDrafts: false,
      capabilitySummaries: [...sessions].map(([id, { setSummary }]) => ({ id, setSummary })) }, ordinal);
    const made = await pool.prepare(ordinal, await projectMethodSourceInput(project, documentRefId, ensureReadPermission), undefined, sessions);
    signal.throwIfAborted();
    if (made.kind === 'mark-error') return [];
    if (made.kind === 'skip') {
      done = true;
      return made.failureJson ? (JSON.parse(made.failureJson) as { failures: readonly string[] }).failures : 'photo-changed';
    }
    if (made.stored) rememberEncodedCandidate(made.record, made.stored);
    done = (await database.stageReviewedMethodCandidate(jobId, failure, made.record)).status === 'updated';
    return done ? null : 'not-saved';
  } finally {
    signal.removeEventListener('abort', stop);
    pool.dispose();
    await capabilities?.close();
    if (!done) await (before ? saveShownOutline(key, expected.pixelDigest, before) : deleteShownOutlines(key, [documentRefId])).catch(() => undefined);
  }
}
