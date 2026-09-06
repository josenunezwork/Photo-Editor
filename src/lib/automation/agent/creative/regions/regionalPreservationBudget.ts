/** ADR 0076 first-production CPU evidence envelope; GPU/History admission is separate. */
export const CREATIVE_MAX_SOURCE_PIXELS_V1 = 3_000_000;
export const CREATIVE_MAX_PROOF_BYTES_V1 = 512 * 1024 * 1024;

/** Call BEFORE capturing any native carrier. Unknown retained scratch must refuse. */
export function creativePreservationAllocationBudgetV1(
  width: number,
  height: number,
  storage: 'rgba16f-float32' | 'rgba8',
  additionalRetainedBytes: number,
): Readonly<{ allowed: boolean; requiredBytes: number; limitBytes: number }> {
  const refused = Object.freeze({ allowed: false, requiredBytes: 0, limitBytes: CREATIVE_MAX_PROOF_BYTES_V1 });
  if (![width, height].every(value => Number.isSafeInteger(value) && value > 0)) return refused;
  if (width * height > CREATIVE_MAX_SOURCE_PIXELS_V1 || !Number.isSafeInteger(additionalRetainedBytes) || additionalRetainedBytes < 0) return refused;
  if (storage !== 'rgba16f-float32' && storage !== 'rgba8') return refused;
  const carrierBytesPerPixel = storage === 'rgba16f-float32' ? 16 : 4;
  // Four native frames + four detached proof copies + source-alpha carrier.
  // Mask: four canonical/retained/resolved/proof byte planes, Float32 upload,
  // RGBA8 readback and one native-normalized byte plane = 13 bytes/pixel.
  const requiredBytes = width * height * (9 * carrierBytesPerPixel + 13) + additionalRetainedBytes;
  if (!Number.isSafeInteger(requiredBytes)) return refused;
  return Object.freeze({ allowed: requiredBytes <= CREATIVE_MAX_PROOF_BYTES_V1, requiredBytes, limitBytes: CREATIVE_MAX_PROOF_BYTES_V1 });
}
