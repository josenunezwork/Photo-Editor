import { afterEach, describe, expect, it } from 'vitest';
import { clearDiagnostics, getDiagnostics, recordDiagnostic } from '@/lib/platform/errorLog';
import { creativeAssignmentParseRefusalV1, recordCreativeAssignmentRefusalV1 } from './refusalDiagnostics';

afterEach(() => clearDiagnostics());

describe('refusals that used to be a catch-all capacity', () => {
  it('calls a failed parse capacity only when a list is over its limit', () => {
    const many = (length: number) => Array.from({ length }, (_, index) => index);
    expect(creativeAssignmentParseRefusalV1({ operations: many(8), regions: many(3), clauses: many(16) })).toBe('invalid-plan');
    expect(creativeAssignmentParseRefusalV1({})).toBe('invalid-plan');
    expect(creativeAssignmentParseRefusalV1({ operations: many(9) })).toBe('capacity');
    expect(creativeAssignmentParseRefusalV1({ regions: many(4) })).toBe('capacity');
    expect(creativeAssignmentParseRefusalV1({ clauses: many(17) })).toBe('capacity');
  });

  it('records the producer and reason, and returns the reason unchanged', () => {
    expect(recordCreativeAssignmentRefusalV1('region-inspection', 'internal-failure')).toBe('internal-failure');
    expect(getDiagnostics()).toEqual([expect.objectContaining({
      kind: 'notification', code: 'ask-refusal', detail: 'region-inspection:internal-failure', message: 'Ask refused a request.',
    })]);
  });

  it('drops a detail that is not a code slug, and any detail on another code', () => {
    recordDiagnostic({ kind: 'notification', code: 'ask-refusal', message: '', detail: `Remove the logo from ${['', 'home', 'someone', 'photo.jpg'].join('/')}` });
    recordDiagnostic({ kind: 'notification', code: 'editor-notification', message: '', detail: 'region-inspection:capacity' });
    expect(getDiagnostics().map(entry => 'detail' in entry)).toEqual([false, false]);
  });
});
