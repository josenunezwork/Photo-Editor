import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { decodeGeneralImagePixels } from './pixels';
import { parseGeneralImageAsset, parseGeneralImageExperimentDiagnostic, parseGeneralImageProgramReport } from './protocol';
import { GENERAL_IMAGE_LIMITS, type GeneralImageInspectionRect, type GeneralImagePixels } from './types';
import { GENERAL_IMAGE_DIAGNOSTIC_RASTER_SCHEMA as SCHEMA, GENERAL_IMAGE_DIAGNOSTIC_RASTER_LIMITS as LIMITS, GENERAL_IMAGE_DIAGNOSTIC_RASTER_DIGEST_DOMAIN, type GeneralImageDiagnosticRasterCapability, type GeneralImageDiagnosticRasterProposal, type GeneralImageDiagnosticRasterRequest, type GeneralImageDiagnosticRasterDescriptor, type GeneralImageDiagnosticRasterRecord, type GeneralImageDiagnosticRasterResult, type GeneralImageDiagnosticRasterRetireRequest, type GeneralImageDiagnosticRasterRetireResult } from './diagnosticRasterTypes';

const hash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const id = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value);
const mapId = (value: unknown): value is string => id(value) && /^diagnostic-[A-Za-z0-9_-]+$/.test(value);
const count = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const text = (value: unknown, max: number): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= max;
function grid(width: unknown, height: unknown): width is number { return count(width) && count(height) && width > 0 && height > 0 && width * height <= GENERAL_IMAGE_LIMITS.maxPixels; }
export function parseGeneralImageDiagnosticRasterRect(value: unknown): GeneralImageInspectionRect | null {
  const v = readExactDataRecord(value, { required: ['x', 'y', 'width', 'height'] });
  return v && count(v.x) && count(v.y) && count(v.width) && count(v.height) && v.width > 0 && v.height > 0 && v.width <= LIMITS.maxCropEdge && v.height <= LIMITS.maxCropEdge && v.x + v.width <= GENERAL_IMAGE_LIMITS.maxPixels && v.y + v.height <= GENERAL_IMAGE_LIMITS.maxPixels
    ? Object.freeze({ x: v.x, y: v.y, width: v.width, height: v.height }) : null;
}
export function parseGeneralImageDiagnosticRasterCapability(value: unknown): GeneralImageDiagnosticRasterCapability | null {
  const v = readExactDataRecord(value, { required: ['version', 'ready', 'maxCropEdge', 'maxRetained'] });
  return v?.version === SCHEMA && typeof v.ready === 'boolean' && v.maxCropEdge === LIMITS.maxCropEdge && v.maxRetained === LIMITS.maxRetained
    ? Object.freeze({ version: SCHEMA, ready: v.ready, maxCropEdge: LIMITS.maxCropEdge, maxRetained: LIMITS.maxRetained }) : null;
}
export function parseGeneralImageDiagnosticRasterProposal(value: unknown): GeneralImageDiagnosticRasterProposal | null {
  const v = readExactDataRecord(value, { required: ['kind', 'program', 'explanation', 'rect', 'label', 'encoding'] });
  const rect = v ? parseGeneralImageDiagnosticRasterRect(v.rect) : null;
  return v?.kind === 'diagnostic-raster' && rect && text(v.program, GENERAL_IMAGE_LIMITS.maxProgramCharacters) && text(v.explanation, 8000) && text(v.label, LIMITS.maxLabelCharacters) && text(v.encoding, LIMITS.maxEncodingCharacters)
    ? Object.freeze({ kind: 'diagnostic-raster', program: v.program, explanation: v.explanation, rect, label: v.label, encoding: v.encoding }) : null;
}
export function parseGeneralImageDiagnosticRasterRequest(value: unknown): GeneralImageDiagnosticRasterRequest | null {
  const v = readExactDataRecord(value, { required: ['version', 'taskId', 'intentEpoch', 'sourceDigest', 'assets', 'program', 'rect', 'label', 'encoding'] });
  const raw = v ? readDenseDataArray(v.assets, 2) : null;
  const assets = raw?.map(parseGeneralImageAsset), rect = v ? parseGeneralImageDiagnosticRasterRect(v.rect) : null;
  const source = assets?.[0], mask = assets?.[1];
  if (!v || v.version !== SCHEMA || !id(v.taskId) || !count(v.intentEpoch) || !hash(v.sourceDigest) || !assets || !source || source.role !== 'source' || assets.some(asset => asset === null) || assets.length === 2 && (!mask || mask.role !== 'mask' || mask.id === source.id || mask.width !== source.width || mask.height !== source.height)
    || !rect || rect.x + rect.width > source.width || rect.y + rect.height > source.height || !text(v.program, GENERAL_IMAGE_LIMITS.maxProgramCharacters) || !text(v.label, LIMITS.maxLabelCharacters) || !text(v.encoding, LIMITS.maxEncodingCharacters)) return null;
  return Object.freeze({ version: SCHEMA, taskId: v.taskId, intentEpoch: v.intentEpoch, sourceDigest: v.sourceDigest, assets: Object.freeze(assets as NonNullable<typeof source>[]), program: v.program, rect, label: v.label, encoding: v.encoding });
}
const descriptorKeys = ['version', 'id', 'taskId', 'intentEpoch', 'sourceDigest', 'sourceWidth', 'sourceHeight', 'permissionDigest', 'rect', 'width', 'height', 'rasterDigest', 'label', 'encoding'] as const;
export function parseGeneralImageDiagnosticRasterDescriptor(value: unknown): GeneralImageDiagnosticRasterDescriptor | null {
  const v = readExactDataRecord(value, { required: descriptorKeys }), rect = v ? parseGeneralImageDiagnosticRasterRect(v.rect) : null;
  if (!v || v.version !== SCHEMA || !mapId(v.id) || !id(v.taskId) || !count(v.intentEpoch) || !hash(v.sourceDigest) || !grid(v.sourceWidth, v.sourceHeight) || v.permissionDigest !== null && !hash(v.permissionDigest)
    || !rect || rect.x + rect.width > v.sourceWidth || rect.y + rect.height > (v.sourceHeight as number) || v.width !== rect.width || v.height !== rect.height || !hash(v.rasterDigest) || !text(v.label, LIMITS.maxLabelCharacters) || !text(v.encoding, LIMITS.maxEncodingCharacters)) return null;
  return Object.freeze({ ...v, rect }) as unknown as GeneralImageDiagnosticRasterDescriptor;
}
export function describeGeneralImageDiagnosticRaster(record: GeneralImageDiagnosticRasterRecord): GeneralImageDiagnosticRasterDescriptor {
  const descriptor = parseGeneralImageDiagnosticRasterDescriptor(Object.fromEntries(descriptorKeys.map(key => [key, record[key]])));
  if (!descriptor) throw new Error('Invalid diagnostic raster descriptor.');
  return descriptor;
}
export function parseGeneralImageDiagnosticRasterRecord(value: unknown): GeneralImageDiagnosticRasterRecord | null {
  const v = readExactDataRecord(value, { required: [...descriptorKeys, 'rgbaBase64', 'report'] });
  const descriptor = v ? parseGeneralImageDiagnosticRasterDescriptor(Object.fromEntries(descriptorKeys.map(key => [key, v[key]]))) : null;
  const report = v ? parseGeneralImageProgramReport(v.report) : null;
  if (!v || !descriptor || !report || typeof v.rgbaBase64 !== 'string' || v.rgbaBase64.length > Math.ceil(descriptor.width * descriptor.height * 4 / 3) * 4) return null;
  const bytes = decodeGeneralImagePixels({ width: descriptor.width, height: descriptor.height, rgbaBase64: v.rgbaBase64 });
  if (!bytes) return null;
  let opaque = true; for (let index = 3; index < bytes.length; index += 4) if (bytes[index] !== 255) { opaque = false; break; }
  bytes.fill(0);
  return opaque ? Object.freeze({ ...descriptor, rgbaBase64: v.rgbaBase64, report: Object.freeze(report) }) : null;
}
export function parseGeneralImageDiagnosticRasterResult(value: unknown): GeneralImageDiagnosticRasterResult | null {
  const image = readExactDataRecord(value, { required: ['kind', 'record'] });
  if (image?.kind === 'diagnostic-raster') { const record = parseGeneralImageDiagnosticRasterRecord(image.record); return record ? Object.freeze({ kind: 'diagnostic-raster', record }) : null; }
  const refusal = readExactDataRecord(value, { required: ['kind', 'diagnostic'] });
  const diagnostic = refusal ? parseGeneralImageExperimentDiagnostic(refusal.diagnostic) : null;
  return refusal?.kind === 'refused' && diagnostic ? Object.freeze({ kind: 'refused', diagnostic: Object.freeze(diagnostic) }) : null;
}
/** Dimension text and straight RGBA bytes are hashed under the shared NUL-delimited domain. */
export async function digestGeneralImageDiagnosticRaster(pixels: GeneralImagePixels): Promise<string> {
  if (!count(pixels.width) || !count(pixels.height) || pixels.width < 1 || pixels.height < 1 || pixels.width > LIMITS.maxCropEdge || pixels.height > LIMITS.maxCropEdge) throw new Error('Invalid diagnostic raster dimensions.');
  const bytes = decodeGeneralImagePixels(pixels);
  if (!bytes) throw new Error('Invalid diagnostic raster pixels.');
  try {
    for (let index = 3; index < bytes.length; index += 4) if (bytes[index] !== 255) throw new Error('Diagnostic rasters must be opaque.');
    const prefix = new TextEncoder().encode(`${pixels.width}x${pixels.height}\n`), payload = new Uint8Array(prefix.length + bytes.length);
    payload.set(prefix); payload.set(bytes, prefix.length);
    try { return await sha256Bytes(payload, { domain: GENERAL_IMAGE_DIAGNOSTIC_RASTER_DIGEST_DOMAIN }); } finally { payload.fill(0); }
  } finally { bytes.fill(0); }
}

export function parseGeneralImageDiagnosticRasterRetireRequest(value: unknown): GeneralImageDiagnosticRasterRetireRequest | null {
  const v = readExactDataRecord(value, { required: ['version', 'taskId', 'intentEpoch', 'sourceDigest'] });
  return v?.version === SCHEMA && id(v.taskId) && count(v.intentEpoch) && hash(v.sourceDigest)
    ? Object.freeze({ version: SCHEMA, taskId: v.taskId, intentEpoch: v.intentEpoch, sourceDigest: v.sourceDigest }) : null;
}
export function parseGeneralImageDiagnosticRasterRetireResult(value: unknown): GeneralImageDiagnosticRasterRetireResult | null {
  const v = readExactDataRecord(value, { required: ['version', 'taskId', 'intentEpoch', 'sourceDigest', 'retired'] });
  const request = v ? parseGeneralImageDiagnosticRasterRetireRequest({ version: v.version, taskId: v.taskId, intentEpoch: v.intentEpoch, sourceDigest: v.sourceDigest }) : null;
  return request && v?.retired === true ? Object.freeze({ ...request, retired: true }) : null;
}
