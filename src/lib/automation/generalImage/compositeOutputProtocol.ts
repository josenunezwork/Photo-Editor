import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Text } from '@/lib/automation/core/digest';
import { parseGeneralImageIntermediateFinalReceipt } from './intermediateArtifactProtocol';
import { GENERAL_IMAGE_INTERMEDIATE_TASK_MAX_PIXELS } from './intermediateTaskTypes';
import { GENERAL_IMAGE_COMPOSITE_OUTPUT_SCHEMA as SCHEMA, GENERAL_IMAGE_COMPOSITE_ORIGIN_DIGEST_DOMAIN, type GeneralImageCompositeOutputCapability, type GeneralImageCompositeOutputBinding, type GeneralImageCompositeOutputOrigin } from './compositeOutputTypes';

const hash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const id = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value);
const count = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
export function parseGeneralImageCompositeOutputCapability(value: unknown): GeneralImageCompositeOutputCapability | null {
  const v = readExactDataRecord(value, { required: ['version', 'ready'] });
  return v?.version === SCHEMA && typeof v.ready === 'boolean' ? Object.freeze({ version: SCHEMA, ready: v.ready }) : null;
}
export function parseGeneralImageCompositeOutputBinding(value: unknown): GeneralImageCompositeOutputBinding | null {
  const v = readExactDataRecord(value, { required: ['version', 'originId', 'originDigest'] });
  return v?.version === SCHEMA && id(v.originId) && hash(v.originDigest) ? Object.freeze({ version: SCHEMA, originId: v.originId, originDigest: v.originDigest }) : null;
}
export function parseGeneralImageCompositeOutputOrigin(value: unknown): GeneralImageCompositeOutputOrigin | null {
  const v = readExactDataRecord(value, { required: ['version', 'originId', 'taskId', 'intentEpoch', 'width', 'height', 'sourceSha256', 'protectionMaskSha256', 'scopeDigest', 'serviceContextDigest', 'generationReceiptDigest', 'useReviewReceiptDigest', 'finalPngDigest', 'final'] });
  const final = v ? parseGeneralImageIntermediateFinalReceipt(v.final) : null;
  if (!v || v.version !== SCHEMA || !id(v.originId) || !id(v.taskId) || !count(v.intentEpoch) || !count(v.width) || !count(v.height) || v.width < 1 || v.height < 1 || v.width * v.height > GENERAL_IMAGE_INTERMEDIATE_TASK_MAX_PIXELS
    || !hash(v.sourceSha256) || v.protectionMaskSha256 !== null && !hash(v.protectionMaskSha256) || !hash(v.scopeDigest) || !hash(v.serviceContextDigest) || !hash(v.generationReceiptDigest) || !hash(v.useReviewReceiptDigest) || !hash(v.finalPngDigest) || !final || v.protectionMaskSha256 !== null && v.protectionMaskSha256 !== final.finalSupportSha256) return null;
  return Object.freeze({ ...v, final }) as unknown as GeneralImageCompositeOutputOrigin;
}
/** Canonical metadata uses the shared digest helper's NUL-delimited domain prefix. */
export async function digestGeneralImageCompositeOutputOrigin(value: GeneralImageCompositeOutputOrigin): Promise<string> {
  const parsed = parseGeneralImageCompositeOutputOrigin(value);
  if (!parsed) throw new Error('Invalid composite output origin.');
  return sha256Text(canonicalStableJson(parsed, { maxDepth: 4, maxNodes: 100, maxStringCodeUnits: 16000, maxUtf8Bytes: 32000 }), { domain: GENERAL_IMAGE_COMPOSITE_ORIGIN_DIGEST_DOMAIN });
}
