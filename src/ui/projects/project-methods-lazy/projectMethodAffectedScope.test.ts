import { describe, expect, it } from 'vitest';
import type { ProjectPhotoLookState } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { affectedDelta, affectedRunIds, defaultRunScope, type DefaultRunScopeFacts } from './projectMethodAffectedScope';
import { PROJECT_METHODS_RUN_SCOPE_COPY as COPY } from './projectMethodsRunScopeCopy';

const none: DefaultRunScopeFacts = { affectedCount: 0, hasNew: false, hasWaiting: false, hasMatchingGroup: false, hasSelection: false };

describe('defaultRunScope', () => {
  it('keeps the existing order when no group is attached', () => {
    expect(defaultRunScope({ ...none, hasNew: true, hasWaiting: true, hasMatchingGroup: true, hasSelection: true })).toBe('new');
    expect(defaultRunScope({ ...none, hasWaiting: true, hasMatchingGroup: true, hasSelection: true })).toBe('waiting');
    expect(defaultRunScope({ ...none, hasMatchingGroup: true, hasSelection: true })).toBe('group');
    expect(defaultRunScope({ ...none, hasSelection: true })).toBe('selection');
    expect(defaultRunScope(none)).toBe('project');
  });
  it('answers affected first when a change was made for photos', () => {
    expect(defaultRunScope({ ...none, affectedCount: 12, hasNew: true, hasWaiting: true, hasSelection: true })).toBe('affected');
  });
});

describe('affectedRunIds', () => {
  it('drops photos that left the project and keeps project order', () => {
    expect(affectedRunIds(['c', 'gone', 'a'], ['a', 'b', 'c'])).toEqual(['a', 'c']);
    expect(affectedRunIds(null, ['a'])).toEqual([]);
    expect(affectedRunIds([], ['a'])).toEqual([]);
  });
});

describe('affectedDelta', () => {
  it('counts the affected photos before and after, treating missing as none', () => {
    const before = new Map<string, ProjectPhotoLookState>([['a', 'needs-check'], ['b', 'needs-check'], ['c', 'needs-check']]);
    const after = new Map<string, ProjectPhotoLookState>([['a', 'ready'], ['b', 'ready'], ['c', 'needs-check'], ['z', 'kept']]);
    const delta = affectedDelta(['a', 'b', 'c'], before, after);
    expect(delta.before['needs-check']).toBe(3);
    expect(delta.after).toMatchObject({ ready: 2, 'needs-check': 1, kept: 0 });
    expect(COPY.affectedDelta(delta)).toBe('3 needed a check before · now 2 ready, 1 still needs a check');
  });
  it('labels the scope', () => {
    expect(COPY.runAffected(12)).toBe('The 12 photos this change was for');
    expect(COPY.runAffected(1)).toBe('The 1 photo this change was for');
  });
});
