import { expect, it } from 'vitest';
import { generalImageSpendCopy, generalImageSpendMoney, generalImageStopSettlementCopy } from './imageSpend';
import { generalImageReceiptFromResult, isGeneralImageUpstreamSafetyOrPolicyBlock, parseGeneralImageImageReceipt } from './imageReceipt';
import { formatGeneralImageMoney } from './money';
import { parseGeneralImageServiceResult } from './protocol';

const usage = { textInputTokens: 500, imageInputTokens: 1000, cachedTextInputTokens: 100, cachedImageInputTokens: 200, imageOutputTokens: 1000 };
const result = { pixels: { width: 1, height: 1, rgbaBase64: 'AAAAAA==' }, summary: 'Edited', measurements: {}, chargedMicros: 47_000, reservedMicros: 1_500_000, costStatus: 'actual' as const, usage };

it('preserves actual receipts through the closed wire parser and rejects incomplete usage', () => {
  expect(parseGeneralImageServiceResult(result)).toEqual(result);
  expect(parseGeneralImageServiceResult({ ...result, usage: undefined })).toBeNull();
  expect(parseGeneralImageServiceResult({ ...result, usage: { ...usage, cachedTextInputTokens: 501 } })).toBeNull();
});

it('formats all spend figures through the single shared money formatter and states overages plainly', () => {
  expect(generalImageSpendMoney(47_000)).toBe('$0.047');
  expect(generalImageSpendMoney(47_000)).toBe(formatGeneralImageMoney(47_000));
  expect(generalImageSpendMoney(141_000)).toBe('$0.141');
  expect(generalImageSpendMoney(2_100_000)).toBe('$2.10');
  expect(generalImageSpendCopy(result)).toContain('$0.047 spent.');
  expect(generalImageSpendCopy(result)).toContain('100 cached text, 200 cached image');
  expect(generalImageSpendCopy({ ...result, chargedMicros: 2_100_000, reservedMicros: 1_500_000 }))
    .toContain('The service reported $2.10 for a $1.50 hold.');
});

it('labels pricing-code figures as estimated when the service did not report usage', () => {
  const missing = generalImageSpendCopy({ chargedMicros: 795_456, costStatus: 'upper-bound', reservedMicros: 1_500_000 });
  expect(missing).toContain('$0.796 estimated');
  expect(missing).toContain('did not report usage');

  const upper = { chargedMicros: 250_000, costStatus: 'upper-bound' as const, usageStatus: 'unavailable' as const };
  expect(parseGeneralImageServiceResult({ ...result, ...upper, usage: undefined })).toMatchObject(upper);
  const unavailable = generalImageSpendCopy(upper);
  expect(unavailable).toContain('$0.25 estimated');
  expect(unavailable).toContain('does not report usage');
  expect(unavailable).not.toContain('malformed');
  expect(parseGeneralImageServiceResult({ ...result, usageStatus: 'unavailable' })).toBeNull();

  const failedEstimate = { chargedMicros: 33_600, costStatus: 'upper-bound' as const, reservedMicros: 1_500_000, usageStatus: 'estimated-failed-no-image' as const };
  expect(parseGeneralImageImageReceipt(failedEstimate)).toEqual(failedEstimate);
  expect(generalImageSpendCopy(failedEstimate)).toContain('$0.034 estimated');
  expect(parseGeneralImageImageReceipt({ ...failedEstimate, costStatus: 'actual', usage })).toBeNull();

  const notBilled = { chargedMicros: 0, costStatus: 'reported' as const, reservedMicros: 1_500_000, usageStatus: 'not-billed-provider-docs' as const };
  expect(parseGeneralImageImageReceipt(notBilled)).toEqual(notBilled);
  expect(generalImageSpendCopy(notBilled)).toContain('$0.00');
  expect(generalImageSpendCopy(notBilled)).toContain('not billed (provider documentation)');
  // Non-zero charge with not-billed-provider-docs or attached usage must be rejected fail-closed.
  expect(parseGeneralImageImageReceipt({ ...notBilled, chargedMicros: 1 })).toBeNull();
  expect(parseGeneralImageImageReceipt({ ...notBilled, usage })).toBeNull();

  // Bounded upstreamFailure is accepted on not-billed receipts, formatted in spend copy, and rejected when sensitive or over-long.
  const withReason = {
    ...notBilled,
    upstreamFailure: { httpStatus: 400, finishReason: 'CUSTOM', blockReason: 'IMAGE_SAFETY', message: 'Blocked by safety filter.' },
  };
  expect(parseGeneralImageImageReceipt(withReason)).toEqual(withReason);
  const formatted = generalImageSpendCopy(withReason);
  expect(formatted).toContain('HTTP 400');
  expect(formatted).toContain('finishReason=CUSTOM');
  expect(formatted).toContain('blockReason=IMAGE_SAFETY');
  expect(formatted).toContain('Blocked by safety filter.');
  expect(parseGeneralImageImageReceipt({ ...failedEstimate, upstreamFailure: { httpStatus: 400 } })).toBeNull();
  expect(parseGeneralImageImageReceipt({ ...notBilled, upstreamFailure: { httpStatus: 400, message: 'x'.repeat(201) } })).toBeNull();
  expect(parseGeneralImageImageReceipt({ ...notBilled, upstreamFailure: { httpStatus: 400, message: 'key AIzaSyFakeSecretKey1234567890' } })).toBeNull();
  expect(parseGeneralImageImageReceipt({ ...notBilled, upstreamFailure: { httpStatus: 400, message: `data:image/png;base64,${'A'.repeat(40)}` } })).toBeNull();
});

