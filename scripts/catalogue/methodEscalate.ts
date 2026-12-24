import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { analyzePhotoForBrandMarks, createBrandMarkLearner, downscaleForBrandMarkLearning } from '@/lib/automation/generalImage/methodBrandMarks';
import { planMethodEscalation, type MethodEngineQueueRequest, type MethodEscalationPlan } from '@/lib/automation/generalImage/methodEscalation';
import { isRecord } from '@/lib/guards';
import type { Size } from '@/lib/marketplace/types';
import { detectOverlayText, type BrandMarkBox } from '@/lib/marketplace/brandMarks';
import { startBrowserColorDecoder, type BrowserColorDecoder } from '../marketplaceBatch/decode';
import { refuseHeldOutPath } from './batchJournal';
import { writeVerified, type MethodRunRow } from './methodRun';
import { decodeSourceSrgbOrRaw } from './rawSource';
import { methodExceptionReport, type MethodExceptionGroup } from './report';
import { namedAccepts } from './reviewPack/report';

export interface MethodEscalationOptions {
  readonly input: string;
  readonly out: string;
  readonly receipt: { readonly methodDigest: string; readonly rows: readonly MethodRunRow[]; readonly brandMarks?: unknown };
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
 * Where the lettering is on each photo, in pixels of the upright original. The run's receipt does not record it, so it
 * is found again on this device, only on an original that is still the one the run read. A word stamped across the whole
 * folder shows only when the photos are compared, so the folder is learned from when a photo alone does not show it.
 */
async function letteringBoxes(input: string, rows: readonly MethodRunRow[], photos: readonly string[], compareFolder: boolean) {
  const found = new Map<string, readonly BrandMarkBox[]>();
  const digests = new Map(rows.map(row => [row.source, row.sourceSha256]));
  let decoder: Promise<BrowserColorDecoder> | undefined;
  const read = async (photo: string) => {
    const bytes = await readFile(join(input, refuseHeldOutPath(photo))).catch(() => null);
    if (!bytes || createHash('sha256').update(bytes).digest('hex') !== digests.get(photo)) return null;
    const decoded = await decodeSourceSrgbOrRaw(bytes, () => decoder ??= startBrowserColorDecoder()).catch(() => null);
    return decoded?.ok ? decoded.source : null;
  };
  try {
    const unclear: string[] = [];
    for (const photo of photos) {
      const image = await read(photo);
      const boxes = image && detectOverlayText(image)?.boxes;
      if (boxes?.length) found.set(photo, boxes);
      else if (image) unclear.push(photo);
    }
    if (!unclear.length || !compareFolder) return found;
    const learner = createBrandMarkLearner({ maxEdge: null });
    for (const { source } of rows) {
      const image = await read(source);
      if (image) learner.add(downscaleForBrandMarkLearning(image));
    }
    const marks = learner.finish();
    for (const photo of unclear) {
      const image = await read(photo);
      const boxes = image && analyzePhotoForBrandMarks(image, marks).overlayText?.boxes;
      if (boxes?.length) found.set(photo, boxes);
    }
    return found;
  } finally { await (await decoder)?.close(); }
}

/**
 * Plans one ordinary engine request per photo whose recommended next step is overlay removal, each under the same cap. This makes no
 * network request and reserves nothing: confirming writes a queue file, and the engine's own command line, with its
 * own live-call flag and limits, is what sends.
 */
export async function escalateMethodRun(options: MethodEscalationOptions): Promise<MethodEscalationOutcome> {
  const { exceptions, groups } = methodExceptionReport(options.receipt.methodDigest, options.receipt.rows, options.target);
  // Nobody pays for a photo that has an accepted picture.
  const accepted = await namedAccepts(options.out);
  const plan = planMethodEscalation(exceptions.filter(exception => exception.recommendedNextStep === 'engine-overlay-text' && !accepted.has(exception.photo.split(sep).join('/'))),
    options.perPhotoCapMicros);
  if (!plan) return { plan, groups, queue: null };
  const followUpHint = 'Nothing was sent: the queue is a list on this computer. Clean each photo yourself or with the image engine first. When running a cleaned photo with --sources, pass --witness-sources with the full set so shared corner marks and captions are still learned, or save marks once with --save-brand-marks and reuse them with --brand-marks FILE.';
  if (!options.yes) return { plan, groups, queue: null, followUpHint };
  const { methodDigest, rows } = options.receipt;
  const input = resolve(options.input);
  const method = resolve(options.method);
  const receipts = new Map(rows.map(row => [row.source, row.execution]));
  const goal = 'Remove the overlay text and stray marks while preserving the product and its original labels. Do not reframe or add graphics.';
  const recorded = (photo: string) => {
    const receipt = receipts.get(photo);
    return isRecord(receipt) && Array.isArray(receipt.failureBoxes) ? receipt.failureBoxes : [];
  };
  const lettering = await letteringBoxes(input, rows, plan.requests.map(request => request.photo).filter(photo => !recorded(photo).length),
    options.receipt.brandMarks !== 'off');
  const requests = plan.requests.map((request): MethodEngineQueueRequest => {
    const boxes: readonly unknown[] = lettering.get(request.photo) ?? recorded(request.photo);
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
