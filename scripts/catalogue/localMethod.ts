import { createHash } from 'node:crypto';
import { runLocalMethod, type LocalMethodResult } from '@/lib/automation/generalImage/methodLocalRunner';
import { decodeSource, decodeSourceSrgb, type BrowserColorDecoder, type DecodeResult } from '../marketplaceBatch/decode';

export interface CatalogueMethodInput {
  readonly method: unknown;
  readonly bytes: Uint8Array;
  readonly parameters?: Readonly<Record<string, number | boolean | string>>;
  /** Optional colour-managed local intake. The caller owns this decoder's lifetime. */
  readonly colorDecoder?: () => Promise<BrowserColorDecoder>;
}
/** Detached candidates only. Delivery and native project serialization belong to the explicit CLI destination path. */
export async function prepareCatalogueMethod(input: CatalogueMethodInput): Promise<LocalMethodResult | {
  readonly status: 'needs-check'; readonly receipt: { readonly originalByteDigest: string; readonly failures: readonly string[] };
}> {
  const bytes = input.bytes.slice();
  const originalByteDigest = createHash('sha256').update(bytes).digest('hex');
  let decoded: DecodeResult;
  try { decoded = input.colorDecoder ? await decodeSourceSrgb(bytes, input.colorDecoder) : decodeSource(bytes); }
  catch { return { status: 'needs-check', receipt: { originalByteDigest, failures: ['colour-managed-intake-unavailable'] } }; }
  if (!decoded.ok) return { status: 'needs-check', receipt: { originalByteDigest, failures: [decoded.reason] } };
  const { source } = decoded;
  return runLocalMethod(input.method, { width: source.width, height: source.height, rgba: source.rgba, identity: originalByteDigest,
    revision: originalByteDigest, originalByteDigest, originalByteLength: bytes.byteLength,
    ...(source.colorProfile ? { originalProfile: source.colorProfile } : {}),
    decoder: source.colorProfile ? 'marketplace-colour-managed-srgb-v1' : 'marketplace-srgb-v1', orientation: source.orientation, profile: 'srgb' }, input.parameters);
}
