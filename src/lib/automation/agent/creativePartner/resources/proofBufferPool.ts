import { CREATIVE_PARTNER_PROOF_WORKING_BYTES_V1 } from './resourceAdmission';
import type { CreativePartnerNativeStorageV1 } from './tileCoverage';

export type CreativePartnerNativePixelsV1 = Float32Array | Uint8Array;
export interface CreativePartnerBufferLeaseV1 { readonly token: object; readonly byteLength: number; }
export interface CreativePartnerProofBufferPoolV1 {
  reserve(byteLength: number): CreativePartnerBufferLeaseV1 | null;
  release(lease: CreativePartnerBufferLeaseV1): boolean;
  isCurrent(lease: CreativePartnerBufferLeaseV1): boolean;
  snapshot(): Readonly<{ limitBytes: number; reservedBytes: number; peakReservedBytes: number; leases: number; limitLeases: number; disposed: boolean }>;
  dispose(): void;
}
// Bounds reservation metadata as well as pixel bytes when callers request tiny leases.
const MAX_LEASES = 256;
const typedPrototype = Object.getPrototypeOf(Uint8Array.prototype) as object;
const bufferGetter = Object.getOwnPropertyDescriptor(typedPrototype, 'buffer')!.get!;
const byteLengthGetter = Object.getOwnPropertyDescriptor(typedPrototype, 'byteLength')!.get!;
const byteOffsetGetter = Object.getOwnPropertyDescriptor(typedPrototype, 'byteOffset')!.get!;
/** Intrinsic getters reject forged own byteLength/buffer metadata, subclasses and shared aliases. */
export function inspectCreativePartnerNativePixelsV1(value: unknown, storage: CreativePartnerNativeStorageV1): Readonly<{
  pixels: CreativePartnerNativePixelsV1; buffer: ArrayBuffer; byteLength: number; byteOffset: number;
}> | null {
  try {
    const prototype = storage === 'rgba16f-float32' ? Float32Array.prototype : storage === 'rgba8' ? Uint8Array.prototype : null;
    if (!prototype || !ArrayBuffer.isView(value) || Object.getPrototypeOf(value) !== prototype) return null;
    const buffer: unknown = Reflect.apply(bufferGetter, value, []);
    const byteLength: unknown = Reflect.apply(byteLengthGetter, value, []);
    const byteOffset: unknown = Reflect.apply(byteOffsetGetter, value, []);
    if (!(buffer instanceof ArrayBuffer) || typeof byteLength !== 'number' || byteLength < 1 || typeof byteOffset !== 'number') return null;
    return Object.freeze({ pixels: value as CreativePartnerNativePixelsV1, buffer, byteLength, byteOffset });
  } catch { return null; }
}
/** A shared byte-reservation pool. Owners retain/reuse buffers privately and release after dropping them.
 * Reservations are accounting, not RSS measurements; the pool exposes no mutable buffer aliases. */
export function createCreativePartnerProofBufferPoolV1(limitBytes = CREATIVE_PARTNER_PROOF_WORKING_BYTES_V1): CreativePartnerProofBufferPoolV1 | null {
  if (!Number.isSafeInteger(limitBytes) || limitBytes < 1 || limitBytes > CREATIVE_PARTNER_PROOF_WORKING_BYTES_V1) return null;
  const leases = new Map<CreativePartnerBufferLeaseV1, number>();
  let reservedBytes = 0, peakReservedBytes = 0, disposed = false;
  return Object.freeze({
    reserve(byteLength: number) {
      if (disposed || leases.size >= MAX_LEASES || !Number.isSafeInteger(byteLength) || byteLength < 1 || byteLength > limitBytes - reservedBytes) return null;
      const lease = Object.freeze({ token: Object.freeze({}), byteLength });
      leases.set(lease, byteLength); reservedBytes += byteLength; peakReservedBytes = Math.max(peakReservedBytes, reservedBytes);
      return lease;
    },
    release(lease: CreativePartnerBufferLeaseV1) {
      const bytes = leases.get(lease);
      if (bytes === undefined) return false;
      leases.delete(lease); reservedBytes -= bytes; return true;
    },
    isCurrent: (lease: CreativePartnerBufferLeaseV1) => !disposed && leases.has(lease),
    snapshot: () => Object.freeze({ limitBytes, reservedBytes, peakReservedBytes, leases: leases.size, limitLeases: MAX_LEASES, disposed }),
    dispose() { disposed = true; leases.clear(); reservedBytes = 0; },
  });
}
