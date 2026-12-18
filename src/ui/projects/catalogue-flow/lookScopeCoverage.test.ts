import { describe, expect, it, vi } from 'vitest';

import type { ProjectMethodCoverage } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { notifyLeftAloneChanged, subscribeLeftAlone, withoutLeftAlone } from './lookScopeCoverage';

const entry = (newPhotoIds: readonly string[]): ProjectMethodCoverage => ({ kept: 0, prepared: 0, total: newPhotoIds.length, newPhotoIds });

describe('withoutLeftAlone', () => {
  it("removes only each look's own left-alone photos", () => {
    const coverage = new Map([['look-1', entry(['a', 'b', 'c'])], ['look-2', entry(['a', 'b'])]]);
    const out = withoutLeftAlone(coverage, new Map([['look-1', new Set(['a', 'c'])]]));
    expect(out.get('look-1')!.newPhotoIds).toEqual(['b']);
    expect(out.get('look-2')).toBe(coverage.get('look-2'));
  });

  it('returns the same map when nothing is left alone or no left-alone photo is waiting', () => {
    const coverage = new Map([['look-1', entry(['a', 'b'])]]);
    expect(withoutLeftAlone(coverage, new Map())).toBe(coverage);
    expect(withoutLeftAlone(coverage, new Map([['look-1', new Set(['z'])], ['look-9', new Set(['a'])]]))).toBe(coverage);
  });
});

it('tells every subscriber which project changed, until it unsubscribes', () => {
  const heard = vi.fn();
  const off = subscribeLeftAlone(heard);
  notifyLeftAloneChanged('p');
  off();
  notifyLeftAloneChanged('p');
  expect(heard.mock.calls).toEqual([['p']]);
});
