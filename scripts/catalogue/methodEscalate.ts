import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { planMethodEscalation, type MethodEscalationPlan } from '@/lib/automation/generalImage/methodEscalation';
import { methodRunExceptions, writeVerified, type MethodRunRow } from './methodRun';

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
  /** The queue file written for the engine, or null when the plan was only reported. */
  readonly queue: string | null;
}

/**
 * Plans one ordinary engine request per photo that needs a check, each under the same per-photo cap. This makes no
 * network request and reserves nothing: confirming writes a queue file, and the engine's own command line, with its
 * own live-call flag and limits, is what sends.
 */
export async function escalateMethodRun(options: MethodEscalationOptions): Promise<MethodEscalationOutcome> {
  const exceptions = methodRunExceptions(options.receipt.rows);
  const plan = planMethodEscalation(exceptions, options.perPhotoCapMicros);
  if (!plan || !options.yes) return { plan, queue: null };
  const queue = { schema: 'method-engine-queue-v1', methodDigest: options.receipt.methodDigest, recipient: plan.recipient,
    perPhotoCapMicros: plan.perPhotoCapMicros, totalCapMicros: plan.totalCapMicros, sent: 0,
    requests: plan.requests.map(request => ({ ...request, image: join(resolve(options.input), request.photo), goal: options.goal })) };
  const bytes = new TextEncoder().encode(JSON.stringify(queue, null, 2) + '\n');
  const path = join(resolve(options.out), 'engine-queue.json');
  // Exclusive create: a second confirmation never silently replaces a queue someone may already be working through.
  await writeVerified(path, bytes, createHash('sha256').update(bytes).digest('hex'));
  return { plan, queue: path };
}
