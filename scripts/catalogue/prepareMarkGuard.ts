import {
  analyzePhotoForBrandMarks, buildLocalMethodMarkEvidence, createBrandMarkLearner, detectOverlayText, downscaleForBrandMarkLearning,
  type BrandMarkSet,
} from '@/lib/automation/generalImage/methodBrandMarks';
import { applyCapabilityExclusionMask, validateLocalMethodMarkEvidence, type ValidatedLocalMethodMark } from '@/lib/automation/generalImage/methodLocalSubject';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { proposeDetachedCornerMarks, type BrandMarkBox, type BrandMarkRaster } from '@/lib/marketplace/brandMarks';
import { decodeSource, decodeSourceSrgb, startBrowserColorDecoder } from '../marketplaceBatch/decode';
import { hash } from './identity';

// Bound into the render fingerprint of every row prepared from a cleaned source.
export const PREPARE_MARK_CLEAN_REVISION = 'prepare-mark-clean-v2';
// The mark boxes are the ink bounds; the padding takes in the antialiased edge.
const MARK_MASK_PADDING_PX = 2;

export interface PrepareMarkFinding {
  readonly stage: 'mark' | 'qc';
  readonly reason: 'vendor-mark-present' | 'vendor-mark-removed' | 'overlay-text' | 'source-mark-check-unavailable';
  readonly blocking: boolean;
  readonly evidence: unknown;
}

export interface CleanSourceResult {
  /** The cleaned PNG, or null when the source is used as it is. */
  readonly bytes: Uint8Array | null;
  readonly cleanedSha256: string | null;
  readonly toneInput?: 'original';
  /** The finding that decides the row: the removal record, or the blocking reason the row stays held. */
  readonly finding: PrepareMarkFinding | null;
  readonly findings: readonly PrepareMarkFinding[];
  /** Pixels the clean may have written, kept in memory for proof and never written to a receipt. */
  readonly grownMask?: Uint8Array;
}

const NOTHING_TO_CLEAN: CleanSourceResult = { bytes: null, cleanedSha256: null, finding: null, findings: [] };

export function isPrepareMarkFinding(entry: { stage: string; reason: string }): boolean {
  return (entry.stage === 'mark' && (entry.reason === 'vendor-mark-present' || entry.reason === 'vendor-mark-removed'))
    || (entry.stage === 'qc' && (entry.reason === 'overlay-text' || entry.reason === 'source-mark-check-unavailable'));
}

function markMask(photo: BrandMarkRaster, boxes: readonly BrandMarkBox[]): Uint8Array {
  const mask = new Uint8Array(photo.width * photo.height);
  for (const box of boxes) {
    const x0 = Math.max(0, box.x - MARK_MASK_PADDING_PX), x1 = Math.min(photo.width, box.x + box.width + MARK_MASK_PADDING_PX);
    const y0 = Math.max(0, box.y - MARK_MASK_PADDING_PX), y1 = Math.min(photo.height, box.y + box.height + MARK_MASK_PADDING_PX);
    for (let y = y0; y < y1; y++) mask.fill(1, y * photo.width + x0, y * photo.width + x1);
  }
  return mask;
}

function boxInsidePadded(inner: BrandMarkBox, outer: BrandMarkBox): boolean {
  return inner.x >= outer.x - MARK_MASK_PADDING_PX && inner.y >= outer.y - MARK_MASK_PADDING_PX
    && inner.x + inner.width <= outer.x + outer.width + MARK_MASK_PADDING_PX
    && inner.y + inner.height <= outer.y + outer.height + MARK_MASK_PADDING_PX;
}

type TemplatePixelCheck = { readonly ok: true; readonly changedPixels: number }
  | { readonly ok: false; readonly detail: string };

