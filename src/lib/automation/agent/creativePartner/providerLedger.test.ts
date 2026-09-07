import { describe, expect, it } from 'vitest';
import { createCreativePartnerProviderLedgerV1 } from './providerLedger';

function fixture() {
  let wall = 1000, mono = 0;
  const ledger = createCreativePartnerProviderLedgerV1('allowance', { wall: () => wall, monotonic: () => mono });
  return { ledger, advance(milliseconds: number) { wall += milliseconds; mono += milliseconds; } };
}
describe('covered provider accounting', () => {
  it('reserves across races, counts at dispatch, rejects duplicate dispatch and never refunds failure', () => {
    const { ledger } = fixture();
    const tokens = Array.from({ length: 6 }, (_, index) => ledger.reserve(String(index), 'review', 'digest'));
    expect(tokens.every(Boolean)).toBe(true);
    expect(ledger.getSnapshot().requestsSpent).toBe(0);
    expect(ledger.reserve('overflow', 'review', 'digest')).toBeNull();
    for (const token of tokens) {
      expect(ledger.dispatch(token!)).toBe(true);
      expect(ledger.dispatch(token!)).toBe(false);
      ledger.settle(token!, 'invalid-response');
    }
    expect(ledger.getSnapshot().requestsSpent).toBe(6);
    expect(ledger.reserve('retry', 'review', 'digest')).toBeNull();
    expect(ledger.getRows().every(row => row.outcome === 'invalid-response')).toBe(true);
  });
  it('retains two provider requests for mandatory checking and revision', () => {
    const { ledger } = fixture();
    for (let index = 0; index < 4; index++) {
      const token = ledger.reserve(String(index), 'proposal', 'digest')!;
      expect(ledger.dispatch(token)).toBe(true); ledger.settle(token, 'completed');
    }
    expect(ledger.reserve('optional', 'proposal', 'digest')).toBeNull();
    expect(ledger.reserve('mandatory', 'review', 'digest')).not.toBeNull();
  });
  it('cancelled before dispatch spends nothing and cannot replay the request ID', () => {
    const { ledger } = fixture();
    const token = ledger.reserve('request', 'proposal', 'digest')!;
    ledger.settle(token, 'cancelled');
    expect(ledger.dispatch(token)).toBe(false);
    expect(ledger.getSnapshot().requestsSpent).toBe(0);
    expect(ledger.getRows()[0]?.outcome).toBe('not-sent');
    expect(ledger.reserve('request', 'proposal', 'digest')).toBeNull();
  });
  it('Stop and explicit Continue retain spend and cannot revive old reservations', () => {
    const { ledger } = fixture();
    const sent = ledger.reserve('sent', 'proposal', 'digest')!;
    ledger.dispatch(sent); ledger.settle(sent, 'cancelled');
    const pending = ledger.reserve('pending', 'proposal', 'digest')!;
    ledger.stop();
    expect(ledger.getSnapshot().status).toBe('revoked');
    expect(ledger.continue()).toBe(true);
    expect(ledger.dispatch(pending)).toBe(false);
    expect(ledger.getSnapshot().requestsSpent).toBe(1);
    ledger.close(); expect(ledger.continue()).toBe(false);
  });
  it('failed model renders consume three attempts and only one automatic revision', () => {
    const { ledger } = fixture();
    expect(ledger.beginModelAttempt('a', false)).toBe(true);
    expect(ledger.beginModelAttempt('a', false)).toBe(false);
    expect(ledger.beginModelAttempt('b', true)).toBe(true);
    expect(ledger.beginModelAttempt('second-revision', true)).toBe(false);
    expect(ledger.beginModelAttempt('c', false)).toBe(true);
    expect(ledger.beginModelAttempt('d', false)).toBe(false);
    ledger.stop(); ledger.continue();
    expect(ledger.getSnapshot()).toMatchObject({ modelAttemptsSpent: 3, automaticRevisionsSpent: 1 });
  });
  it('refuses an uncheckable model render when all review capacity is spent or reserved', () => {
    const { ledger } = fixture();
    for (let index = 0; index < 5; index++) {
      const token = ledger.reserve(`spent-${index}`, 'review', 'digest')!;
      ledger.dispatch(token); ledger.settle(token, 'completed');
    }
    const last = ledger.reserve('last-review', 'review', 'digest')!;
    expect(ledger.beginModelAttempt('no-check-capacity', true)).toBe(false);
    expect(ledger.getSnapshot()).toMatchObject({ modelAttemptsSpent: 0, automaticRevisionsSpent: 0 });
    ledger.settle(last, 'cancelled');
    expect(ledger.beginModelAttempt('with-check-capacity', true)).toBe(true);
    const check = ledger.reserve('actual-check', 'review', 'digest')!;
    ledger.dispatch(check); ledger.settle(check, 'completed');
    expect(ledger.beginModelAttempt('after-all-checks', false)).toBe(false);
    expect(ledger.getSnapshot()).toMatchObject({ requestsSpent: 6, modelAttemptsSpent: 1, automaticRevisionsSpent: 1 });
  });
  it('counts active work separately from waiting, expires while waiting, closes at 120 active seconds', () => {
    const first = fixture();
    const token = first.ledger.beginActiveStage()!;
    expect(first.ledger.beginActiveStage()).toBeNull();
    first.advance(119_999); first.ledger.endActiveStage(token);
    first.advance(100_000);
    expect(first.ledger.getSnapshot().activeMillisecondsSpent).toBe(119_999);
    const next = first.ledger.beginActiveStage()!;
    first.advance(1);
    expect(first.ledger.reserve('late', 'review', 'digest')).toBeNull();
    first.ledger.endActiveStage(next);
    const second = fixture();
    second.advance(1_800_000);
    expect(second.ledger.getSnapshot().status).toBe('expired');
    expect(second.ledger.reserve('expired', 'review', 'digest')).toBeNull();
  });
});

it('charges automatic revision at dispatch and correlates its single model render without double spending', () => {
  const { ledger } = fixture();
  const token = ledger.reserve('revision-1', 'revision', 'digest')!;
  expect(ledger.reserve('revision-race', 'revision', 'digest')).toBeNull();
  expect(ledger.dispatch(token)).toBe(true); ledger.settle(token, 'completed');
  expect(ledger.getSnapshot().automaticRevisionsSpent).toBe(1);
  expect(ledger.reserve('revision-2', 'revision', 'digest')).toBeNull();
  expect(ledger.beginModelAttempt('revision-render', true, 'revision-1')).toBe(true);
  expect(ledger.getSnapshot()).toMatchObject({ automaticRevisionsSpent: 1, modelAttemptsSpent: 1 });
  expect(ledger.beginModelAttempt('second-render', true, 'revision-1')).toBe(false);
});
