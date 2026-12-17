// @vitest-environment jsdom
// The cursors Ask draws on the photo, and the Brush size the bracket keys step through.
import { act, cleanup, fireEvent, render, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ASK_AREA_POINT_CURSOR_CLASS, AskAreaCursor } from './AskAreaCursor';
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
  it('draws Point as four brackets, a centre dot and one Ask spark', () => {
    const { container } = render(<AskAreaCursor mode="point" at={at} radiusDocPx={22} erasing={false} pressed={false} zoom={2} />);
    const root = container.querySelector('svg[data-ask-area-cursor="point"]')!;
    expect(root.getAttribute('aria-hidden')).toBe('true');
    expect(root.querySelectorAll('[data-ask-area-cursor-bracket]')).toHaveLength(4);
    const sparks = root.querySelectorAll('[data-ask-area-cursor-spark]');
    expect(sparks).toHaveLength(1);
    expect(sparks[0]!.querySelector('path[fill="var(--ask)"]')).not.toBeNull();
    // The reticle sits at the pointer in screen pixels: document point times zoom.
    expect(root.querySelector('g')!.getAttribute('transform')).toBe('translate(80 40)');
    expect(root.querySelector('[data-ask-area-brush-erasing]')).toBeNull();
    // The system cursor is hidden only where the drawn one is shown.
    expect(ASK_AREA_POINT_CURSOR_CLASS).toContain('[@media(pointer:fine)]:cursor-none');
    expect(root.getAttribute('class')).toContain('[@media(pointer:fine)]:block');
  });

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

  it('draws Brush as a cased ring in document units with a plus sign', () => {
    const { container } = render(<AskAreaCursor mode="brush" at={at} radiusDocPx={11} erasing={false} pressed={false} zoom={2} />);
    const root = container.querySelector('svg[data-ask-area-cursor="brush"]')!;
    const rings = [...root.querySelectorAll('circle[vector-effect="non-scaling-stroke"]')];
    expect(rings.map(ring => [ring.getAttribute('cx'), ring.getAttribute('cy'), ring.getAttribute('r')])).toEqual([['40', '20', '11'], ['40', '20', '11']]);
    expect(rings[1]!.getAttribute('stroke-dasharray')).toBeNull();
    expect(rings[1]!.getAttribute('fill-opacity')).toBe('0');
    expect(root.querySelector('[data-ask-area-brush-erasing]')).toBeNull();
    const sign = root.querySelector('[data-ask-area-cursor-glyph]')!;
    expect(sign.getAttribute('data-ask-area-cursor-glyph')).toBe('add');
    expect(sign.querySelector('path')!.getAttribute('d')).toBe('M-3.5 0H3.5M0 -3.5V3.5');
  });

  it('draws a minus and keeps the dashed ring and its attribute while taking away', () => {
    const { container } = render(<AskAreaCursor mode="brush" at={at} radiusDocPx={11} erasing pressed zoom={2} />);
    const core = container.querySelector('[data-ask-area-brush-erasing="true"]')!;
    expect(core.getAttribute('stroke-dasharray')).toBe('4 3');
    expect(core.getAttribute('fill-opacity')).toBe('0.08');
    const sign = container.querySelector('[data-ask-area-cursor-glyph="take-away"]')!;
    expect(sign.querySelector('path')!.getAttribute('d')).toBe('M-3.5 0H3.5');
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
    expect(ASK_AREA_COPY.brushHint).toBe('Drag across the photo to brush an area · [ ] size · Alt takes away · Esc to cancel');
  });
});
