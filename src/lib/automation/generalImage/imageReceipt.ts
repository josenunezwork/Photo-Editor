import { readExactDataRecord } from '@/lib/automation/core/exactData';
import type { GeneralImageImageReceipt, GeneralImageOutboundDisclosure, GeneralImageUpstreamFailureReason, GeneralImageUsageStatus } from './types';

const USAGE_STATUSES: readonly GeneralImageUsageStatus[] = ['unavailable', 'estimated-failed-no-image', 'not-billed-provider-docs', 'no-charge-reported'];

/** Maximum retained characters for an upstream error message text on a not-billed receipt. */
export const GENERAL_IMAGE_UPSTREAM_FAILURE_MESSAGE_MAX_CHARS = 200;
const MAX_FINISH_REASON_CHARS = 80;
const MAX_BLOCK_REASON_CHARS = 120;

const UPSTREAM_SAFETY_OR_POLICY_TOKEN_RE = /(?:^|[^a-z0-9])(?:image_)?(?:safety|prohibited(?:_content)?|blocklist|recitation|spii|policy|content_filter|moderation|harm_category_[a-z0-9_]+|safety_violation|policy_violation)(?:$|[^a-z0-9])/i;
const UPSTREAM_SAFETY_OR_POLICY_MESSAGE_RE = /\b(?:safety\s+(?:violation|violations|filter|filters|policy|policies|block|blocks|system|check|checks)|blocked\s+(?:due\s+to|by)\s+(?:our\s+|the\s+)?(?:safety|policy|content|moderation|watermark)|(?:content|usage|safety|watermark)\s+polic(?:y|ies)|policy\s+violation|prohibited\s+content|violates?\s+(?:our\s+)?(?:safety|content|usage)?\s*polic(?:y|ies)|content\s+moderation|rejected\s+by\s+(?:our\s+|the\s+)?(?:safety|policy|content))\b/i;

/** True when a recorded upstream failure reason indicates a provider safety or content-policy block rather than a transient error. */
export function isGeneralImageUpstreamSafetyOrPolicyBlock(failure: GeneralImageUpstreamFailureReason | undefined): boolean {
  if (!failure) return false;
  if (failure.blockReason && UPSTREAM_SAFETY_OR_POLICY_TOKEN_RE.test(failure.blockReason)) return true;
  if (failure.finishReason && UPSTREAM_SAFETY_OR_POLICY_TOKEN_RE.test(failure.finishReason)) return true;
  if (failure.message && UPSTREAM_SAFETY_OR_POLICY_MESSAGE_RE.test(failure.message)) return true;
  return false;
}