// Template validation proves the ink; this independent check protects nearby product detail at native resolution.
function verifyTemplateFallbackPixels(photo: BrandMarkRaster, mark: ValidatedLocalMethodMark, mask: Uint8Array): TemplatePixelCheck {
  const { width, height, rgba } = photo;
  const { cleanedRgba, box, ink, fillRgb } = mark;
  const count = width * height;
  if (!cleanedRgba || cleanedRgba.length !== count * 4 || rgba.length !== count * 4
    || mask.length !== count || ink.length !== box.width * box.height) return { ok: false, detail: 'invalid-buffer-length' };
  const changed = new Uint8Array(count);
  const indices: number[] = [];
  for (let i = 0; i < count; i++) {
    const p = i * 4;
    if (rgba[p] === cleanedRgba[p] && rgba[p + 1] === cleanedRgba[p + 1]
      && rgba[p + 2] === cleanedRgba[p + 2] && rgba[p + 3] === cleanedRgba[p + 3]) continue;
    if (!mask[i]) return { ok: false, detail: 'outside-learned-mask' };
    changed[i] = 1;
    indices.push(i);
  }
  if (!indices.length) return { ok: false, detail: 'no-changed-pixels' };
  for (const i of indices) {
    const x = i % width, y = Math.floor(i / width);
    for (let ny = Math.max(0, y - 3); ny <= Math.min(height - 1, y + 3); ny++) {
      for (let nx = Math.max(0, x - 3); nx <= Math.min(width - 1, x + 3); nx++) {
        const ni = ny * width + nx, p = ni * 4;
        if (changed[ni]) continue;
        if (nx >= box.x && nx < box.x + box.width && ny >= box.y && ny < box.y + box.height
          && ink[(ny - box.y) * box.width + nx - box.x]) continue;
        if (rgba[p + 3]! >= 250 && Math.max(Math.abs(rgba[p]! - fillRgb[0]),
          Math.abs(rgba[p + 1]! - fillRgb[1]), Math.abs(rgba[p + 2]! - fillRgb[2])) <= 14) continue;
        return { ok: false, detail: 'neighborhood-product-contact' };
      }
    }
  }
  return { ok: true, changedPixels: indices.length };
}

/** Counts of the template fallback, summed by the guard across in-process and worker cleans. */
export interface PrepareMarkFallbackTally {
  reached: number;
  applied: number;
  readonly refusals: Record<string, number>;
}

/** One clean handed to a worker process: the source bytes and the set's learned marks (null below three photos). */
export interface CleanSourceJob {
  readonly bytes: Uint8Array;
  readonly marks: BrandMarkSet | null;
}

/** A worker's answer: the result and its fallback counts, or a request that the coordinator clean it (browser decode). */
export type CleanSourceOutcome =
  | { readonly result: CleanSourceResult; readonly tally: PrepareMarkFallbackTally }
  | { readonly needsBrowserDecode: true };

/** Runs a clean somewhere else; null means it could not (the guard then cleans in-process). */
export type CleanSourceOffload = (job: CleanSourceJob) => Promise<CleanSourceOutcome | null>;

function emptyTally(): PrepareMarkFallbackTally { return { reached: 0, applied: 0, refusals: {} }; }

function needsBrowserDecode(reason: string): boolean { return /requires-browser|16-bit-unsupported/u.test(reason); }

function unavailable(reason: unknown): CleanSourceResult {
  const finding: PrepareMarkFinding = { stage: 'qc', reason: 'source-mark-check-unavailable', blocking: true, evidence: reason };
  return { bytes: null, cleanedSha256: null, finding, findings: [finding] };
}

function detect(photo: BrandMarkRaster, marks: BrandMarkSet | null) {
  const analysis = marks && analyzePhotoForBrandMarks(photo, marks);
  const overlay = analysis ? analysis.overlayText : detectOverlayText(photo);
  const learned = analysis?.mark ?? null;
  const detached = marks ? proposeDetachedCornerMarks(photo) : [];
  const markEvidence = {
    ...(learned ? { learned: { box: learned.box, corner: learned.corner, templateId: learned.template } } : {}),
    ...(detached.length ? { detached } : {}),
  };
  const boxes = [...(learned ? [learned.box] : []), ...detached.map(item => item.box)];
  return { overlay, learned, detached, boxes, markEvidence };
}

function findings({ overlay, boxes, markEvidence }: ReturnType<typeof detect>, extra: Record<string, unknown> = {}): PrepareMarkFinding[] {
  const found: PrepareMarkFinding[] = [];
  if (boxes.length) found.push({ stage: 'mark', reason: 'vendor-mark-present', blocking: true, evidence: { ...markEvidence, ...extra } });
  if (overlay) found.push({ stage: 'qc', reason: 'overlay-text', blocking: true, evidence: overlay });
  return found;
}

