// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRef, lazy, Suspense, useRef, useState, type ComponentProps } from 'react';

import { createTextDraftSession, type TextDraftSession } from '@/lib/text/textDraft';
import { createDocument } from '@/model/Document';
import { createRasterLayer, createTextContent } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import type { InlineTextEditState } from '@/ui/canvas/hooks/interactionTypes';
import { useInlineTextBox } from '@/ui/canvas/hooks/useInlineTextBox';
import { inlineTextBoxCopy } from '@/ui/canvas/textEditCopy';

import { InlineTextEditor as InlineTextPresentation } from './InlineTextEditor';
import { InlineTextEditorPlane } from './InlineTextEditorPlane';
import { InlineTextInput } from './InlineTextInput';

afterEach(cleanup);

type EditorProps = ComponentProps<typeof InlineTextPresentation>
  & Pick<ComponentProps<typeof InlineTextInput>, 'ariaLabel' | 'inputRef' | 'onCancel' | 'onCommit'>
  & { readonly onChange: (value: string) => void };

function InlineTextEditor({ ariaLabel, inputRef, onCancel, onChange, onCommit, ...props }: EditorProps) {
  return <InlineTextInput ariaLabel={ariaLabel} inputRef={inputRef} onCancel={onCancel} onCommit={onCommit}
    onInputMutation={(mutation) => { onChange(mutation.afterValue); return { ok: true }; }}
    origin={{ x: 0, y: 0 }} value={props.value}>
    <InlineTextPresentation {...props} />
  </InlineTextInput>;
}

function pointer(editor: HTMLElement, type: 'pointercancel' | 'pointerdown' | 'pointermove' | 'pointerup', x: number, pointerId = 7, isPrimary = true, init: MouseEventInit = {}) {
  const event = new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: 5, ...init });
  Object.defineProperties(event, {
    isPrimary: { value: isPrimary },
    pointerId: { value: pointerId },
  });
  fireEvent(editor, event);
}

/**
 * What Chromium actually sends for one press: pointerdown with detail 0, then
 * the compatibility mousedown carrying the click count, then the ups and click.
 * `browserCount` is the count a real browser would put on mousedown and click.
 */
function realPress(editor: HTMLElement, x: number, time: number, browserCount: number, init: MouseEventInit = {}) {
  const send = (type: string, detail: number, pointerEvent: boolean) => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: 5, detail, ...init });
    Object.defineProperty(event, 'timeStamp', { value: time });
    if (pointerEvent) Object.defineProperties(event, { isPrimary: { value: true }, pointerId: { value: 1 }, pointerType: { value: 'mouse' } });
    fireEvent(editor, event);
  };
  send('pointerdown', 0, true);
  send('mousedown', browserCount, false);
  return {
    move: (toX: number) => {
      const event = new MouseEvent('pointermove', { bubbles: true, button: 0, clientX: toX, clientY: 5 });
      Object.defineProperties(event, { isPrimary: { value: true }, pointerId: { value: 1 }, pointerType: { value: 'mouse' } });
      fireEvent(editor, event);
      x = toX;
    },
    up: () => {
      send('pointerup', 0, true);
      send('mouseup', browserCount, false);
      send('click', browserCount, false);
      if (browserCount === 2) send('dblclick', 2, false);
    },
  };
}

