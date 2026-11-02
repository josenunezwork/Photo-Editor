import { sha256Bytes } from '@/lib/automation/core/digest';
import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeGeneralImagePixels } from './pixels';
import { parseGeneralImageNativeAdjustmentBaseRequest, parseGeneralImageNativeAdjustmentBaseAttestation, parseGeneralImageNativeAdjustmentBaseConsumeRequest, parseGeneralImageNativeAdjustmentBaseConsumption } from './nativeAdjustmentStepProtocol';
import type { GeneralImageNativeAdjustmentBaseRequest, GeneralImageNativeAdjustmentBaseAttestation, GeneralImageNativeAdjustmentBaseConsumeRequest, GeneralImageNativeAdjustmentBaseConsumption, GeneralImageNativeAdjustmentBaseAdmission, GeneralImageNativeAdjustmentBaseWitness } from './nativeAdjustmentStepTypes';

const attestations = new WeakMap<GeneralImageNativeAdjustmentBaseAttestation, object>();
const consumptions = new WeakMap<GeneralImageNativeAdjustmentBaseConsumption, object>();
const witnesses = new WeakMap<GeneralImageNativeAdjustmentBaseWitness, { consumed: boolean }>();
const same = (left: unknown, right: unknown): boolean => canonicalStableJson(left, { maxDepth: 12, maxNodes: 3000, maxStringCodeUnits: 400000, maxUtf8Bytes: 1000000 }) === canonicalStableJson(right, { maxDepth: 12, maxNodes: 3000, maxStringCodeUnits: 400000, maxUtf8Bytes: 1000000 });
function admitted<T>(value: T | null): T { if (!value) throw new Error('The image worker returned an invalid native attestation.'); return value; }

/** The paired transport supplies these two closed endpoints; raw parsed receipts acquire no private issuance. */
export function createGeneralImageNativeAdjustmentClient(request: (path: string, body: unknown, signal: AbortSignal) => Promise<unknown>) {
  const owner = {};
  return {
    async attestNativeAdjustmentBase(input: GeneralImageNativeAdjustmentBaseRequest, signal: AbortSignal): Promise<GeneralImageNativeAdjustmentBaseAttestation> {
      const sent = admitted(parseGeneralImageNativeAdjustmentBaseRequest(input));
      const result = admitted(parseGeneralImageNativeAdjustmentBaseAttestation(await request('native-adjustment/attest-base', sent, signal)));
      for (const key of Object.keys(sent) as (keyof typeof sent)[]) if (key !== 'candidate' && !same(sent[key], result[key])) throw new Error('The image worker returned a substituted native attestation.');
      if (signal.aborted) throw new DOMException('Native attestation cancelled.', 'AbortError');
      attestations.set(result, owner); return result;
    },
    async consumeNativeAdjustmentBase(input: GeneralImageNativeAdjustmentBaseConsumeRequest, signal: AbortSignal): Promise<GeneralImageNativeAdjustmentBaseConsumption> {
      const sent = admitted(parseGeneralImageNativeAdjustmentBaseConsumeRequest(input));
      const result = admitted(parseGeneralImageNativeAdjustmentBaseConsumption(await request('native-adjustment/consume-base', sent, signal)));
      for (const key of Object.keys(sent) as (keyof typeof sent)[]) if (!same(sent[key], result[key])) throw new Error('The image worker returned a substituted native consumption.');
      if (signal.aborted) throw new DOMException('Native attestation cancelled.', 'AbortError');
      consumptions.set(result, owner); return result;
    },
  };
}