/**
 * Erases corner vendor marks only where the exclusion guard or a template with an independent neighbourhood
 * check proves they sit on plain backdrop away from the product. The cleaned raster must show no learned, detached
 * or overlay mark at all. Anything else returns the blocking findings the photo is held for.
 * Pure given the decoded photo and the learned marks, so it runs the same in the coordinator or a worker process.
 */
async function cleanDecodedSource(photo: BrandMarkRaster, marks: BrandMarkSet | null, tally: PrepareMarkFallbackTally): Promise<CleanSourceResult> {
  const found = detect(photo, marks);
  if (!found.boxes.length && !found.overlay) return NOTHING_TO_CLEAN;
  // Overlay text is not a corner mark; a photo carrying it is never cleaned here.
  if (found.overlay) {
    const held = findings(found);
    return { bytes: null, cleanedSha256: null, finding: held[held.length - 1]!, findings: held };
  }
  const outcome = applyCapabilityExclusionMask(photo, markMask(photo, found.boxes));
  if (!outcome.ok || !outcome.applied) {
    const primaryReason = outcome.ok ? 'not-applied' : outcome.reason;
    const learned = found.learned;
    if (outcome.ok || (primaryReason !== 'capability-mask-touched-product' && primaryReason !== 'capability-mask-not-on-plain-background')
      || !marks || !learned || !found.detached.every(item => boxInsidePadded(item.box, learned.box))) {
      const held = findings(found, { boxes: found.boxes, guardOutcome: primaryReason });
      return { bytes: null, cleanedSha256: null, finding: held[0]!, findings: held };
    }
    tally.reached++;
    const refuse = (reason: string, guardOutcome: string = primaryReason, extra: Record<string, unknown> = {}): CleanSourceResult => {
      tally.refusals[reason] = (tally.refusals[reason] ?? 0) + 1;
      const held = findings(found, { boxes: found.boxes, guardOutcome, primaryGuardOutcome: primaryReason, templateFallbackRefusal: reason, ...extra });
      return { bytes: null, cleanedSha256: null, finding: held[0]!, findings: held };
    };
    const digest = hash(photo.rgba);
    const raw = await buildLocalMethodMarkEvidence(photo, marks, digest);
    if (!raw?.mark) return refuse('no-mark-evidence');
    const validated = validateLocalMethodMarkEvidence(photo, digest, raw);
    if (!validated.ok) return refuse(validated.reason);
    if (validated.overlayText !== null) return refuse('overlay-text');
    if (raw.mark.touchesProduct !== false) return refuse('touches-product');
    const mark = validated.mark;
    if (!mark?.cleanedRgba) return refuse(!mark ? 'no-validated-mark' : mark.hasUnexplainedInk ? 'unexplained-ink'
      : !mark.onPlainBackground ? 'not-on-plain-background' : 'no-cleaned-rgba');
    const fallbackMask = markMask(photo, [learned.box]);
    const pixelCheck = verifyTemplateFallbackPixels(photo, mark, fallbackMask);
    if (!pixelCheck.ok) return refuse('template-fallback-product-contact', 'template-fallback-product-contact', { templateFallbackDetail: pixelCheck.detail });
    const cleaned = { width: photo.width, height: photo.height, rgba: mark.cleanedRgba };
    const residual = detect(cleaned, marks);
    if (residual.boxes.length || residual.overlay) return refuse('residual-after-clean', 'residual-after-clean', {
      maskedPixels: pixelCheck.changedPixels,
      residual: { ...residual.markEvidence, ...(residual.overlay ? { overlay: residual.overlay } : {}) },
    });
    const cleanedBytes = encodeRgba8Png({ width: cleaned.width, height: cleaned.height, data: cleaned.rgba });
    const cleanedSha256 = hash(cleanedBytes);
    tally.applied++;
    const finding: PrepareMarkFinding = {
      stage: 'mark', reason: 'vendor-mark-removed', blocking: false,
      evidence: { ...found.markEvidence, boxes: found.boxes, maskedPixels: pixelCheck.changedPixels,
        guardOutcome: 'template-fallback-applied', primaryGuardOutcome: primaryReason, cleanedSha256 },
    };
    return { bytes: cleanedBytes, cleanedSha256, finding, findings: [finding], grownMask: fallbackMask, toneInput: 'original' };
  }
  const cleaned = { width: photo.width, height: photo.height, rgba: outcome.cleanedRgba };
  const residual = detect(cleaned, marks);
  if (residual.boxes.length || residual.overlay) {
    const held = findings(found, {
      boxes: found.boxes, maskedPixels: outcome.maskedPixels, guardOutcome: 'residual-after-clean',
      residual: { ...residual.markEvidence, ...(residual.overlay ? { overlay: residual.overlay } : {}) },
    });
    return { bytes: null, cleanedSha256: null, finding: held[0]!, findings: held };
  }
  const cleanedBytes = encodeRgba8Png({ width: cleaned.width, height: cleaned.height, data: cleaned.rgba });
  const cleanedSha256 = hash(cleanedBytes);
  const finding: PrepareMarkFinding = {
    stage: 'mark', reason: 'vendor-mark-removed', blocking: false,
    evidence: { ...found.markEvidence, boxes: found.boxes, maskedPixels: outcome.maskedPixels, guardOutcome: 'applied', cleanedSha256 },
  };
  return { bytes: cleanedBytes, cleanedSha256, finding, findings: [finding], grownMask: outcome.grownMask };
}