describe('InlineTextEditor deferred mount', () => {
  it.each(['', 'Existing title'])('accepts the first native character before the presentation loads with starting value %j', async (startingValue) => {
    let loadPresentation!: () => void;
    const pending = new Promise<void>(resolve => { loadPresentation = resolve; });
    const DeferredEditor = lazy(async () => {
      await pending;
      return { default: InlineTextPresentation };
    });
    const inputRef = createRef<HTMLTextAreaElement>();
    const text = createTextContent(200, 100);
    const onSplice = vi.fn();
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    function Draft({ editing }: { readonly editing: boolean }) {
      const [value, setValue] = useState(startingValue);
      return <>
        <button type="button">Text</button>
        {editing ? <InlineTextInput ariaLabel="Edit text" inputRef={inputRef} onCancel={vi.fn()} onCommit={vi.fn()}
          onInputMutation={(mutation) => {
            onSplice(mutation.splice);
            setValue(mutation.afterValue);
            return { ok: true };
          }}
          origin={{ x: 0, y: 0 }} value={value}>
          <Suspense fallback={null}>
            <DeferredEditor fallbackHeight={24} text={text} value={value} zoom={1} />
          </Suspense>
        </InlineTextInput> : null}
      </>;
    }

    try {
      const { rerender } = render(<Draft editing={false} />);
      screen.getByRole('button', { name: 'Text' }).focus();
      rerender(<Draft editing />);

      expect(document.querySelector('[data-inline-text-layout-preview]')).toBeNull();
      const input = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Edit text' });
      expect(document.activeElement).toBe(input);
      expect([input.selectionStart, input.selectionEnd]).toEqual([0, startingValue.length]);
      act(() => {
        input.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertText', data: 'O' }));
        input.value = 'O';
        input.setSelectionRange(1, 1);
        input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: 'O' }));
      });
      expect(onSplice).toHaveBeenCalledExactlyOnceWith({ start: 0, end: startingValue.length, insert: 'O' });

      await act(async () => { loadPresentation(); });
      expect(document.querySelector('[data-inline-text-layout-preview]')).toBeTruthy();
      expect(screen.getByRole('textbox', { name: 'Edit text' })).toBe(input);
      expect(document.activeElement).toBe(input);
      expect(input.value).toBe('O');
      expect([input.selectionStart, input.selectionEnd]).toEqual([1, 1]);
    } finally {
      getContext.mockRestore();
    }
  });

  it('measures text without assigning percentage canvas font stretch', () => {
    const assignments = vi.fn();
    const context = { createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData: vi.fn(), clearRect: vi.fn(), getImageData: () => ({ data: new Uint8ClampedArray(0) }), translate: vi.fn(), fillText: vi.fn(), font: '', set fontStretch(value: string) { assignments(value); },
      measureText: (value: string) => ({ width: value.length * 8, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 }) };
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D);
    try {
      render(<InlineTextEditor ariaLabel="Edit text" fallbackHeight={24} inputRef={createRef<HTMLTextAreaElement>()}
        onCancel={vi.fn()} onChange={vi.fn()} onCommit={vi.fn()}
        text={{ align: 'left', bold: false, color: '#fff', content: 'Hello', fontFamily: 'Arial', fontSize: 18,
          fontStretch: 82, italic: false, letterSpacing: 0, lineHeight: 1.25, x: 0, y: 0 }} value="Hello" zoom={1} />);
      expect(assignments).not.toHaveBeenCalled();
      expect(screen.getByRole('textbox', { name: 'Edit text' })).toBeTruthy();
    } finally { getContext.mockRestore(); }
  });

  it('previews mixed runs with the committed painter and alphabetic baselines', () => {
    const draws: Array<{ value: string; font: string; color: string; baseline: string }> = [];
    const context = {
      createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData: vi.fn(), clearRect: vi.fn(), getImageData: () => ({ data: new Uint8ClampedArray(0) }),
      font: '', fillStyle: '', textBaseline: '', textAlign: '', translate: vi.fn(),
      measureText: (value: string) => ({ width: value.length * 8, fontBoundingBoxAscent: 15, fontBoundingBoxDescent: 4 }),
      fillText(value: string) { draws.push({ value, font: this.font, color: this.fillStyle, baseline: this.textBaseline }); },
    };
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D);
    try {
      render(<InlineTextEditor ariaLabel="Edit text" fallbackHeight={50} inputRef={createRef<HTMLTextAreaElement>()}
        onCancel={vi.fn()} onChange={vi.fn()} onCommit={vi.fn()}
        text={{ align: 'left', bold: false, color: '#ffffff', content: 'Bold red', fontFamily: 'Arial', fontSize: 18,
          italic: false, letterSpacing: 0, lineHeight: 1.25, x: 12, y: 16,
          runs: [{ start: 0, end: 4, style: { fontWeight: 700 } }, { start: 5, end: 8, style: { color: '#ff304f', fontSize: 30 } }] }}
        value="Bold red" zoom={1} />);
      expect(draws).toEqual([
        { value: 'Bold', font: 'normal 700 18px Arial', color: '#ffffff', baseline: 'alphabetic' },
        { value: ' ', font: 'normal 400 18px Arial', color: '#ffffff', baseline: 'alphabetic' },
        { value: 'red', font: 'normal 400 30px Arial', color: '#ff304f', baseline: 'alphabetic' },
      ]);
      expect(document.querySelector('[data-inline-text-pixels]')).toBeTruthy();
    } finally { getContext.mockRestore(); }
  });

  it('marks clipped text as overflowing, fits at the requested size and resizes by keyboard', () => {
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const change = vi.fn();
    const host = document.createElement('div');
    document.body.append(host);
    try {
      render(<InlineTextEditor ariaLabel="Edit text" controlsHost={{ current: host }} fallbackHeight={24} inputRef={createRef<HTMLTextAreaElement>()}
        onCancel={vi.fn()} onChange={vi.fn()} onCommit={vi.fn()} onLayoutChange={change}
        text={{ align: 'left', bold: false, color: '#fff', content: 'First\nSecond\nThird', fontFamily: 'Arial', fontSize: 20,
          italic: false, letterSpacing: 0, lineHeight: 1.25, x: 0, y: 0, boxWidth: 200, boxHeight: 25, overflow: 'clip' }} value={'First\nSecond\nThird'} zoom={0.33} />);
      expect(document.querySelector('[data-inline-text-overflow="true"]')).toBeTruthy();
      expect(screen.getByRole('status').textContent).toBe(inlineTextBoxCopy.overflow);
      fireEvent.click(screen.getByRole('button', { name: inlineTextBoxCopy.fit }));
      expect(change).toHaveBeenLastCalledWith({ boxHeight: 75 });
      fireEvent.keyDown(screen.getByRole('button', { name: inlineTextBoxCopy.resize }), { key: 'ArrowLeft', shiftKey: true });
      expect(change).toHaveBeenLastCalledWith({ boxWidth: 190 });
    } finally { getContext.mockRestore(); host.remove(); }
  });

  it('blinks the caret only while the draft has focus and motion is welcome', () => {
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const cancel = vi.fn();
    const animate = vi.fn(() => ({ cancel }));
    const prototype = HTMLElement.prototype as unknown as { animate?: unknown };
    const original = prototype.animate;
    prototype.animate = animate;
    let reduce = false;
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: reduce && query.includes('reduced-motion') }));
    const inputRef = createRef<HTMLTextAreaElement>() as ComponentProps<typeof InlineTextInput>['inputRef'];
    const draft = <InlineTextEditor ariaLabel="Edit text" fallbackHeight={24} inputRef={inputRef} onCancel={vi.fn()} onChange={vi.fn()}
      onCommit={vi.fn()} text={{ ...createTextContent(400, 300), content: '' }} value="" zoom={1} />;
    const caret = () => document.querySelector<HTMLElement>('[data-inline-text-caret]')!;
    try {
      const first = render(draft);
      expect(animate).toHaveBeenLastCalledWith(expect.anything(), { duration: 1060, iterations: Infinity });
      expect(caret().style.opacity).toBe('1');
      cancel.mockClear();
      act(() => inputRef.current?.blur());
      expect(cancel).toHaveBeenCalled();
      expect(caret().style.opacity).toBe('0.4');
      first.unmount();

      reduce = true;
      animate.mockClear();
      render(draft);
      expect(caret().style.opacity).toBe('1');
      expect(animate).not.toHaveBeenCalled();
    } finally {
      prototype.animate = original;
      vi.unstubAllGlobals();
      getContext.mockRestore();
    }
  });

  it('finds a strip that mounts after the editor in the same commit', () => {
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    function EditorThenStrip() {
      const host = useRef<HTMLDivElement>(null);
      return <>
        <InlineTextEditor ariaLabel="Edit text" controlsHost={host} fallbackHeight={24} inputRef={createRef<HTMLTextAreaElement>()}
          onCancel={vi.fn()} onChange={vi.fn()} onCommit={vi.fn()} onLayoutChange={vi.fn()}
          text={{ ...createTextContent(400, 300), content: 'Title', boxWidth: 200, boxHeight: 80 }} value="Title" zoom={1} />
        <div data-testid="strip" ref={host} />
      </>;
    }
    try {
      render(<EditorThenStrip />);
      for (const name of [inlineTextBoxCopy.width, inlineTextBoxCopy.resize]) {
        expect(screen.getByRole('button', { name }).querySelector('[data-box-handle-reach]')).not.toBeNull();
      }
      expect(screen.getByTestId('strip').contains(screen.getByRole('button', { name: inlineTextBoxCopy.fit }))).toBe(true);
    } finally { getContext.mockRestore(); }
  });

  it('extends a point-text input over every newly typed line', () => {
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    try {
      render(<InlineTextEditor ariaLabel="Edit text" fallbackHeight={24} inputRef={createRef<HTMLTextAreaElement>()}
        onCancel={vi.fn()} onChange={vi.fn()} onCommit={vi.fn()}
        text={{ align: 'left', bold: false, color: '#fff', content: 'First\nSecond', fontFamily: 'Arial', fontSize: 24,
          italic: false, letterSpacing: 0, lineHeight: 1.25, x: 0, y: 0 }} value={'First\nSecond'} zoom={1} />);
      const editor = document.querySelector<HTMLElement>('[data-inline-text-editor]')!;
      expect(editor.style.height).toBe('60px');
    } finally { getContext.mockRestore(); }
  });

  it('places the point-text selection at its canonical right-aligned left edge', () => {
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    try {
      render(<InlineTextEditor ariaLabel="Edit text" fallbackHeight={24} inputRef={createRef<HTMLTextAreaElement>()}
        onCancel={vi.fn()} onChange={vi.fn()} onCommit={vi.fn()}
        text={{ align: 'right', bold: false, color: '#fff', content: 'Hello', fontFamily: 'Arial', fontSize: 20,
          italic: false, letterSpacing: 0, lineHeight: 1.25, x: 0, y: 0 }} value="Hello" zoom={1} />);
      const selection = document.querySelector('[data-inline-text-selection]') as HTMLElement;
      expect(selection.style.left).toBe('-60px');
      expect(selection.style.width).toBe('60px');
    } finally { getContext.mockRestore(); }
  });

  it.each([
    { align: 'right' as const, left: -120, width: 240, clickSource: -36 },
    { align: 'center' as const, left: -60, width: 180, clickSource: -6 },
  ])('hits and maps clicks on $align-aligned point text glyphs left of the anchor', ({ align, left, width, clickSource }) => {
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const inputRef = createRef<HTMLTextAreaElement>();
    try {
      // 'Hello' at 20 px measures 12 px per glyph (60 px) under the fallback measurer; zoom 2.
      render(<InlineTextEditor ariaLabel="Edit text" fallbackHeight={24} inputRef={inputRef}
        onCancel={vi.fn()} onChange={vi.fn()} onCommit={vi.fn()}
        text={{ align, bold: false, color: '#fff', content: 'Hello', fontFamily: 'Arial', fontSize: 20,
          italic: false, letterSpacing: 0, lineHeight: 1.25, x: 0, y: 0 }} value="Hello" zoom={2} />);
      const editor = document.querySelector<HTMLElement>('[data-inline-text-editor="true"]')!;
      // The pointer target covers every painted glyph, not only [0, width] from the anchor.
      expect(editor.style.left).toBe(left + 'px');
      expect(editor.style.width).toBe(width + 'px');
      // The bounded-box frame stays pinned to the anchor.
      expect(document.querySelector<HTMLElement>('[data-inline-text-box]')!.style.left).toBe(-left + 'px');
      editor.getBoundingClientRect = () => ({ left, top: 0, right: left + width, bottom: 60, width, height: 60, x: left, y: 0, toJSON: () => ({}) });
      // A press on the third glyph's leading edge (source x = clickSource) puts the caret at offset 2.
      pointer(editor, 'pointerdown', clickSource * 2);
      expect([inputRef.current!.selectionStart, inputRef.current!.selectionEnd]).toEqual([2, 2]);
    } finally { getContext.mockRestore(); }
  });

  function renderKeyboardEditor(content: string, align: 'left' | 'center' | 'right' = 'left', box: { readonly boxWidth?: number } = {}) {
    const inputRef = createRef<HTMLTextAreaElement>();
    // Fallback measurer: 12 px per glyph at 20 px.
    render(<InlineTextEditor ariaLabel="Edit text" fallbackHeight={24} inputRef={inputRef}
      onCancel={vi.fn()} onChange={vi.fn()} onCommit={vi.fn()}
      text={{ align, bold: false, color: '#fff', content, fontFamily: 'Arial', fontSize: 20,
        italic: false, letterSpacing: 0, lineHeight: 1.25, x: 0, y: 0, ...box }} value={content} zoom={1} />);
    const input = inputRef.current!;
    const place = (offset: number) => { input.setSelectionRange(offset, offset); fireEvent.select(input); };
    const range = () => [input.selectionStart, input.selectionEnd];
    return { input, place, range };
  }

  it('jumps by word with Option or Ctrl+Arrow and extends with Shift', () => {
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    try {
      const { input, place, range } = renderKeyboardEditor('hello world test');
      place(16);
      fireEvent.keyDown(input, { key: 'ArrowLeft', altKey: true });
      expect(range()).toEqual([12, 12]);
      fireEvent.keyDown(input, { key: 'ArrowLeft', altKey: true, shiftKey: true });
      expect(range()).toEqual([6, 12]);
      expect(input.selectionDirection).toBe('backward');
      fireEvent.keyDown(input, { key: 'ArrowLeft', ctrlKey: true });
      expect(range()).toEqual([0, 0]);
      fireEvent.keyDown(input, { key: 'ArrowRight', ctrlKey: true });
      expect(range()).toEqual([5, 5]);
      fireEvent.keyDown(input, { key: 'ArrowRight', altKey: true });
      expect(range()).toEqual([11, 11]);
    } finally { getContext.mockRestore(); }
  });

  it('jumps to line start and end with Cmd+Left/Right and to text start and end with Cmd+Up/Down', () => {
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    try {
      const { input, place, range } = renderKeyboardEditor('Wide headline\nHi');
      place(5);
      fireEvent.keyDown(input, { key: 'ArrowRight', metaKey: true });
      expect(range()).toEqual([13, 13]);
      fireEvent.keyDown(input, { key: 'ArrowLeft', metaKey: true });
      expect(range()).toEqual([0, 0]);
      fireEvent.keyDown(input, { key: 'ArrowDown', metaKey: true, shiftKey: true });
      expect(range()).toEqual([0, 16]);
      fireEvent.keyDown(input, { key: 'ArrowDown', metaKey: true });
      expect(range()).toEqual([16, 16]);
      fireEvent.keyDown(input, { key: 'ArrowUp', metaKey: true });
      expect(range()).toEqual([0, 0]);
    } finally { getContext.mockRestore(); }
  });

  it.each([
    // Line 1 is 156 px and line 2 24 px wide; the caret keeps its on-screen column, not its column inside the line.
    { align: 'center' as const, from: 4, to: 14 },
    { align: 'right' as const, from: 11, to: 14 },
    { align: 'left' as const, from: 1, to: 15 },
  ])('keeps the visual column moving Up and Down through $align-aligned lines', ({ align, from, to }) => {
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    try {
      const { input, place, range } = renderKeyboardEditor('Wide headline\nHi', align);
      place(from);
      fireEvent.keyDown(input, { key: 'ArrowDown' });
      expect(range()).toEqual([to, to]);
      fireEvent.keyDown(input, { key: 'ArrowUp' });
      expect(range()).toEqual([from, from]);
    } finally { getContext.mockRestore(); }
  });

  it.each(['left', 'center', 'right'] as const)('selects the word on double-click, the line on triple-click and extends on Shift+click with real browser events (%s)', align => {
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    try {
      // One line, so every alignment maps the same client x to the same offset (12 px per glyph).
      const { input, range } = renderKeyboardEditor('hello world test', align);
      const editor = document.querySelector<HTMLElement>('[data-inline-text-editor="true"]')!;
      realPress(editor, 96, 1000, 1).up();
      expect(range()).toEqual([8, 8]);
      realPress(editor, 96, 1150, 2).up();
      expect(range()).toEqual([6, 11]);
      realPress(editor, 98, 1300, 3).up();
      expect(range()).toEqual([0, 16]);
      // A fourth quick press stays a line selection.
      realPress(editor, 98, 1400, 4).up();
      expect(range()).toEqual([0, 16]);
      realPress(editor, 24, 1500, 1).up();
      expect(range()).toEqual([2, 2]);
      realPress(editor, 96, 1600, 1, { shiftKey: true }).up();
      expect(range()).toEqual([2, 8]);
      expect(input.selectionDirection).toBe('forward');
      // Too slow, or too far apart: two single clicks, not a double-click.
      realPress(editor, 96, 3000, 1).up();
      realPress(editor, 96, 3600, 1).up();
      expect(range()).toEqual([8, 8]);
      realPress(editor, 96, 5000, 1).up();
      realPress(editor, 110, 5100, 1).up();
      expect(range()).toEqual([9, 9]);
      // Shift+double-click keeps extending instead of selecting a word.
      realPress(editor, 24, 7000, 1).up();
      realPress(editor, 180, 7100, 1, { shiftKey: true }).up();
      realPress(editor, 180, 7200, 2, { shiftKey: true }).up();
      expect(range()).toEqual([2, 15]);
    } finally { getContext.mockRestore(); }
  });

  it('extends by whole words when dragging after a double-click and by lines after a triple-click', () => {
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    try {
      const { input, range } = renderKeyboardEditor('hello world test');
      const editor = document.querySelector<HTMLElement>('[data-inline-text-editor="true"]')!;
      realPress(editor, 96, 1000, 1).up();
      const drag = realPress(editor, 96, 1100, 2);
      expect(range()).toEqual([6, 11]);
      drag.move(186);
      expect(range()).toEqual([6, 16]);
      expect(input.selectionDirection).toBe('forward');
      drag.move(30);
      expect(range()).toEqual([0, 11]);
      expect(input.selectionDirection).toBe('backward');
      drag.move(100);
      expect(range()).toEqual([6, 11]);
      drag.move(150);
      drag.up();
      expect(range()).toEqual([6, 16]);
      // The drag ended: moving the pointer no longer changes the selection.
      pointer(editor, 'pointermove', 20, 1);
      expect(range()).toEqual([6, 16]);
    } finally { getContext.mockRestore(); }
  });

  it('moves to line start and end with Home/End and to text start and end with Cmd or Ctrl+Home/End', () => {
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    try {
      const { input, place, range } = renderKeyboardEditor('Wide headline\nHi');
      place(5);
      fireEvent.keyDown(input, { key: 'End' });
      expect(range()).toEqual([13, 13]);
      fireEvent.keyDown(input, { key: 'Home' });
      expect(range()).toEqual([0, 0]);
      fireEvent.keyDown(input, { key: 'End', shiftKey: true });
      expect(range()).toEqual([0, 13]);
      place(15);
      fireEvent.keyDown(input, { key: 'Home', shiftKey: true });
      expect(range()).toEqual([14, 15]);
      expect(input.selectionDirection).toBe('backward');
      fireEvent.keyDown(input, { key: 'Home', metaKey: true });
      expect(range()).toEqual([0, 0]);
      fireEvent.keyDown(input, { key: 'End', ctrlKey: true, shiftKey: true });
      expect(range()).toEqual([0, 16]);
      fireEvent.keyDown(input, { key: 'End', metaKey: true });
      expect(range()).toEqual([16, 16]);
      fireEvent.keyDown(input, { key: 'Home', ctrlKey: true, shiftKey: true });
      expect(range()).toEqual([0, 16]);
      expect(input.selectionDirection).toBe('backward');
    } finally { getContext.mockRestore(); }
  });

  it('keeps Home/End on the visual line of wrapped box text', () => {
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    try {
      // 12 px per glyph in a 100 px box: "hello world test" wraps after each word.
      const { input, place, range } = renderKeyboardEditor('hello world test', 'left', { boxWidth: 100 });
      place(8);
      fireEvent.keyDown(input, { key: 'Home' });
      expect(range()).toEqual([6, 6]);
      fireEvent.keyDown(input, { key: 'End' });
      expect(range()).toEqual([11, 11]);
    } finally { getContext.mockRestore(); }
  });

  it('jumps by paragraph with Option+Up/Down and extends with Shift', () => {
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    try {
      const { input, place, range } = renderKeyboardEditor('One two\nThree four\nFive');
      place(12);
      fireEvent.keyDown(input, { key: 'ArrowUp', altKey: true });
      expect(range()).toEqual([8, 8]);
      fireEvent.keyDown(input, { key: 'ArrowUp', altKey: true });
      expect(range()).toEqual([0, 0]);
      fireEvent.keyDown(input, { key: 'ArrowUp', altKey: true });
      expect(range()).toEqual([0, 0]);
      fireEvent.keyDown(input, { key: 'ArrowDown', altKey: true });
      expect(range()).toEqual([7, 7]);
      fireEvent.keyDown(input, { key: 'ArrowDown', altKey: true });
      expect(range()).toEqual([18, 18]);
      fireEvent.keyDown(input, { key: 'ArrowDown', altKey: true, shiftKey: true });
      expect(range()).toEqual([18, 23]);
      fireEvent.keyDown(input, { key: 'ArrowDown', altKey: true, shiftKey: true });
      expect(range()).toEqual([18, 23]);
      place(12);
      fireEvent.keyDown(input, { key: 'ArrowUp', altKey: true, shiftKey: true });
      expect(range()).toEqual([8, 12]);
      expect(input.selectionDirection).toBe('backward');
    } finally { getContext.mockRestore(); }
  });

  it.each(['ArrowLeft', 'ArrowRight'])('collapses a multiline selection with %s before moving by characters', key => {
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const inputRef = createRef<HTMLTextAreaElement>();
    try {
      render(<InlineTextEditor ariaLabel="Edit text" fallbackHeight={24} inputRef={inputRef}
        onCancel={vi.fn()} onChange={vi.fn()} onCommit={vi.fn()}
        text={{ align: 'left', bold: false, color: '#fff', content: 'Bold color\nTwo lines', fontFamily: 'Arial', fontSize: 24,
          italic: false, letterSpacing: 0, lineHeight: 1.25, x: 0, y: 0 }} value={'Bold color\nTwo lines'} zoom={1} />);
      const input = inputRef.current!;
      fireEvent.keyDown(input, { key });
      const offset = key === 'ArrowLeft' ? 0 : input.value.length;
      expect([input.selectionStart, input.selectionEnd]).toEqual([offset, offset]);
      fireEvent.keyDown(input, { key: key === 'ArrowLeft' ? 'ArrowRight' : 'ArrowLeft' });
      const next = key === 'ArrowLeft' ? 1 : input.value.length - 1;
      expect([input.selectionStart, input.selectionEnd]).toEqual([next, next]);
      input.setSelectionRange(3, 3);
      fireEvent.select(input);
      fireEvent.keyDown(input, { key: 'ArrowRight' });
      expect([input.selectionStart, input.selectionEnd]).toEqual([4, 4]);
    } finally { getContext.mockRestore(); }
  });

  it('drags across shaped caret stops through the host source-point mapping', () => {
    const inputRef = createRef<HTMLTextAreaElement>();
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const pointerToSource = vi.fn(({ x, y }: { x: number; y: number }) => ({ x: x - 100, y }));
    render(
      <InlineTextEditor
        ariaLabel="Edit text"
        fallbackHeight={24}
        inputRef={inputRef}
        onCancel={vi.fn()}
        onChange={vi.fn()}
        onCommit={vi.fn()}
        pointerToSource={pointerToSource}
        text={{ align: 'left', bold: false, color: '#fff', content: 'Hello', fontFamily: 'Arial', fontSize: 18, italic: false, letterSpacing: 0, lineHeight: 1.25, x: 0, y: 0 }}
        value="Hello"
        zoom={1}
      />,
    );
    const editor = document.querySelector<HTMLElement>('[data-inline-text-editor="true"]')!;
    const input = inputRef.current!;
    let captured: number | null = null;
    Object.defineProperties(editor, {
      hasPointerCapture: { configurable: true, value: (id: number) => captured === id },
      releasePointerCapture: { configurable: true, value: () => { captured = null; } },
      setPointerCapture: { configurable: true, value: (id: number) => { captured = id; } },
    });

    pointer(editor, 'pointerdown', 100);
    pointer(editor, 'pointermove', 132);
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe(3);
    pointer(editor, 'pointermove', 154, 8, false);
    expect(input.selectionEnd).toBe(3);
    pointer(editor, 'pointerup', 132);
    expect(captured).toBeNull();
    expect(pointerToSource).toHaveBeenCalledWith({ x: 132, y: 5 });
    getContext.mockRestore();
  });

  it('does not replace an IME selection with a pointer selection during composition', () => {
    const inputRef = createRef<HTMLTextAreaElement>();
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    render(
      <InlineTextEditor
        ariaLabel="Edit text"
        fallbackHeight={24}
        inputRef={inputRef}
        onCancel={vi.fn()}
        onChange={vi.fn()}
        onCommit={vi.fn()}
        text={{ align: 'left', bold: false, color: '#fff', content: 'Hello', fontFamily: 'Arial', fontSize: 18, italic: false, letterSpacing: 0, lineHeight: 1.25, x: 0, y: 0 }}
        value="Hello"
        zoom={1}
      />,
    );
    const input = inputRef.current!;
    const editor = document.querySelector<HTMLElement>('[data-inline-text-editor="true"]')!;
    const capture = vi.fn();
    Object.defineProperty(editor, 'setPointerCapture', { configurable: true, value: capture });
    fireEvent.compositionStart(input);
    pointer(editor, 'pointerdown', 0);

    expect(capture).not.toHaveBeenCalled();
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe(5);
    getContext.mockRestore();
  });

  it('focuses and selects the native textarea when the edit starts', () => {
    const inputRef = createRef<HTMLTextAreaElement>();
    const focus = vi.spyOn(HTMLTextAreaElement.prototype, 'focus');
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    render(
      <InlineTextEditor
        ariaLabel="Edit text"
        fallbackHeight={24}
        inputRef={inputRef}
        onCancel={vi.fn()}
        onChange={vi.fn()}
        onCommit={vi.fn()}
        text={{ align: 'left', bold: false, color: '#fff', content: 'Hello', fontFamily: 'Arial', fontSize: 18, italic: false, letterSpacing: 0, lineHeight: 1.25, x: 0, y: 0 }}
        value="Hello"
        zoom={1}
      />,
    );
    const input = screen.getByRole('textbox', { name: 'Edit text' }) as HTMLTextAreaElement;
    expect(inputRef.current).toBe(input);
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(document.activeElement).toBe(input);
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe('Hello'.length);
    focus.mockRestore();
    getContext.mockRestore();
  });

  it('keeps the mount focus one-shot when the edited value changes', () => {
    const inputRef = createRef<HTMLTextAreaElement>();
    const focus = vi.spyOn(HTMLTextAreaElement.prototype, 'focus');
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const text = { align: 'left', bold: false, color: '#fff', content: 'Hello', fontFamily: 'Arial', fontSize: 18, italic: false, letterSpacing: 0, lineHeight: 1.25, x: 0, y: 0 } as const;
    const { rerender } = render(
      <InlineTextEditor ariaLabel="Edit text" fallbackHeight={24} inputRef={inputRef} onCancel={vi.fn()} onChange={vi.fn()} onCommit={vi.fn()} text={text} value="Hello" zoom={1} />,
    );
    expect(focus).toHaveBeenCalledTimes(1);

    // An ordinary value update preserves the caret the typist placed.
    rerender(
      <InlineTextEditor ariaLabel="Edit text" fallbackHeight={24} inputRef={inputRef} onCancel={vi.fn()} onChange={vi.fn()} onCommit={vi.fn()} text={text} value="Hello!" zoom={1} />,
    );

    expect(focus).toHaveBeenCalledTimes(1);
    focus.mockRestore();
    getContext.mockRestore();
  });

  it('clamps corner resize and Fit box to text to the remaining layer bounds at non-zero x and y', () => {
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const onLayoutChange = vi.fn();
    const host = document.createElement('div');
    const container = document.createElement('div');
    container.getBoundingClientRect = () => ({ left: 0, top: 0, right: 200, bottom: 150, width: 200, height: 150, x: 0, y: 0, toJSON: () => ({}) });
    document.body.append(host, container);
    const layer = createRasterLayer({ name: 'Caption', width: 200, height: 150 });
    const text = {
      align: 'left' as const,
      bold: false,
      color: '#111111',
      content: 'Line 1\nLine 2\nLine 3\nLine 4\nLine 5',
      fontFamily: 'Arial',
      fontSize: 20,
      italic: false,
      letterSpacing: 0,
      lineHeight: 1.25,
      x: 120,
      y: 80,
      boxWidth: 60,
      boxHeight: 30,
      overflow: 'clip' as const,
    };
    try {
      render(
        <InlineTextInput
          ariaLabel="Edit text"
          inputRef={createRef<HTMLTextAreaElement>()}
          onCancel={vi.fn()}
          onCommit={vi.fn()}
          onInputMutation={() => ({ ok: true })}
          origin={{ x: 0, y: 0 }}
          value={text.content}
        >
          <InlineTextEditorPlane
            containerRef={{ current: container }}
            controlsHost={{ current: host }}
            fallbackHeight={25}
            layer={layer}
            onLayoutChange={onLayoutChange}
            text={text}
            value={text.content}
            viewport={{ panX: 0, panY: 0, zoom: 1 }}
          />
        </InlineTextInput>,
      );

      const cornerHandle = screen.getByRole('button', { name: inlineTextBoxCopy.resize });
      const release = vi.fn();
      Object.defineProperties(cornerHandle, {
        hasPointerCapture: { configurable: true, value: () => false },
        releasePointerCapture: { configurable: true, value: release },
        setPointerCapture: { configurable: true, value: vi.fn() },
      });

      const down = new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 180, clientY: 110 });
      Object.defineProperty(down, 'pointerId', { value: 3 });
      fireEvent(cornerHandle, down);

      const move = new MouseEvent('pointermove', { bubbles: true, button: 0, clientX: 300, clientY: 250 });
      Object.defineProperty(move, 'pointerId', { value: 3 });
      fireEvent(cornerHandle, move);
      expect(onLayoutChange).toHaveBeenLastCalledWith({ boxWidth: 80, boxHeight: 70 }, 'start');

      const up = new MouseEvent('pointerup', { bubbles: true, button: 0, clientX: 300, clientY: 250 });
      Object.defineProperty(up, 'pointerId', { value: 3 });
      fireEvent(cornerHandle, up);
      expect(release).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole('button', { name: inlineTextBoxCopy.fit }));
      expect(onLayoutChange).toHaveBeenLastCalledWith({ boxHeight: 70 });
    } finally {
      getContext.mockRestore();
      host.remove();
      container.remove();
    }
  });

  it('adjusts only boxWidth via the right-edge width handle with pointer and keyboard', () => {
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const onLayoutChange = vi.fn();
    const container = document.createElement('div');
    container.getBoundingClientRect = () => ({ left: 0, top: 0, right: 200, bottom: 150, width: 200, height: 150, x: 0, y: 0, toJSON: () => ({}) });
    document.body.append(container);
    const layer = createRasterLayer({ name: 'Caption', width: 200, height: 150 });
    const text = {
      align: 'left' as const,
      bold: false,
      color: '#111111',
      content: 'Product title that wraps',
      fontFamily: 'Arial',
      fontSize: 20,
      italic: false,
      letterSpacing: 0,
      lineHeight: 1.25,
      x: 120,
      y: 80,
      boxWidth: 60,
      boxHeight: 40,
      overflow: 'clip' as const,
    };
    try {
      render(
        <InlineTextInput
          ariaLabel="Edit text"
          inputRef={createRef<HTMLTextAreaElement>()}
          onCancel={vi.fn()}
          onCommit={vi.fn()}
          onInputMutation={() => ({ ok: true })}
          origin={{ x: 0, y: 0 }}
          value={text.content}
        >
          <InlineTextEditorPlane
            containerRef={{ current: container }}
            fallbackHeight={25}
            layer={layer}
            onLayoutChange={onLayoutChange}
            text={text}
            value={text.content}
            viewport={{ panX: 0, panY: 0, zoom: 1 }}
          />
        </InlineTextInput>,
      );

      const widthHandle = screen.getByRole('button', { name: inlineTextBoxCopy.width });
      expect(widthHandle.style.cursor).toBe('ew-resize');
      let captured: number | null = null;
      Object.defineProperties(widthHandle, {
        hasPointerCapture: { configurable: true, value: (id: number) => captured === id },
        releasePointerCapture: { configurable: true, value: () => { captured = null; } },
        setPointerCapture: { configurable: true, value: (id: number) => { captured = id; } },
      });

      const down = new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 180, clientY: 100 });
      Object.defineProperty(down, 'pointerId', { value: 5 });
      fireEvent(widthHandle, down);
      expect(captured).toBe(5);

      const move = new MouseEvent('pointermove', { bubbles: true, button: 0, clientX: 195, clientY: 220 });
      Object.defineProperty(move, 'pointerId', { value: 5 });
      fireEvent(widthHandle, move);
      expect(onLayoutChange).toHaveBeenLastCalledWith({ boxWidth: 75 }, 'start');

      const overMove = new MouseEvent('pointermove', { bubbles: true, button: 0, clientX: 260, clientY: 220 });
      Object.defineProperty(overMove, 'pointerId', { value: 5 });
      fireEvent(widthHandle, overMove);
      expect(onLayoutChange).toHaveBeenLastCalledWith({ boxWidth: 80 }, 'move');

      const cancel = new MouseEvent('pointercancel', { bubbles: true, button: 0, clientX: 260, clientY: 220 });
      Object.defineProperty(cancel, 'pointerId', { value: 5 });
      fireEvent(widthHandle, cancel);
      expect(captured).toBeNull();
      expect(onLayoutChange).toHaveBeenLastCalledWith({ boxWidth: 60 }, 'move');

      onLayoutChange.mockClear();
      fireEvent.keyDown(widthHandle, { key: 'ArrowRight' });
      expect(onLayoutChange).toHaveBeenLastCalledWith({ boxWidth: 61 });
      fireEvent.keyDown(widthHandle, { key: 'ArrowRight', shiftKey: true });
      expect(onLayoutChange).toHaveBeenLastCalledWith({ boxWidth: 70 });
      fireEvent.keyDown(widthHandle, { key: 'ArrowLeft', shiftKey: true });
      expect(onLayoutChange).toHaveBeenLastCalledWith({ boxWidth: 50 });

      onLayoutChange.mockClear();
      fireEvent.keyDown(widthHandle, { key: 'ArrowUp' });
      fireEvent.keyDown(widthHandle, { key: 'ArrowDown' });
      expect(onLayoutChange).not.toHaveBeenCalled();
    } finally {
      getContext.mockRestore();
      container.remove();
    }
  });

  it('scales caret width inversely with screenScale and uses text.color', () => {
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const inputRef = createRef<HTMLTextAreaElement>();
    const text = {
      align: 'left' as const,
      bold: false,
      color: '#111111',
      content: 'Sale',
      fontFamily: 'Arial',
      fontSize: 24,
      italic: false,
      letterSpacing: 0,
      lineHeight: 1.25,
      x: 0,
      y: 0,
    };
    try {
      const { unmount } = render(
        <InlineTextEditor
          ariaLabel="Edit text"
          fallbackHeight={30}
          inputRef={inputRef}
          onCancel={vi.fn()}
          onChange={vi.fn()}
          onCommit={vi.fn()}
          text={text}
          value="Sale"
          zoom={0.25}
        />,
      );
      inputRef.current!.setSelectionRange(2, 2);
      fireEvent.select(inputRef.current!);
      const caret = document.querySelector<HTMLElement>('[data-inline-text-caret="true"]')!;
      expect(caret).toBeTruthy();
      expect(caret.style.width).toBe('8px');
      expect(caret.style.backgroundColor).toBe('rgb(17, 17, 17)');
      expect(caret.getAttribute('style')).toContain('0 0 0 3px rgba(255');
      unmount();

      // InlineTextEditorPlane multiplies viewport.zoom by the layer display scale (layer.size.w / layer.sourceSize.w).
      const planeInputRef = createRef<HTMLTextAreaElement>();
      const container = document.createElement('div');
      const scaledLayer = createRasterLayer({ name: 'Scaled text', width: 100, height: 75, sourceSize: { w: 200, h: 150 } });
      render(
        <InlineTextInput
          ariaLabel="Edit scaled text"
          inputRef={planeInputRef}
          onCancel={vi.fn()}
          onCommit={vi.fn()}
          onInputMutation={() => ({ ok: true })}
          origin={{ x: 0, y: 0 }}
          value="Sale"
        >
          <InlineTextEditorPlane
            containerRef={{ current: container }}
            fallbackHeight={30}
            layer={scaledLayer}
            text={text}
            value="Sale"
            viewport={{ panX: 0, panY: 0, zoom: 0.5 }}
          />
        </InlineTextInput>,
      );
      planeInputRef.current!.setSelectionRange(2, 2);
      fireEvent.select(planeInputRef.current!);
      const planeCaret = document.querySelector<HTMLElement>('[data-inline-text-caret="true"]')!;
      expect(planeCaret).toBeTruthy();
      expect(planeCaret.style.width).toBe('8px');
      expect(planeCaret.style.backgroundColor).toBe('rgb(17, 17, 17)');
    } finally {
      getContext.mockRestore();
    }
  });

  it('keeps content and fontSize intact across width-handle resize, commits one History entry, and undoes cleanly', () => {
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const container = document.createElement('div');
    container.getBoundingClientRect = () => ({ left: 0, top: 0, right: 200, bottom: 150, width: 200, height: 150, x: 0, y: 0, toJSON: () => ({}) });
    document.body.append(container);

    const layer = createRasterLayer({ id: 'caption-layer', name: 'Caption', width: 200, height: 150 });
    layer.text = {
      align: 'left',
      bold: false,
      color: '#111111',
      content: 'Product title that wraps',
      fontFamily: 'Arial',
      fontSize: 20,
      italic: false,
      letterSpacing: 0,
      lineHeight: 1.25,
      x: 120,
      y: 80,
      boxWidth: 60,
      boxHeight: 40,
      overflow: 'clip',
    };
    const initialDoc = createDocument({ name: 'Card', width: 200, height: 150, layers: [layer], activeLayerId: layer.id });
    useEditorStore.setState({ resourceBridge: null });
    useEditorStore.getState().setDocument(initialDoc);
    const beforeState = useEditorStore.getState();

    const sessionHolder: { current: TextDraftSession | null } = { current: null };
    const editHolder: { current: InlineTextEditState | null } = { current: null };

    function Harness() {
      const initialEdit: InlineTextEditState = {
        bounds: { x: 120, y: 80, w: 60, h: 40 },
        baseContent: layer.text!.content,
        baseRevision: initialDoc.revision,
        currentText: layer.text!,
        documentId: initialDoc.id,
        expectedDocument: initialDoc,
        draft: layer.text!.content,
        layerId: layer.id,
        original: layer.text!.content,
        splices: [],
      };
      const [edit, setEditState] = useState<InlineTextEditState>(initialEdit);
      const editRef = useRef<InlineTextEditState | null>(initialEdit);
      const sessionRef = useRef<TextDraftSession | null>(null);
      if (!sessionRef.current) {
        sessionRef.current = createTextDraftSession(layer.text!, { start: 0, end: layer.text!.content.length, direction: 'forward' });
      }
      editRef.current = edit;
      editHolder.current = edit;
      sessionHolder.current = sessionRef.current;
      const { changeLayout } = useInlineTextBox({
        editRef,
        sessionRef,
        setEdit: (next) => {
          editRef.current = next;
          setEditState(next);
        },
      });
      return (
        <InlineTextInput
          ariaLabel="Edit text"
          inputRef={createRef<HTMLTextAreaElement>()}
          onCancel={vi.fn()}
          onCommit={vi.fn()}
          onInputMutation={() => ({ ok: true })}
          origin={{ x: 0, y: 0 }}
          value={edit.draft}
        >
          <InlineTextEditorPlane
            containerRef={{ current: container }}
            fallbackHeight={25}
            layer={layer}
            onLayoutChange={changeLayout}
            text={edit.currentText}
            value={edit.draft}
            viewport={{ panX: 0, panY: 0, zoom: 1 }}
          />
        </InlineTextInput>
      );
    }

    try {
      render(<Harness />);
      const widthHandle = screen.getByRole('button', { name: inlineTextBoxCopy.width });
      let captured: number | null = null;
      Object.defineProperties(widthHandle, {
        hasPointerCapture: { configurable: true, value: (id: number) => captured === id },
        releasePointerCapture: { configurable: true, value: () => { captured = null; } },
        setPointerCapture: { configurable: true, value: (id: number) => { captured = id; } },
      });

      const down = new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 180, clientY: 100 });
      Object.defineProperty(down, 'pointerId', { value: 9 });
      fireEvent(widthHandle, down);

      for (const clientX of [190, 195, 260]) {
        const move = new MouseEvent('pointermove', { bubbles: true, button: 0, clientX, clientY: 220 });
        Object.defineProperty(move, 'pointerId', { value: 9 });
        fireEvent(widthHandle, move);
      }

      const up = new MouseEvent('pointerup', { bubbles: true, button: 0, clientX: 260, clientY: 220 });
      Object.defineProperty(up, 'pointerId', { value: 9 });
      fireEvent(widthHandle, up);

      // Dragging writes zero History entries until Commit and preserves content, fontSize, and boxHeight.
      expect(useEditorStore.getState().document).toBe(beforeState.document);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(beforeState.history.undoStack.length);
      expect(editHolder.current?.currentText).toMatchObject({
        boxWidth: 80,
        boxHeight: 40,
        content: 'Product title that wraps',
        fontSize: 20,
      });

      const finalText = sessionHolder.current!.current.currentText;
      const status = useEditorStore.getState().commitTextSplices(layer.id, {
        baseContent: editHolder.current!.baseContent,
        baseRevision: editHolder.current!.baseRevision,
        documentId: editHolder.current!.documentId,
        expectedDocument: editHolder.current!.expectedDocument,
        finalContent: finalText.content,
        layout: finalText,
        splices: [],
      });
      expect(status).toBe('committed');
      expect(useEditorStore.getState().history.undoStack).toHaveLength(beforeState.history.undoStack.length + 1);
      expect(useEditorStore.getState().document?.layers[0]?.text).toMatchObject({
        boxWidth: 80,
        boxHeight: 40,
        content: 'Product title that wraps',
        fontSize: 20,
      });

      useEditorStore.getState().undo();
      expect(useEditorStore.getState().document).toBe(beforeState.document);
      expect(useEditorStore.getState().document?.layers[0]?.text).toMatchObject({
        boxWidth: 60,
        boxHeight: 40,
        content: 'Product title that wraps',
        fontSize: 20,
      });

      useEditorStore.getState().redo();
      expect(useEditorStore.getState().document?.layers[0]?.text).toMatchObject({
        boxWidth: 80,
        boxHeight: 40,
        content: 'Product title that wraps',
        fontSize: 20,
      });
    } finally {
      getContext.mockRestore();
      container.remove();
    }
  });

  it('makes each width-handle drag its own draft Undo step, however quick or slow the drags are', () => {
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    let now = 1000;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    const container = document.createElement('div');
    container.getBoundingClientRect = () => ({ left: 0, top: 0, right: 200, bottom: 150, width: 200, height: 150, x: 0, y: 0, toJSON: () => ({}) });
    document.body.append(container);
    const layer = createRasterLayer({ id: 'drag-steps', name: 'Caption', width: 200, height: 150 });
    layer.text = { ...createTextContent(200, 150), content: 'Caption', fontSize: 20, x: 120, y: 80, boxWidth: 60, boxHeight: 40, overflow: 'clip' };
    const session = createTextDraftSession(layer.text, { start: 0, end: 7, direction: 'forward' });
    const sessionHolder: { current: TextDraftSession | null } = { current: session };
    const initialEdit: InlineTextEditState = {
      bounds: { x: 120, y: 80, w: 60, h: 40 }, baseContent: 'Caption', baseRevision: 0, currentText: layer.text, documentId: 'doc',
      expectedDocument: createDocument({ name: 'Card', width: 200, height: 150, layers: [layer] }), draft: 'Caption', layerId: layer.id, original: 'Caption', splices: [],
    };

    function Harness() {
      const [edit, setEditState] = useState(initialEdit);
      const editRef = useRef<InlineTextEditState | null>(initialEdit);
      editRef.current = edit;
      const { changeLayout } = useInlineTextBox({
        editRef, sessionRef: sessionHolder, setEdit: (next) => { editRef.current = next; setEditState(next); },
      });
      return <InlineTextInput ariaLabel="Edit text" inputRef={createRef<HTMLTextAreaElement>()} onCancel={vi.fn()} onCommit={vi.fn()}
        onInputMutation={() => ({ ok: true })} origin={{ x: 0, y: 0 }} value={edit.draft}>
        <InlineTextEditorPlane containerRef={{ current: container }} fallbackHeight={25} layer={layer} onLayoutChange={changeLayout}
          text={edit.currentText} value={edit.draft} viewport={{ panX: 0, panY: 0, zoom: 1 }} />
      </InlineTextInput>;
    }

    try {
      render(<Harness />);
      const handle = screen.getByRole('button', { name: inlineTextBoxCopy.width });
      Object.defineProperties(handle, {
        hasPointerCapture: { configurable: true, value: () => false },
        releasePointerCapture: { configurable: true, value: () => undefined },
        setPointerCapture: { configurable: true, value: () => undefined },
      });
      const drag = (xs: readonly number[], gapMs: number) => {
        pointer(handle, 'pointerdown', xs[0]! - 5, 9);
        for (const x of xs) { now += gapMs; pointer(handle, 'pointermove', x, 9); }
        pointer(handle, 'pointerup', xs.at(-1)!, 9);
      };
      const past = () => sessionHolder.current!.past.length;

      // Two quick drags, 16 ms apart: two steps, not one.
      drag([185, 190], 16);
      expect(sessionHolder.current!.current.currentText.boxWidth).toBe(70);
      expect(past()).toBe(1);
      drag([195, 198], 16);
      expect(sessionHolder.current!.current.currentText.boxWidth).toBe(78);
      expect(past()).toBe(2);
      expect(sessionHolder.current!.past.at(-1)!.currentText.boxWidth).toBe(70);

      // One slow drag, a second between moves: still one step.
      drag([190, 180, 175], 1000);
      expect(sessionHolder.current!.current.currentText.boxWidth).toBe(55);
      expect(past()).toBe(3);
      expect(sessionHolder.current!.past.at(-1)!.currentText.boxWidth).toBe(78);
    } finally {
      clock.mockRestore();
      getContext.mockRestore();
      container.remove();
    }
  });

  it('moves the text by its frame or with Cmd held, stops at the layer edge, and puts it back when the drag is cancelled', () => {
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const container = document.createElement('div');
    const layer = createRasterLayer({ id: 'move', name: 'Caption', width: 200, height: 150 });
    const opened = { ...createTextContent(200, 150), content: 'Caption', fontSize: 20, x: 40, y: 30 };
    const onLayoutChange = vi.fn();
    function Harness() {
      const [text, setText] = useState(opened);
      return <InlineTextInput ariaLabel="Edit text" inputRef={createRef<HTMLTextAreaElement>()} onCancel={vi.fn()} onCommit={vi.fn()}
        onInputMutation={() => ({ ok: true })} origin={{ x: 0, y: 0 }} value={text.content}>
        <InlineTextEditorPlane containerRef={{ current: container }} fallbackHeight={25} layer={layer} text={text} value={text.content}
          onLayoutChange={(patch, drag) => { onLayoutChange(patch, drag); setText(current => ({ ...current, ...patch })); }}
          viewport={{ panX: 0, panY: 0, zoom: 1 }} />
      </InlineTextInput>;
    }
    try {
      render(<Harness />);
      const strip = document.querySelector<HTMLElement>('[data-inline-text-move="top"]')!;
      pointer(strip, 'pointerdown', 50, 3);
      pointer(strip, 'pointermove', 50, 3);
      expect(onLayoutChange).not.toHaveBeenCalled();
      pointer(strip, 'pointermove', 62, 3);
      expect(onLayoutChange).toHaveBeenLastCalledWith({ x: 52, y: 30 }, 'start');
      // The origin has moved under the pointer; the text still follows it one to one.
      pointer(strip, 'pointermove', 70, 3);
      expect(onLayoutChange).toHaveBeenLastCalledWith({ x: 60, y: 30 }, 'move');
      pointer(strip, 'pointermove', 900, 3);
      expect(onLayoutChange).toHaveBeenLastCalledWith({ x: 199, y: 30 }, 'move');
      pointer(strip, 'pointercancel', 900, 3);
      expect(onLayoutChange).toHaveBeenLastCalledWith({ x: 40, y: 30 }, 'move');

      const body = document.querySelector<HTMLElement>('[data-inline-text-editor]')!;
      pointer(body, 'pointerdown', 60, 4, true, { metaKey: true });
      pointer(body, 'pointermove', 55, 4);
      pointer(body, 'pointerup', 55, 4);
      expect(onLayoutChange).toHaveBeenLastCalledWith({ x: 35, y: 30 }, 'start');
      onLayoutChange.mockClear();
      pointer(body, 'pointerdown', 60, 5);
      pointer(body, 'pointermove', 90, 5);
      expect(onLayoutChange).not.toHaveBeenCalled();
    } finally {
      getContext.mockRestore();
    }
  });

  it('starts the caret where the Text tool pressed, counts that press toward a double-click, and never moves a caret already typing', () => {
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const text = { ...createTextContent(400, 100), align: 'left' as const, content: 'Big sale', fontSize: 10, letterSpacing: 0, x: 0, y: 0 };
    const open = (typed: boolean) => {
      const inputRef = createRef<HTMLTextAreaElement>();
      const view = (ready: boolean) => <InlineTextInput ariaLabel="Edit text" inputRef={inputRef} onCancel={vi.fn()} onCommit={vi.fn()}
        onInputMutation={() => ({ ok: true })} origin={{ x: 0, y: 0 }} value={text.content}>
        {ready ? <InlineTextPresentation fallbackHeight={12} openedAt={{ clientX: 31, clientY: 5, pointerType: 'mouse', timeStamp: 1000 }} text={text} value={text.content} zoom={1} /> : null}
      </InlineTextInput>;
      const { rerender } = render(view(false));
      if (typed) inputRef.current!.setSelectionRange(2, 2);
      rerender(view(true));
      return inputRef.current!;
    };
    try {
      const input = open(false);
      expect([input.selectionStart, input.selectionEnd]).toEqual([5, 5]);
      realPress(document.querySelector<HTMLElement>('[data-inline-text-editor]')!, 31, 1200, 2).up();
      expect(input.value.slice(input.selectionStart, input.selectionEnd)).toBe('sale');
      cleanup();
      const typing = open(true);
      expect([typing.selectionStart, typing.selectionEnd]).toEqual([2, 2]);
    } finally {
      getContext.mockRestore();
    }
  });
});
