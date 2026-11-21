import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { planMethodEscalation, type MethodEscalationPlan } from '@/lib/automation/generalImage/methodEscalation';
import { writeVerified, type MethodRunRow } from './methodRun';
import { methodExceptionReport, type MethodExceptionGroup } from './report';

export interface MethodEscalationOptions {
  readonly input: string;
  readonly out: string;
  readonly receipt: { readonly methodDigest: string; readonly rows: readonly MethodRunRow[] };
  /** The engine request each photo would become is described by the method's own name. */
  readonly goal: string;
  readonly perPhotoCapMicros: number;
  /** Without it the plan is only reported; with it the planned requests are written to the engine queue file. */
  readonly yes: boolean;
}
export interface MethodEscalationOutcome {
  readonly plan: MethodEscalationPlan | null;
  readonly groups: readonly MethodExceptionGroup[];
  /** The queue file written for the engine, or null when the plan was only reported. */
  readonly queue: string | null;
}

/**
 * Plans one ordinary engine request per photo whose recommended next step is overlay removal, each under the same cap. This makes no
 * network request and reserves nothing: confirming writes a queue file, and the engine's own command line, with its
 * own live-call flag and limits, is what sends.
 */
export async function escalateMethodRun(options: MethodEscalationOptions): Promise<MethodEscalationOutcome> {
  const { exceptions, groups } = methodExceptionReport(options.receipt.methodDigest, options.receipt.rows);
  const plan = planMethodEscalation(exceptions.filter(exception => exception.recommendedNextStep === 'engine-overlay-text'),
    options.perPhotoCapMicros);
  if (!plan || !options.yes) return { plan, groups, queue: null };
  const goal = 'Remove the overlay text while preserving the product and its original labels. Then apply this look. ' + options.goal;
  const queue = { schema: 'method-engine-queue-v1', methodDigest: options.receipt.methodDigest, recipient: plan.recipient,
    perPhotoCapMicros: plan.perPhotoCapMicros, totalCapMicros: plan.totalCapMicros, sent: 0,
    requests: plan.requests.map(request => ({ ...request, image: join(resolve(options.input), request.photo), goal })) };
  const bytes = new TextEncoder().encode(JSON.stringify(queue, null, 2) + '\n');
  const path = join(resolve(options.out), 'engine-queue.json');
  // Exclusive create: a second confirmation never silently replaces a queue someone may already be working through.
  await writeVerified(path, bytes, createHash('sha256').update(bytes).digest('hex'));
  return { plan, groups, queue: path };
}
