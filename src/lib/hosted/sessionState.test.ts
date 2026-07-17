import { describe, expect, it } from 'vitest';

import {
  billingReturnNotice,
  denialMessage,
  grantIsCurrent,
  isCapacityDenial,
  parseHostedBillingReturn,
  sessionIdentityMatches,
  urlWithoutHostedBillingReturn,
} from '@/lib/hosted/sessionState';
import type { HostedAccessDenialResponse, HostedAccessGrant } from '@/lib/hosted/types';

const identity = { accessToken: 'token-a', generation: 4, userId: 'user-a' };
const grant: HostedAccessGrant = {
  access: 'free',
  activeFreeSeats: 1,
  expiresAt: '2030-01-01T00:00:00.000Z',
  freeSeatLimit: 10,
  granted: true,
  heartbeatIntervalSeconds: 30,
  leaseId: '02b2b048-11ff-4d0d-bdf8-d8d10688cf18',
  requestId: 'request-1',
};

describe('hosted session guards', () => {
  it('requires the exact session generation, user, and access token', () => {
    expect(sessionIdentityMatches(identity, identity)).toBe(true);
    expect(sessionIdentityMatches({ ...identity, generation: 5 }, identity)).toBe(false);
    expect(sessionIdentityMatches({ ...identity, accessToken: 'token-b' }, identity)).toBe(false);
    expect(sessionIdentityMatches(null, identity)).toBe(false);
  });

  it('binds grants to the current session and enforces hard client expiry', () => {
    const binding = { generation: 4, grant, userId: 'user-a' };
    expect(grantIsCurrent(binding, identity, Date.parse('2029-01-01T00:00:00.000Z'))).toBe(true);
    expect(grantIsCurrent(binding, { ...identity, generation: 5 }, 0)).toBe(false);
    expect(grantIsCurrent(binding, identity, Date.parse(grant.expiresAt))).toBe(false);
  });
});

describe('hosted billing returns and denials', () => {
  it('recognizes only supported billing return states and strips provider details', () => {
    expect(parseHostedBillingReturn('https://app.example/?billing=success&checkout_session_id=cs_1')).toBe('success');
    expect(parseHostedBillingReturn('https://app.example/?billing=portal-return')).toBeNull();
    expect(urlWithoutHostedBillingReturn('https://app.example/edit?billing=success&checkout_session_id=cs_1#x'))
      .toBe('https://app.example/edit#x');
    expect(billingReturnNotice('canceled')).toContain('No subscription change');
  });

  it('normalizes capacity and non-capacity denials separately', () => {
    const denial: HostedAccessDenialResponse = {
      activeFreeSeats: 10,
      checkoutRequired: true,
      freeSeatLimit: 10,
      granted: false,
      heartbeatIntervalSeconds: 30,
      reason: 'free_capacity_reached',
      requestId: 'request-2',
    };
    expect(isCapacityDenial(denial)).toBe(true);
    expect(denialMessage({ ...denial, checkoutRequired: false, reason: 'lease_expired' })).toContain('expired');
  });
});
