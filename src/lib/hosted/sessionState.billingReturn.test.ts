import { describe, expect, it } from 'vitest';

import { billingReturnNotice } from '@/lib/hosted/sessionState';

describe('billingReturnNotice', () => {
  it('does not claim access was refreshed on billing portal return before confirmation', () => {
    const notice = billingReturnNotice('return');
    expect(notice).not.toMatch(/refreshed/i);
    expect(notice).toBe('Billing settings closed. Plan changes apply once your access is confirmed.');
  });

  it('leaves the other billing return notices unchanged', () => {
    expect(billingReturnNotice('success')).toBe('Payment received. Confirming your subscription…');
    expect(billingReturnNotice('canceled')).toBe('Checkout was canceled. No subscription change was made.');
    expect(billingReturnNotice(null)).toBeNull();
  });
});
