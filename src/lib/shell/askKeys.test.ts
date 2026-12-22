// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { ASK_ENTER_KEEP_GUARD_MS, ASK_HOVER_OUTLINES_ACTION, askAreaToolChord, askComposerEnterKeeps, askComposerEnterWouldKeep, askComposerFocusKey, askHoverOutlinesChord, askKeyAction, askKeyEndsBefore, type AskComposerEnterState, type AskKeyEvent } from './askKeys';
import { ASK_AREA_TOOL_CHORDS, ASK_SHORTCUT_HINTS } from './askShortcutHints';
import { SHORTCUTS } from './shortcutLabels';
import { KEYBOARD_SHORTCUT_SECTIONS } from './shortcutHelp';

function event(key: string, target: EventTarget | null, init: Partial<AskKeyEvent> = {}): AskKeyEvent {
  return { key, target, metaKey: false, ctrlKey: false, altKey: false, ...init };
}

afterEach(() => { document.body.innerHTML = ''; });

describe('askKeyAction', () => {
  it('maps the review keys on a plain control inside the surface', () => {
    document.body.innerHTML = '<section id="s"><button id="b">Chip</button></section>';
    const surface = document.getElementById('s'), button = document.getElementById('b');
    expect(askKeyAction(event('k', button), surface)).toBe('keep');
    expect(askKeyAction(event('K', button), surface)).toBe('keep');
    expect(askKeyAction(event('Escape', button), surface)).toBe('discard');
    expect(askKeyAction(event('h', button), surface)).toBe('before');
    expect(askKeyAction(event(']', button), surface)).toBe('next');
    expect(askKeyAction(event('[', button), surface)).toBe('previous');
    expect(askKeyAction(event('j', button), surface)).toBeNull();
  });

  it('never fires while typing: a text field keeps every key, and Esc only leaves an empty one', () => {
    document.body.innerHTML = '<section id="s"><textarea id="t"></textarea><input id="i" value="warmer"><input id="c" type="checkbox"><div id="e" contenteditable="true"></div></section>';
    const surface = document.getElementById('s');
    const textarea = document.getElementById('t') as HTMLTextAreaElement;
    for (const key of ['k', 'h', '[', ']']) expect(askKeyAction(event(key, textarea), surface), key).toBeNull();
    expect(askKeyAction(event('Escape', textarea), surface)).toBe('leave-field');
    textarea.value = 'make it';
    expect(askKeyAction(event('Escape', textarea), surface)).toBeNull();
    expect(askKeyAction(event('Escape', document.getElementById('i')), surface)).toBeNull();
    expect(askKeyAction(event('k', document.getElementById('e')), surface)).toBeNull();
    // A checkbox takes no typing.
    expect(askKeyAction(event('k', document.getElementById('c')), surface)).toBe('keep');
  });

  it('leaves the Ask composer with Escape even when it contains unsent words', () => {
    document.body.innerHTML = '<section id="s"><textarea data-ask-composer="true">make it warmer</textarea></section>';
    const surface = document.getElementById('s');
    const composer = surface!.querySelector('textarea');
    expect(askKeyAction(event('Escape', composer), surface)).toBe('leave-field');
    expect(askKeyAction(event('Escape', composer, { keyCode: 229 }), surface)).toBeNull();
    expect(askKeyAction(event('Escape', composer, { ctrlKey: true }), surface)).toBeNull();
    expect(askKeyAction(event('k', composer), surface)).toBeNull();
  });

  it('leaves chords and input-method composition alone', () => {
    document.body.innerHTML = '<section id="s"><button id="b">Chip</button></section>';
    const surface = document.getElementById('s'), button = document.getElementById('b');
    for (const init of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }, { isComposing: true }, { keyCode: 229 }]) {
      expect(askKeyAction(event('k', button, init), surface), JSON.stringify(init)).toBeNull();
    }
  });

  it('yields to a menu, list box or dialog opened inside the surface, but not to a sheet around it', () => {
    document.body.innerHTML = '<div role="dialog" id="sheet"><section id="s"><button id="b">Chip</button><div role="menu"><button id="m">Item</button></div><div role="listbox"><div role="option" id="o" tabindex="0"></div></div></section></div>';
    const surface = document.getElementById('s');
    expect(askKeyAction(event('k', document.getElementById('b')), surface)).toBe('keep');
    expect(askKeyAction(event('k', document.getElementById('m')), surface)).toBeNull();
    expect(askKeyAction(event('Escape', document.getElementById('o')), surface)).toBeNull();
  });

  it('ends a Before hold only on its own key', () => {
    expect(askKeyEndsBefore('h')).toBe(true);
    expect(askKeyEndsBefore('H')).toBe(true);
    expect(askKeyEndsBefore('k')).toBe(false);
  });

  it('publishes the same rows in the shortcuts sheet', () => {
    const ask = KEYBOARD_SHORTCUT_SECTIONS.find(section => section.title === 'Ask');
    expect(ask?.rows.map(row => row.action)).toEqual(ASK_SHORTCUT_HINTS.map(hint => hint.action));
    expect(ask?.rows[0]).toEqual({ action: 'Open Ask', shortcut: SHORTCUTS.ask });
    expect(ask?.rows[2]?.shortcut).toMatch(/^(Cmd|Ctrl)\+Enter$/u);
  });

  it('lists each key once, Keep and Esc merged into one row each', () => {
    expect(ASK_SHORTCUT_HINTS.map(hint => hint.action)).toEqual([
      'Open Ask',
      'Go to the request box',
      'Send the request',
      'Keep the draft or result',
      'Discard the draft or result; with none, leave the request box or the Send card',
      'Hold to see Before',
      'Next or previous look, option or set photo',
      'Show or hide outlines under the pointer',
      'Turn Brush on or off',
    ]);
    expect(ASK_SHORTCUT_HINTS.find(hint => hint.action === 'Keep the draft or result')?.shortcut).toBe('K · Enter in the empty request box');
    const shortcuts = ASK_SHORTCUT_HINTS.map(hint => hint.shortcut);
    expect(new Set(shortcuts).size).toBe(shortcuts.length);
    expect(shortcuts.filter(shortcut => shortcut === 'Esc')).toHaveLength(1);
  });
});

