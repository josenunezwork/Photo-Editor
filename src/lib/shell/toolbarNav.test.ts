import { describe, expect, it } from 'vitest';

import { PANEL_DOCK_NARROW_MAX_WIDTH } from './panelDock';
import { TOOLBAR_MORE_STOP_KEY, type ToolbarStop, toolbarColumnCount, toolbarRovingKeyboardAction } from './toolbarNav';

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
  it('moves focus without selecting a tool with arrow keys', () => {
    expect(toolbarRovingKeyboardAction('ArrowDown', 'move', essentialsStops)).toEqual({
      type: 'focus', key: 'brush',
    });
    expect(toolbarRovingKeyboardAction('ArrowUp', 'text', essentialsStops)).toEqual({
      type: 'focus', key: 'brush',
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
      type: 'focus', key: 'move',
    });
    expect(toolbarRovingKeyboardAction('ArrowUp', 'move', proStops)).toEqual({
      type: 'focus', key: 'text',
    });
  });

  it('jumps to the ends with Home and End', () => {
    expect(toolbarRovingKeyboardAction('Home', 'text', essentialsStops)).toEqual({
      type: 'focus', key: 'move',
    });
    expect(toolbarRovingKeyboardAction('End', 'move', proStops)).toEqual({
      type: 'focus', key: 'text',
    });
  });

  it('defers ArrowDown to the menu button, and ArrowUp roves to the previous stop', () => {
    expect(toolbarRovingKeyboardAction('ArrowDown', TOOLBAR_MORE_STOP_KEY, essentialsStops)).toBeNull();
    expect(toolbarRovingKeyboardAction('ArrowUp', TOOLBAR_MORE_STOP_KEY, essentialsStops)).toEqual({
      type: 'focus', key: 'text',
    });
    // A lone trigger wraps to itself.
    expect(toolbarRovingKeyboardAction('ArrowUp', TOOLBAR_MORE_STOP_KEY, [{ key: TOOLBAR_MORE_STOP_KEY, toolId: null }])).toEqual({
      type: 'focus', key: TOOLBAR_MORE_STOP_KEY,
    });
  });

  it('still roves away from the trigger with Home and End', () => {
    expect(toolbarRovingKeyboardAction('Home', TOOLBAR_MORE_STOP_KEY, essentialsStops)).toEqual({
      type: 'focus', key: 'move',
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
      type: 'focus', key: 'brush',
    });
    expect(toolbarRovingKeyboardAction('ArrowUp', 'nonexistent', essentialsStops)).toEqual({
      type: 'focus', key: TOOLBAR_MORE_STOP_KEY,
    });
  });
});

describe('toolbarColumnCount', () => {
  it('keeps one column while 26 tools at 36px with a 4px gap (1,036px) fit', () => {
    expect(toolbarColumnCount(26, 36, 1036, 1440)).toBe(1);
    expect(toolbarColumnCount(26, 36, 1100, 1440)).toBe(1);
  });

  it('asks for two columns when one does not fit (516px at 1280x720, 696px at 1440x900)', () => {
    expect(toolbarColumnCount(26, 36, 1035, 1440)).toBe(2);
    expect(toolbarColumnCount(26, 36, 516, 1440)).toBe(2);
    expect(toolbarColumnCount(26, 36, 696, 1440)).toBe(2);
  });

  it('keeps one column for an unmeasured rail', () => {
    expect(toolbarColumnCount(26, 0, 516, 1440)).toBe(1);
    expect(toolbarColumnCount(26, 36, 0, 1440)).toBe(1);
    expect(toolbarColumnCount(0, 36, 516, 1440)).toBe(1);
  });

  it('keeps one column at phone width even when one column does not fit, and two just above it', () => {
    expect(toolbarColumnCount(26, 36, 516, 375)).toBe(1);
    expect(toolbarColumnCount(26, 36, 696, PANEL_DOCK_NARROW_MAX_WIDTH)).toBe(1);
    expect(toolbarColumnCount(26, 36, 696, PANEL_DOCK_NARROW_MAX_WIDTH + 1)).toBe(2);
  });
});
