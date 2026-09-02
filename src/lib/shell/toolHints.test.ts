import { describe, expect, it } from 'vitest';

import { toolHintStatusMeta, toolHintText, toolTooltipMeta, type ToolHintContext } from './toolHints';

const rasterContext: ToolHintContext = {
  activeLayer: { locked: false, type: 'raster' },
  editingMask: false,
  hasDocument: true,
  hasSelection: false,
};

describe('toolHintText', () => {
  it('prompts opening or creating a document when the editor is empty', () => {
    expect(toolHintText('brush', { ...rasterContext, activeLayer: null, hasDocument: false })).toBe(
      'Open, paste, or create a document to start editing.',
    );
  });

  it('guides paint tools toward unlocked raster targets', () => {
    expect(toolHintText('brush', { ...rasterContext, activeLayer: { locked: true, type: 'raster' } })).toBe(
      'Select an unlocked raster layer to paint.',
    );
    expect(toolHintText('eraser', { ...rasterContext, editingMask: true })).toBe('Drag to paint mask; [/] changes brush size.');
  });

  it('explains clone source setup before painting', () => {
    expect(toolHintText('clone', rasterContext)).toBe('Alt-click to set the clone source, then drag to paint pixels.');
  });

  it('refuses Healing Brush while editing a mask', () => {
    expect(toolHintText('heal', { ...rasterContext, editingMask: true })).toBe('Select an unlocked raster layer to heal.');
  });

  it('guides effect brushes to raster-layer pixels', () => {
    expect(toolHintText('dodgeBurn', rasterContext)).toBe('Drag over layer pixels to apply the effect; [/] changes brush size.');
    expect(toolHintText('smudge', { ...rasterContext, editingMask: true })).toBe('Select unlocked raster-layer pixels to use this brush.');
  });

  it('summarizes move and transform gestures for editable raster layers', () => {
    expect(toolHintText('move', rasterContext)).toBe('Drag the layer, or use Arrows to nudge and Shift+Arrows for 10 px.');
    expect(toolHintText('transform', rasterContext)).toBe('Drag handles to scale, drag outside to rotate, Enter applies, Esc cancels.');
  });

  it('adds a clear-selection hint when a selection exists', () => {
    expect(toolHintText('marquee', { ...rasterContext, hasSelection: true })).toBe(
      'Drag to define the selection; use the options bar for New/Add/Subtract/Intersect. Cmd+D clears the current selection.',
    );
  });

  it('covers navigation tools with visible viewport behavior', () => {
    expect(toolHintText('zoom', rasterContext)).toBe('Click to zoom in, Alt-click to zoom out, or use the viewport controls.');
    expect(toolHintText('hand', rasterContext)).toBe('Drag to pan the canvas; Space temporarily pans from most tools.');
  });
});

describe('toolTooltipMeta', () => {
  it('combines canonical labels, shortcuts, accessible copy, and contextual hints', () => {
    expect(toolTooltipMeta('clone', rasterContext)).toEqual({
      ariaLabel: 'Clone tool, shortcut S',
      hint: 'Alt-click to set the clone source, then drag to paint pixels.',
      label: 'Clone',
      shortcut: 'S',
    });
  });

  it('updates toolbar guidance from the current edit context', () => {
    expect(toolTooltipMeta('brush', { ...rasterContext, activeLayer: { locked: true, type: 'raster' } })).toMatchObject({
      hint: 'Select an unlocked raster layer to paint.',
    });
  });
});

describe('toolHintStatusMeta', () => {
  it('packages the active tool hint for truncated status-bar display', () => {
    expect(toolHintStatusMeta('marquee', { ...rasterContext, hasSelection: true })).toEqual({
      ariaLabel: 'Tool hint: Drag to define the selection; use the options bar for New/Add/Subtract/Intersect. Cmd+D clears the current selection.',
      label: 'Drag to define the selection; use the options bar for New/Add/Subtract/Intersect. Cmd+D clears the current selection.',
      tooltip: 'Drag to define the selection; use the options bar for New/Add/Subtract/Intersect. Cmd+D clears the current selection.',
    });
  });
});
