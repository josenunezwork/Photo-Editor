import { describe, expect, it } from 'vitest';
import { CATALOGUE_CHECK_SHIFT_KEYS } from '@/ui/projects/catalogue-flow/catalogueCheckKeys';
import {
  CHECK_STRIP_SHORTCUT_HINTS,
  QUICK_LOOK_SHORTCUT_HINTS,
  REVIEW_PHOTO_SHORTCUT_HINTS,
  REVIEW_INSPECTOR_SHORTCUT_HINTS,
  SHORTCUT_CONTEXT_LABELS,
  detectShortcutContext,
} from './shortcutContexts';

describe('Review and check-strip shortcut hints', () => {
  it('describes A as moving on after Set Aside, not Keep', () => {
    const row = REVIEW_INSPECTOR_SHORTCUT_HINTS.find(hint => hint.shortcut === 'A');
    expect(row?.action).toMatch(/set aside/i);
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

  it('detects Ask when focus is inside an open Ask panel over a project page while keeping overlays above it', () => {
    expect(detectShortcutContext(rootWith(['[data-project-detail]', '[data-ask-open="true"]:focus-within']), true)).toBe('ask');
    expect(detectShortcutContext(rootWith(['[data-project-detail]']), true)).toBe('project');
    expect(detectShortcutContext(rootWith(['[data-project-quick-look]', '[data-ask-open="true"]:focus-within']), true)).toBe('quicklook');
    expect(detectShortcutContext(rootWith(['[data-project-method-review]', '[data-ask-open="true"]:focus-within']), true)).toBe('review');
    expect(detectShortcutContext(rootWith(['[data-catalogue-check-strip]:focus-within', '[data-ask-open="true"]:focus-within']), true)).toBe('checking');
  });
});

describe('Shortcut sheet wording', () => {
  it('has one Close Quick Look row, and says "Previous or next photo" everywhere', () => {
    expect(QUICK_LOOK_SHORTCUT_HINTS.filter(hint => hint.action === 'Close Quick Look')).toEqual([
      { action: 'Close Quick Look', shortcut: 'Space / Esc' },
    ]);
    const photoRows = [...QUICK_LOOK_SHORTCUT_HINTS, ...REVIEW_PHOTO_SHORTCUT_HINTS, ...REVIEW_INSPECTOR_SHORTCUT_HINTS, ...CHECK_STRIP_SHORTCUT_HINTS]
      .map(hint => hint.action)
      .filter(action => /previous/i.test(action) && /next/i.test(action));
    expect(photoRows.length).toBeGreaterThan(0);
    for (const action of photoRows) expect(action).toBe('Previous or next photo');
  });

  it('names the Projects tab for the screen it opens', () => {
    expect(SHORTCUT_CONTEXT_LABELS.project).toBe('Project photos');
  });
});
