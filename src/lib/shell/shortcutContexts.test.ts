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
import { KEYBOARD_SHORTCUT_SECTIONS, filterShortcutSections, shortcutSectionsForContext } from './shortcutHelp';
import { SHORTCUTS, shortcutDisplayLabel } from './shortcutLabels';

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

describe('Keys the screens act on are listed', () => {
  const lists = (context: Parameters<typeof shortcutSectionsForContext>[0], title: string) =>
    shortcutSectionsForContext(context).find(section => section.title === title)?.rows.map(row => row.shortcut);

  it('lists the project grid keys that clear a mark, select everything and show originals', () => {
    expect(lists('project', 'Project photos')).toEqual(expect.arrayContaining(['0', 'U', SHORTCUTS.selectAll, 'B']));
  });

  it('lists the layer rename key and the canvas keys that take a point or a guide away', () => {
    expect(lists('editor', 'Layer')).toContain('F2 / Enter');
    expect(lists('editor', 'Canvas and Pointer')).toEqual(expect.arrayContaining(['Delete / Backspace', 'Shift+click']));
  });

  it('lists the keys and the drag that act while text is typed on the photo', () => {
    expect(lists('editor', 'Canvas and Pointer')).toEqual(expect.arrayContaining([
      shortcutDisplayLabel('Cmd+B / Cmd+I'), shortcutDisplayLabel('Cmd+drag'),
    ]));
  });

  it('lists the bare slash for Ask in the editor only, where it works', () => {
    expect(lists('editor', 'General')?.[0]).toBe(`${SHORTCUTS.ask} / /`);
    expect(lists('hub', 'General')?.[0]).toBe(SHORTCUTS.ask);
    expect(lists('editor', 'Select')).toContain('M');
  });

  it('lists the jump and pan keys of Review', () => {
    expect(lists('review', 'Review photos')).toContain('Home / End');
    expect(lists('review', 'Review inspector')).toContain('Arrow keys');
  });
});

describe('Review offers only keys that work in Review', () => {
  it('leaves out Search Commands, Ask and Preferences, which its modal dialog silences', () => {
    const sections = shortcutSectionsForContext('review');
    expect(sections.map(section => section.title)).toEqual(['Review photos', 'Review inspector']);
    const keys = sections.flatMap(section => section.rows.map(row => row.shortcut));
    for (const chord of [SHORTCUTS.commandPalette, SHORTCUTS.ask, SHORTCUTS.preferences]) expect(keys).not.toContain(chord);
    expect(keys).toContain('?');
  });
});

describe('The editor sheet order', () => {
  it('starts with the keys of editing, ends with moving around the app, and drops no section', () => {
    const titles = shortcutSectionsForContext('editor').map(section => section.title);
    expect(titles.slice(0, 4)).toEqual(['General', 'Edit', 'Tools', 'Brush and Color']);
    expect(titles.at(-1)).toBe('Project Hub');
    expect([...titles].sort()).toEqual(KEYBOARD_SHORTCUT_SECTIONS.map(section => section.title)
      .filter(title => title !== 'Ask' && title !== 'Cull').sort());
  });

  it('prints a second key beside the first, and still finds the row by either chord', () => {
    const editor = shortcutSectionsForContext('editor');
    const rows = editor.flatMap(section => section.rows);
    expect(rows).toContainEqual({ action: 'Keyboard shortcuts', shortcut: '? / F1' });
    expect(rows).toContainEqual({ action: 'Redo', shortcut: `${SHORTCUTS.redo} / ${SHORTCUTS.redoAlt}` });
    expect(rows.filter(row => /alternate/i.test(row.action))).toEqual([]);
    const found = (query: string) => filterShortcutSections(editor, query).flatMap(section => section.rows.map(row => row.action));
    for (const query of ['Ctrl+Y', 'Ctrl+Shift+Z', 'Cmd+Shift+Z']) expect(found(query), query).toEqual(['Redo']);
    expect(found('Cmd+Y')).toEqual([]);
  });
});

describe('Searching the sheet', () => {
  const editor = shortcutSectionsForContext('editor');
  const found = (query: string) => filterShortcutSections(editor, query).flatMap(section => section.rows.map(row => row.action));

  it('reads one character as a key', () => {
    expect(found('b')).toEqual(['Brush', 'Bold or italic while typing text on the photo', 'Color Balance adjustment']);
    expect(found('Z')).toEqual(expect.arrayContaining(['Undo', 'Redo', 'Zoom']));
    expect(found('/')).toEqual(['Open Ask', 'Find a project or photo']);
    expect(found('+')).toEqual(expect.arrayContaining(['Zoom in', 'Next or previous layer blend mode']));
    expect(found('?')).toEqual(['Keyboard shortcuts']);
    expect(found('3')).toEqual(['Set brush flow', 'Set layer or active paint tool opacity']);
  });

  it('takes the words in any order when nothing reads exactly like the query', () => {
    expect(found('size brush')).toEqual(['Brush size down', 'Brush size up', 'Resize the brush on the photo; drag up or down for hardness']);
    expect(found('layer rename')).toEqual(['Rename focused layer']);
    expect(found('rename zebra')).toEqual([]);
  });

  it('answers everyday words and the other spelling of color', () => {
    expect(found('swap colours')).toEqual(['Swap colors']);
    expect(found('full screen')).toEqual(found('zen mode'));
    expect(found('help')).toEqual(['Keyboard shortcuts']);
    expect(found('⌥').length).toBeGreaterThan(0);
  });
});
