import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { parseGeneralImageAsset } from './protocol';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset } from './types';

export interface GeneralImagePhotoWarmupRequest {
  readonly version: typeof GENERAL_IMAGE_PROTOCOL;
  readonly source: GeneralImageAsset;
}
export interface GeneralImagePhotoWarmupResult {
  readonly version: typeof GENERAL_IMAGE_PROTOCOL;
  readonly ready: true;
  readonly sourceSha256: string;
  readonly width: number;
  readonly height: number;
}

/** A paired caller supplies one selected photo; warming creates no task, region or model dispatch. */
export function parseGeneralImagePhotoWarmupRequest(value: unknown): GeneralImagePhotoWarmupRequest | null {
  const record = readExactDataRecord(value, { required: ['version', 'source'] });
  const source = record ? parseGeneralImageAsset(record.source) : null;
  return record?.version === GENERAL_IMAGE_PROTOCOL && source?.role === 'source' && source.id === 'source' ? { version: GENERAL_IMAGE_PROTOCOL, source } : null;
}

export function parseGeneralImagePhotoWarmupResult(value: unknown, source: GeneralImageAsset): GeneralImagePhotoWarmupResult | null {
  const record = readExactDataRecord(value, { required: ['version', 'ready', 'sourceSha256', 'width', 'height'] });
  return record?.version === GENERAL_IMAGE_PROTOCOL && record.ready === true && typeof record.sourceSha256 === 'string' && /^[a-f0-9]{64}$/.test(record.sourceSha256)
    && record.width === source.width && record.height === source.height
    ? { version: GENERAL_IMAGE_PROTOCOL, ready: true, sourceSha256: record.sourceSha256, width: source.width, height: source.height } : null;
}
