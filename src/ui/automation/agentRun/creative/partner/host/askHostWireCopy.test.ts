import { describe, expect, it } from 'vitest';
import { ASK_HOST_WIRE_COPY } from './askHostWireCopy';
import { ASK_STEP_COPY } from '@/ui/automation/agentRun/creative/partner/askStepCopy';
import { ASK_KEPT_PILL_COPY } from '@/ui/automation/agentRun/creative/partner/askKeptPillCopy';

describe('Redo of a Keep has one name', () => {
  it('the step row, the refusal and the kept pill all say Redo', () => {
    expect(ASK_STEP_COPY.redo).toBe('Redo');
    expect(ASK_KEPT_PILL_COPY.keepAgain).toBe('Redo');
    expect(ASK_HOST_WIRE_COPY.keepAgainUnavailable).toBe('Redo isn\'t available: the photo changed after Undo.');
  });
});
