import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { decodeGeneralImagePixels } from './pixels';
import { parseGeneralImageAsset, parseGeneralImagePixels, parseGeneralImageExperimentDiagnostic, parseGeneralImageProgramReport } from './protocol';
import { GENERAL_IMAGE_LIMITS, type GeneralImageInspectionRect, type GeneralImagePixels } from './types';
import { GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_SCHEMA as SCHEMA, GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_LIMITS as LIMITS, GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_DIGEST_DOMAIN, GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_MAP_PREFIX, GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_OUTPUT_PREFIX, type GeneralImageDiagnosticCandidateSelection, type GeneralImageDiagnosticCandidateTarget, type GeneralImageDiagnosticCandidateBasis, type GeneralImageDiagnosticCandidateCapability, type GeneralImageDiagnosticCandidateProposal, type GeneralImageDiagnosticCandidateRequest, type GeneralImageDiagnosticCandidateDescriptor, type GeneralImageDiagnosticCandidateRecord, type GeneralImageDiagnosticCandidateResult, type GeneralImageDiagnosticCandidateRetireRequest, type GeneralImageDiagnosticCandidateRetireResult } from './diagnosticCandidateTypes';

const hash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const id = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value);
const mapId = (value: unknown): value is string => id(value) && value.startsWith(GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_MAP_PREFIX) && value.length > GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_MAP_PREFIX.length;
const count = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const text = (value: unknown, max: number): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= max;
function grid(width: unknown, height: unknown): width is number { return count(width) && count(height) && width > 0 && height > 0 && width * height <= GENERAL_IMAGE_LIMITS.maxPixels; }
export function parseGeneralImageDiagnosticCandidateRect(value: unknown): GeneralImageInspectionRect | null {
  const v = readExactDataRecord(value, { required: ['x', 'y', 'width', 'height'] });
  return v && count(v.x) && count(v.y) && count(v.width) && count(v.height) && v.width > 0 && v.height > 0 && v.width <= LIMITS.maxCropEdge && v.height <= LIMITS.maxCropEdge && v.x + v.width <= GENERAL_IMAGE_LIMITS.maxPixels && v.y + v.height <= GENERAL_IMAGE_LIMITS.maxPixels
    ? Object.freeze({ x: v.x, y: v.y, width: v.width, height: v.height }) : null;
}
export function parseGeneralImageDiagnosticCandidateCapability(value: unknown): GeneralImageDiagnosticCandidateCapability | null {
  const v = readExactDataRecord(value, { required: ['version', 'ready', 'maxCropEdge', 'maxRetained'] });
  return v?.version === SCHEMA && typeof v.ready === 'boolean' && v.maxCropEdge === LIMITS.maxCropEdge && v.maxRetained === LIMITS.maxRetained
    ? Object.freeze({ version: SCHEMA, ready: v.ready, maxCropEdge: LIMITS.maxCropEdge, maxRetained: LIMITS.maxRetained }) : null;
}
export function parseGeneralImageDiagnosticCandidateProposal(value: unknown): GeneralImageDiagnosticCandidateProposal | null {
  const v = readExactDataRecord(value, { required: ['kind', 'program', 'explanation', 'rect', 'label', 'encoding'] });
  const rect = v ? parseGeneralImageDiagnosticCandidateRect(v.rect) : null;
  return v?.kind === 'diagnostic-candidate' && rect && text(v.program, GENERAL_IMAGE_LIMITS.maxProgramCharacters) && text(v.explanation, 8000) && text(v.label, LIMITS.maxLabelCharacters) && text(v.encoding, LIMITS.maxEncodingCharacters)
    ? Object.freeze({ kind: 'diagnostic-candidate', program: v.program, explanation: v.explanation, rect, label: v.label, encoding: v.encoding }) : null;
}
const targetKeys = ['outputId', 'scopeDigest', 'observationRevision', 'observedPixelDigest', 'observedPngDigest', 'width', 'height'] as const;
export function parseGeneralImageDiagnosticCandidateSelection(value: unknown): GeneralImageDiagnosticCandidateSelection | null {
  const v = readExactDataRecord(value, { required: ['outputId', 'scopeDigest', 'observationRevision', 'pixels'] });
  const pixels = v ? parseGeneralImagePixels(v.pixels) : null;
  return v && id(v.outputId) && hash(v.scopeDigest) && count(v.observationRevision) && pixels
    ? Object.freeze({ outputId: v.outputId, scopeDigest: v.scopeDigest, observationRevision: v.observationRevision, pixels: Object.freeze(pixels) }) : null;
}
export function parseGeneralImageDiagnosticCandidateTarget(value: unknown): GeneralImageDiagnosticCandidateTarget | null {
  const v = readExactDataRecord(value, { required: targetKeys });
  return v && id(v.outputId) && hash(v.scopeDigest) && count(v.observationRevision) && hash(v.observedPixelDigest) && hash(v.observedPngDigest) && grid(v.width, v.height)
    ? Object.freeze({ outputId: v.outputId, scopeDigest: v.scopeDigest, observationRevision: v.observationRevision, observedPixelDigest: v.observedPixelDigest, observedPngDigest: v.observedPngDigest, width: v.width, height: v.height as number }) : null;
}
export function parseGeneralImageDiagnosticCandidateBasis(value: unknown): GeneralImageDiagnosticCandidateBasis | null {
  const v = readExactDataRecord(value, { required: ['kind', 'basisId', 'outputId', 'scopeDigest', 'observationRevision', 'observedPixelDigest', 'observedPngDigest'] });
  return v?.kind === 'original-output' && id(v.basisId) && v.basisId.startsWith(GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_OUTPUT_PREFIX) && v.basisId.length > GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_OUTPUT_PREFIX.length
    && id(v.outputId) && hash(v.scopeDigest) && count(v.observationRevision) && hash(v.observedPixelDigest) && hash(v.observedPngDigest)
    ? Object.freeze({ kind: 'original-output', basisId: v.basisId, outputId: v.outputId, scopeDigest: v.scopeDigest, observationRevision: v.observationRevision, observedPixelDigest: v.observedPixelDigest, observedPngDigest: v.observedPngDigest }) : null;
}
export function parseGeneralImageDiagnosticCandidateRequest(value: unknown): GeneralImageDiagnosticCandidateRequest | null {
  const v = readExactDataRecord(value, { required: ['version', 'taskId', 'intentEpoch', 'sourceDigest', 'assets', 'selection', 'program', 'rect', 'label', 'encoding'] });
  const raw = v ? readDenseDataArray(v.assets, 2) : null;
  const assets = raw?.map(parseGeneralImageAsset), rect = v ? parseGeneralImageDiagnosticCandidateRect(v.rect) : null;
  const source = assets?.[0], mask = assets?.[1];
  const selection = v ? parseGeneralImageDiagnosticCandidateSelection(v.selection) : null;
  if (!v || v.version !== SCHEMA || !id(v.taskId) || !count(v.intentEpoch) || !hash(v.sourceDigest) || !assets || !source || source.id !== 'source' || source.role !== 'source' || !selection || selection.pixels.width !== source.width || selection.pixels.height !== source.height || assets.some(asset => asset === null) || assets.length === 2 && (!mask || mask.id !== 'mask' || mask.role !== 'mask' || mask.width !== source.width || mask.height !== source.height)
    || assets.reduce((sum, asset) => sum + (asset ? asset.width * asset.height : 0), selection.pixels.width * selection.pixels.height) > GENERAL_IMAGE_LIMITS.maxTotalPixels
    || !rect || rect.x + rect.width > source.width || rect.y + rect.height > source.height || !text(v.program, GENERAL_IMAGE_LIMITS.maxProgramCharacters) || !text(v.label, LIMITS.maxLabelCharacters) || !text(v.encoding, LIMITS.maxEncodingCharacters)) return null;
  return Object.freeze({ version: SCHEMA, taskId: v.taskId, intentEpoch: v.intentEpoch, sourceDigest: v.sourceDigest, assets: Object.freeze(assets as NonNullable<typeof source>[]), selection, program: v.program, rect, label: v.label, encoding: v.encoding });
}
const descriptorKeys = ['version', 'id', 'taskId', 'intentEpoch', 'sourceDigest', 'sourceWidth', 'sourceHeight', 'permissionDigest', 'basis', 'rect', 'width', 'height', 'rasterDigest', 'label', 'encoding'] as const;
export function parseGeneralImageDiagnosticCandidateDescriptor(value: unknown): GeneralImageDiagnosticCandidateDescriptor | null {
  const v = readExactDataRecord(value, { required: descriptorKeys }), rect = v ? parseGeneralImageDiagnosticCandidateRect(v.rect) : null;
  const basis = v ? parseGeneralImageDiagnosticCandidateBasis(v.basis) : null;
  if (!v || !basis || v.version !== SCHEMA || !mapId(v.id) || !id(v.taskId) || !count(v.intentEpoch) || !hash(v.sourceDigest) || !grid(v.sourceWidth, v.sourceHeight) || v.permissionDigest !== null && !hash(v.permissionDigest)
    || !rect || rect.x + rect.width > v.sourceWidth || rect.y + rect.height > (v.sourceHeight as number) || v.width !== rect.width || v.height !== rect.height || !hash(v.rasterDigest) || !text(v.label, LIMITS.maxLabelCharacters) || !text(v.encoding, LIMITS.maxEncodingCharacters)) return null;
  return Object.freeze({ ...v, rect, basis }) as unknown as GeneralImageDiagnosticCandidateDescriptor;
}
export function describeGeneralImageDiagnosticCandidate(record: GeneralImageDiagnosticCandidateRecord): GeneralImageDiagnosticCandidateDescriptor {
  const descriptor = parseGeneralImageDiagnosticCandidateDescriptor(Object.fromEntries(descriptorKeys.map(key => [key, record[key]])));
  if (!descriptor) throw new Error('Invalid diagnostic raster descriptor.');
  return descriptor;
}
export function parseGeneralImageDiagnosticCandidateRecord(value: unknown): GeneralImageDiagnosticCandidateRecord | null {
  const v = readExactDataRecord(value, { required: [...descriptorKeys, 'rgbaBase64', 'report'] });
  const descriptor = v ? parseGeneralImageDiagnosticCandidateDescriptor(Object.fromEntries(descriptorKeys.map(key => [key, v[key]]))) : null;
  const report = v ? parseGeneralImageProgramReport(v.report) : null;
  if (!v || !descriptor || !report || typeof v.rgbaBase64 !== 'string' || v.rgbaBase64.length > Math.ceil(descriptor.width * descriptor.height * 4 / 3) * 4) return null;
  const bytes = decodeGeneralImagePixels({ width: descriptor.width, height: descriptor.height, rgbaBase64: v.rgbaBase64 });
  if (!bytes) return null;
  let opaque = true; for (let index = 3; index < bytes.length; index += 4) if (bytes[index] !== 255) { opaque = false; break; }
  bytes.fill(0);
  return opaque ? Object.freeze({ ...descriptor, rgbaBase64: v.rgbaBase64, report: Object.freeze(report) }) : null;
}
export function parseGeneralImageDiagnosticCandidateResult(value: unknown): GeneralImageDiagnosticCandidateResult | null {
  const image = readExactDataRecord(value, { required: ['kind', 'record'] });
  if (image?.kind === 'diagnostic-candidate') { const record = parseGeneralImageDiagnosticCandidateRecord(image.record); return record ? Object.freeze({ kind: 'diagnostic-candidate', record }) : null; }
  const refusal = readExactDataRecord(value, { required: ['kind', 'diagnostic'] });
  const diagnostic = refusal ? parseGeneralImageExperimentDiagnostic(refusal.diagnostic) : null;
  return refusal?.kind === 'refused' && diagnostic ? Object.freeze({ kind: 'refused', diagnostic: Object.freeze(diagnostic) }) : null;
}
/** Dimension text and straight RGBA bytes are hashed under the shared NUL-delimited domain. */
export async function digestGeneralImageDiagnosticCandidateRaster(pixels: GeneralImagePixels): Promise<string> {
  if (!count(pixels.width) || !count(pixels.height) || pixels.width < 1 || pixels.height < 1 || pixels.width > LIMITS.maxCropEdge || pixels.height > LIMITS.maxCropEdge) throw new Error('Invalid diagnostic raster dimensions.');
  const bytes = decodeGeneralImagePixels(pixels);
  if (!bytes) throw new Error('Invalid diagnostic raster pixels.');
  try {
    for (let index = 3; index < bytes.length; index += 4) if (bytes[index] !== 255) throw new Error('Diagnostic rasters must be opaque.');
    const prefix = new TextEncoder().encode(`${pixels.width}x${pixels.height}\n`), payload = new Uint8Array(prefix.length + bytes.length);
    payload.set(prefix); payload.set(bytes, prefix.length);
    try { return await sha256Bytes(payload, { domain: GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_DIGEST_DOMAIN }); } finally { payload.fill(0); }
  } finally { bytes.fill(0); }
}

