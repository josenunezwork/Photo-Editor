/** Local-only Creative Studio evidence. It is never a persistable Studio artifact. */
import { digestCanonicalJson, sha256Bytes } from '@/lib/automation/core/digest';
import { AUTOMATION_CORE_BUDGETS } from '@/lib/automation/core/budgets';
import { readDenseDataArray } from '@/lib/automation/core/exactData';
import { digestCreativeStudioArtifactV1, parseBrandPolicyV1, parseCreativeDirectionV1, parseCreativeStudioBriefV1, parseDesignCandidateArtifactV1, parseDesignCandidateSpecV1, parseReferenceBoardV1, type StudioDigest } from './contracts';
import { compileExactCreativeStudioCandidateV1, createVerifiedCandidateMaterializationRequestV1, type CompiledDesignCandidateV1 } from './candidates/compiler';

export const STUDIO_EVIDENCE_V1 = 'studio-evidence-v1' as const;
const MAX_CAPTURE_BYTES = 1_048_576;
const MAX_TOTAL_CAPTURE_BYTES = 3_145_728;
const MAX_CAPTURE_EDGE = 2_048;
const PNG_SIGNATURE = Object.freeze([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const QA_IDS = Object.freeze(['text', 'contrast', 'palette', 'font', 'safe-area'] as const);
type QaId = (typeof QA_IDS)[number];
type QaStatus = 'pass' | 'warn' | 'unmeasurable';

export interface StudioEvidenceCaptureV1 { readonly __opaqueStudioEvidenceCapture?: never; }
export type StudioEvidenceRoleV1 = 'full' | 'before' | 'diff' | 'crop';
export interface StudioEvidenceCaptureBindingV1 { readonly candidateDigest: StudioDigest; readonly role: StudioEvidenceRoleV1; readonly cropOrdinal: number | null; }
interface Capture { readonly bytes: Uint8Array; readonly width: number; readonly height: number; readonly binding: StudioEvidenceCaptureBindingV1; state: 'open' | 'claimed'; }
const captures = new WeakMap<object, Capture>();

export interface StudioEvidenceImageV1 { readonly role: StudioEvidenceRoleV1; readonly cropOrdinal: number | null; readonly digest: StudioDigest; readonly width: number; readonly height: number; readonly byteLength: number; }
export interface StudioEvidenceQaClassV1 { readonly id: QaId; readonly complete: boolean; readonly status: QaStatus; }
export interface StudioEvidenceQaV1 { readonly classes: readonly [StudioEvidenceQaClassV1, StudioEvidenceQaClassV1, StudioEvidenceQaClassV1, StudioEvidenceQaClassV1, StudioEvidenceQaClassV1]; }
export interface StudioEvidencePackV1 { readonly version: typeof STUDIO_EVIDENCE_V1; readonly sourceDigest: StudioDigest; readonly sourceRevision: number; readonly briefDigest: StudioDigest; readonly brandDigest: StudioDigest | null; readonly referenceDigest: StudioDigest; readonly directionDigest: StudioDigest; readonly candidateDigest: StudioDigest; readonly materializationDigest: StudioDigest; readonly previewDigest: StudioDigest; readonly images: readonly StudioEvidenceImageV1[]; readonly qa: StudioEvidenceQaV1; readonly digest: StudioDigest; readonly authority: 'read-only'; }

function hash(value: unknown): value is StudioDigest { return typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value); }
function emptyDense<T>(): T[] { const value: T[] = []; Object.setPrototypeOf(value, null); return value; }
function denseDefine<T>(target: T[], index: number, value: T): void { Object.defineProperty(target, String(index), { value, enumerable: true, writable: false, configurable: false }); }
function freezeDense<T>(target: T[]): readonly T[] { return Object.freeze(target); }
function u32(bytes: Uint8Array, offset: number): number { return (((bytes[offset] ?? 0) << 24) | ((bytes[offset + 1] ?? 0) << 16) | ((bytes[offset + 2] ?? 0) << 8) | (bytes[offset + 3] ?? 0)) >>> 0; }
function crc32(bytes: Uint8Array, start: number, end: number): number { let crc = 0xffffffff; for (let i = start; i < end; i += 1) { crc ^= bytes[i] ?? 0; for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (-(crc & 1) & 0xedb88320); } return (crc ^ 0xffffffff) >>> 0; }
function png(bytes: Uint8Array, width: number, height: number): boolean {
  if (bytes.byteLength < 57 || bytes.byteLength > MAX_CAPTURE_BYTES || !Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || width > MAX_CAPTURE_EDGE || height > MAX_CAPTURE_EDGE) return false;
  for (let i = 0; i < PNG_SIGNATURE.length; i += 1) if (bytes[i] !== PNG_SIGNATURE[i]) return false;
  let offset = 8; let ihdr = false; let idat = false; let ended = false; let idatEnded = false; let idatBytes = 0;
  while (offset < bytes.byteLength) {
    if (offset + 12 > bytes.byteLength) return false;
    const length = u32(bytes, offset); const typeStart = offset + 4; const dataStart = offset + 8; const dataEnd = dataStart + length;
    if (dataEnd < dataStart || dataEnd + 4 > bytes.byteLength || u32(bytes, dataEnd) !== crc32(bytes, typeStart, dataEnd)) return false;
    const type = String.fromCharCode(bytes[typeStart]!, bytes[typeStart + 1]!, bytes[typeStart + 2]!, bytes[typeStart + 3]!);
    if (!ihdr) { if (type !== 'IHDR' || length !== 13 || u32(bytes, dataStart) !== width || u32(bytes, dataStart + 4) !== height || bytes[dataStart + 8] !== 8 || bytes[dataStart + 9] !== 6 || bytes[dataStart + 10] !== 0 || bytes[dataStart + 11] !== 0 || bytes[dataStart + 12] !== 0) return false; ihdr = true; }
    else if (type === 'IHDR') return false;
    else if (type === 'IDAT') { if (idatEnded || length === 0 || idatBytes + length > MAX_CAPTURE_BYTES) return false; idat = true; idatBytes += length; }
    else if (type === 'IEND') { if (length !== 0 || !idat || dataEnd + 4 !== bytes.byteLength) return false; ended = true; break; }
    else {
      // The evidence decoder accepts only the critical PNG chunks required for
      // a simple non-interlaced RGBA8 render; unknown ancillary data is allowed.
      const critical = (bytes[typeStart]! & 0x20) === 0;
      if (critical) return false;
      if (idat) idatEnded = true;
    }
    offset = dataEnd + 4;
  }
  return ihdr && idat && ended;
}
function idatPayload(bytes: Uint8Array): Uint8Array | null {
  try {
    let offset = 8; let total = 0; const parts = emptyDense<Readonly<{ start: number; length: number }>>();
    while (offset + 12 <= bytes.byteLength) { const length = u32(bytes, offset); const start = offset + 8; const end = start + length; const type = String.fromCharCode(bytes[offset + 4]!, bytes[offset + 5]!, bytes[offset + 6]!, bytes[offset + 7]!); if (type === 'IDAT') { total += length; if (total > MAX_CAPTURE_BYTES) return null; denseDefine(parts, parts.length, Object.freeze({ start, length })); } if (type === 'IEND') break; offset = end + 4; }
    if (total === 0) return null; const out = new Uint8Array(total); let cursor = 0; for (let index = 0; index < parts.length; index += 1) { const part = parts[index]!; for (let byte = 0; byte < part.length; byte += 1) out[cursor + byte] = bytes[part.start + byte]!; cursor += part.length; } return out;
  } catch { return null; }
}
async function decodablePng(bytes: Uint8Array, width: number, height: number): Promise<boolean> {
  try {
    const compressed = idatPayload(bytes); if (!compressed || typeof DecompressionStream !== 'function') return false;
    const stream = new Blob([compressed.buffer as ArrayBuffer]).stream().pipeThrough(new DecompressionStream('deflate'));
    const reader = stream.getReader(); const rowBytes = width * 4 + 1; const expected = rowBytes * height; let seen = 0;
    for (;;) { const next = await reader.read(); if (next.done) break; const chunk = next.value; if (seen + chunk.byteLength > expected) { await reader.cancel(); return false; } for (let index = 0; index < chunk.byteLength; index += 1) { if ((seen % rowBytes) === 0 && (chunk[index] ?? 255) > 4) { await reader.cancel(); return false; } seen += 1; } }
    return seen === expected;
  } catch { return false; }
}

/** Creates a one-use, candidate/role-bound capture token after parsing the full PNG envelope. */
export function createStudioEvidenceCaptureV1(bytes: Uint8Array, width: number, height: number, binding: StudioEvidenceCaptureBindingV1): StudioEvidenceCaptureV1 | null {
  try {
    // The intrinsic internal-slot getter rejects a Proxy before reflection can
    // trigger its getPrototypeOf/ownKeys traps.
    const typedArrayPrototype = Object.getPrototypeOf(Uint8Array.prototype);
    const buffer = Object.getOwnPropertyDescriptor(typedArrayPrototype, 'buffer')?.get?.call(bytes);
    const byteOffset = Object.getOwnPropertyDescriptor(typedArrayPrototype, 'byteOffset')?.get?.call(bytes);
    const byteLength = Object.getOwnPropertyDescriptor(typedArrayPrototype, 'byteLength')?.get?.call(bytes);
    if (!(buffer instanceof ArrayBuffer) || (typeof SharedArrayBuffer !== 'undefined' && buffer instanceof SharedArrayBuffer) || !Number.isSafeInteger(byteOffset) || !Number.isSafeInteger(byteLength) || byteLength < 0 || byteLength > MAX_CAPTURE_BYTES) return null;
    if (Object.getPrototypeOf(bytes) !== Uint8Array.prototype || Object.getOwnPropertySymbols(bytes).length !== 0) return null;
    // Do not enumerate every numeric property of a large TypedArray. The only
    // named properties that could alter our access route are checked directly.
    for (const name of ['constructor', 'buffer', 'byteLength', 'byteOffset', 'length', '__proto__']) if (Object.getOwnPropertyDescriptor(bytes, name)) return null;
    const safeBinding = bindingValue(binding); if (!safeBinding) return null;
    const source = new DataView(buffer, byteOffset, byteLength); const detached = new Uint8Array(byteLength);
    for (let index = 0; index < byteLength; index += 1) detached[index] = DataView.prototype.getUint8.call(source, index);
    if (!png(detached, width, height)) return null;
    const token = Object.freeze(Object.create(null)) as StudioEvidenceCaptureV1;
    captures.set(token, { bytes: detached, width, height, binding: safeBinding, state: 'open' });
    return token;
  } catch { return null; }
}

function ownData(value: unknown, keys: readonly string[]): Record<string, unknown> | null {
  try {
    if (!value || typeof value !== 'object' || Array.isArray(value) || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) || Object.getOwnPropertySymbols(value).length !== 0) return null;
    const names = Object.getOwnPropertyNames(value); if (names.length !== keys.length || keys.some((key) => !names.includes(key))) return null;
    const out: Record<string, unknown> = Object.create(null);
    for (const key of keys) { const d = Object.getOwnPropertyDescriptor(value, key); if (!d || !Object.prototype.hasOwnProperty.call(d, 'value') || !d.enumerable) return null; out[key] = d.value; }
    return Object.freeze(out);
  } catch { return null; }
}
function dense(value: unknown, max: number): readonly unknown[] | null {
  return readDenseDataArray(value, max);
}
/** Deep, descriptor-only detach. It invokes neither getters nor custom iterators. */
function snapshot(value: unknown, depth = 0): unknown | null {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (depth > 16 || !value || typeof value !== 'object' || Object.getOwnPropertySymbols(value).length !== 0) return null;
  if (Array.isArray(value)) { const values = dense(value, 32); if (!values) return null; const out = emptyDense<unknown>(); for (let index = 0; index < values.length; index += 1) { const item = values[index]; const copy = snapshot(item, depth + 1); if (copy === null && item !== null) return null; denseDefine(out, index, copy); } return freezeDense(out); }
  if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) return null;
  const names = Object.getOwnPropertyNames(value); if (names.length > 32) return null;
  const out: Record<string, unknown> = Object.create(null);
  for (const key of names) { const d = Object.getOwnPropertyDescriptor(value, key); if (!d || !Object.prototype.hasOwnProperty.call(d, 'value') || !d.enumerable) return null; const copy = snapshot(d.value, depth + 1); if (copy === null && d.value !== null) return null; out[key] = copy; }
  return Object.freeze(out);
}
function bindingValue(value: unknown): StudioEvidenceCaptureBindingV1 | null { const r = ownData(value, ['candidateDigest', 'role', 'cropOrdinal']); return r !== null && hash(r.candidateDigest) && (r.role === 'full' || r.role === 'before' || r.role === 'diff' || r.role === 'crop') && (r.role === 'crop' ? Number.isSafeInteger(r.cropOrdinal) && (r.cropOrdinal as number) >= 0 : r.cropOrdinal === null) ? Object.freeze({ candidateDigest: r.candidateDigest, role: r.role, cropOrdinal: r.cropOrdinal }) as StudioEvidenceCaptureBindingV1 : null; }
function qa(value: unknown): StudioEvidenceQaV1 | null {
  const r = ownData(value, ['classes']); const classes = r && dense(r.classes, 5); if (!classes || classes.length !== 5) return null;
  const out = emptyDense<StudioEvidenceQaClassV1>();
  for (let index = 0; index < QA_IDS.length; index += 1) { const x = ownData(classes[index], ['id', 'complete', 'status']); if (!x || x.id !== QA_IDS[index] || typeof x.complete !== 'boolean' || (x.status !== 'pass' && x.status !== 'warn' && x.status !== 'unmeasurable') || (!x.complete && x.status === 'pass')) return null; denseDefine(out, index, Object.freeze({ id: x.id as QaId, complete: x.complete, status: x.status as QaStatus })); }
  return Object.freeze({ classes: freezeDense(out) as StudioEvidenceQaV1['classes'] });
}