describe('askAreaToolChord', () => {
  const chord = (key: string, init: Partial<AskKeyEvent & { shiftKey: boolean; code: string }> = {}) =>
    askAreaToolChord({ key, target: null, metaKey: false, ctrlKey: false, altKey: false, shiftKey: true, ...init });

  it('maps Cmd/Ctrl+Shift+O to Point and Cmd/Ctrl+Shift+B to Brush, by key or physical key', () => {
    expect(chord('O', { metaKey: true })).toBe('point');
    expect(chord('o', { ctrlKey: true })).toBe('point');
    expect(chord('B', { metaKey: true })).toBe('brush');
    expect(chord('∫', { metaKey: true, code: 'KeyB' })).toBe('brush');
  });

  it('leaves plain, Alt, unshifted and composing presses alone, and never takes the Project Hub chord', () => {
    expect(chord('O')).toBeNull();
    expect(chord('O', { metaKey: true, shiftKey: false })).toBeNull();
    expect(chord('B', { metaKey: true, altKey: true })).toBeNull();
    expect(chord('B', { metaKey: true, isComposing: true })).toBeNull();
    expect(chord('B', { metaKey: true, keyCode: 229 })).toBeNull();
    expect(chord('P', { metaKey: true })).toBeNull();
    expect(Object.values(ASK_AREA_TOOL_CHORDS)).not.toContain('Cmd+Shift+P');
    expect(Object.values(ASK_AREA_TOOL_CHORDS).map(value => value.replace('Cmd', SHORTCUTS.projectHub.split('+')[0]!))).not.toContain(SHORTCUTS.projectHub);
  });
});

