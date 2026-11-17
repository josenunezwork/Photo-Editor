import { generalImageBase64Alphabet } from '@/lib/automation/generalImage/base64Shape';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Bytes, sha256Text } from '@/lib/automation/core/digest';
import { readDenseDataArray, readExactDataRecord, type ExactDataRecord } from '@/lib/automation/core/exactData';
import { digestGeneralImagePixelBytes } from '@/lib/automation/generalImage/pixelDigest';
import { parseStoredGeneralImageMethodDefinition, parseGeneralImageMethodInvocation, validateGeneralImageMethodInvocation, validateGeneralImageMethodPreparationInvocation } from '@/lib/automation/generalImage/methodProtocol';
import type { GeneralImageMethodReferenceWitness } from '@/lib/automation/generalImage/methodReferenceWitnessTypes';
import type { GeneralImageMethodDefinition, GeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodTypes';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeRgba8Png, isRgba8Png } from '@/lib/image/pngDecoder';
import { parseGeneralImageCollectionSourceIdentity } from './collectionIdentityProtocol';
import { parseGeneralImageCollectionParentRequest } from './collectionIdentityProtocol';
import type { GeneralImageCollectionParentRequest } from './collectionTypes';
import { collectionCount as count, collectionHash as hash, collectionId as id } from './collectionGuards';
import { GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA as SCHEMA, GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION as REVISION, GENERAL_IMAGE_COLLECTION_REFERENCE_REGISTRATION_SCHEMA as REGISTRATION, GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID as ASSET_ID, GENERAL_IMAGE_COLLECTION_REFERENCE_NAME as NAME, GENERAL_IMAGE_COLLECTION_REFERENCE_LIMITS as LIMIT, type GeneralImageCollectionReferenceIdentity, type GeneralImageCollectionReferencePolicy, type GeneralImageCollectionReferenceCapability, type GeneralImageCollectionReferenceRegistrationRequest, type GeneralImageCollectionReferenceRegistrationReceipt, type CheckedGeneralImageCollectionReferenceRegistration } from './collectionReferenceTypes';

const budget = { maxDepth: 6, maxNodes: 160, maxStringCodeUnits: 4096, maxUtf8Bytes: 8192 };
const identityKeys = ['assetId', 'source', 'canonicalPngDigest', 'canonicalPngBytes'] as const;
const parentKeys = ['version', 'collectionId', 'manifestDigest', 'ledgerId', 'admissionId', 'executionEpoch'] as const;
const pick = (value: ExactDataRecord, keys: readonly string[]) => Object.fromEntries(keys.map(key => [key, value[key]]));
const same = (a: unknown, b: unknown) => canonicalStableJson(a, budget) === canonicalStableJson(b, budget);
const sameParent = (a: GeneralImageCollectionParentRequest, b: GeneralImageCollectionParentRequest) => parentKeys.every(key => a[key] === b[key]);

export function parseGeneralImageCollectionReferenceIdentity(value: unknown): GeneralImageCollectionReferenceIdentity | null {
  const v = readExactDataRecord(value, { required: identityKeys });
  const source = v ? parseGeneralImageCollectionSourceIdentity(v.source) : null;
  return v && v.assetId === ASSET_ID && source && source.width * source.height <= LIMIT.pixels && hash(v.canonicalPngDigest) && count(v.canonicalPngBytes, LIMIT.pngBytes) && v.canonicalPngBytes >= 33
    ? Object.freeze({ assetId: ASSET_ID, source: Object.freeze(source), canonicalPngDigest: v.canonicalPngDigest, canonicalPngBytes: v.canonicalPngBytes }) : null;
}
export function parseGeneralImageCollectionReferencePolicy(value: unknown): GeneralImageCollectionReferencePolicy | null {
  const v = readExactDataRecord(value, { required: [...identityKeys, 'version', 'executionRevision', 'bindings'] });
  const identity = v ? parseGeneralImageCollectionReferenceIdentity(pick(v, identityKeys)) : null;
  const entries = v ? readDenseDataArray(v.bindings, LIMIT.bindings) : null;
  if (!v || v.version !== SCHEMA || v.executionRevision !== REVISION || !identity || !entries?.length) return null;
  const bindings = entries.map(entry => {
    const binding = readExactDataRecord(entry, { required: ['name', 'assetId'] });
    return binding && typeof binding.name === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,79}$/.test(binding.name) && binding.assetId === ASSET_ID
      ? Object.freeze({ name: binding.name, assetId: ASSET_ID }) : null;
  });
  if (bindings.some(binding => !binding) || new Set(bindings.map(binding => binding?.name)).size !== bindings.length) return null;
  return Object.freeze({ ...identity, version: SCHEMA, executionRevision: REVISION, bindings: Object.freeze(bindings as NonNullable<typeof bindings[number]>[]) });
}
export function parseGeneralImageCollectionReferenceCapability(value: unknown): GeneralImageCollectionReferenceCapability | null {
  const v = readExactDataRecord(value, { required: ['version', 'executionRevision', 'ready'] });
  return v?.version === SCHEMA && v.executionRevision === REVISION && typeof v.ready === 'boolean'
    ? Object.freeze({ version: SCHEMA, executionRevision: REVISION, ready: v.ready }) : null;
}
export async function digestGeneralImageCollectionReferenceSet(policy: GeneralImageCollectionReferencePolicy): Promise<string> {
  const parsed = parseGeneralImageCollectionReferencePolicy(policy);
  if (!parsed) throw new Error('Invalid collection reference policy.');
  return sha256Text(canonicalStableJson(parsed, budget), { domain: 'general-image-collection-reference-set-v1' });
}
export function matchesGeneralImageCollectionReferenceMethod(policy: GeneralImageCollectionReferencePolicy, definition: GeneralImageMethodDefinition): boolean {
  const parsed = parseGeneralImageCollectionReferencePolicy(policy), method = parseStoredGeneralImageMethodDefinition(definition);
  return !!parsed && !!method && (method.schema === 'general-image-method-v1' || method.schema === 'general-image-method-v4' && method.referenceSlots.length === 1 && method.referenceSlots[0]?.required === true && parsed.bindings.length === 1) && method.artifact.kind === 'python'
    && parsed.bindings.every(binding => method.referenceSlots.some(slot => slot.name === binding.name))
    && method.referenceSlots.every(slot => !slot.required || parsed.bindings.some(binding => binding.name === slot.name));
}
export function matchesGeneralImageCollectionReferenceInvocation(policy: GeneralImageCollectionReferencePolicy, definition: GeneralImageMethodDefinition, invocation: GeneralImageMethodInvocation): boolean {
  const parsed = parseGeneralImageCollectionReferencePolicy(policy), method = parseStoredGeneralImageMethodDefinition(definition), call = parseGeneralImageMethodInvocation(invocation);
  return !!parsed && !!method && !!call && matchesGeneralImageCollectionReferenceMethod(parsed, method) && call.targetRegionId === undefined && same(call.referenceBindings, parsed.bindings)
    && (method.schema === 'general-image-method-v4' ? validateGeneralImageMethodPreparationInvocation : validateGeneralImageMethodInvocation)(method, call, [{ id: ASSET_ID, name: NAME, role: 'reference', width: parsed.source.width, height: parsed.source.height }]);
}
/** Registered collection metadata supplies a stable content witness without restoring registration authority. */
export function projectGeneralImageCollectionReferenceWitness(policy:GeneralImageCollectionReferencePolicy,slotName:string):GeneralImageMethodReferenceWitness|null {
  const parsed=parseGeneralImageCollectionReferencePolicy(policy);if(!parsed||!id(slotName))return null;
  return{slotName,width:parsed.source.width,height:parsed.source.height,pixelDigest:parsed.source.sourcePixelDigest,canonicalPngDigest:parsed.canonicalPngDigest,canonicalPngBytes:parsed.canonicalPngBytes,decodeRevision:parsed.source.decodeRevision};
}
function validPngBase64(value: unknown, expectedBytes: number): value is string {
  return typeof value === 'string' && value.length === Math.ceil(expectedBytes / 3) * 4 && value.length <= Math.ceil(LIMIT.pngBytes / 3) * 4
    && value.startsWith('iVBORw0KGgo') && generalImageBase64Alphabet(value);
}
export function decodeGeneralImageCollectionReferencePng(value: unknown): Uint8Array | null {
  if (typeof value !== 'string' || value.length < 44 || value.length > Math.ceil(LIMIT.pngBytes / 3) * 4 || value.length % 4 !== 0 || !generalImageBase64Alphabet(value)) return null;
  try {
    const binary = atob(value);
    if (binary.length < 33 || binary.length > LIMIT.pngBytes || btoa(binary) !== value) return null;
    const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
    if (!isRgba8Png(bytes)) { bytes.fill(0); return null; }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = view.getUint32(16), height = view.getUint32(20);
    if (width > 0 && height > 0 && width * height <= LIMIT.pixels) return bytes;
    bytes.fill(0); return null;
  } catch { return null; }
}
export function parseGeneralImageCollectionReferenceRegistrationRequest(value: unknown): GeneralImageCollectionReferenceRegistrationRequest | null {
  const v = readExactDataRecord(value, { required: [...parentKeys, 'referencePolicy', 'referenceSetDigest', 'referencePngBase64'] });
  const parent = v ? parseGeneralImageCollectionParentRequest(pick(v, parentKeys)) : null;
  const referencePolicy = v ? parseGeneralImageCollectionReferencePolicy(v.referencePolicy) : null;
  return v && parent && referencePolicy && hash(v.referenceSetDigest) && validPngBase64(v.referencePngBase64, referencePolicy.canonicalPngBytes)
    ? Object.freeze({ ...parent, referencePolicy, referenceSetDigest: v.referenceSetDigest, referencePngBase64: v.referencePngBase64 }) : null;
}
export function parseGeneralImageCollectionReferenceRegistrationReceipt(value: unknown): GeneralImageCollectionReferenceRegistrationReceipt | null {
  const v = readExactDataRecord(value, { required: [...parentKeys, 'schema', 'referenceSetDigest', 'registrationId'] });
  const parent = v ? parseGeneralImageCollectionParentRequest(pick(v, parentKeys)) : null;
  return v && parent && v.schema === REGISTRATION && hash(v.referenceSetDigest) && id(v.registrationId)
    ? Object.freeze({ ...parent, schema: REGISTRATION, referenceSetDigest: v.referenceSetDigest, registrationId: v.registrationId }) : null;
}
/** Canonical PNG and decoded pixels verify independently; original compressed-file identity remains an intake witness. */
export async function checkGeneralImageCollectionReferenceRegistration(input: unknown, expectedParent: GeneralImageCollectionParentRequest, expectedPolicy: GeneralImageCollectionReferencePolicy): Promise<CheckedGeneralImageCollectionReferenceRegistration | null> {
  const request = parseGeneralImageCollectionReferenceRegistrationRequest(input);
  const parent = parseGeneralImageCollectionParentRequest(expectedParent), policy = parseGeneralImageCollectionReferencePolicy(expectedPolicy);
  if (!request || !parent || !policy || !sameParent(request, parent) || !same(request.referencePolicy, policy)) return null;
  let png: Uint8Array | null = null, decoded: Uint8Array | null = null, canonical: Uint8Array | null = null;
  let retained = false;
  try {
    if (request.referenceSetDigest !== await digestGeneralImageCollectionReferenceSet(policy)) return null;
    png = decodeGeneralImageCollectionReferencePng(request.referencePngBase64);
    if (!png || png.byteLength !== policy.canonicalPngBytes) return null;
    const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
    if (view.getUint32(16) !== policy.source.width || view.getUint32(20) !== policy.source.height) return null;
    const pixels = await decodeRgba8Png(png); decoded = pixels.data;
    if (pixels.width !== policy.source.width || pixels.height !== policy.source.height || pixels.data.length !== policy.source.width * policy.source.height * 4) return null;
    canonical = encodeRgba8Png(pixels);
    if (canonical.length !== png.length || !canonical.every((value, index) => value === png![index])) return null;
    const [pngDigest, pixelDigest] = await Promise.all([sha256Bytes(png), digestGeneralImagePixelBytes(pixels.data)]);
    if (pngDigest !== policy.canonicalPngDigest || pixelDigest !== policy.source.sourcePixelDigest) return null;
    const result = Object.freeze({ request, png, pixels: Object.freeze({ width: pixels.width, height: pixels.height, data: new Uint8Array(pixels.data) }) });
    retained = true;
    return result;
  } catch { return null; } finally { decoded?.fill(0); canonical?.fill(0); if (!retained) png?.fill(0); }
}
export async function verifyGeneralImageCollectionReferenceRegistrationRequest(request: GeneralImageCollectionReferenceRegistrationRequest, parent: GeneralImageCollectionParentRequest, policy: GeneralImageCollectionReferencePolicy): Promise<boolean> {
  const checked = await checkGeneralImageCollectionReferenceRegistration(request, parent, policy);
  if (!checked) return false;
  checked.png.fill(0); checked.pixels.data.fill(0); return true;
}
/** Receipt validation binds response identity only; it never restores worker-private registration issuance. */
export async function verifyGeneralImageCollectionReferenceRegistrationReceipt(value: GeneralImageCollectionReferenceRegistrationReceipt, request: GeneralImageCollectionReferenceRegistrationRequest): Promise<boolean> {
  const receipt = parseGeneralImageCollectionReferenceRegistrationReceipt(value), parsed = parseGeneralImageCollectionReferenceRegistrationRequest(request);
  return !!receipt && !!parsed && sameParent(receipt, parsed)
    && receipt.referenceSetDigest === parsed.referenceSetDigest && parsed.referenceSetDigest === await digestGeneralImageCollectionReferenceSet(parsed.referencePolicy);
}
