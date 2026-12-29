import type { AutomationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { rememberEncodedCandidate } from '@/lib/automation/project/jobs/projectMethodCandidateCodec';
import { ProjectMethodBatchPool } from '@/lib/automation/project/jobs/projectMethodBatchPool';
import { projectMethodSourceInput, type ProjectMethodReadPermission } from '@/lib/automation/project/jobs/projectMethodSourceReader';
import { isMethodOutlineFailure, methodShownOutlineDigest } from '@/lib/automation/project/jobs/heldOutlineReceipt';
import { parseHexBackgroundColor } from '@/lib/selection/subjectBackgroundFill';
import { upsampleAlpha8Bilinear } from '@/lib/selection/subjectMattePreparation';
import { outlineBeside, readShownOutline, saveShownOutline, type ShownOutline, type ShownOutlineKey } from '@/lib/library/shownOutlineStore';
import type { LibraryProject } from '@/lib/library/types';
import type { ProjectMethodSourceReader } from './projectMethodFlow';
import { openShowProduct, type ShowProductSession } from './showProductSession';
import { heldReviewPhoto, heldReviewRow, openReviewCapabilities, reviewMarkSet, type ReviewStillHeld } from './projectMethodReviewResolve';

export interface ShownPhotoInput {
  readonly jobId: string;
  readonly ordinal: number;
  readonly documentRefId: string;
  readonly project: LibraryProject;
  readonly database: Pick<AutomationJobsDatabase, 'load' | 'listItems' | 'readProjectMethodMarkSetJson' | 'stageReviewedMethodCandidate' | 'updateReviewedMethodFailure' | 'storeHeldMethodDraft'>;
  readonly readSource: ProjectMethodSourceReader;
  readonly signal: AbortSignal;
}

const keyOf = ({ project, documentRefId }: ShownPhotoInput): ShownOutlineKey =>
  ({ projectId: project.id, projectCreatedAt: project.createdAt, photoId: documentRefId });

export interface OpenHeldPhoto {
  readonly session: ShowProductSession;
  /** The outline a person showed for this photo before, on the session's copy: the one to go on from. */
  readonly shown: Uint8Array | null;
  /** Keeps an outline the device found, never over one the person showed since. */
  readonly beside: ReturnType<typeof outlineBeside>;
}

/** Opens a held photo until `signal` ends it. Null when it moved on or changed; throws when its file cannot be read. */
export async function openHeldPhoto(input: ShownPhotoInput): Promise<OpenHeldPhoto | null> {
  const held = await heldReviewPhoto(input, methodShownOutlineDigest);
  if (!held) return null;
  const shown = await readShownOutline(keyOf(input), held.expected), { definition } = held.version;
  const background = definition.schema === 'general-image-method-v6' && definition.artifact.helpers.some(({ op }) => op === 'background-fill') ? definition.artifact.targetProfile.background : null;
  const session = await openShowProduct(held.source, background === null ? null : parseHexBackgroundColor(background), input.signal);
  const { width, height } = session.photo;
  return { session, beside: outlineBeside(keyOf(input), held.expected.pixelDigest, shown), shown: !shown ? null : shown.width === width && shown.height === height ? shown.alpha
    : upsampleAlpha8Bilinear(shown.alpha, shown.width, shown.height, width, height).map(v => v >= 128 ? 255 : 0) };
}

/** Stores the outline with the photo at once, so that it is there tomorrow even if the look never gets to run today. */
export async function keepShownOutline(input: ShownPhotoInput, outline: ShownOutline): Promise<void> {
  const held = await heldReviewRow(input, methodShownOutlineDigest);
  if (held) await saveShownOutline(keyOf(input), held.expected.pixelDigest, outline);
}

/**
 * Makes a photo with a kept outline again with the run's own look and all its checks, in the worker that makes every photo
 * of a run. `null`: it went on to Ready to keep. Else the photo stays held, and its outline waits to be gone on from. When
 * the outline holds and something else is left, the photo is held for that from now on, with that reason's own answers.
 */
export async function runWithShownOutline(input: ShownPhotoInput & { readonly ensureReadPermission: ProjectMethodReadPermission }): Promise<ReviewStillHeld | null> {
  const { jobId, ordinal, documentRefId, project, database, readSource, signal, ensureReadPermission } = input;
  const held = await heldReviewRow(input, methodShownOutlineDigest);
  if (!held) return 'moved-on';
  const { job, version, scope, failure } = held;
  const pool = new ProjectMethodBatchPool(1), stop = () => pool.dispose(signal.reason);
  signal.addEventListener('abort', stop, { once: true });
  let capabilities: Awaited<ReturnType<typeof openReviewCapabilities>> = null;
  try {
    const markSet = await reviewMarkSet(job, project, database, readSource, signal);
    capabilities = await openReviewCapabilities(version.definition, project, readSource, undefined, signal);
    const sessions = capabilities?.sessions ?? new Map<string, never>();
    pool.configure({ jobId, plan: job.plan, markSet, useBrowserSubject: !scope.offlineOnly, reviewDrafts: false,
      capabilitySummaries: [...sessions].map(([id, { setSummary }]) => ({ id, setSummary })) }, ordinal);
    const made = await pool.prepare(ordinal, await projectMethodSourceInput(project, documentRefId, ensureReadPermission), undefined, sessions);
    signal.throwIfAborted();
    if (made.kind === 'mark-error') return [];
    if (made.kind === 'skip') {
      const { failureJson, heldPicture } = made;
      if (!failureJson) return 'photo-changed';
      const { failures } = JSON.parse(failureJson) as { failures: readonly string[] };
      if (!isMethodOutlineFailure(failures)) {
        const stored = await database.updateReviewedMethodFailure(jobId, ordinal, 'shown-outline', failure, failureJson, made.reason).catch(() => null);
        if (stored?.status === 'updated' && heldPicture) await database.storeHeldMethodDraft(jobId, ordinal, failureJson, heldPicture).catch(() => false);
      }
      return failures;
    }
    if (made.stored) rememberEncodedCandidate(made.record, made.stored);
    return (await database.stageReviewedMethodCandidate(jobId, failure, made.record)).status === 'updated' ? null : 'not-saved';
  } finally {
    signal.removeEventListener('abort', stop);
    pool.dispose();
    await capabilities?.close();
  }
}