describe('askComposerFocusKey', () => {
  const SLASH = { action: 'focus-composer', character: null };

  it("takes '/' only from a target that takes no typing, without modifiers", () => {
    document.body.innerHTML = '<button id="b">Canvas</button><input id="i"><textarea id="t"></textarea><div id="e" contenteditable="true"></div><input id="c" type="checkbox"><textarea id="f" data-ask-composer="true"></textarea>';
    const field = document.getElementById('f');
    const at = (id: string, init: Partial<AskKeyEvent> = {}) => askComposerFocusKey(event('/', document.getElementById(id), init), field);
    expect(at('b')).toEqual(SLASH);
    expect(at('c')).toEqual(SLASH);
    expect(askComposerFocusKey(event('/', document.body), field)).toEqual(SLASH);
    for (const id of ['i', 't', 'e', 'f']) expect(at(id), id).toBeNull();
    for (const init of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }, { isComposing: true }, { keyCode: 229 }]) expect(at('b', init), JSON.stringify(init)).toBeNull();
  });

  it('yields to an open dialog, menu or list box, but not to a sheet that holds the composer', () => {
    document.body.innerHTML = '<button id="b">Canvas</button><div role="dialog" id="sheet"><textarea id="f"></textarea></div>';
    const field = document.getElementById('f'), button = document.getElementById('b');
    expect(askComposerFocusKey(event('/', button), field)).toEqual(SLASH);
    for (const role of ['dialog', 'alertdialog', 'menu', 'listbox']) {
      const overlay = document.createElement('div');
      overlay.setAttribute('role', role);
      document.body.appendChild(overlay);
      expect(askComposerFocusKey(event('/', button), field), role).toBeNull();
      expect(askComposerFocusKey(event('a', button), field, { surfaces: [document.body] }), `${role} a`).toBeNull();
      overlay.hidden = true;
      expect(askComposerFocusKey(event('/', button), field), `${role} hidden`).toEqual(SLASH);
      overlay.remove();
    }
  });

  it('starts the request with a printable key pressed on the photo or the panel', () => {
    document.body.innerHTML = '<div id="canvas-workspace" tabindex="0"><canvas id="photo"></canvas></div><section id="panel"><button id="chip">Chip</button><textarea id="f" data-ask-composer="true"></textarea></section><div id="layers"><button id="layer">Layer</button></div>';
    const field = document.getElementById('f');
    const surfaces = [document.getElementById('canvas-workspace'), document.getElementById('panel')];
    const at = (key: string, id: string | null, init: Partial<AskKeyEvent> = {}, draftShowing = false) =>
      askComposerFocusKey(event(key, id === null ? document.body : document.getElementById(id), init), field, { surfaces, draftShowing });
    expect(at('a', 'canvas-workspace')).toEqual({ action: 'focus-composer', character: 'a' });
    expect(at('W', 'photo')).toEqual({ action: 'focus-composer', character: 'W' });
    expect(at('é', 'chip')).toEqual({ action: 'focus-composer', character: 'é' });
    expect(at('3', null)).toEqual({ action: 'focus-composer', character: '3' });
    // Elsewhere in the editor letters keep their own meaning.
    expect(at('a', 'layer')).toBeNull();
    // Named keys, Space (which pans) and ? (which opens Keyboard Shortcuts) are not captured into the composer.
    for (const key of [' ', '?', 'Enter', 'ArrowUp', 'Escape', 'Shift', 'Dead', 'F2']) expect(at(key, 'canvas-workspace'), key).toBeNull();
    expect(at('?', 'chip')).toBeNull();
    expect(at('?', null)).toBeNull();
    expect(at('?', 'canvas-workspace', {}, true)).toBeNull();
  });

  it('leaves a typed character alone in a text field, with Cmd/Ctrl/Alt, during composition and inside a menu', () => {
    document.body.innerHTML = '<div id="canvas-workspace"><input id="name"></div><section id="panel"><div role="menu"><button id="item">Item</button></div><textarea id="f" data-ask-composer="true"></textarea></section>';
    const field = document.getElementById('f');
    const surfaces = [document.getElementById('canvas-workspace'), document.getElementById('panel')];
    const at = (id: string, init: Partial<AskKeyEvent> = {}) => askComposerFocusKey(event('a', document.getElementById(id), init), field, { surfaces });
    expect(at('name')).toBeNull();
    expect(at('f')).toBeNull();
    expect(at('item')).toBeNull();
    document.querySelector('[role="menu"]')!.remove();
    for (const init of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }, { isComposing: true }, { keyCode: 229 }]) expect(at('canvas-workspace', init), JSON.stringify(init)).toBeNull();
    expect(at('canvas-workspace')).toEqual({ action: 'focus-composer', character: 'a' });
  });

  it('keeps K, H, [ and ] as review keys while a draft is showing', () => {
    document.body.innerHTML = '<div id="canvas-workspace" tabindex="0"></div><textarea id="f" data-ask-composer="true"></textarea>';
    const field = document.getElementById('f'), photo = document.getElementById('canvas-workspace');
    for (const key of ['k', 'K', 'h', 'H', '[', ']']) {
      expect(askComposerFocusKey(event(key, photo), field, { surfaces: [photo], draftShowing: true }), key).toBeNull();
      expect(askComposerFocusKey(event(key, photo), field, { surfaces: [photo], draftShowing: false }), `${key} no draft`).toEqual({ action: 'focus-composer', character: key });
    }
    expect(askComposerFocusKey(event('a', photo), field, { surfaces: [photo], draftShowing: true })).toEqual({ action: 'focus-composer', character: 'a' });
  });

  it('lists the composer keys with the rest of Ask', () => {
    expect(ASK_SHORTCUT_HINTS.map(hint => hint.shortcut)).toEqual(expect.arrayContaining(['/', 'K · Enter in the empty request box', ASK_AREA_TOOL_CHORDS.point, ASK_AREA_TOOL_CHORDS.brush]));
  });
});

