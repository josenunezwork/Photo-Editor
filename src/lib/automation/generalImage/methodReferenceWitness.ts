import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Bytes, sha256Text } from '@/lib/automation/core/digest';
import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { parseGeneralImageCollectionReferenceIdentity } from '@/lib/automation/generalImage/collection/collectionReferenceProtocol';
import type { GeneralImageCollectionReferenceIdentity } from '@/lib/automation/generalImage/collection/collectionReferenceTypes';
import { decodeGeneralImagePixels } from './pixels';
import type { GeneralImageAsset } from './types';
import { GENERAL_IMAGE_METHOD_REFERENCE_DECODE_REVISION as DECODE, GENERAL_IMAGE_METHOD_REFERENCE_LIMITS as LIMIT, GENERAL_IMAGE_METHOD_REFERENCE_WITNESS_DOMAIN as DOMAIN, type GeneralImageMethodReferenceWitness } from './methodReferenceWitnessTypes';

const budget = { maxDepth: 2, maxNodes: 16, maxStringCodeUnits: 1024, maxUtf8Bytes: 2048 };
const hash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const slot = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,79}$/.test(value);
const dimension = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= LIMIT.pixels;

export function parseGeneralImageMethodReferenceWitness(value: unknown): GeneralImageMethodReferenceWitness | null {
  const v = readExactDataRecord(value, { required: ['slotName', 'width', 'height', 'pixelDigest', 'canonicalPngDigest', 'canonicalPngBytes', 'decodeRevision'] });
  return v && slot(v.slotName) && dimension(v.width) && dimension(v.height) && v.width * v.height <= LIMIT.pixels
    && hash(v.pixelDigest) && hash(v.canonicalPngDigest) && typeof v.canonicalPngBytes === 'number' && Number.isSafeInteger(v.canonicalPngBytes) && v.canonicalPngBytes >= 33 && v.canonicalPngBytes <= LIMIT.pngBytes && v.decodeRevision === DECODE
    ? Object.freeze({ slotName: v.slotName, width: v.width, height: v.height, pixelDigest: v.pixelDigest, canonicalPngDigest: v.canonicalPngDigest, canonicalPngBytes: v.canonicalPngBytes, decodeRevision: DECODE }) : null;
}
export async function digestGeneralImageMethodReferenceWitness(witness: GeneralImageMethodReferenceWitness): Promise<string> {
  const parsed = parseGeneralImageMethodReferenceWitness(witness);
  if (!parsed) throw new Error('Invalid method reference witness.');
  return sha256Text(canonicalStableJson(parsed, budget), { domain: DOMAIN });
}
function snapshotReference(value: unknown): GeneralImageAsset | null {
  const v = readExactDataRecord(value, { required: ['id', 'name', 'role', 'width', 'height', 'rgbaBase64'] });
  return v && typeof v.id === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(v.id) && typeof v.name === 'string' && v.name.trim().length > 0 && v.name.length <= 256 && v.role === 'reference'
    && dimension(v.width) && dimension(v.height) && v.width * v.height <= LIMIT.pixels && typeof v.rgbaBase64 === 'string'
    ? Object.freeze({ id: v.id, name: v.name, role: 'reference', width: v.width, height: v.height, rgbaBase64: v.rgbaBase64 }) : null;
}
/** Encodes the admitted decoded pixels, without claiming their original external file used PNG. */
export async function createGeneralImageMethodReferenceWitness(slotName: string, reference: GeneralImageAsset): Promise<GeneralImageMethodReferenceWitness | null> {
  if (!slot(slotName)) return null;
  const capturedSlot = slotName, asset = snapshotReference(reference);
  if (!asset) return null;
  let pixels: Uint8Array | null = null, png: Uint8Array | null = null;
  try {
    pixels = decodeGeneralImagePixels(asset);
    if (!pixels) return null;
    png = encodeRgba8Png({ width: asset.width, height: asset.height, data: pixels });
    if (png.byteLength > LIMIT.pngBytes) return null;
    const pngBytes = png.byteLength;
    const [pixelDigest, canonicalPngDigest] = await Promise.all([sha256Bytes(pixels), sha256Bytes(png)]);
    return parseGeneralImageMethodReferenceWitness({ slotName: capturedSlot, width: asset.width, height: asset.height, pixelDigest, canonicalPngDigest, canonicalPngBytes: pngBytes, decodeRevision: DECODE });
  } catch { return null; } finally { pixels?.fill(0); png?.fill(0); }
}
export async function verifyGeneralImageMethodReferenceWitness(witness: GeneralImageMethodReferenceWitness, reference: GeneralImageAsset): Promise<boolean> {
  const expected = parseGeneralImageMethodReferenceWitness(witness);
  if (!expected) return false;
  const actual = await createGeneralImageMethodReferenceWitness(expected.slotName, reference);
  return !!actual && canonicalStableJson(actual, budget) === canonicalStableJson(expected, budget);
}
/** Registered collection identity is checked separately; its existing reference-set digest is unchanged. */
export async function createGeneralImageMethodReferenceWitnessFromCollection(slotName: string, identity: GeneralImageCollectionReferenceIdentity, reference: GeneralImageAsset): Promise<GeneralImageMethodReferenceWitness | null> {
  const expected = parseGeneralImageCollectionReferenceIdentity(identity), asset = snapshotReference(reference);
  if (!expected || !asset || asset.id !== expected.assetId || expected.source.decodeRevision !== DECODE) return null;
  const witness = await createGeneralImageMethodReferenceWitness(slotName, asset);
  return witness && witness.width === expected.source.width && witness.height === expected.source.height && witness.pixelDigest === expected.source.sourcePixelDigest
    && witness.canonicalPngDigest === expected.canonicalPngDigest && witness.canonicalPngBytes === expected.canonicalPngBytes ? witness : null;
}
