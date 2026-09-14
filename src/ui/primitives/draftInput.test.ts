// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';

import { escapeBelongsToActiveDraft, resolveNumericDraft, resolveTextDraft } from './draftInput';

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

describe('escapeBelongsToActiveDraft', () => {
  function input(attributes: Record<string, string>): HTMLInputElement {
    const element = document.createElement('input');
    for (const [name, value] of Object.entries(attributes)) {
      element.setAttribute(name, value);
    }

    return element;
  }

  it('claims Escape for a field that is holding an uncommitted draft', () => {
    expect(escapeBelongsToActiveDraft(input({ 'data-draft-active': 'true' }))).toBe(true);
  });

  it('leaves Escape to the dialog once the draft is gone', () => {
    // The attribute is removed with the draft, so the second Escape dismisses.
    expect(escapeBelongsToActiveDraft(input({}))).toBe(false);
  });

  it('ignores an unfocused target and a target that is not an element', () => {
    expect(escapeBelongsToActiveDraft(null)).toBe(false);
    expect(escapeBelongsToActiveDraft(document)).toBe(false);
  });

  it('matches only the event target, never an ancestor that contains a draft', () => {
    // Strictness is the safety property: a broader match would stop Escape
    // dismissing dialogs that merely contain a draft field somewhere.
    const wrapper = document.createElement('div');
    const field = input({ 'data-draft-active': 'true' });
    wrapper.append(field);

    expect(escapeBelongsToActiveDraft(wrapper)).toBe(false);
  });
});
