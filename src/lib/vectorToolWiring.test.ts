import { describe, expect, it } from 'vitest';

import { KEYBOARD_SHORTCUT_SECTIONS, TOOL_LABELS, TOOL_SHORTCUTS, toolForKey } from './shell/keymap';
import { statusBarToolMeta } from './shell/statusBar';
import { toolHintText, toolTooltipMeta } from './shell/toolHints';
import type { ToolHintContext } from './shell/toolHints';

/**
 * Guard for the *silent* wiring spots of the two vector ToolIds — the ones no
 * compiler and no other test would catch if they were skipped: the status-bar
 * label copy, the hint/tooltip branches, the real keydown dispatch, and the
 * shortcut-reference rows.
 */

const VECTOR_TOOLS = ['pen', 'shape'] as const;

const CONTEXT: ToolHintContext = {
  activeLayer: { locked: false, type: 'raster' },
  editingMask: false,
  hasDocument: true,
  hasSelection: false,
};

describe('vector tool shortcuts', () => {
  it('binds P to the pen and Shift+P to the shape tool', () => {
    expect(TOOL_SHORTCUTS.pen).toBe('P');
    expect(TOOL_SHORTCUTS.shape).toBe('Shift+P');
  });

  it('dispatches both chords through the real keydown path', () => {
    expect(toolForKey('p', false, 'move')).toBe('pen');
    expect(toolForKey('p', true, 'move')).toBe('shape');
  });

  it('does not collide with any other tool chord', () => {
    const combos = Object.values(TOOL_SHORTCUTS);
    expect(new Set(combos).size).toBe(combos.length);
  });

  it('documents both chords in the shortcut reference', () => {
    const tools = KEYBOARD_SHORTCUT_SECTIONS.find((section) => section.title === 'Tools');

    expect(tools?.rows).toContainEqual({ action: 'Pen', shortcut: 'P' });
    expect(tools?.rows).toContainEqual({ action: 'Shape', shortcut: 'Shift+P' });
  });
});

describe('vector tool labels', () => {
  it('names both tools in the shared toolbar/palette record', () => {
    expect(TOOL_LABELS.pen).toBe('Pen');
    expect(TOOL_LABELS.shape).toBe('Shape');
  });

  it('names both tools in the status bar, with their chords', () => {
    expect(statusBarToolMeta('pen').label).toBe('Pen (P)');
    expect(statusBarToolMeta('shape').label).toBe('Shape (Shift+P)');
    expect(statusBarToolMeta('pen').ariaLabel).toBe('Active tool: Pen, shortcut P');
  });
});

describe('vector tool hints', () => {
  it('gives each tool its own hint rather than the generic fallback', () => {
    const fallback = 'Choose a tool or command to continue editing.';

    for (const tool of VECTOR_TOOLS) {
      expect(toolHintText(tool, CONTEXT), tool).not.toBe(fallback);
    }
  });

  it('names the shape constrain modifier', () => {
    expect(toolHintText('shape', CONTEXT)).toContain('Shift');
    expect(toolHintText('shape', CONTEXT)).toMatch(/drag/i);
  });

  it('names the pen commit, remove, and cancel keys', () => {
    const hint = toolHintText('pen', CONTEXT);

    expect(hint).toContain('Enter');
    expect(hint).toContain('Backspace');
    expect(hint).toContain('Esc');
  });

  it('still tells the user to open a document first', () => {
    for (const tool of VECTOR_TOOLS) {
      expect(toolHintText(tool, { ...CONTEXT, hasDocument: false }), tool)
        .toBe('Open, paste, or create a document to start editing.');
    }
  });

  it('builds a tooltip with the label, chord, and hint', () => {
    const meta = toolTooltipMeta('shape', CONTEXT);

    expect(meta.label).toBe('Shape');
    expect(meta.shortcut).toBe('Shift+P');
    expect(meta.hint.length).toBeGreaterThan(0);
    expect(meta.ariaLabel).toContain('Shape');
  });
});
