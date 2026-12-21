import { describe, expect, it } from 'vitest';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { askSubmitLabel } from '@/ui/automation/agentRun/creative/partner/askSubmitLabel';

describe('askSubmitLabel', () => {
  it('names the engine only for the engine route', () => {
    expect(askSubmitLabel({ route: 'engine', needsAnswer: false, steer: false })).toBe('Send to Image Engine');
    expect(askSubmitLabel({ route: 'device', needsAnswer: false, steer: false })).toBe('Show Me');
    // No route named: the neutral name, never the on-device one.
    expect(askSubmitLabel({ route: null, needsAnswer: false, steer: false })).toBe('Send');
  });
  it('lets a reply or a steer win over the route', () => {
    expect(askSubmitLabel({ route: 'engine', needsAnswer: true, steer: true })).toBe(ASK_COPY.answer);
    expect(askSubmitLabel({ route: 'engine', needsAnswer: false, steer: true })).toBe('Change Direction');
    expect(askSubmitLabel({ route: 'device', needsAnswer: true, steer: false })).toBe('Reply');
  });
});
