import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { decodeGeneralImagePixels } from './pixels';
import { GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA as SCHEMA, type GeneralImageContinuationReviewBinding, type GeneralImageContinuationReviewCapability } from './continuationReviewTypes';

export function parseGeneralImageContinuationReviewCapability(value: unknown): GeneralImageContinuationReviewCapability | null {
  const v = readExactDataRecord(value, { required: ['version', 'ready'] });
  return v?.version === SCHEMA && typeof v.ready === 'boolean' ? Object.freeze({ version: SCHEMA, ready: v.ready }) : null;
}
export function parseGeneralImageContinuationReviewBinding(value: unknown): GeneralImageContinuationReviewBinding | null {
  const v = readExactDataRecord(value, { required: ['version', 'parentOutputId', 'parent'] });
  if (!v || v.version !== SCHEMA || typeof v.parentOutputId !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(v.parentOutputId)) return null;
  const p = readExactDataRecord(v.parent, { required: ['width', 'height', 'rgbaBase64'] });
  if (!p || typeof p.width !== 'number' || typeof p.height !== 'number' || typeof p.rgbaBase64 !== 'string') return null;
  const parent = { width: p.width, height: p.height, rgbaBase64: p.rgbaBase64 };
  const bytes = decodeGeneralImagePixels(parent);
  if (!bytes) return null;
  bytes.fill(0);
  return Object.freeze({ version: SCHEMA, parentOutputId: v.parentOutputId, parent: Object.freeze(parent) });
}
