import { describe, expect, it } from 'vitest';
import { affectedRunIds, defaultRunScope, type DefaultRunScopeFacts } from './projectMethodAffectedScope';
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

describe('run scope copy', () => {
  it('labels the scope', () => {
    expect(COPY.runAffected(12)).toBe('The 12 photos this change was for');
    expect(COPY.runAffected(1)).toBe('The 1 photo this change was for');
  });
});