type CapturedInput = Readonly<{ role: StudioEvidenceRoleV1; cropOrdinal: number | null; capture: Capture }>;
function capturesFor(value: unknown): readonly CapturedInput[] | null {
  const values = dense(value, 7); if (!values || values.length < 3) return null;
  const out = emptyDense<CapturedInput>();
  for (let index = 0; index < values.length; index += 1) { const image = ownData(values[index], ['role', 'capture', 'cropOrdinal']); if (!image || (image.role !== 'full' && image.role !== 'before' && image.role !== 'diff' && image.role !== 'crop') || (index < 3 ? image.role !== (['full', 'before', 'diff'] as const)[index] : image.role !== 'crop') || (index < 3 ? image.cropOrdinal !== null : image.cropOrdinal !== index - 3) || !image.capture || typeof image.capture !== 'object') return null; const capture = captures.get(image.capture as object); if (!capture || capture.state !== 'open' || capture.binding.role !== image.role || capture.binding.cropOrdinal !== image.cropOrdinal) return null; denseDefine(out, index, Object.freeze({ role: image.role, cropOrdinal: image.cropOrdinal as number | null, capture })); }
  let total = 0; for (let index = 0; index < out.length; index += 1) { total += out[index]!.capture.bytes.byteLength; if (total > MAX_TOTAL_CAPTURE_BYTES) return null; }
  return freezeDense(out);
}

