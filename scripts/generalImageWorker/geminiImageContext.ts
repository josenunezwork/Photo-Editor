import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_LIMITS, type GeneralImagePixels } from '@/lib/automation/generalImage/types';
import { encodeRgba8Png } from '@/lib/export/pngWriter';

export const GEMINI_ORIGINAL_DETAIL_SHARING = 'reviewed-original-native-detail' as const;
export interface GeminiNativeRect { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
export interface GeminiOriginalDetailContext {
  readonly sharing: typeof GEMINI_ORIGINAL_DETAIL_SHARING;
  readonly taskId: string;
  readonly intentEpoch: number;
  readonly targetPixelSha256: string;
  readonly maskPixelSha256: string | null;
  readonly originalSourceSha256: string;
  readonly original: GeneralImagePixels;
  readonly targetRectInOriginal: GeminiNativeRect;
  readonly detailRectInOriginal: GeminiNativeRect;
}
export interface PreparedGeminiOriginalDetail {
  readonly taskId: string;
  readonly intentEpoch: number;
  readonly targetPixelSha256: string;
  readonly maskPixelSha256: string | null;
  readonly originalSourceSha256: string;
  readonly originalWidth: number;
  readonly originalHeight: number;
  readonly targetRectInOriginal: GeminiNativeRect;
  readonly detailRectInOriginal: GeminiNativeRect;
  readonly pngBase64: string;
}
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
function rect(value: unknown): GeminiNativeRect | null {
  const data = readExactDataRecord(value, { required: ['x', 'y', 'width', 'height'] });
  return data && [data.x, data.y, data.width, data.height].every(item => typeof item === 'number' && Number.isSafeInteger(item)) && (data.x as number) >= 0 && (data.y as number) >= 0 && (data.width as number) > 0 && (data.height as number) > 0 ? Object.freeze({ x: data.x as number, y: data.y as number, width: data.width as number, height: data.height as number }) : null;
}
/** Snapshots one native ORIGINAL crop; no caller PNG, URL or additional image enters this context. */
export function prepareGeminiOriginalDetail(value: unknown): PreparedGeminiOriginalDetail {
  const data = readExactDataRecord(value, { required: ['sharing', 'taskId', 'intentEpoch', 'targetPixelSha256', 'maskPixelSha256', 'originalSourceSha256', 'original', 'targetRectInOriginal', 'detailRectInOriginal'] });
  const original = data ? readExactDataRecord(data.original, { required: ['width', 'height', 'rgbaBase64'] }) : null;
  const target = rect(data?.targetRectInOriginal), detail = rect(data?.detailRectInOriginal);
  const invalid = () => new Error('Gemini original detail context is not admitted.');
  if (!data || data.sharing !== GEMINI_ORIGINAL_DETAIL_SHARING || typeof data.taskId !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(data.taskId) || typeof data.intentEpoch !== 'number' || !Number.isSafeInteger(data.intentEpoch) || data.intentEpoch < 0 || typeof data.targetPixelSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(data.targetPixelSha256) || !(data.maskPixelSha256 === null || typeof data.maskPixelSha256 === 'string' && /^[a-f0-9]{64}$/.test(data.maskPixelSha256)) || typeof data.originalSourceSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(data.originalSourceSha256) || !original || typeof original.width !== 'number' || typeof original.height !== 'number' || !Number.isSafeInteger(original.width) || !Number.isSafeInteger(original.height) || original.width < 1 || original.height < 1 || original.width * original.height > GENERAL_IMAGE_LIMITS.maxPixels || typeof original.rgbaBase64 !== 'string' || !target || !detail || detail.width > 512 || detail.height > 512 || target.x + target.width > original.width || target.y + target.height > original.height || detail.x < target.x || detail.y < target.y || detail.x + detail.width > target.x + target.width || detail.y + detail.height > target.y + target.height) throw invalid();
  const bytes = decodeGeneralImagePixels({ width: original.width, height: original.height, rgbaBase64: original.rgbaBase64 });
  if (!bytes) throw invalid();
  const crop = new Uint8Array(detail.width * detail.height * 4);
  let png: Uint8Array | undefined;
  try {
    if (hash(bytes) !== data.originalSourceSha256) throw invalid();
    for (let y = 0; y < detail.height; y++) {
      const start = ((detail.y + y) * original.width + detail.x) * 4;
      crop.set(bytes.subarray(start, start + detail.width * 4), y * detail.width * 4);
    }
    png = encodeRgba8Png({ width: detail.width, height: detail.height, data: crop });
    return Object.freeze({ taskId: data.taskId, intentEpoch: data.intentEpoch, targetPixelSha256: data.targetPixelSha256, maskPixelSha256: data.maskPixelSha256, originalSourceSha256: data.originalSourceSha256, originalWidth: original.width, originalHeight: original.height, targetRectInOriginal: target, detailRectInOriginal: detail, pngBase64: Buffer.from(png).toString('base64') });
  } finally { bytes.fill(0); crop.fill(0); png?.fill(0); }
}

export function geminiOriginalDetailParts(context: PreparedGeminiOriginalDetail, target: GeneralImagePixels, targetBytes: Uint8Array, maskBytes: Uint8Array | null, taskId: string, intentEpoch: number, carrierX: number, carrierY: number): readonly Readonly<{ type: string; text?: string; mime_type?: string; data?: string }>[] {
  const rect = context.targetRectInOriginal, detail = context.detailRectInOriginal;
  if (taskId !== context.taskId || intentEpoch !== context.intentEpoch || target.width !== rect.width || target.height !== rect.height || hash(targetBytes) !== context.targetPixelSha256 || (maskBytes ? hash(maskBytes) : null) !== context.maskPixelSha256) throw new Error('Gemini original detail target binding is not admitted.');
  const local = { x: detail.x - rect.x, y: detail.y - rect.y, width: detail.width, height: detail.height };
  const carrier = { ...local, x: local.x + carrierX, y: local.y + carrierY };
  return [{ type: 'text', text: `The following single PNG is a read-only native ORIGINAL identity reference, not an edit target or a mask. ORIGINAL frame: ${context.originalWidth} x ${context.originalHeight}; ORIGINAL RGBA SHA256: ${context.originalSourceSha256}. ORIGINAL detail rectangle: ${JSON.stringify(detail)}. Target native rectangle in ORIGINAL coordinates: ${JSON.stringify(rect)}. The target is placed on the first image carrier at offset ${JSON.stringify({ x: carrierX, y: carrierY })}; this detail corresponds to target-local ${JSON.stringify(local)} and carrier ${JSON.stringify(carrier)}. Consult it only for the requested identity detail while preserving the target composition and mask boundaries. Return only the edited first image carrier, never a reference panel, collage or additional image.` }, { type: 'image', mime_type: 'image/png', data: context.pngBase64 }];
}
