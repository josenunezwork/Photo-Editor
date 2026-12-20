// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';

import { isDocumentNavigationBoundary, isEditableTarget, isTextEntryTarget } from './shortcutBoundaries';

afterEach(() => {
  document.body.replaceChildren();
});

function input(type: string, host: Element = document.body): HTMLInputElement {
  const element = document.createElement('input');
  element.type = type;
  host.append(element);
  return element;
}

/** What the canvas listeners see: `isEditableTarget` asked while the key is being dispatched. */
function editableDuringKey(target: Element, key: string, code = key): boolean {
  const seen: boolean[] = [];
  const listen = (event: Event) => { seen.push(isEditableTarget(event.target)); };
  window.addEventListener('keydown', listen);
  target.dispatchEvent(new KeyboardEvent('keydown', { key, code, bubbles: true, cancelable: true }));
  window.removeEventListener('keydown', listen);
  expect(seen).toHaveLength(1);
  return seen[0]!;
}

function editableDuringPaste(target: Element): boolean {
  const seen: boolean[] = [];
  const listen = (event: Event) => { seen.push(isEditableTarget(event.target)); };
  window.addEventListener('paste', listen);
  target.dispatchEvent(new Event('paste', { bubbles: true, cancelable: true }));
  window.removeEventListener('paste', listen);
  expect(seen).toHaveLength(1);
  return seen[0]!;
}

describe('canvas keys from a focused non-text control', () => {
  it('lets Delete, Backspace and Escape reach the canvas from a checkbox, radio, slider or colour well', () => {
    for (const type of ['checkbox', 'radio', 'range', 'color', 'button']) {
      const control = input(type);
      expect(editableDuringKey(control, 'Delete'), `${type} Delete`).toBe(false);
      expect(editableDuringKey(control, 'Backspace'), `${type} Backspace`).toBe(false);
      expect(editableDuringKey(control, 'Escape'), `${type} Escape`).toBe(false);
    }
  });

  it('lets Enter commit from a slider or radio, which have no Enter of their own', () => {
    expect(editableDuringKey(input('range'), 'Enter')).toBe(false);
    expect(editableDuringKey(input('radio'), 'Enter')).toBe(false);
  });

  it('lets a paste reach the canvas from a checkbox or slider', () => {
    expect(editableDuringPaste(input('checkbox'))).toBe(false);
    expect(editableDuringPaste(input('range'))).toBe(false);
  });

  it('keeps the keys the control needs: Space and Enter on checkboxes and buttons, arrows on sliders and radios', () => {
    for (const type of ['checkbox', 'radio', 'range', 'color', 'button', 'submit', 'file']) {
      expect(editableDuringKey(input(type), ' ', 'Space'), `${type} Space`).toBe(true);
      expect(editableDuringKey(input(type), 'Tab'), `${type} Tab`).toBe(true);
    }
    for (const type of ['checkbox', 'button', 'submit', 'color', 'file']) {
      expect(editableDuringKey(input(type), 'Enter'), `${type} Enter`).toBe(true);
    }
    for (const type of ['range', 'radio']) {
      for (const key of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown']) {
        expect(editableDuringKey(input(type), key), `${type} ${key}`).toBe(true);
      }
    }
  });

  it('keeps text fields, textareas and selects swallowing every key', () => {
    const fields: Element[] = [input('text'), input('number'), input('search'), document.createElement('textarea'), document.createElement('select')];
    for (const field of fields) {
      document.body.append(field);
      for (const key of ['Delete', 'Backspace', 'Escape', 'Enter', 'b']) {
        expect(editableDuringKey(field, key), `${field.tagName} ${key}`).toBe(true);
      }
      expect(editableDuringPaste(field)).toBe(true);
    }
  });

  it('keeps a checkbox inside a dialog, menu or inspector control host local', () => {
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    const inspector = document.createElement('div');
    inspector.setAttribute('data-editor-control-shortcuts', 'true');
    document.body.append(dialog, inspector);
    expect(editableDuringKey(input('checkbox', dialog), 'Delete')).toBe(true);
    expect(editableDuringKey(input('checkbox', dialog), 'Escape')).toBe(true);
    expect(editableDuringKey(input('range', inspector), 'Delete')).toBe(true);
  });

  it('answers as before outside the control\'s own event', () => {
    const checkbox = input('checkbox');
    const other = input('range');
    expect(isEditableTarget(checkbox)).toBe(true);
    const seen: boolean[] = [];
    const listen = () => { seen.push(isEditableTarget(checkbox)); };
    window.addEventListener('keydown', listen);
    other.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
    window.removeEventListener('keydown', listen);
    expect(seen).toEqual([true]);
  });
});

describe('Layers rows and letter keys', () => {
  it('treats a focused Layers row as a navigation boundary, not text entry, so letters still pick tools', () => {
    // The Layers list has no type-ahead; the global keymap routes tool letters from its rows
    // (keymap.gridChords.test.tsx "switches tools without moving focus away from the Layers row").
    const grid = document.createElement('div');
    grid.setAttribute('role', 'treegrid');
    const row = document.createElement('div');
    row.setAttribute('role', 'row');
    row.tabIndex = 0;
    grid.append(row);
    document.body.append(grid);
    expect(isTextEntryTarget(row)).toBeFalsy(); // jsdom has no isContentEditable
    expect(isDocumentNavigationBoundary(row, '[role="treegrid"]')).toBe(true);
  });
});