/** Snapshots all untrusted nested data and claims captures before the first await. */
export async function buildStudioEvidencePackV1(input: unknown): Promise<StudioEvidencePackV1 | null> {
  try {
    const root = ownData(input, ['brief', 'brand', 'references', 'direction', 'spec', 'compiled', 'artifact', 'images', 'qa']); if (!root) return null;
    const briefValue = snapshot(root.brief); const brandValue = root.brand === null ? null : snapshot(root.brand); const referencesValue = snapshot(root.references); const directionValue = snapshot(root.direction); const specValue = snapshot(root.spec); const compiledValue = snapshot(root.compiled); const artifactValue = snapshot(root.artifact); const images = capturesFor(root.images); const quality = qa(root.qa);
    if (!briefValue || (root.brand !== null && !brandValue) || !referencesValue || !directionValue || !specValue || !compiledValue || !artifactValue || !images || !quality) return null;
    const artifactRecord = ownData(artifactValue, ['version', 'kind', 'candidateDigest', 'materializationDigest', 'source', 'previewDigest', 'previewWidth', 'previewHeight', 'previewByteLength']);
    const brief = parseCreativeStudioBriefV1(briefValue); const brand = brandValue === null ? null : parseBrandPolicyV1(brandValue); const references = parseReferenceBoardV1(referencesValue); const direction = parseCreativeDirectionV1(directionValue); const spec = parseDesignCandidateSpecV1(specValue); const artifact = artifactRecord && parseDesignCandidateArtifactV1({ version: artifactRecord.version, kind: artifactRecord.kind, candidateDigest: artifactRecord.candidateDigest, materializationDigest: artifactRecord.materializationDigest, source: artifactRecord.source, previewDigest: artifactRecord.previewDigest, previewWidth: artifactRecord.previewWidth, previewHeight: artifactRecord.previewHeight, previewByteLength: artifactRecord.previewByteLength });
    if (!brief || (root.brand !== null && !brand) || !references || !direction || !spec || !artifact || !hash(artifactRecord?.materializationDigest)) return null;
    for (let index = 0; index < images.length; index += 1) images[index]!.capture.state = 'claimed';
    const [compiled, rebuilt] = await Promise.all([createVerifiedCandidateMaterializationRequestV1(compiledValue as CompiledDesignCandidateV1), compileExactCreativeStudioCandidateV1(directionValue, specValue)]);
    if (!compiled || !rebuilt) return null;
    for (let index = 0; index < images.length; index += 1) { const image = images[index]!; if (!await decodablePng(image.capture.bytes, image.capture.width, image.capture.height)) return null; }
    const [briefDigest, brandDigest, referenceDigest, directionDigest, candidateDigest, imageDigests] = await Promise.all([
      digestCreativeStudioArtifactV1(brief), brand ? digestCreativeStudioArtifactV1(brand) : Promise.resolve(null), digestCreativeStudioArtifactV1(references), digestCreativeStudioArtifactV1(direction), digestCreativeStudioArtifactV1(spec), Promise.all(Array.prototype.map.call(images, (image: CapturedInput) => sha256Bytes(image.capture.bytes, { domain: `${STUDIO_EVIDENCE_V1}:${image.role}:${image.cropOrdinal ?? 'full'}` }))),
    ]);
    const full = images[0]!.capture;
    let badCapture = false; for (let index = 0; index < images.length; index += 1) { const image = images[index]!; if (image.capture.binding.candidateDigest !== candidateDigest || (index > 0 && index < 3 && (image.capture.width !== full.width || image.capture.height !== full.height)) || (index >= 3 && (image.capture.width > full.width || image.capture.height > full.height))) badCapture = true; }
    if (badCapture || full.width !== artifact.previewWidth || full.height !== artifact.previewHeight || !hash(artifact.previewDigest) || spec.briefDigest !== briefDigest || spec.brandPolicyDigest !== brandDigest || spec.referenceBoardDigest !== referenceDigest || spec.directionDigest !== directionDigest || artifact.candidateDigest !== candidateDigest || artifactRecord.materializationDigest !== rebuilt.materializationDigest || compiled.candidateDigest !== candidateDigest || compiled.materializationDigest !== rebuilt.materializationDigest || compiled.directionDigest !== directionDigest || compiled.layoutDigest !== rebuilt.layoutDigest || compiled.canvasWidth !== rebuilt.canvasWidth || compiled.canvasHeight !== rebuilt.canvasHeight || JSON.stringify(compiled.layout) !== JSON.stringify(rebuilt.layout) || JSON.stringify(compiled.steps) !== JSON.stringify(rebuilt.steps) || compiled.source.sourceDigest !== rebuilt.source.sourceDigest || compiled.source.sourceRevision !== rebuilt.source.sourceRevision || artifact.source.sourceDigest !== spec.source.sourceDigest || artifact.source.sourceRevision !== spec.source.sourceRevision) return null;
    const previewDigest = await sha256Bytes(full.bytes, { domain: 'creative-studio-preview-v1' }); if (artifact.previewDigest !== previewDigest || artifact.previewByteLength !== full.bytes.byteLength) return null;
    const manifests = Array.prototype.map.call(images, (image: CapturedInput, index: number) => Object.freeze({ role: image.role, cropOrdinal: image.cropOrdinal, digest: imageDigests[index]!, width: image.capture.width, height: image.capture.height, byteLength: image.capture.bytes.byteLength })) as StudioEvidenceImageV1[]; Object.setPrototypeOf(manifests, null); Object.freeze(manifests);
    const unsigned = Object.freeze({ version: STUDIO_EVIDENCE_V1, sourceDigest: spec.source.sourceDigest, sourceRevision: spec.source.sourceRevision, briefDigest, brandDigest, referenceDigest, directionDigest, candidateDigest, materializationDigest: compiled.materializationDigest, previewDigest: artifact.previewDigest, images: manifests, qa: quality, authority: 'read-only' as const });
    return Object.freeze({ ...unsigned, digest: await digestCanonicalJson(unsigned, AUTOMATION_CORE_BUDGETS.parser, { domain: STUDIO_EVIDENCE_V1 }) });
  } catch { return null; }
}

