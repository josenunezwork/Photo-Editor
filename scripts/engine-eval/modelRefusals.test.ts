import { describe, expect, it } from 'vitest';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { classifyEvalModelRefusal } from './modelRefusals';

describe('classifyEvalModelRefusal', () => {
  it('treats a used-up quota like a rate limit: stop, never retry', () => {
    expect(classifyEvalModelRefusal(new GeneralImageModelTurnError('provider-refused', null, 'agy-cli:process:protocol-error', 'provider-quota'))).toBe('quota');
    expect(classifyEvalModelRefusal(new GeneralImageModelTurnError('provider-refused', null, 'agy-cli:process:protocol-error', 'provider-rate-limited'))).toBe('quota');
    expect(classifyEvalModelRefusal(new GeneralImageModelTurnError('provider-refused', null, 'agy-cli:process:exit', 'provider-unavailable'))).toBe('transient');
  });
});
