import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { digestDiagnosticRaster } from './diagnosticRasterDigest';
import { GENERAL_IMAGE_LIMITS, type GeneralImageInspectionRect, type GeneralImagePixels } from './types';
import { GENERAL_IMAGE_DIAGNOSTIC_RASTER_SCHEMA as SCHEMA, GENERAL_IMAGE_DIAGNOSTIC_RASTER_LIMITS as LIMITS, GENERAL_IMAGE_DIAGNOSTIC_RASTER_DIGEST_DOMAIN, type GeneralImageDiagnosticRasterCapability, type GeneralImageDiagnosticRasterProposal, type GeneralImageDiagnosticRasterDescriptor } from './diagnosticRasterTypes';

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
const descriptorKeys = ['version', 'id', 'taskId', 'intentEpoch', 'sourceDigest', 'sourceWidth', 'sourceHeight', 'permissionDigest', 'rect', 'width', 'height', 'rasterDigest', 'label', 'encoding'] as const;
export function parseGeneralImageDiagnosticRasterDescriptor(value: unknown): GeneralImageDiagnosticRasterDescriptor | null {
  const v = readExactDataRecord(value, { required: descriptorKeys }), rect = v ? parseGeneralImageDiagnosticRasterRect(v.rect) : null;
  if (!v || v.version !== SCHEMA || !mapId(v.id) || !id(v.taskId) || !count(v.intentEpoch) || !hash(v.sourceDigest) || !grid(v.sourceWidth, v.sourceHeight) || v.permissionDigest !== null && !hash(v.permissionDigest)
    || !rect || rect.x + rect.width > v.sourceWidth || rect.y + rect.height > (v.sourceHeight as number) || v.width !== rect.width || v.height !== rect.height || !hash(v.rasterDigest) || !text(v.label, LIMITS.maxLabelCharacters) || !text(v.encoding, LIMITS.maxEncodingCharacters)) return null;
  return Object.freeze({ ...v, rect }) as unknown as GeneralImageDiagnosticRasterDescriptor;
}
export function digestGeneralImageDiagnosticRaster(pixels: GeneralImagePixels): Promise<string> {
  return digestDiagnosticRaster(pixels, LIMITS.maxCropEdge, GENERAL_IMAGE_DIAGNOSTIC_RASTER_DIGEST_DOMAIN);
}
