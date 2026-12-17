// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { ASK_AREA_TOOL_CHORDS, ASK_SHORTCUT_HINTS, askAreaToolChord, askComposerFocusKey, askKeyAction, askKeyEndsBefore, type AskKeyEvent } from './askKeys';
import { SHORTCUTS } from './shortcutLabels';
import { KEYBOARD_SHORTCUT_SECTIONS } from './keymap';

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
    expect(ask?.rows[0]?.shortcut).toMatch(/^(Cmd|Ctrl)\+Enter$/u);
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
  it("takes '/' only from a target that takes no typing, without modifiers", () => {
    document.body.innerHTML = '<button id="b">Canvas</button><input id="i"><textarea id="t"></textarea><div id="e" contenteditable="true"></div><input id="c" type="checkbox"><textarea id="f" data-ask-composer="true"></textarea>';
    const field = document.getElementById('f');
    const at = (id: string, init: Partial<AskKeyEvent> = {}) => askComposerFocusKey(event('/', document.getElementById(id), init), field);
    expect(at('b')).toBe(true);
    expect(at('c')).toBe(true);
    expect(askComposerFocusKey(event('/', document.body), field)).toBe(true);
    for (const id of ['i', 't', 'e', 'f']) expect(at(id), id).toBe(false);
    for (const init of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }, { isComposing: true }, { keyCode: 229 }]) expect(at('b', init), JSON.stringify(init)).toBe(false);
    expect(askComposerFocusKey(event('?', document.getElementById('b')), field)).toBe(false);
  });

  it('yields to an open dialog, menu or list box, but not to a sheet that holds the composer', () => {
    document.body.innerHTML = '<button id="b">Canvas</button><div role="dialog" id="sheet"><textarea id="f"></textarea></div>';
    const field = document.getElementById('f'), button = document.getElementById('b');
    expect(askComposerFocusKey(event('/', button), field)).toBe(true);
    for (const role of ['dialog', 'alertdialog', 'menu', 'listbox']) {
      const overlay = document.createElement('div');
      overlay.setAttribute('role', role);
      document.body.appendChild(overlay);
      expect(askComposerFocusKey(event('/', button), field), role).toBe(false);
      overlay.hidden = true;
      expect(askComposerFocusKey(event('/', button), field), `${role} hidden`).toBe(true);
      overlay.remove();
    }
  });

  it('lists the composer keys with the rest of Ask', () => {
    expect(ASK_SHORTCUT_HINTS.map(hint => hint.shortcut)).toEqual(expect.arrayContaining(['/', ASK_AREA_TOOL_CHORDS.point, ASK_AREA_TOOL_CHORDS.brush]));
  });
});
