import { describe, expect, it } from 'vitest';
import { GeneralImageImageServiceError, GENERAL_IMAGE_RESPONSE_FINISH_REASONS } from './errors';
import type { GeneralImageImageReceipt } from './types';
import { canAutoRetryPaidImageFailure, isVerifiedEmptyImageReply, isAllowedEmptyImageFinishReason } from './paidActionDisclosure';

describe('paid image retry eligibility', () => {
  it('admits provider-documented zero-cost failures', () => {
    expect(canAutoRetryPaidImageFailure({ usageStatus: 'not-billed-provider-docs', chargedMicros: 0 })).toBe(true);
  });

  it('requires a new user-authorized hold after a charge or an ambiguous failure', () => {
    expect(canAutoRetryPaidImageFailure({ usageStatus: 'estimated-failed-no-image', chargedMicros: 33_600 })).toBe(false);
    expect(canAutoRetryPaidImageFailure({ usageStatus: 'no-charge-reported', chargedMicros: 0 })).toBe(false);
    expect(canAutoRetryPaidImageFailure({ usageStatus: 'not-billed-provider-docs', chargedMicros: 1 })).toBe(false);
    expect(canAutoRetryPaidImageFailure({ usageStatus: 'unavailable', chargedMicros: 0 })).toBe(false);
    expect(canAutoRetryPaidImageFailure(undefined)).toBe(false);
  });
});

const emptyReceipt: GeneralImageImageReceipt = {
  chargedMicros: 15_077, reservedMicros: 150_000, costStatus: 'actual',
  usage: { textInputTokens: 126, imageInputTokens: 2240, cachedTextInputTokens: 0, cachedImageInputTokens: 0, imageOutputTokens: 0 },
};
const emptyDiagnostic = { revision: 'general-image-response-diagnostic-v1', reason: 'response-envelope', finishReason: 'INCOMPLETE' } as const;
const emptyError = (receipt: GeneralImageImageReceipt = emptyReceipt) =>
  new GeneralImageImageServiceError('invalid', 'sent', emptyDiagnostic, undefined, receipt);

describe('verified empty reply admission', () => {
  it('admits the actually billed shadow-04-shaped reply', () => {
    expect(isVerifiedEmptyImageReply(emptyError())).toBe(true);
  });
  const allowed = ['INCOMPLETE', 'MAX_TOKENS', 'NO_IMAGE', 'IMAGE_OTHER', 'OTHER', 'STOP', 'COMPLETED', 'UNKNOWN'];
  it.each([undefined, ...GENERAL_IMAGE_RESPONSE_FINISH_REASONS])('checks finish reason %s', finishReason => {
    const error = new GeneralImageImageServiceError('invalid', 'sent', { revision: emptyDiagnostic.revision, reason: emptyDiagnostic.reason, ...(finishReason === undefined ? {} : { finishReason }) }, undefined, emptyReceipt);
    expect(isVerifiedEmptyImageReply(error)).toBe(finishReason === undefined || allowed.includes(finishReason));
  });
  it.each(['', 'BOGUS', 'safety'])('rejects unknown finish reason %s', reason => {
    expect(isAllowedEmptyImageFinishReason(reason)).toBe(false);
  });
  it('accepts image-count diagnostics', () => {
    expect(isVerifiedEmptyImageReply(new GeneralImageImageServiceError('invalid', 'sent',
      { ...emptyDiagnostic, reason: 'image-count' }, undefined, emptyReceipt))).toBe(true);
  });
  it.each([
    ['upper-bound', { costStatus: 'upper-bound' }], ['reported', { costStatus: 'reported' }],
    ['estimated', { usageStatus: 'estimated-failed-no-image' }],
    ['not-billed', { usageStatus: 'not-billed-provider-docs' }],
    ['output tokens', { usage: { ...emptyReceipt.usage!, imageOutputTokens: 1 } }],
    ['missing usage', { usage: undefined }],
    ['upstream', { upstreamFailure: { httpStatus: 500, message: 'error' } }],
    ['zero', { chargedMicros: 0 }], ['negative', { chargedMicros: -1 }],
    ['fraction', { chargedMicros: 0.5 }], ['unsafe charge', { chargedMicros: Number.MAX_SAFE_INTEGER + 1 }],
    ['overage', { chargedMicros: 150_001 }], ['unreserved', { reservedMicros: undefined }],
    ['unsafe reservation', { reservedMicros: Number.MAX_SAFE_INTEGER + 1 }],
  ] satisfies [string, Partial<GeneralImageImageReceipt>][])('rejects %s', (_name, patch) => {
    expect(isVerifiedEmptyImageReply(emptyError({ ...emptyReceipt, ...patch }))).toBe(false);
  });
  it.each(['notSent', 'unknown'] as const)('rejects dispatch %s', dispatch => {
    expect(isVerifiedEmptyImageReply(new GeneralImageImageServiceError('invalid', dispatch, emptyDiagnostic, undefined, emptyReceipt))).toBe(false);
  });
  it.each(['content', 'input', 'unknown', 'rate'] as const)('rejects kind %s', kind => {
    expect(isVerifiedEmptyImageReply(new GeneralImageImageServiceError(kind, 'sent', emptyDiagnostic, undefined, emptyReceipt))).toBe(false);
  });
  it('rejects post-image, refusal, absent-receipt and decode failures', () => {
    for (const error of [
      new GeneralImageImageServiceError('invalid', 'sent', emptyDiagnostic, 'misaligned-candidate', emptyReceipt),
      new GeneralImageImageServiceError('invalid', 'sent', emptyDiagnostic, undefined, emptyReceipt, { provider: 'gemini', reason: 'billing' }),
      new GeneralImageImageServiceError('invalid', 'sent', emptyDiagnostic),
      new GeneralImageImageServiceError('invalid', 'sent', undefined, undefined, emptyReceipt),
      new GeneralImageImageServiceError('invalid', 'sent', { revision: emptyDiagnostic.revision, reason: 'image-mime' }, undefined, emptyReceipt),
      null, undefined, {}, new Error('invalid'),
    ]) expect(isVerifiedEmptyImageReply(error)).toBe(false);
  });
});
