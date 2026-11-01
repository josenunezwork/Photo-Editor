import { describe, expect, it } from 'vitest';
import { collectionResumeMode } from './collectionResumeMode';

describe('collection resume authority routing', () => {
  it('resumes the existing live gate when reattached sources are already authorized', () => {
    expect(collectionResumeMode({ phase: 'paused', pauseReason: 'source', requiresResume: false })).toBe('same-epoch');
    expect(collectionResumeMode({ phase: 'paused', pauseReason: 'storage', requiresResume: false })).toBe('same-epoch');
  });
  it('blocks live exceptions instead of treating source selection as new admission', () => {
    expect(collectionResumeMode({ phase: 'paused', pauseReason: 'exception', requiresResume: false })).toBe('blocked');
    expect(collectionResumeMode({ phase: 'paused', pauseReason: 'exception', requiresResume: true })).toBe('blocked');
    expect(collectionResumeMode({ phase: 'failed', pauseReason: null, requiresResume: false })).toBe('blocked');
  });
  it('requires explicit fresh admission for remaining members outside the current authorized subset', () => {
    expect(collectionResumeMode({ phase: 'paused', pauseReason: 'source', requiresResume: true })).toBe('fresh-epoch');
    expect(collectionResumeMode({ phase: 'stopped', pauseReason: null, requiresResume: false })).toBe('fresh-epoch');
    expect(collectionResumeMode(null)).toBe('fresh-epoch');
  });
});
