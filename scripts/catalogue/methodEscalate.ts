import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { planMethodEscalation, type MethodEngineQueueRequest, type MethodEscalationPlan } from '@/lib/automation/generalImage/methodEscalation';
import { isRecord } from '@/lib/guards';
import type { Size } from '@/lib/marketplace/types';
import { writeVerified, type MethodRunRow } from './methodRun';
import { methodExceptionReport, type MethodExceptionGroup } from './report';

export interface MethodEscalationOptions {
  readonly input: string;
  readonly out: string;
  readonly receipt: { readonly methodDigest: string; readonly rows: readonly MethodRunRow[] };
  readonly method: string;
  readonly target?: Size;
  readonly perPhotoCapMicros: number;
  /** Without it the plan is only reported; with it the planned requests are written to the engine queue file. */
  readonly yes: boolean;
}
export interface MethodEscalationOutcome {
  readonly plan: MethodEscalationPlan | null;
  readonly groups: readonly MethodExceptionGroup[];
  /** The queue file written for the engine, or null when the plan was only reported. */
  readonly queue: string | null;
  readonly followUpHint?: string;
}

/**
 * Plans one ordinary engine request per photo whose recommended next step is overlay removal, each under the same cap. This makes no
 * network request and reserves nothing: confirming writes a queue file, and the engine's own command line, with its
 * own live-call flag and limits, is what sends.
 */
export async function escalateMethodRun(options: MethodEscalationOptions): Promise<MethodEscalationOutcome> {
  const { exceptions, groups } = methodExceptionReport(options.receipt.methodDigest, options.receipt.rows, options.target);
  const plan = planMethodEscalation(exceptions.filter(exception => exception.recommendedNextStep === 'engine-overlay-text'),
    options.perPhotoCapMicros);
  if (!plan) return { plan, groups, queue: null };
  const followUpHint = 'When running a cleaned photo with --sources, pass --witness-sources with the full set so shared corner marks and captions are still learned, or save marks once with --save-brand-marks and reuse them with --brand-marks FILE.';
  if (!options.yes) return { plan, groups, queue: null, followUpHint };
  const { methodDigest, rows } = options.receipt;
  const input = resolve(options.input);
  const method = resolve(options.method);
  const receipts = new Map(rows.map(row => [row.source, row.execution]));
  const goal = 'Remove the overlay text and stray marks while preserving the product and its original labels. Do not reframe or add graphics.';
  const requests = plan.requests.map((request): MethodEngineQueueRequest => {
    const receipt = receipts.get(request.photo);
    const boxes = isRecord(receipt) && Array.isArray(receipt.failureBoxes) ? receipt.failureBoxes : [];
    const failureBoxes = boxes.flatMap(box => {
      if (!isRecord(box)) return [];
      const { x, y, width, height } = box;
      return typeof x === 'number' && Number.isSafeInteger(x) && x >= 0
        && typeof y === 'number' && Number.isSafeInteger(y) && y >= 0
        && typeof width === 'number' && Number.isSafeInteger(width) && width > 0
        && typeof height === 'number' && Number.isSafeInteger(height) && height > 0 ? [{ x, y, width, height }] : [];
    });
    return { ...request, image: join(input, request.photo), goal, method, methodDigest,
      ...(failureBoxes.length ? { failureBoxes } : {}), then: { command: 'method run', sources: [request.photo] } };
  });
  const queue = { schema: 'method-engine-queue-v1', methodDigest, recipient: plan.recipient,
    perPhotoCapMicros: plan.perPhotoCapMicros, totalCapMicros: plan.totalCapMicros, sent: 0, requests };
  const bytes = new TextEncoder().encode(JSON.stringify(queue, null, 2) + '\n');
  const path = join(resolve(options.out), 'engine-queue.json');
  // Exclusive create: a second confirmation never silently replaces a queue someone may already be working through.
  await writeVerified(path, bytes, createHash('sha256').update(bytes).digest('hex'));
  return { plan, groups, queue: path, followUpHint };
}
