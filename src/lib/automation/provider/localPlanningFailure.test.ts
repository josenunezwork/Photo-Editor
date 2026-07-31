import { describe, expect, it } from 'vitest';

import {
  LOCAL_PLANNING_FAILURE_CODES,
  LocalPlanningFailureError,
  isLocalPlanningFailureCode,
  localPlanningFailure,
  localPlanningFailureErrorFromJsonWire,
  localPlanningFailureFromJsonWire,
} from './localPlanningFailure';

describe('local planning failure contract', () => {
  it('defines every closed failure with a provider-free, replay-safe recovery policy', () => {
    for (const code of LOCAL_PLANNING_FAILURE_CODES) {
      const failure = localPlanningFailure(code);
      expect(isLocalPlanningFailureCode(code)).toBe(true);
      expect(failure).toMatchObject({
        code,
        phase: 'provider-or-transport',
        transfer: 'sent-or-may-have-been-sent',
        recovery: {
          actions: ['check-connection', 'review-preview', 'import-plan'],
          freshConsent: true,
          neverAutoRetry: true,
          preserveCurrentPreview: true,
        },
      });
      expect(new LocalPlanningFailureError(code)).toMatchObject(failure);
    }
    expect(isLocalPlanningFailureCode('provider prose')).toBe(false);
  });

  it('accepts only the exact no-dispatch proof triple and drops arbitrary wire data', () => {
    expect(localPlanningFailureFromJsonWire({ code: 'busy', providerDispatch: 'not-started', ready: true })).toEqual({
      code: 'busy',
      phase: 'pre-provider',
      reason: 'Local AI planning is already in progress. Try again when the current plan finishes.',
      recovery: { actions: ['check-connection', 'review-preview', 'import-plan'], freshConsent: true, neverAutoRetry: true, preserveCurrentPreview: true },
      transfer: 'provider-not-contacted',
    });
    for (const value of [
      { code: 'busy' },
      { code: 'busy', providerDispatch: 'not-started' },
      { code: 'busy', providerDispatch: 'not-started', ready: false },
      { code: 'busy', providerDispatch: 'not-started', ready: 1 },
      { code: 'busy', providerDispatch: 'started', ready: true },
      { code: 'provider-unavailable', providerDispatch: 'not-started', ready: true },
      { code: 'rate-limited', providerDispatch: null, ready: true },
      { code: 'rate-limited', providerDispatch: 'not-started ', ready: true },
      { code: 429, providerDispatch: 'not-started', ready: true },
      { code: 'busy', providerDispatch: 'not-started', ready: true, providerMessage: 'raw failure' },
      { body: 'data:image/png;base64,secret', code: 'busy', providerDispatch: 'not-started', ready: true },
    ]) expect(localPlanningFailureFromJsonWire(value)).toBeNull();
  });

  it('keeps public constructors conservative even when callers forge a transfer argument', () => {
    const forgedFunction = (localPlanningFailure as unknown as (code: 'timeout', transfer: 'provider-not-contacted') => ReturnType<typeof localPlanningFailure>)('timeout', 'provider-not-contacted');
    const ForgedError = LocalPlanningFailureError as unknown as new (code: 'provider-request-failed', transfer: 'provider-not-contacted') => LocalPlanningFailureError;
    const forgedError = new ForgedError('provider-request-failed', 'provider-not-contacted');
    for (const failure of [forgedFunction, forgedError]) {
      expect(failure).toMatchObject({ phase: 'provider-or-transport', transfer: 'sent-or-may-have-been-sent' });
    }
    expect(localPlanningFailureErrorFromJsonWire({ code: 'busy', providerDispatch: 'not-started', ready: true }))
      .toMatchObject({ phase: 'pre-provider', transfer: 'provider-not-contacted' });
  });
});
