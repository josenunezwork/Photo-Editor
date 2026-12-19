import { describe, expect, it } from 'vitest';
import { CATALOGUE_CHECK_SHIFT_KEYS } from '@/ui/projects/catalogue-flow/catalogueCheckKeys';
import {
  CHECK_STRIP_SHORTCUT_HINTS,
  REVIEW_INSPECTOR_SHORTCUT_HINTS,
  SHORTCUT_CONTEXT_LABELS,
  detectShortcutContext,
} from './shortcutContexts';

describe('Review and check-strip shortcut hints', () => {
  it('describes A as moving on after Hold, not Keep', () => {
    const row = REVIEW_INSPECTOR_SHORTCUT_HINTS.find(hint => hint.shortcut === 'A');
    expect(row?.action).toMatch(/hold/i);
    expect(row?.action).not.toMatch(/keep/i);
  });

  it('lists the inspector keys that work', () => {
    const keys = REVIEW_INSPECTOR_SHORTCUT_HINTS.map(hint => hint.shortcut);
    for (const key of ['J / K', 'H', 'R', 'Esc']) expect(keys).toContain(key);
  });

  it('lists a Shift row for every group key of the check strip', () => {
    const keys = CHECK_STRIP_SHORTCUT_HINTS.map(hint => hint.shortcut);
    for (const key of Object.values(CATALOGUE_CHECK_SHIFT_KEYS)) expect(keys).toContain('Shift+' + key.toUpperCase());
  });
});

describe('Project Hub shortcut context detection', () => {
  const rootWith = (matches: readonly string[]): ParentNode => ({
    querySelector: (selector: string) => (matches.includes(selector) ? ({} as Element) : null),
  } as unknown as ParentNode);

  it('distinguishes Project Hub landing pages from an open project detail page', () => {
    expect(SHORTCUT_CONTEXT_LABELS.hub).toBe('Project Hub');
    expect(detectShortcutContext(rootWith([]), true)).toBe('hub');
    expect(detectShortcutContext(rootWith(['[data-project-detail]']), true)).toBe('project');
    expect(detectShortcutContext(rootWith([]), false)).toBe('editor');
  });
});
