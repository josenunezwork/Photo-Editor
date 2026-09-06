import type { CreativeReferenceAdmissionInputV1, CreativeReferenceAdmissionPortV1, CreativeReferenceAdmissionResultV1 } from './creativeSessionTypes';
import { creativeCounterIsValidV1, creativeIdentifierIsValidV1 } from './creativeSessionValidation';

/** Match the existing brief's transient source/decode allowance; no durable grant. */
export const CREATIVE_REFERENCE_SOURCE_BYTES_V1 = 8 * 1024 * 1024;
export const CREATIVE_REFERENCE_DECODED_BYTES_V1 = 8 * 1024 * 1024;

function admittedDimensions(width: number, height: number): boolean {
  return Number.isSafeInteger(width) && Number.isSafeInteger(height)
    && width > 0 && height > 0 && width * height * 4 <= CREATIVE_REFERENCE_DECODED_BYTES_V1;
}

/** Header inspection precedes any decode allocation. Every async exit re-fences selection. */
export async function admitCreativeLocalReferenceV1(
  input: CreativeReferenceAdmissionInputV1,
  port: CreativeReferenceAdmissionPortV1,
): Promise<CreativeReferenceAdmissionResultV1> {
  let release: (() => void) | null = null;
  const stale = () => input.signal.aborted || !input.isCurrent();
  const discard = () => {
    const dispose = release;
    release = null;
    dispose?.();
  };
  try {
    if (stale()) return { code: 'refused', reason: 'cancelled' };
    if (!creativeIdentifierIsValidV1(input.referenceId)
      || !creativeCounterIsValidV1(input.generation)
      || input.blob.size < 1 || input.blob.size > CREATIVE_REFERENCE_SOURCE_BYTES_V1) {
      return { code: 'refused', reason: 'capacity-refused' };
    }
    const mime = input.blob.type;
    if (mime !== 'image/png' && mime !== 'image/jpeg' && mime !== 'image/webp') {
      return { code: 'refused', reason: 'invalid-input' };
    }
    const dimensions = await port.inspect(input.blob);
    if (stale()) return { code: 'refused', reason: 'cancelled' };
    if (!admittedDimensions(dimensions.width, dimensions.height)) return { code: 'refused', reason: 'capacity-refused' };
    const decoded = await port.decode(input.blob, input.signal);
    release = decoded.release;
    if (stale()) {
      discard();
      return { code: 'refused', reason: 'cancelled' };
    }
    if (decoded.width !== dimensions.width || decoded.height !== dimensions.height) {
      discard();
      return { code: 'refused', reason: 'invalid-input' };
    }
    const sha256 = await port.digest(input.blob);
    if (stale() || !/^[a-f0-9]{64}$/.test(sha256)) {
      discard();
      return { code: 'refused', reason: stale() ? 'cancelled' : 'invalid-input' };
    }
    return Object.freeze({
      code: 'admitted',
      reference: Object.freeze({
        id: input.referenceId, generation: input.generation, sha256,
        width: dimensions.width, height: dimensions.height, byteLength: input.blob.size,
        decodedByteLength: dimensions.width * dimensions.height * 4, mime,
      }),
      release: discard,
    });
  } catch {
    try { discard(); } catch { return { code: 'refused', reason: 'invalid-input' }; }
    return { code: 'refused', reason: input.signal.aborted ? 'cancelled' : 'invalid-input' };
  }
}
