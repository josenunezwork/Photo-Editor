import { describe, expect, it } from 'vitest';

import { TOOLBAR_MORE_STOP_KEY, type ToolbarStop, toolbarRovingKeyboardAction } from './toolbarNav';

// Essentials-style stops: a run of tool buttons ending in the menu-button trigger.
const essentialsStops: ToolbarStop[] = [
  { key: 'move', toolId: 'move' },
  { key: 'brush', toolId: 'brush' },
  { key: 'text', toolId: 'text' },
  { key: TOOLBAR_MORE_STOP_KEY, toolId: null },
];

// Pro-style stops: every stop is a selectable tool.
const proStops: ToolbarStop[] = [
  { key: 'move', toolId: 'move' },
  { key: 'brush', toolId: 'brush' },
  { key: 'text', toolId: 'text' },
];

describe('toolbarRovingKeyboardAction', () => {
  it('moves focus and selects the target tool with arrow keys', () => {
    expect(toolbarRovingKeyboardAction('ArrowDown', 'move', essentialsStops)).toEqual({
      type: 'select', key: 'brush', toolId: 'brush',
    });
    expect(toolbarRovingKeyboardAction('ArrowUp', 'text', essentialsStops)).toEqual({
      type: 'select', key: 'brush', toolId: 'brush',
    });
  });

  it('lands focus (without selecting) on the menu trigger as the last stop', () => {
    expect(toolbarRovingKeyboardAction('ArrowDown', 'text', essentialsStops)).toEqual({
      type: 'focus', key: TOOLBAR_MORE_STOP_KEY,
    });
    expect(toolbarRovingKeyboardAction('End', 'move', essentialsStops)).toEqual({
      type: 'focus', key: TOOLBAR_MORE_STOP_KEY,
    });
  });

  it('wraps arrow navigation at both ends, reaching the trigger by wrapping up', () => {
    expect(toolbarRovingKeyboardAction('ArrowUp', 'move', essentialsStops)).toEqual({
      type: 'focus', key: TOOLBAR_MORE_STOP_KEY,
    });
    // Pro mode has no trigger, so wrap goes tool-to-tool.
    expect(toolbarRovingKeyboardAction('ArrowDown', 'text', proStops)).toEqual({
      type: 'select', key: 'move', toolId: 'move',
    });
    expect(toolbarRovingKeyboardAction('ArrowUp', 'move', proStops)).toEqual({
      type: 'select', key: 'text', toolId: 'text',
    });
  });

  it('jumps to the ends with Home and End', () => {
    expect(toolbarRovingKeyboardAction('Home', 'text', essentialsStops)).toEqual({
      type: 'select', key: 'move', toolId: 'move',
    });
    expect(toolbarRovingKeyboardAction('End', 'move', proStops)).toEqual({
      type: 'select', key: 'text', toolId: 'text',
    });
  });

  it('defers both arrows to the menu button once it already holds focus', () => {
    expect(toolbarRovingKeyboardAction('ArrowDown', TOOLBAR_MORE_STOP_KEY, essentialsStops)).toBeNull();
    expect(toolbarRovingKeyboardAction('ArrowUp', TOOLBAR_MORE_STOP_KEY, essentialsStops)).toBeNull();
  });

  it('still roves away from the trigger with Home and End', () => {
    expect(toolbarRovingKeyboardAction('Home', TOOLBAR_MORE_STOP_KEY, essentialsStops)).toEqual({
      type: 'select', key: 'move', toolId: 'move',
    });
    expect(toolbarRovingKeyboardAction('End', TOOLBAR_MORE_STOP_KEY, essentialsStops)).toEqual({
      type: 'focus', key: TOOLBAR_MORE_STOP_KEY,
    });
  });

  it('ignores unrelated keys and an empty stop list', () => {
    expect(toolbarRovingKeyboardAction('Enter', 'move', essentialsStops)).toBeNull();
    expect(toolbarRovingKeyboardAction(' ', 'move', essentialsStops)).toBeNull();
    expect(toolbarRovingKeyboardAction('ArrowDown', 'move', [])).toBeNull();
  });

  it('falls back to the first stop when the focused key is unknown', () => {
    expect(toolbarRovingKeyboardAction('ArrowDown', 'nonexistent', essentialsStops)).toEqual({
      type: 'select', key: 'brush', toolId: 'brush',
    });
    expect(toolbarRovingKeyboardAction('ArrowUp', 'nonexistent', essentialsStops)).toEqual({
      type: 'focus', key: TOOLBAR_MORE_STOP_KEY,
    });
  });
});