it('formats stopped settlement as one sentence without repeating Stopped, including earlier spend, estimated figures, unconfirmed holds, and overages', () => {
  const withEarlier = generalImageStopSettlementCopy({
    status: 'settled',
    totalSpentMicros: 547_000,
    stoppedCallMicros: 47_000,
    stoppedCallCount: 1,
    heldMicros: 0,
    unconfirmedMicros: 0,
  });
  expect(withEarlier).not.toMatch(/^Stopped/);
  expect(withEarlier).toContain('$0.547');
  expect(withEarlier).toContain('$0.047');
  expect(withEarlier).toContain('nothing is held');

  const threeOptions = generalImageStopSettlementCopy({
    status: 'settled',
    totalSpentMicros: 141_000,
    stoppedCallMicros: 141_000,
    stoppedCallCount: 3,
    heldMicros: 0,
    unconfirmedMicros: 0,
  });
  expect(threeOptions).not.toMatch(/^Stopped/);
  expect(threeOptions).toContain('$0.141');
  expect(threeOptions).toContain('3 stopped images');

  const estimated = generalImageStopSettlementCopy({
    status: 'settled-estimated',
    totalSpentMicros: 795_456,
    stoppedCallMicros: 795_456,
    stoppedCallCount: 1,
    estimated: true,
    heldMicros: 0,
    unconfirmedMicros: 0,
  });
  expect(estimated).toContain('$0.796');
  expect(estimated).toContain('estimated');

  const unconfirmed = generalImageStopSettlementCopy({
    status: 'unconfirmed',
    totalSpentMicros: 0,
    stoppedCallMicros: 0,
    stoppedCallCount: 1,
    heldMicros: 0,
    unconfirmedMicros: 1_500_000,
  });
  expect(unconfirmed).toContain('$1.50 is counted for an image the service has not confirmed.');

  const overage = generalImageStopSettlementCopy({
    status: 'settled',
    totalSpentMicros: 2_100_000,
    stoppedCallMicros: 2_100_000,
    stoppedCallCount: 1,
    heldMicros: 0,
    unconfirmedMicros: 0,
    overage: { reportedMicros: 2_100_000, heldMicros: 1_500_000 },
  });
  expect(overage).toContain('The service reported $2.10 for a $1.50 hold.');
});

it('classifies upstream safety and policy blocks separately from transient 5xx and timeout failures', () => {
  expect(isGeneralImageUpstreamSafetyOrPolicyBlock(undefined)).toBe(false);
  expect(isGeneralImageUpstreamSafetyOrPolicyBlock({ httpStatus: 400, message: 'Image generation blocked due to safety violations. Please modify your input and retry.' })).toBe(true);
  expect(isGeneralImageUpstreamSafetyOrPolicyBlock({ httpStatus: 400, finishReason: 'CUSTOM', blockReason: 'IMAGE_SAFETY', message: 'Edit blocked due to watermark policy.' })).toBe(true);
  expect(isGeneralImageUpstreamSafetyOrPolicyBlock({ httpStatus: 400, finishReason: 'SAFETY' })).toBe(true);
  expect(isGeneralImageUpstreamSafetyOrPolicyBlock({ httpStatus: 400, blockReason: 'PROHIBITED_CONTENT' })).toBe(true);
  expect(isGeneralImageUpstreamSafetyOrPolicyBlock({ httpStatus: 400, blockReason: 'HARM_CATEGORY_DANGEROUS_CONTENT' })).toBe(true);
  expect(isGeneralImageUpstreamSafetyOrPolicyBlock({ httpStatus: 400, message: 'Request violates our usage policy.' })).toBe(true);

  expect(isGeneralImageUpstreamSafetyOrPolicyBlock({ httpStatus: 500, blockReason: 'INTERNAL', message: 'Internal server error.' })).toBe(false);
  expect(isGeneralImageUpstreamSafetyOrPolicyBlock({ httpStatus: 503, blockReason: 'UNAVAILABLE', message: 'Service temporarily unavailable.' })).toBe(false);
  expect(isGeneralImageUpstreamSafetyOrPolicyBlock({ httpStatus: 504, blockReason: 'DEADLINE_EXCEEDED', message: 'Request timed out.' })).toBe(false);
  expect(isGeneralImageUpstreamSafetyOrPolicyBlock({ httpStatus: 408, message: 'Request timeout.' })).toBe(false);
  expect(isGeneralImageUpstreamSafetyOrPolicyBlock({ httpStatus: 400, blockReason: 'INVALID_ARGUMENT', message: 'Malformed request envelope.' })).toBe(false);
});

it('retains only bounded outbound disclosure on both receipt paths', () => {
  const disclosure = { scope: 'crop' as const, cropRect: { x: 16, y: 20, width: 256, height: 256 }, referenceCount: 0, outboundBytes: 521126 };
  const sent = { ...result, disclosure };
  const receipt = { chargedMicros: 0, costStatus: 'reported', disclosure };
  expect(parseGeneralImageServiceResult(sent)).toEqual(sent);
  expect(parseGeneralImageImageReceipt(generalImageReceiptFromResult(sent))?.disclosure).toEqual(disclosure);
  expect(parseGeneralImageImageReceipt(receipt)).toEqual(receipt);
  expect(parseGeneralImageImageReceipt({ ...receipt, disclosure: { ...disclosure, payload: 'never retain bytes' } })).toBeNull();
});
