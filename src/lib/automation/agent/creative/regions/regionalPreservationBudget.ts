/** ADR 0076 first-production CPU evidence envelope; GPU/History admission is separate. */
import { SUBJECT_WORKING_MAX_PIXELS } from '@/lib/selection/subjectMask';
export const CREATIVE_MAX_SOURCE_PIXELS_V1 = SUBJECT_WORKING_MAX_PIXELS;
export const CREATIVE_MAX_PROOF_BYTES_V1 = 512 * 1024 * 1024;

/**
 * `.codex/cp2-runtime-and-capabilities.md` § 10 S1, tier one: the streamed
 * whole-photo path alone is admitted above
 * `CREATIVE_MAX_SOURCE_PIXELS_V1`, because it is the only measured path whose retention does not
 * scale with the source at all — the CP10 carrier census recorded 0 B/px retained and charges the
 * pool ceiling instead (see `CREATIVE_PROOF_PATH_TERMS_V1` below). Every other path still holds
 * whole frames per pixel, so each keeps the 3 MP cap and refuses above it.
 *
 * This is a resource admission ceiling, not a support claim. What is qualified — maximum dimension,
 * operation family, backend and session/History load — is declared by the release registry
 * (`capabilityRelease.ts`) from the receipts in `experiments/cp10/native-product-report.md`.
 */
export const CREATIVE_STREAMED_SOURCE_PIXELS_V1 = 24_000_000;

/**
 * The streamed whole-photo proof holds no full-resolution CPU frame at all: it leases bounded tiles
 * from `createCreativePartnerProofBufferPoolV1`, which refuses any limit above
 * `CREATIVE_PARTNER_PROOF_WORKING_BYTES_V1`. That pool ceiling is therefore a provable upper bound on
 * the path's working set, and it is what the streamed term charges. The value is restated here rather
 * than imported because `resourceAdmission.ts` already imports `CREATIVE_MAX_PROOF_BYTES_V1` from this
 * module; `regionalPreservationBudget.test.ts` pins the two to the same number so they cannot drift.
 */
const CREATIVE_STREAMED_WORKING_BYTES_V1 = 128 * 1024 * 1024;

/**
 * Which proof path is asking. Each name owns its own retention term, because the paths do not retain
 * remotely the same thing: the region registry holds four caller frames plus four detached clones,
 * while the streamed whole-photo proof holds no full frame at all.
 *
 * - `region-registry-proof` — `provePreservation`/`proveComposition`: four native frames in, four
 *   detached clones retained, plus the approved alpha plane and its clone.
 * - `region-carrier-proof` — `proveCreativePartnerNativeGraphV1`'s copied-raster branch.
 * - `masked-stage-proof` — `proveCreativePartnerMaskedGraphV1`'s ordered masked stages.
 * - `frozen-protection` — freezing an independent reference and proving against it.
 * - `single-frame-capture` — one native frame plus its detached hash copy.
 * - `bounded-sample-capture` — a bounded sRGB composite sample, never a native carrier.
 * - `whole-photo-stream` — bounded tile leases only.
 * - `conservative-default` — the pre-measurement blanket term, for callers with no receipt.
 */
export type CreativePreservationProofPathV1 = 'region-registry-proof' | 'region-carrier-proof'
  | 'masked-stage-proof' | 'frozen-protection' | 'single-frame-capture' | 'bounded-sample-capture'
  | 'whole-photo-stream' | 'conservative-default';

/**
 * `carriers` counts full-resolution native frames simultaneously reachable on the path; `planeBytes`
 * counts per-pixel byte planes (masks, alpha, native-normalized copies); `fixedBytes` is a size-
 * independent working reservation.
 *
 * Every measured term comes from the CP10 carrier census
 * (`experiments/cp10/nativeProductAccounting.ts` + `measureCreativeProofPathV1`, receipts under
 * `experiments/cp10/receipts/`), which walks each path with the real
 * adapter, Compositor and compiler and reports the peak simultaneously reachable carrier bytes.
 * The carrier slope was identical on both backends, so each shape is structural rather than one run's
 * artifact. Charged terms take the measured carrier count and round the measured plane bytes up to
 * the next multiple of four; callers add their own fixed safety margin on top.
 *
 * `region-registry-proof` and `conservative-default` deliberately keep the pre-measurement blanket
 * term (measured 8*C + 2): nothing on those paths needs the headroom, and loosening a fail-closed
 * budget that nothing is blocked on would be a change without a reason.
 */
