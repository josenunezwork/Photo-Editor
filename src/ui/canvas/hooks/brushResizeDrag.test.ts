// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

import { BRUSH_SIZE_MAX, BRUSH_SIZE_MIN, LIQUIFY_SIZE_MAX } from '@/lib/shell/toolStatus';
import type { ToolId } from '@/model/toolRegistry';
import { useEditorStore } from '@/state/editorStore';

import { beginBrushResize, fenceContextMenu, isBrushResizePress, stepBrushResize } from './brushResizeDrag';

const press = (overrides: Partial<Parameters<typeof isBrushResizePress>[0]> = {}) => ({
  altKey: true, button: 2, ctrlKey: false, metaKey: false, pointerType: 'mouse', ...overrides,
});
const options = { ...useEditorStore.getState().toolOptions, brushSize: 40, brushHardness: 50, healHardness: 85, healAutomatic: true, liquifySize: 60, brushTipId: null, eraserTipId: null };
function step(tool: ToolId, dx: number, dy: number, zoom = 1, overrides: Partial<typeof options> = {}) {
  const session = beginBrushResize(1, { x: 100, y: 100 }, tool, { ...options, ...overrides });
  return stepBrushResize(session, { x: 100 + dx, y: 100 + dy }, zoom);
}

describe('isBrushResizePress', () => {
  it('takes Alt+right and Ctrl+Alt+left on tools with a brush ring only', () => {
    for (const tool of ['brush', 'pencil', 'eraser', 'clone', 'heal', 'smudge', 'liquify'] as const) {
      expect(isBrushResizePress(press(), tool)).toBe(true);
      expect(isBrushResizePress(press({ button: 0, ctrlKey: true }), tool)).toBe(true);
    }
    for (const tool of ['move', 'bucket', 'marquee', 'gradient'] as const) {
      expect(isBrushResizePress(press(), tool)).toBe(false);
      expect(isBrushResizePress(press({ button: 0, ctrlKey: true }), tool)).toBe(false);
    }
  });

  it('leaves plain right-click, Alt+left, Cmd chords, the middle button and touch alone', () => {
    for (const other of [{ altKey: false }, { button: 0 }, { button: 0, ctrlKey: true, metaKey: true }, { button: 1, ctrlKey: true }, { pointerType: 'touch' }]) {
      expect(isBrushResizePress(press(other), 'brush')).toBe(false);
    }
  });
});

describe('stepBrushResize', () => {
  it('sizes in photo pixels with sideways motion and stays in range', () => {
    expect(step('brush', 30, 0)).toEqual({ patch: { brushSize: 70, brushHardness: 50 }, text: '70 px · 50%' });
    expect(step('brush', 30, 0, 0.5).patch).toMatchObject({ brushSize: 100 });
    expect(step('brush', -500, 0).patch).toMatchObject({ brushSize: BRUSH_SIZE_MIN });
    expect(step('brush', 9000, 0).patch).toMatchObject({ brushSize: BRUSH_SIZE_MAX });
    expect(step('liquify', 9000, 0)).toEqual({ patch: { liquifySize: LIQUIFY_SIZE_MAX }, text: `${LIQUIFY_SIZE_MAX} px` });
    expect(step('heal', 9000, 0).patch).toMatchObject({ brushSize: 96 });
    expect(step('heal', 9000, 0, 1, { healAutomatic: false }).patch).toMatchObject({ brushSize: 192 });
  });

  it('hardens upward, softens downward, and ignores the drift of a level drag', () => {
    expect(step('brush', 0, -48).patch).toMatchObject({ brushHardness: 70 });
    expect(step('brush', 0, 48).patch).toMatchObject({ brushHardness: 30 });
    expect(step('brush', 200, -8).patch).toMatchObject({ brushHardness: 50 });
    expect(step('brush', 0, -900).patch).toMatchObject({ brushHardness: 100 });
    expect(step('heal', 0, -900).patch).toEqual({ brushSize: 40, healHardness: 95 });
    expect(step('heal', 0, 900).patch).toEqual({ brushSize: 40, healHardness: 80 });
    expect(step('heal', 0, 900, 1, { healAutomatic: false }).patch).toEqual({ brushSize: 40, healHardness: 0 });
  });

  it('has no hardness where the tool has none', () => {
    expect(step('pencil', 5, -90)).toEqual({ patch: { brushSize: 45 }, text: '45 px' });
    expect(step('liquify', 5, -90).patch).toEqual({ liquifySize: 65 });
    expect(step('brush', 5, -90, 1, { brushTipId: 'chalk' }).patch).toEqual({ brushSize: 45 });
    expect(step('eraser', 5, -90, 1, { eraserTipId: 'chalk' }).patch).toEqual({ brushSize: 45 });
  });

  it('gives back the exact starting values at the press point', () => {
    // Heal shows at most 96 px, but a 300 px Brush size must survive a drag that comes back.
    const session = beginBrushResize(1, { x: 0, y: 0 }, 'heal', { ...options, brushSize: 300, healHardness: 20 });
    expect(session.start).toEqual({ brushSize: 300, healHardness: 20 });
    expect(stepBrushResize(session, { x: 0, y: 0 }, 1)).toEqual({ patch: { brushSize: 300, healHardness: 20 }, text: '96 px · 80%' });
  });
});

describe('fenceContextMenu', () => {
  const menu = () => {
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    document.body.dispatchEvent(event);
    return event.defaultPrevented;
  };

  it('swallows the menu of this press only, whether it comes at the press or after the release', () => {
    vi.useFakeTimers();
    fenceContextMenu();
    expect(menu()).toBe(true);
    window.dispatchEvent(new Event('pointerup'));
    expect(menu()).toBe(true);
    vi.runAllTimers();
    expect(menu()).toBe(false);
    fenceContextMenu();
    window.dispatchEvent(new Event('pointerdown'));
    expect(menu()).toBe(false);
    vi.useRealTimers();
  });
});
