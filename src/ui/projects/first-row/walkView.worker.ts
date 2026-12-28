import { finishLocalMethodReview } from '@/lib/automation/generalImage/methodLocalRunner';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { readProjectMethodPlan } from '@/lib/automation/project/jobs/projectMethodPlan';
import { walkView, type WalkViewReply, type WalkViewRequest } from './walkView';

/**
 * Makes the picture of one result for the look-through. It reads the draft itself, so its planes never reach the
 * page, and finishes it with the same step and the same checks as Keep. `readMethodCandidate` has verified the draft.
 */
async function view(jobId: string, ordinal: number): Promise<Omit<WalkViewReply, 'ordinal'>> {
  const [record, { job }] = await Promise.all([automationJobsDatabase.readMethodCandidate(jobId, ordinal), automationJobsDatabase.loadItemWithJob(jobId, ordinal)]);
  if (!record || !job) return { payloadDigest: '', result: null };
  const { candidate, receipt, payloadDigest } = record;
  if (!candidate.deferredRaster) return { payloadDigest, result: { kind: 'full', record: { candidate: walkView(candidate) } } };
  const { version: { definition }, proof } = await readProjectMethodPlan(job.plan);
  if (definition.schema !== 'general-image-method-v6') return { payloadDigest, result: null };
  const parameters = Object.fromEntries(definition.parameters.map(({ name, default: value }) => [name, proof.parameters[name] ?? value]));
  const finished = await finishLocalMethodReview(candidate, receipt, definition.artifact.checks, parameters);
  return { payloadDigest, result: finished.status === 'needs-check' ? { kind: 'needs-check', receipt: finished.receipt }
    : { kind: 'full', record: { candidate: walkView(finished.candidate) } } };
}

globalThis.addEventListener('message', async ({ data: { jobId, ordinal } }: MessageEvent<WalkViewRequest>) => {
  const made = await view(jobId, ordinal).catch(() => ({ payloadDigest: '', result: null }));
  const planes = made.result?.kind === 'full' ? [made.result.record.candidate.preview, made.result.record.candidate.source] : [];
  const buffers = [...new Set(planes.map(plane => plane.rgba.buffer))].filter(buffer => buffer instanceof ArrayBuffer);
  globalThis.postMessage({ ordinal, ...made } satisfies WalkViewReply, { transfer: buffers });
});
