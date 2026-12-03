import { isRecord } from '@/lib/guards';
import type { ToneAnchorDiagnostic } from '@/lib/marketplace/toneAnchorEvidence';
import type { DecodedSource } from '../marketplaceBatch/decode';
import { cutout, measure, type CutoutCandidate, type Measurement } from './consistency';
import { applyAnchorTone, extractToneAnchors, planAnchorToneMatch, type AnchorToneAdjustment, type ToneAnchorEvidence } from './toneMatch';

export function measureHardwareTone(source: DecodedSource, matte = cutout(source), measurement = measure(source, matte),
  diagnose?: (data: ToneAnchorDiagnostic) => void) {
  return extractToneAnchors({
    ...source,
    subjectAlpha: measurement.subject ? matte.alpha : null,
    backdrop: source.alphaInput ? undefined : {
      uniformFraction: measurement.background.uniformFraction,
      cleanSweep: matte.sweep?.cleanSweep,
    },
  }, diagnose);
}

export function renderHardwareTone(source: DecodedSource, matte: CutoutCandidate, measurement: Measurement, adjustment: AnchorToneAdjustment) {
  if (!measurement.subject || (adjustment.identity && (!adjustment.backdrop || adjustment.backdrop.identity))) return source.rgba;
  const backdrop = adjustment.independentBackdrop
    ? adjustment.backdrop && !adjustment.backdrop.identity
    : adjustment.wbSource.includes('backdrop') || adjustment.expSources.includes('backdrop');
  const cleanSweep = backdrop && !source.alphaInput
    ? matte.sweep?.cleanSweep ?? Uint8Array.from(matte.alpha, value => Number(value < 8))
    : undefined;
  return applyAnchorTone(source.rgba, source.width, matte.alpha, adjustment, cleanSweep);
}

export const NO_HARDWARE_EVIDENCE: ToneAnchorEvidence = { frameKind: 'unverified', anchors: [], bodyRgb: null };

export function hardwareToneReceipt(plan: ReturnType<typeof planAnchorToneMatch>, newClippedPixels: number | null = null) {
  return { ...plan.receipt, setConsistencySummary: { ...plan.receipt.setConsistencySummary, newClippedPixels } };
}

const unit = (number: unknown): number is number => typeof number === 'number' && number >= 0 && number <= 1;
const positive = (number: unknown, max: number): number is number => typeof number === 'number' && number > 0 && number <= max;

export function isAnchorEvidence(value: unknown): value is ToneAnchorEvidence {
  if (!isRecord(value) || !Array.isArray(value.anchors)) return false;
  if (value.frameKind === 'unverified') return value.anchors.length === 0 && value.bodyRgb === null && value.excludedRegions === undefined;
  if (value.frameKind !== 'product' || !Array.isArray(value.bodyRgb) || value.bodyRgb.length !== 3 || !value.bodyRgb.every(unit)) return false;
  const kinds = new Set<string>();
  for (const anchor of value.anchors) {
    if (!isRecord(anchor) || (anchor.kind !== 'backdrop' && anchor.kind !== 'hardware' && anchor.kind !== 'compact-hardware'
      && anchor.kind !== 'neutral-hardware' && anchor.kind !== 'glint')
      || kinds.has(anchor.kind) || anchor.canWb !== true || typeof anchor.canExp !== 'boolean'
      || (anchor.kind !== 'hardware' && anchor.kind !== 'neutral-hardware'
        && anchor.canExp !== (anchor.kind === 'backdrop' || anchor.kind === 'compact-hardware'))
      || !Number.isSafeInteger(anchor.pixels) || !positive(anchor.pixels, 360_000) || !positive(anchor.luminance, 1)
      || !Array.isArray(anchor.neutralRgb) || anchor.neutralRgb.length !== 3 || !anchor.neutralRgb.every(channel => positive(channel, 3))) return false;
    kinds.add(anchor.kind);
  }
  return Array.isArray(value.excludedRegions) && value.excludedRegions.every(region =>
    Array.isArray(region) && region.length === 4 && region.every(unit) && region[0] < region[2] && region[1] < region[3]);
}