/**
 * The worker side of cleanSource: CPU decode only. A source that needs the browser colour decoder is handed back,
 * because that decoder belongs to the coordinator's guard.
 */
export async function cleanSourceInWorker(job: CleanSourceJob): Promise<CleanSourceOutcome> {
  const decoded = decodeSource(job.bytes);
  if (!decoded.ok && needsBrowserDecode(decoded.reason)) return { needsBrowserDecode: true };
  const tally = emptyTally();
  const result = decoded.ok ? await cleanDecodedSource(decoded.source, job.marks, tally) : unavailable(decoded.reason);
  return { result, tally };
}

export function createPrepareMarkGuard(photoCount: number) {
  const learner = photoCount >= 3 ? createBrandMarkLearner({ maxEdge: null }) : null;
  let decoder: ReturnType<typeof startBrowserColorDecoder> | undefined;
  let marks: BrandMarkSet | null = null;
  const tally = emptyTally();
  const addTally = (delta: PrepareMarkFallbackTally) => {
    tally.reached += delta.reached;
    tally.applied += delta.applied;
    for (const [reason, count] of Object.entries(delta.refusals)) tally.refusals[reason] = (tally.refusals[reason] ?? 0) + count;
  };
  // In-process cleans share one fallback decoder; no two photos may use it simultaneously.
  let local: Promise<unknown> = Promise.resolve();
  async function decode(bytes: Uint8Array) {
    const direct = decodeSource(bytes);
    if (direct.ok || !needsBrowserDecode(direct.reason)) return direct;
    return decodeSourceSrgb(bytes, () => decoder ??= startBrowserColorDecoder());
  }
  const cleanInProcess = (bytes: Uint8Array): Promise<CleanSourceResult> => {
    const next = local.then(async () => {
      const result = await decode(bytes);
      return result.ok ? cleanDecodedSource(result.source, marks, tally) : unavailable(result.reason);
    });
    local = next.catch(() => undefined);
    return next;
  };
  return {
    stats() { return { reached: tally.reached, applied: tally.applied, refusals: { ...tally.refusals } }; },
    async learn(loadSources: AsyncIterable<Uint8Array>) {
      if (!learner) return;
      for await (const bytes of loadSources) {
        const result = await decode(bytes);
        if (result.ok) learner.add(downscaleForBrandMarkLearning(result.source));
      }
      marks = learner.finish();
    },
    async inspect(bytes: Uint8Array): Promise<PrepareMarkFinding[]> {
      const result = await decode(bytes);
      if (!result.ok) return [{ stage: 'qc', reason: 'source-mark-check-unavailable', blocking: true, evidence: result.reason }];
      return findings(detect(result.source, marks));
    },
    /**
     * See cleanDecodedSource. With `offload`, the clean runs there (a slot's worker process) and only falls back to
     * this process, serialized behind the shared decoder, when the worker cannot answer or needs the browser decoder.
     */
    async cleanSource(bytes: Uint8Array, offload?: CleanSourceOffload): Promise<CleanSourceResult> {
      if (offload) {
        const outcome = await offload({ bytes, marks });
        if (outcome && 'result' in outcome) {
          addTally(outcome.tally);
          return outcome.result;
        }
      }
      return cleanInProcess(bytes);
    },
    async close() {
      await decoder?.then(value => value.close(), () => undefined);
    },
  };
}
