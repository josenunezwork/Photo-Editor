import {
  analyzePhotoForBrandMarks, createBrandMarkLearner, detectOverlayText, downscaleForBrandMarkLearning,
  type BrandMarkSet,
} from '@/lib/automation/generalImage/methodBrandMarks';
import { applyCapabilityExclusionMask } from '@/lib/automation/generalImage/methodLocalSubject';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { proposeDetachedCornerMarks, type BrandMarkBox, type BrandMarkRaster } from '@/lib/marketplace/brandMarks';
import { decodeSource, decodeSourceSrgb, startBrowserColorDecoder } from '../marketplaceBatch/decode';
import { hash } from './identity';

// Bound into the render fingerprint of every row prepared from a cleaned source.
export const PREPARE_MARK_CLEAN_REVISION = 'prepare-mark-clean-v1';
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

export function createPrepareMarkGuard(photoCount: number) {
  const learner = photoCount >= 3 ? createBrandMarkLearner({ maxEdge: null }) : null;
  let decoder: ReturnType<typeof startBrowserColorDecoder> | undefined;
  let marks: BrandMarkSet | null = null;
  async function decode(bytes: Uint8Array) {
    const direct = decodeSource(bytes);
    if (direct.ok || !/requires-browser|16-bit-unsupported/u.test(direct.reason)) return direct;
    return decodeSourceSrgb(bytes, () => decoder ??= startBrowserColorDecoder());
  }
  function detect(photo: BrandMarkRaster) {
    const analysis = marks && analyzePhotoForBrandMarks(photo, marks);
    const overlay = analysis ? analysis.overlayText : detectOverlayText(photo);
    const learned = analysis?.mark ?? null;
    const detached = marks ? proposeDetachedCornerMarks(photo) : [];
    const markEvidence = {
      ...(learned ? { learned: { box: learned.box, corner: learned.corner, templateId: learned.template } } : {}),
      ...(detached.length ? { detached } : {}),
    };
    const boxes = [...(learned ? [learned.box] : []), ...detached.map(item => item.box)];
    return { overlay, boxes, markEvidence };
  }
  function findings({ overlay, boxes, markEvidence }: ReturnType<typeof detect>, extra: Record<string, unknown> = {}): PrepareMarkFinding[] {
    const found: PrepareMarkFinding[] = [];
    if (boxes.length) found.push({ stage: 'mark', reason: 'vendor-mark-present', blocking: true, evidence: { ...markEvidence, ...extra } });
    if (overlay) found.push({ stage: 'qc', reason: 'overlay-text', blocking: true, evidence: overlay });
    return found;
  }
  return {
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
      return findings(detect(result.source));
    },
    /**
     * Erases corner vendor marks only where the host exclusion guard proves they sit on plain backdrop away from the
     * product, and only when the cleaned raster then shows no learned, detached or overlay mark at all. Anything else
     * returns the blocking findings the photo is held for.
     */
    async cleanSource(bytes: Uint8Array): Promise<CleanSourceResult> {
      const result = await decode(bytes);
      if (!result.ok) {
        const finding: PrepareMarkFinding = { stage: 'qc', reason: 'source-mark-check-unavailable', blocking: true, evidence: result.reason };
        return { bytes: null, cleanedSha256: null, finding, findings: [finding] };
      }
      const photo = result.source;
      const found = detect(photo);
      if (!found.boxes.length && !found.overlay) return NOTHING_TO_CLEAN;
      // Overlay text is not a corner mark; a photo carrying it is never cleaned here.
      if (found.overlay) {
        const held = findings(found);
        return { bytes: null, cleanedSha256: null, finding: held[held.length - 1]!, findings: held };
      }
      const outcome = applyCapabilityExclusionMask(photo, markMask(photo, found.boxes));
      if (!outcome.ok || !outcome.applied) {
        const held = findings(found, { boxes: found.boxes, guardOutcome: outcome.ok ? 'not-applied' : outcome.reason });
        return { bytes: null, cleanedSha256: null, finding: held[0]!, findings: held };
      }
      const cleaned = { width: photo.width, height: photo.height, rgba: outcome.cleanedRgba };
      const residual = detect(cleaned);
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
    },
    async close() {
      await decoder?.then(value => value.close(), () => undefined);
    },
  };
}
