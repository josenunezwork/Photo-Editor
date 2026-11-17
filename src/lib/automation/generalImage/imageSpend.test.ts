import { expect, it } from 'vitest';
import { generalImageSpendCopy, generalImageSpendMoney } from './imageSpend';
import { parseGeneralImageServiceResult } from './protocol';

const usage = { textInputTokens: 500, imageInputTokens: 1000, cachedTextInputTokens: 100, cachedImageInputTokens: 200, imageOutputTokens: 1000 };
const result = { pixels: {width: 1, height: 1, rgbaBase64: 'AAAAAA=='}, summary: 'Edited', measurements: {}, chargedMicros: 38925, reservedMicros: 250000, costStatus: 'actual' as const, usage };
it('preserves actual receipts through the closed wire parser and rejects incomplete usage', () => {
 expect(parseGeneralImageServiceResult(result)).toEqual(result);
 expect(parseGeneralImageServiceResult({...result,usage:undefined})).toBeNull();
 expect(parseGeneralImageServiceResult({...result,usage:{...usage,cachedTextInputTokens:501}})).toBeNull();
});
it('shows exact spend and token counts, an honest fallback, and the precise cap overage', () => {
 expect(generalImageSpendMoney(38925)).toBe('$0.038925');
 expect(generalImageSpendCopy(result)).toContain('$0.038925 spent.');
 expect(generalImageSpendCopy(result)).toContain('100 cached text, 200 cached image');
 expect(generalImageSpendCopy({...result,chargedMicros:308925})).toContain('$0.058925 more than your $0.25 cap. Further paid images are stopped');
 expect(generalImageSpendCopy({chargedMicros:250000,costStatus:'upper-bound'})).toContain('provider usage is missing or malformed');
});

it('distinguishes an adapter without usage from a malformed usage response',()=>{
 const upper={chargedMicros:250000,costStatus:'upper-bound' as const,usageStatus:'unavailable' as const};
 expect(parseGeneralImageServiceResult({...result,...upper,usage:undefined})).toMatchObject(upper);
 expect(generalImageSpendCopy(upper)).toContain('does not report usage');
 expect(generalImageSpendCopy(upper)).not.toContain('malformed');
 expect(parseGeneralImageServiceResult({...result,usageStatus:'unavailable'})).toBeNull();
});
