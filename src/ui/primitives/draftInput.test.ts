import { describe, expect, it } from 'vitest';

import { resolveNumericDraft, resolveTextDraft } from './draftInput';

describe('resolveNumericDraft', () => {
  it('commits a completed multi-character entry exactly once', () => {
    // Typing "-120" only reaches this resolver on blur/Enter, so the whole
    // value commits as a single history entry (never one per keystroke).
    expect(resolveNumericDraft('-120', 0)).toBe(-120);
  });

  it('skips when the draft never started', () => {
    expect(resolveNumericDraft(null, 42)).toBeNull();
  });

  it('skips blank drafts', () => {
    expect(resolveNumericDraft('', 42)).toBeNull();
    expect(resolveNumericDraft('   ', 42)).toBeNull();
  });

  it('skips partial or non-numeric drafts', () => {
    expect(resolveNumericDraft('-', 42)).toBeNull();
    expect(resolveNumericDraft('1.2.3', 42)).toBeNull();
    expect(resolveNumericDraft('abc', 42)).toBeNull();
  });

  it('skips when the parsed value is unchanged', () => {
    expect(resolveNumericDraft('42', 42)).toBeNull();
    expect(resolveNumericDraft(' 42 ', 42)).toBeNull();
  });

  it('commits fractional and negative changes', () => {
    expect(resolveNumericDraft('12.5', 12)).toBe(12.5);
    expect(resolveNumericDraft('0', -3)).toBe(0);
  });
});

describe('resolveTextDraft', () => {
  it('commits a changed draft', () => {
    expect(resolveTextDraft('Hello world', 'Hello')).toBe('Hello world');
  });

  it('preserves an intentional empty edit', () => {
    expect(resolveTextDraft('', 'Hello')).toBe('');
  });

  it('skips when the draft never started', () => {
    expect(resolveTextDraft(null, 'Hello')).toBeNull();
  });

  it('skips when the draft matches the current content', () => {
    expect(resolveTextDraft('Hello', 'Hello')).toBeNull();
  });
});