const CREATIVE_PROOF_PATH_TERMS_V1 = new Map<CreativePreservationProofPathV1,
  Readonly<{ carriers: number; planeBytes: number; fixedBytes: number }>>([
  // Measured 8*C + 2 B/px (float 130, RGBA8 34). Kept at the blanket term.
  ['region-registry-proof', Object.freeze({ carriers: 9, planeBytes: 13, fixedBytes: 0 })],
  ['conservative-default', Object.freeze({ carriers: 9, planeBytes: 13, fixedBytes: 0 })],
  // Measured 6*C + 6 B/px (float 102, RGBA8 30).
  ['region-carrier-proof', Object.freeze({ carriers: 6, planeBytes: 8, fixedBytes: 0 })],
  // Measured 5*C + 15 B/px (float 95 at both 2000x1500 and 1400x1050, RGBA8 35).
  ['masked-stage-proof', Object.freeze({ carriers: 5, planeBytes: 16, fixedBytes: 0 })],
  // Measured 9*C + 7 B/px (float 151 at 1400x1050, RGBA8 43 at 2000x1500).
  ['frozen-protection', Object.freeze({ carriers: 9, planeBytes: 8, fixedBytes: 0 })],
  // Measured 3*C B/px (float 48, RGBA8 12): the captured frame and its detached hash copy.
  ['single-frame-capture', Object.freeze({ carriers: 3, planeBytes: 4, fixedBytes: 0 })],
  // Measured 4 B/px on both backends: one full-resolution sRGB sample, no native carrier.
  ['bounded-sample-capture', Object.freeze({ carriers: 0, planeBytes: 8, fixedBytes: 0 })],
  // Measured 0 B/px retained; 9,240,576 B allocated at 3 MP float, none surviving the next collection.
  ['whole-photo-stream', Object.freeze({ carriers: 0, planeBytes: 0, fixedBytes: CREATIVE_STREAMED_WORKING_BYTES_V1 })],
]);

/**
 * How large a source each path may be asked to prove. Only the streamed whole-photo path carries the
 * raised S1 tier; naming it here rather than at the call sites means a new path is capped at 3 MP by
 * construction, and a path that starts retaining full frames cannot inherit the tier by accident.
 */
export function creativePreservationSourcePixelCapV1(path: CreativePreservationProofPathV1): number {
  return path === 'whole-photo-stream' ? CREATIVE_STREAMED_SOURCE_PIXELS_V1 : CREATIVE_MAX_SOURCE_PIXELS_V1;
}

/** Call BEFORE capturing any native carrier. Unknown retained scratch or an unknown path must refuse. */
export function creativePreservationAllocationBudgetV1(
  width: number,
  height: number,
  storage: 'rgba16f-float32' | 'rgba8',
  additionalRetainedBytes: number,
  path: CreativePreservationProofPathV1,
): Readonly<{ allowed: boolean; requiredBytes: number; limitBytes: number }> {
  const refused = Object.freeze({ allowed: false, requiredBytes: 0, limitBytes: CREATIVE_MAX_PROOF_BYTES_V1 });
  if (![width, height].every(value => Number.isSafeInteger(value) && value > 0)) return refused;
  if (!Number.isSafeInteger(additionalRetainedBytes) || additionalRetainedBytes < 0) return refused;
  if (storage !== 'rgba16f-float32' && storage !== 'rgba8') return refused;
  const term = CREATIVE_PROOF_PATH_TERMS_V1.get(path);
  if (!term) return refused;
  if (width * height > creativePreservationSourcePixelCapV1(path)) return refused;
  const carrierBytesPerPixel = storage === 'rgba16f-float32' ? 16 : 4;
  const requiredBytes = width * height * (term.carriers * carrierBytesPerPixel + term.planeBytes) + term.fixedBytes + additionalRetainedBytes;
  if (!Number.isSafeInteger(requiredBytes)) return refused;
  return Object.freeze({ allowed: requiredBytes <= CREATIVE_MAX_PROOF_BYTES_V1, requiredBytes, limitBytes: CREATIVE_MAX_PROOF_BYTES_V1 });
}
