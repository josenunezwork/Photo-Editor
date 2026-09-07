import { isExactDataRecord } from '@/lib/automation/guards';
import { creativeCompositionSampleBoundV1 } from '@/lib/automation/agent/creative/regions/regionalCompositionProof';
import { CREATIVE_HALF_BLEND_BOUND_V1 } from '@/lib/automation/agent/creative/regions/regionalPreservationCore';
import type { CreativeAssignmentFrameV1, CreativeAssignmentRegionV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { parseCreativeAssignmentFrameV1, parseCreativeAssignmentRegionV1 } from '@/lib/automation/agent/creativePartner/assignmentValidation';
import { inspectCreativePartnerNativePixelsV1, type CreativePartnerNativePixelsV1, type CreativePartnerProofBufferPoolV1 } from './proofBufferPool';
import { createCreativePartnerTileCoverageV1, creativePartnerTileMatchesV1, CREATIVE_PARTNER_PROOF_TILE_EDGE_V1, type CreativePartnerNativeStorageV1, type CreativePartnerTileRectV1 } from './tileCoverage';

export type CreativePartnerPreservationProfileV1 = 'preserve-unit' | 'preserve-hdr' | 'composition-hdr';
export interface CreativePartnerPreservationTileV1 {
  readonly tile: CreativePartnerTileRectV1;
  readonly reference: CreativePartnerNativePixelsV1;
  /** Parent for preservation; outside treatment for composition. */
  readonly baseline: CreativePartnerNativePixelsV1;
  readonly edited: CreativePartnerNativePixelsV1;
  readonly candidate: CreativePartnerNativePixelsV1;
  /** Accepted alpha8 in canonical top-left rows; polarity is applied exactly once. */
  readonly mask: Uint8Array;
}
export interface CreativePartnerStreamedSummaryV1 {
  readonly frame: CreativeAssignmentFrameV1;
  readonly region: CreativeAssignmentRegionV1;
  readonly profile: CreativePartnerPreservationProfileV1;
  readonly storage: CreativePartnerNativeStorageV1;
  readonly examinedPixels: number;
  readonly examinedChannels: number;
  readonly protectedChannels: number;
  readonly maxError: number;
  readonly maxBound: number;
  /** Numeric evidence correlation only. Never a native/source SHA or publication grant. */
  readonly correlationDigest: string;
}
export type CreativePartnerStreamFailureV1 = 'coverage' | 'carrier' | 'native-values' | 'protected-mismatch' | 'blend-mismatch' | 'stale' | 'cancelled' | 'released';

/** Exhaustive numerical consumer. CP02 must independently bind real role captures, exact display,
 * source/resource witnesses and final publication. This function mints no native proof handle. */
export function createCreativePartnerStreamedPreservationV1(input: Readonly<{
  frame: CreativeAssignmentFrameV1;
  region: CreativeAssignmentRegionV1;
  profile: CreativePartnerPreservationProfileV1;
  storage: CreativePartnerNativeStorageV1;
  pool: CreativePartnerProofBufferPoolV1;
  isCurrent: () => boolean;
  signal: AbortSignal;
}>) {
  const frame = parseCreativeAssignmentFrameV1(input.frame), region = parseCreativeAssignmentRegionV1(input.region);
  const { profile, storage, pool, signal, isCurrent } = input;
  if (!frame || frame.quality !== 'exact' || !region || !['preserve-unit', 'preserve-hdr', 'composition-hdr'].includes(profile)
    || !['rgba8', 'rgba16f-float32'].includes(storage) || frame.attempt.source.documentId !== region.source.documentId
    || frame.attempt.source.width !== region.width || frame.attempt.source.height !== region.height
    || frame.attempt.source.rendererGeneration !== region.source.rendererGeneration) return null;
  const coverage = createCreativePartnerTileCoverageV1(region.width, region.height);
  if (!coverage) return null;
  const maxPixels = Math.min(CREATIVE_PARTNER_PROOF_TILE_EDGE_V1, region.width) * Math.min(CREATIVE_PARTNER_PROOF_TILE_EDGE_V1, region.height);
  const privateBytes = maxPixels * (storage === 'rgba8' ? 17 : 65);
  const lease = pool.reserve(privateBytes);
  if (!lease) return null;
  let frames: CreativePartnerNativePixelsV1[] | null = null;
  let mask: Uint8Array | null = null;
  let failure: CreativePartnerStreamFailureV1 | null = null, finished = false;
  let examinedChannels = 0, protectedChannels = 0, maxError = 0, maxBound = 0;
  let first = 0x811c9dc5, second = 0x9e3779b9;
  const hashValue = (value: number) => { first = Math.imul(first ^ value, 0x01000193); second = Math.imul(second ^ value, 0x85ebca6b); };
  const metadata = JSON.stringify({ domain: 'cp-numerical-tiles-v2', wordEncoding: 'little-endian-u32', frame, region, profile, storage, edge: CREATIVE_PARTNER_PROOF_TILE_EDGE_V1 });
  for (let i = 0; i < metadata.length; i += 1) hashValue(metadata.charCodeAt(i));
  const release = () => { frames = null; mask = null; signal.removeEventListener('abort', onAbort); pool.release(lease); };
  const fail = (reason: CreativePartnerStreamFailureV1): false => { failure ??= reason; coverage.invalidate(); release(); return false; };
  const onAbort = () => { fail('cancelled'); };
  const current = (): boolean => {
    if (failure || finished) return false;
    try {
      const sourceCurrent = isCurrent();
      // A host currentness read may synchronously trigger cancellation or resource disposal.
      if (failure || finished) return false;
      if (signal.aborted) return fail('cancelled');
      if (!pool.isCurrent(lease)) return fail('released');
      return sourceCurrent || fail('stale');
    } catch { return fail('stale'); }
  };
  try {
    if (!current()) return null;
    signal.addEventListener('abort', onAbort, { once: true });
    frames = Array.from({ length: 4 }, () => storage === 'rgba8' ? new Uint8Array(maxPixels * 4) : new Float32Array(maxPixels * 4));
    mask = new Uint8Array(maxPixels);
  } catch { release(); return null; }
  return Object.freeze({
    next: () => current() ? coverage.next() : null,
    consume(value: CreativePartnerPreservationTileV1): boolean {
      if (!current() || !frames || !mask) return false;
      try {
        const tile = coverage.next();
        if (!tile || !isExactDataRecord(value) || Object.keys(value).length !== 6 || !creativePartnerTileMatchesV1(value.tile, tile)) return fail('coverage');
        const pixels = tile.width * tile.height, colorBytes = pixels * (storage === 'rgba8' ? 4 : 16);
        const sources = [value.reference, value.baseline, value.edited, value.candidate];
        for (let role = 0; role < 4; role += 1) {
          const source = inspectCreativePartnerNativePixelsV1(sources[role], storage);
          if (!source || source.byteLength !== colorBytes) return fail('carrier');
          if (storage === 'rgba8') Uint8Array.prototype.set.call(frames[role]!, new Uint8Array(source.buffer, source.byteOffset, colorBytes));
          else Float32Array.prototype.set.call(frames[role]!, new Float32Array(source.buffer, source.byteOffset, colorBytes / 4));
        }
        const accepted = inspectCreativePartnerNativePixelsV1(value.mask, 'rgba8');
        if (!accepted || accepted.byteLength !== pixels) return fail('carrier');
        mask.set(new Uint8Array(accepted.buffer, accepted.byteOffset, pixels));
        const [reference, baseline, edited, candidate] = frames;
        const divisor = storage === 'rgba8' ? 255 : 1, maximum = profile === 'preserve-unit' ? 1 : 16;
        for (let y = 0; y < tile.height; y += 1) {
          for (let x = 0; x < tile.width; x += 1) {
            const alpha8 = mask[(tile.height - 1 - y) * tile.width + x]!;
            const q = (region.polarity === 'protect-inside' ? 255 - alpha8 : alpha8) / 255;
            for (let channel = 0; channel < 4; channel += 1) {
              const index = (y * tile.width + x) * 4 + channel;
              const r = reference![index]! / divisor, b = baseline![index]! / divisor, e = edited![index]! / divisor, c = candidate![index]! / divisor;
              if (!Number.isFinite(r) || !Number.isFinite(b) || !Number.isFinite(e) || !Number.isFinite(c)
                || r < 0 || r > maximum || b < 0 || b > maximum || e < 0 || e > maximum || c < 0 || c > maximum
                || channel === 3 && (r !== 1 || b !== 1 || e !== 1 || c !== 1)) return fail('native-values');
              const outside = profile === 'composition-hdr' ? b : r;
              if (q === 0) {
                protectedChannels += 1;
                if (c !== outside || profile !== 'composition-hdr' && b !== r) return fail('protected-mismatch');
              } else {
                const bound = storage === 'rgba8' ? 1 / 255 : profile === 'preserve-unit' ? CREATIVE_HALF_BLEND_BOUND_V1 : creativeCompositionSampleBoundV1(outside, e, storage);
                const error = Math.abs(c - (outside + q * (e - outside)));
                maxError = Math.max(maxError, error); maxBound = Math.max(maxBound, bound);
                if (error > bound) return fail('blend-mismatch');
              }
              examinedChannels += 1;
            }
          }
        }
        // Include deterministic placement and every byte of the private accepted carriers.
        hashValue(tile.index); hashValue(tile.width); hashValue(tile.height);
        for (const data of frames) {
          const words = new DataView(data.buffer, data.byteOffset, colorBytes);
          // Every accepted byte remains covered, four at a time. This correlation is not SHA.
          for (let i = 0; i < colorBytes; i += 4) hashValue(words.getUint32(i, true));
        }
        for (let i = 0; i < pixels; i += 1) hashValue(mask[i]!);
        if (!current()) return false;
        return coverage.accept(tile) || fail('coverage');
      } catch { return fail('carrier'); }
    },
    finish(): CreativePartnerStreamedSummaryV1 | null {
      if (!current() || !coverage.complete() || examinedChannels !== region.width * region.height * 4) { if (!failure && !finished) fail('coverage'); return null; }
      const report = Object.freeze({ frame, region, profile, storage, examinedPixels: coverage.examinedPixels(), examinedChannels, protectedChannels,
        maxError, maxBound, correlationDigest: `cp-numerical-tiles-v2:${first >>> 0}:${second >>> 0}` });
      finished = true; release(); return report;
    },
    dispose() { if (!finished) fail('released'); else release(); },
    snapshot: () => Object.freeze({ failure, finished, examinedPixels: coverage.examinedPixels(), examinedChannels, privateBytes: frames === null ? 0 : privateBytes }),
  });
}