export function parseGeneralImageDiagnosticCandidateRetireRequest(value: unknown): GeneralImageDiagnosticCandidateRetireRequest | null {
  const v = readExactDataRecord(value, { required: ['version', 'taskId', 'intentEpoch', 'sourceDigest', 'throughObservationRevision'] });
  return v?.version === SCHEMA && id(v.taskId) && count(v.intentEpoch) && hash(v.sourceDigest) && count(v.throughObservationRevision)
    ? Object.freeze({ version: SCHEMA, taskId: v.taskId, intentEpoch: v.intentEpoch, sourceDigest: v.sourceDigest, throughObservationRevision: v.throughObservationRevision }) : null;
}
export function parseGeneralImageDiagnosticCandidateRetireResult(value: unknown): GeneralImageDiagnosticCandidateRetireResult | null {
  const v = readExactDataRecord(value, { required: ['version', 'taskId', 'intentEpoch', 'sourceDigest', 'throughObservationRevision', 'retired'] });
  const request = v ? parseGeneralImageDiagnosticCandidateRetireRequest({ version: v.version, taskId: v.taskId, intentEpoch: v.intentEpoch, sourceDigest: v.sourceDigest, throughObservationRevision: v.throughObservationRevision }) : null;
  return request && v?.retired === true ? Object.freeze({ ...request, retired: true }) : null;
}