const DATA_IMAGE_URI_RE = /data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=\s]+/gi;
const LONG_BASE64_OR_IMAGE_HEADER_RE = /(?:\/9j\/|iVBORw0KGgo|R0lGOD|UklGR)[A-Za-z0-9+/=]{12,}|(?<![A-Za-z0-9+/=_-])[A-Za-z0-9+/]{64,}={0,2}(?![A-Za-z0-9+/=_-])/g;
const API_KEY_TOKEN_RE = /\b(?:AIza[0-9A-Za-z_-]{10,}|sk-[0-9A-Za-z_-]{10,}|ya29\.[0-9A-Za-z._-]{10,})\b/g;
const AUTH_SCHEME_RE = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const HEADER_SECRET_RE = /\b(x-goog-api-key|api[_-]?key|authorization|access[_-]?token|refresh[_-]?token|client[_-]?secret|secret|password)\s*([:=])\s*(['"]?)[^\s'",;}{)\]]+\3/gi;
// eslint-disable-next-line no-control-regex -- Strip ASCII control bytes before recording upstream error text.
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]+/g;

function containsSensitiveUpstreamPayload(value: string): boolean {
  DATA_IMAGE_URI_RE.lastIndex = 0;
  LONG_BASE64_OR_IMAGE_HEADER_RE.lastIndex = 0;
  API_KEY_TOKEN_RE.lastIndex = 0;
  AUTH_SCHEME_RE.lastIndex = 0;
  HEADER_SECRET_RE.lastIndex = 0;
  CONTROL_CHARS_RE.lastIndex = 0;
  return DATA_IMAGE_URI_RE.test(value)
    || LONG_BASE64_OR_IMAGE_HEADER_RE.test(value)
    || API_KEY_TOKEN_RE.test(value)
    || AUTH_SCHEME_RE.test(value)
    || HEADER_SECRET_RE.test(value)
    || CONTROL_CHARS_RE.test(value);
}

/** Redacts credentials, tokens, and image/base64 payloads, collapses whitespace, and bounds length. */
export function sanitizeGeneralImageUpstreamFailureText(
  raw: string,
  maxChars = GENERAL_IMAGE_UPSTREAM_FAILURE_MESSAGE_MAX_CHARS,
  extraSecrets: readonly string[] = [],
): string | undefined {
  let cleaned = raw;
  for (const secret of extraSecrets) {
    const trimmed = secret.trim();
    if (trimmed.length < 4) continue;
    cleaned = cleaned.split(trimmed).join('[redacted]');
    const encoded = encodeURIComponent(trimmed);
    if (encoded !== trimmed) cleaned = cleaned.split(encoded).join('[redacted]');
  }
  cleaned = cleaned
    .replace(DATA_IMAGE_URI_RE, '[redacted-image]')
    .replace(LONG_BASE64_OR_IMAGE_HEADER_RE, '[redacted-bytes]')
    .replace(API_KEY_TOKEN_RE, '[redacted-key]')
    .replace(AUTH_SCHEME_RE, '[redacted-auth]')
    .replace(HEADER_SECRET_RE, '[redacted-credential]')
    .replace(CONTROL_CHARS_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return undefined;
  return cleaned.length > maxChars ? cleaned.slice(0, maxChars).trimEnd() : cleaned;
}

/** Validates a bounded, sanitized upstream failure record; refuses credentials, raw image bytes, or unknown keys. */
export function parseGeneralImageUpstreamFailureReason(value: unknown): GeneralImageUpstreamFailureReason | null {
  const v = readExactDataRecord(value, { required: [], optional: ['httpStatus', 'finishReason', 'blockReason', 'message'] });
  if (!v) return null;
  let httpStatus: number | undefined;
  if (v.httpStatus !== undefined) {
    if (typeof v.httpStatus !== 'number' || !Number.isSafeInteger(v.httpStatus) || v.httpStatus < 100 || v.httpStatus > 599) return null;
    httpStatus = v.httpStatus;
  }
  const boundedText = (raw: unknown, max: number): string | null | undefined => {
    if (raw === undefined) return undefined;
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > max || containsSensitiveUpstreamPayload(trimmed)) return null;
    return trimmed;
  };
  const finishReason = boundedText(v.finishReason, MAX_FINISH_REASON_CHARS);
  const blockReason = boundedText(v.blockReason, MAX_BLOCK_REASON_CHARS);
  const message = boundedText(v.message, GENERAL_IMAGE_UPSTREAM_FAILURE_MESSAGE_MAX_CHARS);
  if (finishReason === null || blockReason === null || message === null) return null;
  if (httpStatus === undefined && finishReason === undefined && blockReason === undefined && message === undefined) return null;
  return Object.freeze({
    ...(httpStatus !== undefined ? { httpStatus } : {}),
    ...(finishReason !== undefined ? { finishReason } : {}),
    ...(blockReason !== undefined ? { blockReason } : {}),
    ...(message !== undefined ? { message } : {}),
  });
}

function isValidUsageStatusForReceipt(
  usageStatus: unknown,
  costStatus: GeneralImageImageReceipt['costStatus'],
  chargedMicros: number,
  hasUsage: boolean,
): usageStatus is GeneralImageUsageStatus {
  if (typeof usageStatus !== 'string' || !(USAGE_STATUSES as readonly string[]).includes(usageStatus) || hasUsage) return false;
  if (usageStatus === 'not-billed-provider-docs' || usageStatus === 'no-charge-reported') return costStatus === 'reported' && chargedMicros === 0;
  return costStatus === 'upper-bound';
}

export function parseGeneralImageOutboundDisclosure(value: unknown): GeneralImageOutboundDisclosure | null {
  const record = readExactDataRecord(value, { required: ['scope', 'referenceCount', 'outboundBytes'], optional: ['cropRect'] });
  const integer = (n: unknown, min: number, max: number): n is number =>
    typeof n === 'number' && Number.isSafeInteger(n) && n >= min && n <= max;
  if (!record || !integer(record.referenceCount, 0, 16) || !integer(record.outboundBytes, 1, 512 * 1024 * 1024)) return null;
  const { scope, referenceCount, outboundBytes } = record;
  if (scope === 'full-frame' && record.cropRect === undefined) return { scope, referenceCount, outboundBytes };
  if (scope !== 'crop') return null;
  const rect = readExactDataRecord(record.cropRect, { required: ['x', 'y', 'width', 'height'] });
  if (!rect || !integer(rect.x, 0, 65535) || !integer(rect.y, 0, 65535)
    || !integer(rect.width, 1, 65536) || !integer(rect.height, 1, 65536)) return null;
  return { scope, referenceCount, outboundBytes, cropRect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height } };
}