/** Private network issuance, exact pixels and the retained footprint jointly admit one local staging witness. */
export async function admitGeneralImageNativeAdjustmentBaseWitness(input: GeneralImageNativeAdjustmentBaseAdmission): Promise<GeneralImageNativeAdjustmentBaseWitness | null> {
  if (!Object.hasOwn(input, 'protectionMask') || !Object.hasOwn(input, 'footprint')) return null;
  const { attestation, consumption, footprint, source, protectionMask } = input;
  const maskShape = { required: ['id', 'name', 'role', 'width', 'height', 'rgbaBase64'] };
  for (const mask of [protectionMask, footprint]) {
    if (mask === null) continue;
    const record = readExactDataRecord(mask, maskShape);
    if (!record || typeof record.id !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(record.id) || typeof record.name !== 'string' || record.name.trim().length === 0 || record.name.length > 256 || record.role !== 'mask') return null;
  }
  const owner = attestations.get(attestation);
  if (!owner || owner !== consumptions.get(consumption)) return null;
  attestations.delete(attestation); consumptions.delete(consumption);
  const bindingKeys = ['version', 'purpose', 'taskId', 'intentEpoch', 'attestationId', 'selectionRevision', 'scopeDigest'] as const;
  if (bindingKeys.some(key => attestation[key] !== consumption[key])) return null;
  const sourceSnapshot = Object.freeze({ ...source }); const permissionSnapshot = protectionMask ? Object.freeze({ ...protectionMask }) : null;
  const footprintSnapshot = footprint ? Object.freeze({ ...footprint }) : null; const pixels = Object.freeze({ ...input.pixels });
  const signal = input.signal; const isCurrent = input.isCurrent;
  const current = () => !signal?.aborted && isCurrent() && Date.now() < attestation.expiresAt
    && input.pixels.width === pixels.width && input.pixels.height === pixels.height && input.pixels.rgbaBase64 === pixels.rgbaBase64
    && source.width === sourceSnapshot.width && source.height === sourceSnapshot.height && source.rgbaBase64 === sourceSnapshot.rgbaBase64
    && (!protectionMask || permissionSnapshot !== null && protectionMask.width === permissionSnapshot.width && protectionMask.height === permissionSnapshot.height && protectionMask.rgbaBase64 === permissionSnapshot.rgbaBase64)
    && (!footprint || footprintSnapshot !== null && footprint.width === footprintSnapshot.width && footprint.height === footprintSnapshot.height && footprint.rgbaBase64 === footprintSnapshot.rgbaBase64);
  if (!current()) return null;
  const original = decodeGeneralImagePixels(sourceSnapshot); const candidate = decodeGeneralImagePixels(pixels);
  const permission = permissionSnapshot ? decodeGeneralImagePixels(permissionSnapshot) : null;
  const support = footprintSnapshot ? decodeGeneralImagePixels(footprintSnapshot) : null;
  let canonical: Uint8Array | null = null;
  try {
    if (!current() || source.role !== 'source' || !original || !candidate || candidate.length !== original.length || source.width !== attestation.width || source.height !== attestation.height || pixels.width !== source.width || pixels.height !== source.height
      || permissionSnapshot && (permissionSnapshot.role !== 'mask' || permissionSnapshot.width !== source.width || permissionSnapshot.height !== source.height || !permission)
      || footprintSnapshot && (footprintSnapshot.role !== 'mask' || footprintSnapshot.width !== source.width || footprintSnapshot.height !== source.height || !support)) return null;
    if (attestation.footprint.kind === 'original-permission' ? footprint !== protectionMask : !footprint) return null;
    const originalDigest = await sha256Bytes(original); if (!current() || originalDigest !== attestation.sourceSha256) return null;
    const candidateDigest = await sha256Bytes(candidate); if (!current() || candidateDigest !== attestation.candidatePixelDigest) return null;
    const permissionDigest = permission ? await sha256Bytes(permission) : null;
    if (!current() || permissionDigest !== attestation.protectionMaskSha256) return null;
    if (attestation.footprint.kind === 'registered-effective-mask') {
      const footprintDigest = await sha256Bytes(support!);
      if (!current() || footprintDigest !== attestation.footprint.maskSha256) return null;
    }
    for (let offset = 0; offset < original.length; offset += 4) {
      if (candidate[offset + 3] !== original[offset + 3]) return null;
      const permitted = permission ? permission[offset + 3]! : 255;
      if (support && support[offset + 3]! > permitted) return null;
      if (permitted === 0) for (let channel = 0; channel < 4; channel += 1) if (candidate[offset + channel] !== original[offset + channel]) return null;
    }
    canonical = encodeRgba8Png({ width: pixels.width, height: pixels.height, data: candidate });
    const canonicalDigest = await sha256Bytes(canonical);
    if (!current() || canonicalDigest !== attestation.candidatePngDigest) return null;
    if (footprint) Object.freeze(footprint);
    const witness = Object.freeze({ attestation, pixels, footprint, isCurrent: current }) as GeneralImageNativeAdjustmentBaseWitness;
    witnesses.set(witness, { consumed: false }); return witness;
  } finally { original?.fill(0); candidate?.fill(0); permission?.fill(0); support?.fill(0); canonical?.fill(0); }
}
export function isGeneralImageNativeAdjustmentBaseWitness(value: GeneralImageNativeAdjustmentBaseWitness): boolean {
  const record = witnesses.get(value); return record !== undefined && !record.consumed && value.isCurrent();
}
export function consumeGeneralImageNativeAdjustmentBaseWitness(value: GeneralImageNativeAdjustmentBaseWitness): boolean {
  const record = witnesses.get(value);
  if (!record || record.consumed || !value.isCurrent()) return false;
  record.consumed = true; return true;
}
