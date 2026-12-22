import { describe, expect, it } from 'vitest';

import { TOOL_IDS } from '@/model/toolRegistry';

import { toolCursorClass, type ToolCursorInput } from './toolCursor';

const base: ToolCursorInput = { activeTool: 'brush', altKey: false, pressBlocked: false, settingSource: false };

describe('toolCursorClass', () => {
  it('names each tool with its own cursor at rest', () => {
    expect(toolCursorClass({ ...base, activeTool: 'move' })).toBe('cursor-move');
    expect(toolCursorClass({ ...base, activeTool: 'transform' })).toBe('cursor-move');
    expect(toolCursorClass({ ...base, activeTool: 'zoom' })).toBe('cursor-zoom-tool');
    expect(toolCursorClass({ ...base, activeTool: 'picker' })).toBe('cursor-picker-tool');
    expect(toolCursorClass({ ...base, activeTool: 'text' })).toBe('cursor-text');
    for (const activeTool of ['brush', 'eraser', 'clone', 'heal', 'crop', 'gradient', 'bucket', 'liquify'] as const) {
      expect(toolCursorClass({ ...base, activeTool }), activeTool).toBe('cursor-crosshair');
    }
  });

  it('swaps the system crosshair for the open-centred one when the brush is tiny, and nothing else', () => {
    expect(toolCursorClass({ ...base, tinyBrush: true })).toBe('cursor-brush-precise');
    expect(toolCursorClass({ ...base, altKey: true, tinyBrush: true })).toBe('cursor-picker-tool');
    expect(toolCursorClass({ ...base, pressBlocked: true, tinyBrush: true })).toBe('cursor-not-allowed');
  });

  it('turns the zoom cursor to zoom-out with Alt', () => {
    expect(toolCursorClass({ ...base, activeTool: 'zoom', altKey: true })).toBe('cursor-zoom-tool-out');
  });

  it('shows the source target for Clone and Heal only while a press would set the source', () => {
    expect(toolCursorClass({ ...base, activeTool: 'clone', settingSource: true })).toBe('cursor-clone-source');
    expect(toolCursorClass({ ...base, activeTool: 'heal', settingSource: true })).toBe('cursor-clone-source');
    expect(toolCursorClass({ ...base, activeTool: 'clone', altKey: true, settingSource: true })).toBe('cursor-clone-source');
    expect(toolCursorClass({ ...base, activeTool: 'heal', altKey: true, settingSource: true })).toBe('cursor-clone-source');
    expect(toolCursorClass({ ...base, activeTool: 'brush', settingSource: true })).toBe('cursor-crosshair');
  });

  it('shows the eyedropper cursor while Alt is held on Brush, Pencil, Bucket, and Gradient unless Quick Mask or blocked', () => {
    for (const activeTool of ['brush', 'pencil', 'bucket', 'gradient'] as const) {
      expect(toolCursorClass({ ...base, activeTool, altKey: true }), activeTool).toBe('cursor-picker-tool');
      expect(toolCursorClass({ ...base, activeTool, altKey: true, quickMaskActive: true }), activeTool).toBe('cursor-crosshair');
      expect(toolCursorClass({ ...base, activeTool, altKey: true, pressBlocked: true }), activeTool).toBe('cursor-not-allowed');
    }
    expect(toolCursorClass({ ...base, activeTool: 'eraser', altKey: true })).toBe('cursor-crosshair');
  });

  it('shows not-allowed over every tool when the press would be refused, ahead of the source target', () => {
    for (const activeTool of TOOL_IDS) {
      expect(toolCursorClass({ ...base, activeTool, pressBlocked: true })).toBe('cursor-not-allowed');
    }
    expect(toolCursorClass({ ...base, activeTool: 'clone', settingSource: true, pressBlocked: true })).toBe('cursor-not-allowed');
  });

  it('gives every tool a cursor class', () => {
    for (const activeTool of TOOL_IDS) expect(toolCursorClass({ ...base, activeTool })).toMatch(/^cursor-/);
  });
});