export async function verifyStudioEvidencePackV1(value: unknown): Promise<StudioEvidencePackV1 | null> {
  try {
  const copy = snapshot(value); const r = ownData(copy, ['version','sourceDigest','sourceRevision','briefDigest','brandDigest','referenceDigest','directionDigest','candidateDigest','materializationDigest','previewDigest','images','qa','digest','authority']); if (!r || r.version !== STUDIO_EVIDENCE_V1 || r.authority !== 'read-only' || !hash(r.digest) || !hash(r.sourceDigest) || !Number.isSafeInteger(r.sourceRevision) || (r.sourceRevision as number) < 0 || !hash(r.briefDigest) || !(r.brandDigest === null || hash(r.brandDigest)) || !hash(r.referenceDigest) || !hash(r.directionDigest) || !hash(r.candidateDigest) || !hash(r.materializationDigest) || !hash(r.previewDigest)) return null;
  const images = dense(r.images, 7); if (!images || images.length < 3) return null;
  let fullWidth = 0; let fullHeight = 0; let totalBytes = 0;
  for (let index = 0; index < images.length; index += 1) { const x = ownData(images[index], ['role','cropOrdinal','digest','width','height','byteLength']); if (!x || (index < 3 ? x.role !== (['full','before','diff'] as const)[index] || x.cropOrdinal !== null : x.role !== 'crop' || x.cropOrdinal !== index - 3) || !hash(x.digest) || !Number.isSafeInteger(x.width) || !Number.isSafeInteger(x.height) || !Number.isSafeInteger(x.byteLength) || (x.width as number) < 1 || (x.width as number) > MAX_CAPTURE_EDGE || (x.height as number) < 1 || (x.height as number) > MAX_CAPTURE_EDGE || (x.byteLength as number) < 1 || (x.byteLength as number) > MAX_CAPTURE_BYTES) return null; if (index === 0) { fullWidth = x.width as number; fullHeight = x.height as number; } else if (index < 3 && (x.width !== fullWidth || x.height !== fullHeight)) return null; else if (index >= 3 && ((x.width as number) > fullWidth || (x.height as number) > fullHeight)) return null; totalBytes += x.byteLength as number; if (totalBytes > MAX_TOTAL_CAPTURE_BYTES) return null; }
  if (!qa(r.qa)) return null;
  const { digest, ...unsigned } = r; const actual = await digestCanonicalJson(unsigned, AUTOMATION_CORE_BUDGETS.parser, { domain: STUDIO_EVIDENCE_V1 }); return actual === digest ? Object.freeze(r as unknown as StudioEvidencePackV1) : null;
  } catch { return null; }
}
