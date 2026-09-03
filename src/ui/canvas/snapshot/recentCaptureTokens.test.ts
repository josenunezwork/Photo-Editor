import { describe, expect, it } from 'vitest';

import {
  admitRecentCapture,
  isCurrentRecentCapture,
  retireFailedRecentAdmission,
  retireRecentCapture,
  type RecentCaptureTokenLedger,
} from './recentCaptureTokens';

function ledger(): RecentCaptureTokenLedger {
  return { active: new Set(), latest: new Map(), predecessors: new WeakMap() };
}

describe('Recent capture token ordering', () => {
  it('keeps H2 when stalled A resumes after B has committed the same deterministic Recent id', () => {
    const value = ledger();
    const id = 'recent:project:poster.gimpshop';
    const a = Object.freeze({});
    const b = Object.freeze({});
    const writes: string[] = [];
    admitRecentCapture(value, id, a);
    admitRecentCapture(value, id, b);
    if (isCurrentRecentCapture(value, id, b)) writes.push('H2');
    retireRecentCapture(value, id, b);
    if (isCurrentRecentCapture(value, id, a)) writes.push('H1');
    retireRecentCapture(value, id, a);
    expect(writes).toEqual(['H2']);
    expect(value.latest).toHaveLength(0);
    expect(value.active).toHaveLength(0);
  });

  it('lets a stalled successful A commit H1 when later B is admitted but decoding B fails', () => {
    const value = ledger();
    const id = 'recent:project:poster.gimpshop';
    const a = Object.freeze({});
    const b = Object.freeze({});
    const writes: string[] = [];
    admitRecentCapture(value, id, a);
    const admittedB = admitRecentCapture(value, id, b);
    retireFailedRecentAdmission(value, id, b, admittedB.previousLatestToken);
    if (isCurrentRecentCapture(value, id, a)) writes.push('H1');
    retireRecentCapture(value, id, a);
    expect(writes).toEqual(['H1']);
    expect(value.latest).toHaveLength(0);
    expect(value.active).toHaveLength(0);
  });

  it('does not ABA-restore A when B fails after newer C has committed', () => {
    const value = ledger();
    const id = 'recent:project:poster.gimpshop';
    const a = Object.freeze({});
    const b = Object.freeze({});
    const c = Object.freeze({});
    const writes: string[] = [];
    admitRecentCapture(value, id, a);
    const admittedB = admitRecentCapture(value, id, b);
    admitRecentCapture(value, id, c);
    if (isCurrentRecentCapture(value, id, c)) writes.push('H3');
    retireRecentCapture(value, id, c);
    retireFailedRecentAdmission(value, id, b, admittedB.previousLatestToken);
    if (isCurrentRecentCapture(value, id, a)) writes.push('H1');
    retireRecentCapture(value, id, a);
    expect(writes).toEqual(['H3']);
    expect(value.latest).toHaveLength(0);
    expect(value.active).toHaveLength(0);
  });

  it('walks the active predecessor chain when B and then C both fail', () => {
    const value = ledger();
    const id = 'recent:project:poster.gimpshop';
    const a = Object.freeze({});
    const b = Object.freeze({});
    const c = Object.freeze({});
    admitRecentCapture(value, id, a);
    const admittedB = admitRecentCapture(value, id, b);
    const admittedC = admitRecentCapture(value, id, c);
    retireFailedRecentAdmission(value, id, b, admittedB.previousLatestToken);
    retireFailedRecentAdmission(value, id, c, admittedC.previousLatestToken);

    expect(isCurrentRecentCapture(value, id, a)).toBe(true);
    retireRecentCapture(value, id, a);
    expect(value.latest).toHaveLength(0);
    expect(value.active).toHaveLength(0);
  });
});
