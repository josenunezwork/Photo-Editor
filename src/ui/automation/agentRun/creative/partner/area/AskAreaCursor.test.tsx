// @vitest-environment jsdom
// The cursors Ask draws on the photo, and the Brush size the bracket keys step through.
import { act, cleanup, fireEvent, render, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AskAreaCursor } from './AskAreaCursor';
import {
  askAreaBrushScreenRadius,
  askAreaBrushSizeKeyDirection,
  resetAskAreaBrushSizeForTests,
  stepAskAreaBrushSize,
  useAskAreaBrushScreenRadius,
} from './askAreaBrushSize';
import { ASK_AREA_COPY } from './askAreaCopy';

beforeEach(() => resetAskAreaBrushSizeForTests());
afterEach(() => cleanup());

const at = { x: 40, y: 20 };

describe('AskAreaCursor', () => {

  it('squeezes the Point brackets while pressed and rests them otherwise', () => {
    const view = render(<AskAreaCursor mode="point" at={at} radiusDocPx={22} erasing={false} pressed={false} zoom={1} />);
    const bracket = () => view.container.querySelector<SVGGElement>('[data-ask-area-cursor-bracket]')!;
    expect(bracket().style.transform).toBe('translate(0px, 0px)');
    view.rerender(<AskAreaCursor mode="point" at={at} radiusDocPx={22} erasing={false} pressed zoom={1} />);
    expect(bracket().style.transform).toBe('translate(2.12px, 2.12px)');
    expect(bracket().style.transition).toContain('90ms');
  });

  it('watches the pointer itself when no press is passed', () => {
    const { container } = render(<AskAreaCursor mode="point" at={at} radiusDocPx={22} erasing={false} zoom={1} />);
    const root = container.querySelector('svg')!;
    expect(root.getAttribute('data-ask-area-cursor-pressed')).toBeNull();
    act(() => { fireEvent.pointerDown(window); });
    expect(root.getAttribute('data-ask-area-cursor-pressed')).toBe('true');
  });
});

describe('Brush size', () => {
  it('starts at 22, or 15 for a waiting request, and clamps at both ends', () => {
    expect(askAreaBrushScreenRadius(false)).toBe(22);
    expect(askAreaBrushScreenRadius(true)).toBe(15);
    expect([1, 1, 1, 1].map(() => stepAskAreaBrushSize(1, false))).toEqual([32, 48, 48, 48]);
    expect([1, 1, 1, 1, 1, 1].map(() => stepAskAreaBrushSize(-1, false))).toEqual([32, 22, 14, 10, 10, 10]);
    // A chosen size outlives the waiting request's smaller default.
    expect(askAreaBrushScreenRadius(true)).toBe(10);
  });

  it('steps from the waiting request’s 15 to its neighbours', () => {
    expect(stepAskAreaBrushSize(1, true)).toBe(22);
    resetAskAreaBrushSizeForTests();
    expect(stepAskAreaBrushSize(-1, true)).toBe(14);
  });

  it('reads only bare bracket keys pressed outside a text field', () => {
    const key = (init: KeyboardEventInit, target: EventTarget = document.body) => {
      const event = new KeyboardEvent('keydown', init);
      Object.defineProperty(event, 'target', { value: target });
      return event;
    };
    expect(askAreaBrushSizeKeyDirection(key({ key: '[' }))).toBe(-1);
    expect(askAreaBrushSizeKeyDirection(key({ key: ']' }))).toBe(1);
    // Alt is held to take away, and changes the character the key reports.
    expect(askAreaBrushSizeKeyDirection(key({ key: '‘', code: 'BracketRight', altKey: true }))).toBe(1);
    expect(askAreaBrushSizeKeyDirection(key({ key: ']', metaKey: true }))).toBeNull();
    expect(askAreaBrushSizeKeyDirection(key({ key: '}', code: 'BracketRight', shiftKey: true }))).toBeNull();
    expect(askAreaBrushSizeKeyDirection(key({ key: ']' }, document.createElement('textarea')))).toBeNull();
    expect(askAreaBrushSizeKeyDirection(key({ key: 'a' }))).toBeNull();
  });

  it('takes the keys only while Brush is on and the person is on the photo, before any other listener hears them', () => {
    const heard: string[] = [];
    const later = (event: KeyboardEvent) => { heard.push(event.key); };
    window.addEventListener('keydown', later);
    const workspace = document.body.appendChild(document.createElement('div'));
    workspace.id = 'canvas-workspace';
    const surface = workspace.appendChild(document.createElement('div'));
    surface.tabIndex = 0;
    const composerButton = document.body.appendChild(document.createElement('button'));
    const field = document.body.appendChild(document.createElement('textarea'));
    const hook = renderHook(({ on }: { on: boolean }) => useAskAreaBrushScreenRadius(on, false), { initialProps: { on: true } });
    expect(hook.result.current).toBe(22);
    // Focus on the photo: the keys resize the ring and nothing later hears them.
    act(() => { fireEvent.keyDown(surface, { key: ']' }); fireEvent.keyDown(surface, { key: ']' }); });
    expect(hook.result.current).toBe(48);
    expect(heard).toEqual([]);
    // Focus and pointer elsewhere (the composer): the keys keep their usual meaning, such as stepping drafts.
    act(() => { fireEvent.keyDown(composerButton, { key: '[' }); fireEvent.keyDown(document.body, { key: '[' }); });
    expect(hook.result.current).toBe(48);
    expect(heard).toEqual(['[', '[']);
    // Pointer over the photo with nothing focused: taken.
    act(() => { fireEvent.pointerOver(surface); fireEvent.keyDown(document.body, { key: '[' }); });
    expect(hook.result.current).toBe(32);
    expect(heard).toEqual(['[', '[']);
    // Typing in a field is never taken, even with the pointer on the photo.
    act(() => { fireEvent.keyDown(field, { key: '[' }); });
    expect(hook.result.current).toBe(32);
    expect(heard).toEqual(['[', '[', '[']);
    // Pointer moves off the photo: not taken.
    act(() => { fireEvent.pointerOver(composerButton); fireEvent.keyDown(document.body, { key: '[' }); });
    expect(heard).toEqual(['[', '[', '[', '[']);
    hook.rerender({ on: false });
    // Point's finding ring keeps the default radius, and the editor gets its bracket keys back.
    expect(hook.result.current).toBe(22);
    act(() => { fireEvent.keyDown(surface, { key: '[' }); });
    expect(heard).toEqual(['[', '[', '[', '[', '[']);
    expect(askAreaBrushScreenRadius(false)).toBe(32);
    field.remove();
    composerButton.remove();
    workspace.remove();
    window.removeEventListener('keydown', later);
  });

  it('names the keys in the Brush hint', () => {
    expect(ASK_AREA_COPY.brushHint).toBe('Brush over the part to change · [ ] size · Esc finishes');
  });
});