/** Spending survives unusable pixels; this parser admits only the receipt, independently of the image. */
export function parseGeneralImageImageReceipt(value: unknown): GeneralImageImageReceipt | null {
  const v = readExactDataRecord(value, { required: ['chargedMicros', 'costStatus'], optional: ['usage', 'reservedMicros', 'usageStatus', 'upstreamFailure', 'pricingBasis', 'disclosure'] });
  const count = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
  if (!v || !count(v.chargedMicros) || (v.costStatus !== 'actual' && v.costStatus !== 'reported' && v.costStatus !== 'upper-bound')) return null;
  if (v.reservedMicros !== undefined && (!count(v.reservedMicros) || v.reservedMicros < 1 || v.reservedMicros > 100_000_000)) return null;
  const disclosure = parseGeneralImageOutboundDisclosure(v.disclosure);
  if (v.disclosure !== undefined && !disclosure) return null;
  const costStatus = v.costStatus as GeneralImageImageReceipt['costStatus'];
  if (v.usageStatus !== undefined && !isValidUsageStatusForReceipt(v.usageStatus, costStatus, v.chargedMicros, v.usage !== undefined)) return null;
  let upstreamFailure: GeneralImageUpstreamFailureReason | undefined;
  if (v.upstreamFailure !== undefined) {
    if (v.usageStatus !== 'not-billed-provider-docs') return null;
    const parsedFailure = parseGeneralImageUpstreamFailureReason(v.upstreamFailure);
    if (!parsedFailure) return null;
    upstreamFailure = parsedFailure;
  }
  const usage = v.usage === undefined ? null : readExactDataRecord(v.usage, { required: ['textInputTokens', 'imageInputTokens', 'cachedTextInputTokens', 'cachedImageInputTokens', 'imageOutputTokens'] });
  if (v.usage !== undefined && (!usage || Object.values(usage).some(n => !count(n)) || Number(usage.cachedTextInputTokens) > Number(usage.textInputTokens) || Number(usage.cachedImageInputTokens) > Number(usage.imageInputTokens))) return null;
  if (costStatus === 'actual' && (!usage || v.reservedMicros === undefined)) return null;
  if (v.pricingBasis !== undefined && (costStatus !== 'actual' || typeof v.pricingBasis !== 'string' || !/^[ -~]{1,240}$/.test(v.pricingBasis))) return null;
  return {
    chargedMicros: v.chargedMicros,
    costStatus,
    ...(disclosure ? { disclosure } : {}),
    ...(v.reservedMicros === undefined ? {} : { reservedMicros: v.reservedMicros as number }),
    ...(v.usageStatus !== undefined ? { usageStatus: v.usageStatus as GeneralImageUsageStatus } : {}),
    ...(upstreamFailure ? { upstreamFailure } : {}),
    ...(typeof v.pricingBasis === 'string' ? { pricingBasis: v.pricingBasis } : {}),
    ...(usage ? { usage: { textInputTokens: Number(usage.textInputTokens), imageInputTokens: Number(usage.imageInputTokens), cachedTextInputTokens: Number(usage.cachedTextInputTokens), cachedImageInputTokens: Number(usage.cachedImageInputTokens), imageOutputTokens: Number(usage.imageOutputTokens) } } : {}),
  };
}

export function generalImageReceiptFromResult(result: GeneralImageImageReceipt): GeneralImageImageReceipt {
  return {
    chargedMicros: result.chargedMicros,
    costStatus: result.costStatus,
    ...(result.disclosure ? { disclosure: result.disclosure } : {}),
    ...(result.reservedMicros === undefined ? {} : { reservedMicros: result.reservedMicros }),
    ...(result.usage ? { usage: result.usage } : {}),
    ...(result.usageStatus ? { usageStatus: result.usageStatus } : {}),
    ...(result.pricingBasis ? { pricingBasis: result.pricingBasis } : {}),
    ...(result.upstreamFailure ? { upstreamFailure: result.upstreamFailure } : {}),
  };
}
