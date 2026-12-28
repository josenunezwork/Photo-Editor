import type { CreativePartnerAcceptedMaskV1 } from '@/lib/automation/agent/creative/creativePartnerNativePorts';
import type { CreativeAssignmentRefusedV1, CreativeAssignmentRegionV1, CreativeAssignmentSourceV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { creativePreservationAllocationBudgetV1 } from '@/lib/automation/agent/creative/regions/regionalPreservationBudget';
import { recordCreativeAssignmentRefusalV1 } from '@/lib/automation/agent/creativePartner/refusalDiagnostics';

export interface ReviewedRegionCoverageV1 {
  readonly code: 'coverage';
  readonly width: number;
  readonly height: number;
  readonly coordinate: 'top-left';
  readonly alpha8: Uint8Array;
  readonly coveredPixels: number;
  readonly sourcePixels: number;
}
export interface AcceptedRegionInspectionV1 {
  isCurrent(): boolean;
  /** One detached presentation copy per inspection; never an execution resource. */
  copyCoverage(): ReviewedRegionCoverageV1 | CreativeAssignmentRefusedV1;
  release(): void;
}
export interface MeasurableRegionInspectionV1 extends AcceptedRegionInspectionV1 {
  /** The part at so many points of the photo, for measuring it. It reads only these, so it is as quick on the largest photo. */
  sampleCoverage(width: number, height: number): Uint8Array | null;
}
interface Capture {
  readonly mask: CreativePartnerAcceptedMaskV1;
  readonly source: CreativeAssignmentSourceV1;
  readonly anchor: object;
  readonly storage: 'rgba16f-float32' | 'rgba8';
}

/** One inspection and one preview allocation, retired before any native work enters. */
export function createReviewedRegionInspectionV1(ports: Readonly<{
  capture: (region: CreativeAssignmentRegionV1, source: CreativeAssignmentSourceV1) => Capture | null;
  beforeWork: () => void;
}>) {
  let current: AcceptedRegionInspectionV1 | null = null;
  let working = 0;
  const capture = (region: CreativeAssignmentRegionV1, source: CreativeAssignmentSourceV1): Capture | null => {
    try { return ports.capture(region, source); } catch { return null; }
  };
  const retire = () => { const previous = current; current = null; previous?.release(); ports.beforeWork(); };
  return {
    retire,
    sync<A extends unknown[], R>(action: (...args: A) => R): (...args: A) => R {
      return (...args) => {
        working++;
        try { retire(); return action(...args); }
        finally { working--; }
      };
    },
    work<A extends unknown[], R>(action: (...args: A) => Promise<R>): (...args: A) => Promise<R> {
      return async (...args) => {
        working++;
        try { retire(); return await action(...args); }
        finally { working--; }
      };
    },
    inspect(region: CreativeAssignmentRegionV1, source: CreativeAssignmentSourceV1): MeasurableRegionInspectionV1 | CreativeAssignmentRefusedV1 {
      retire();
      if (working) return { code: 'refused', reason: 'busy' };
      let captured = capture(region, source);
      if (!captured) return { code: 'refused', reason: 'stale-region' };
      // Retain the canonical native descriptor, never the caller's potentially mutable object.
      let binding: CreativeAssignmentRegionV1 | null = captured.mask.region;
      let copied = false;
      const isCurrent = () => {
        if (!captured || !binding || working) return false;
        const live = capture(binding, captured.source);
        return !!live && live.mask === captured.mask && live.source === captured.source && live.anchor === captured.anchor;
      };
      const inspection: MeasurableRegionInspectionV1 = Object.freeze({
        isCurrent,
        sampleCoverage(across: number, down: number) {
          if (!isCurrent() || !captured) return null;
          const { alpha8, region: { width, height } } = captured.mask, out = new Uint8Array(across * down);
          for (let y = 0; y < down; y++) {
            const row = Math.floor((y + 0.5) * height / down) * width;
            for (let x = 0; x < across; x++) out[y * across + x] = alpha8[row + Math.floor((x + 0.5) * width / across)]!;
          }
          return out;
        },
        copyCoverage() {
          if (!isCurrent() || !captured) return { code: 'refused' as const, reason: 'stale-region' as const };
          if (copied) return { code: 'refused' as const, reason: 'busy' as const };
          const { mask, storage } = captured;
          const { width, height } = mask.region;
          const sourcePixels = width * height;
          if (!creativePreservationAllocationBudgetV1(width, height, storage,
            4 * sourcePixels + 32 * 1024 * 1024 + 589824, 'conservative-default').allowed) {
            return { code: 'refused' as const, reason: 'capacity' as const };
          }
          copied = true;
          try {
            const scale = Math.min(1, 256 / Math.max(width, height));
            const previewWidth = Math.max(1, Math.floor(width * scale));
            const previewHeight = Math.max(1, Math.floor(height * scale));
            const alpha8 = new Uint8Array(previewWidth * previewHeight);
            let coveredPixels = 0;
            for (let y = 0; y < previewHeight; y++) {
              const top = Math.floor(y * height / previewHeight), bottom = Math.floor((y + 1) * height / previewHeight);
              for (let x = 0; x < previewWidth; x++) {
                const left = Math.floor(x * width / previewWidth), right = Math.floor((x + 1) * width / previewWidth);
                let total = 0;
                for (let row = top; row < bottom; row++) for (let column = left; column < right; column++) {
                  const alpha = mask.alpha8[row * width + column]!;
                  total += alpha;
                  if (alpha !== 0) coveredPixels++;
                }
                alpha8[y * previewWidth + x] = Math.round(total / ((bottom - top) * (right - left)));
              }
            }
            return Object.freeze({ code: 'coverage' as const, width: previewWidth, height: previewHeight,
              coordinate: 'top-left' as const, alpha8, coveredPixels, sourcePixels });
          } catch { return { code: 'refused' as const, reason: recordCreativeAssignmentRefusalV1('region-inspection', 'internal-failure' as const) }; }
        },
        release() { captured = null; binding = null; if (current === inspection) current = null; },
      });
      current = inspection;
      return inspection;
    },
  };
}
