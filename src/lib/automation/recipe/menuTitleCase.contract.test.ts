import { describe, expect, it } from 'vitest';

import { PINNED_EDITOR_COMMANDS } from '@/lib/automation/recipe/editorCommandCatalogPin';

/*
 * AGENTS.md makes Title Case binding for menu items. The pinned catalog is the closed list of
 * every registered menu command title, so the rule is checkable over it.
 *
 * A word is fine when it is capitalised (or starts with a digit or punctuation, as in "(.ora)",
 * "/" or "&"), or when it is a small word that is not the first word. EXCEPTIONS lists whole
 * titles that are deliberately not plain Title Case; the set may only shrink.
 */

const SMALL_WORDS: ReadonlySet<string> = new Set([
  'a', 'an', 'and', 'as', 'at', 'by', 'for', 'in', 'of', 'on', 'or', 'the', 'to',
]);

/** Whole-title exceptions, each with its reason. Empty today beyond the connecting words below. */
const EXCEPTIONS: Readonly<Record<string, string>> = {
  'Intersect Layer Bounds with Selection': 'Selection-combine verbs read as a sentence: "with" connects operands.',
  'Intersect Text with Selection': 'Selection-combine verbs read as a sentence: "with" connects operands.',
  'Intersect Mask with Selection': 'Selection-combine verbs read as a sentence: "with" connects operands.',
  'Subtract Mask from Selection': 'Selection-combine verbs read as a sentence: "from" connects operands.',
  'Subtract Layer Bounds from Selection': 'Selection-combine verbs read as a sentence: "from" connects operands.',
  'Subtract Text from Selection': 'Selection-combine verbs read as a sentence: "from" connects operands.',
  'Layer via Copy': 'The name Photoshop and GIMP users know for Cmd/Ctrl+J; "via" connects the words.',
};

export function titleCaseViolations(titles: readonly string[], exceptions: Readonly<Record<string, string>>): string[] {
  return titles.filter((title) => {
    if (title in exceptions) return false;
    return title.split(/\s+/).some((word, index) => {
      if (!/^[A-Za-z]/.test(word)) return false;
      if (index > 0 && SMALL_WORDS.has(word)) return false;
      return !/^[A-Z]/.test(word);
    });
  });
}

describe('menu item Title Case', () => {
  const titles = PINNED_EDITOR_COMMANDS.map((row) => row.title);

  it('checks a real population', () => {
    expect(titles.length).toBeGreaterThan(400);
  });

  it('has every pinned title in Title Case or in the exceptions set', () => {
    expect(titleCaseViolations(titles, EXCEPTIONS)).toEqual([]);
  });

  it('has no stale exception (shrink-only)', () => {
    expect(Object.keys(EXCEPTIONS).filter((title) => !titles.includes(title))).toEqual([]);
    expect(titleCaseViolations(Object.keys(EXCEPTIONS), {})).toEqual(Object.keys(EXCEPTIONS));
  });

  it('flags sentence case and passes small words', () => {
    expect(titleCaseViolations(['Clear history', 'Export for Web', 'The Look of It', 'Fit to Window'], {})).toEqual(['Clear history']);
  });
});