describe('askHoverOutlinesChord', () => {
  it('turns the Point chord into the hover-outline toggle and nothing else', () => {
    const chord = (key: string, init: Partial<AskKeyEvent & { shiftKey: boolean; code: string }> = {}) =>
      askHoverOutlinesChord({ key, target: null, metaKey: false, ctrlKey: false, altKey: false, shiftKey: true, ...init });
    expect(chord('O', { metaKey: true })).toBe(ASK_HOVER_OUTLINES_ACTION);
    expect(chord('ø', { ctrlKey: true, code: 'KeyO' })).toBe('toggle-hover-outlines');
    expect(chord('B', { metaKey: true })).toBeNull();
    expect(chord('O')).toBeNull();
    expect(chord('O', { metaKey: true, isComposing: true })).toBeNull();
  });
});

describe('askComposerEnterKeeps', () => {
  const NOW = 10_000;
  const keepable: AskComposerEnterState = { text: '', draftArrivedAt: NOW - ASK_ENTER_KEEP_GUARD_MS - 1, checking: false, before: false, now: NOW };
  const enter = (init: Partial<AskKeyEvent & { shiftKey: boolean; repeat: boolean }> = {}, state: Partial<AskComposerEnterState> = {}) =>
    askComposerEnterKeeps({ key: 'Enter', target: null, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...init }, { ...keepable, ...state });

  it('keeps on a plain Enter in the empty composer with a keepable draft', () => {
    expect(enter()).toBe('keep');
    expect(enter({}, { draftArrivedAt: NOW - ASK_ENTER_KEEP_GUARD_MS })).toBe('keep');
    expect(askComposerEnterWouldKeep(keepable)).toBe(true);
  });

  it('maps to nothing with words, composing, a repeat, Keep checking, Before shown, or inside the arrival guard', () => {
    expect(enter({}, { text: 'warmer' }), 'words').toBeNull();
    expect(enter({}, { text: ' ' }), 'a space is words').toBeNull();
    expect(enter({ isComposing: true }), 'composing').toBeNull();
    expect(enter({ keyCode: 229 }), 'composing keyCode').toBeNull();
    expect(enter({ repeat: true }), 'repeat').toBeNull();
    expect(enter({}, { checking: true }), 'checking').toBeNull();
    expect(enter({}, { before: true }), 'before').toBeNull();
    expect(enter({}, { draftArrivedAt: NOW - ASK_ENTER_KEEP_GUARD_MS + 1 }), 'guard').toBeNull();
    expect(enter({}, { draftArrivedAt: NOW }), 'just arrived').toBeNull();
    expect(enter({}, { draftArrivedAt: null }), 'no draft').toBeNull();
  });

  it('leaves modified Enter and other keys to the send', () => {
    for (const init of [{ shiftKey: true }, { metaKey: true }, { ctrlKey: true }, { altKey: true }]) expect(enter(init), JSON.stringify(init)).toBeNull();
    expect(askComposerEnterKeeps({ key: 'k', target: null, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false }, keepable)).toBeNull();
  });
});
