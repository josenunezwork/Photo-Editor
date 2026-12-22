// @vitest-environment jsdom
import { shortcutGlyphLabel } from '@/lib/shell/shortcutLabels';
import { TooltipProvider } from '@/ui/primitives';
import { createRef, useState, type ReactElement } from 'react';
import { act, cleanup, createEvent, fireEvent, render as renderUnwrapped, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { ASK_HELD_SEND_MS, ASK_OPEN_FOCUS_MS, AskComposer, resetAskComposerOpenFocus, type AskComposerProps } from './AskComposer';
import { ASK_CONTROL_CLASS, ASK_COPY, ASK_PRIMARY_CLASS, askComposerLabel, askSendTooltip } from './askCopy';
import { ASK_COMPOSER_COPY } from './askComposerCopy';
import { ASK_TOOL_ON_CLASS } from './askConversationStyle';
import { ASK_REFERENCE_ATTACHMENT_COPY, ASK_REFERENCE_UNUSED_AFTER_MS, peekAskReference, resetAskReferenceAttachmentState, stageAskReference, takeAskReference } from './askReferenceAttachmentState';
import { getAskAreaRawState, resetAskAreaState } from './area/askAreaState';
import { publishCanvasDraftPresence } from '@/lib/shell/canvasDraftPresence';
import { dimensionText } from '@/lib/shell/copyFormat';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { EnergyMark } from '@/ui/primitives/energyEdge';
import { energyView } from '@/ui/primitives/energy';

function render(element: ReactElement) { return renderUnwrapped(element, { wrapper: TooltipProvider }); }

afterEach(cleanup);

function props(overrides: Partial<AskComposerProps> = {}): AskComposerProps {
  return { text: '', continuation: false, requestHistory: [], requestSessionId: 'session', submitLabel: ASK_COPY.submit, canSubmit: false,
    disabledReason: null, onChange: vi.fn(), onSubmit: vi.fn(), onClear: vi.fn(),
    composing: false, onCompositionChange: vi.fn(), ...overrides };
}

describe('AskComposer input and composition', () => {
  it('gives the tabbable disabled Send explanation a focus ring', () => {
    render(<AskComposer {...props()} />);
    const reason = screen.getByRole('group', { name: ASK_COPY.writeRequest });
    expect(reason.tabIndex).toBe(0);
    expect(reason.classList.contains('ask-focus-ring')).toBe(true);
  });

  it('keeps one fixed placeholder through focus and blur without changing words or submitting', () => {
    const input = props();
    render(<AskComposer {...input} />);
    const field = screen.getByRole('textbox') as HTMLTextAreaElement;
    for (let pass = 0; pass < 3; pass += 1) {
      expect(field.placeholder).toBe(ASK_COMPOSER_COPY.placeholder);
      fireEvent.focus(field);
      expect(field.placeholder).toBe(ASK_COMPOSER_COPY.placeholder);
      fireEvent.blur(field);
    }
    expect(input.onChange).not.toHaveBeenCalled();
    expect(input.onSubmit).not.toHaveBeenCalled();
  });

  it('keeps the placeholder still while composing', () => {
    render(<AskComposer {...props()} />);
    const field = screen.getByRole('textbox') as HTMLTextAreaElement;
    fireEvent.compositionStart(field);
    fireEvent.blur(field);
    expect(field.placeholder).toBe(ASK_COMPOSER_COPY.placeholder);
    fireEvent.compositionEnd(field);
    fireEvent.blur(field);
    expect(field.placeholder).toBe(ASK_COMPOSER_COPY.placeholder);
  });

  it('keeps its textarea, caret and focus while submission becomes unavailable', () => {
    const inputRef = createRef<HTMLTextAreaElement>();
    const input = props({ inputRef, text: 'less light here', canSubmit: true });
    const rendered = render(<AskComposer {...input} />);
    const field = screen.getByRole('textbox') as HTMLTextAreaElement;
    field.focus(); field.setSelectionRange(2, 7, 'backward');
    rendered.rerender(<AskComposer {...input} continuation canSubmit={false} disabledReason={ASK_COPY.keeping} />);
    expect(screen.getByRole('textbox')).toBe(field);
    expect(inputRef.current).toBe(field);
    expect(document.activeElement).toBe(field);
    expect([field.selectionStart, field.selectionEnd, field.selectionDirection]).toEqual([2, 7, 'backward']);
    expect(field.readOnly).toBe(false);
    fireEvent.change(field, { target: { value: 'less light everywhere' } });
    expect(input.onChange).toHaveBeenCalledWith('less light everywhere');
    expect(field.getAttribute('aria-describedby')).toContain('-reason');
  });

  it('sends Enter and Cmd/Ctrl+Enter, but preserves Shift+Enter as a newline', () => {
    const input = props({ text: 'less warmth', canSubmit: true });
    const mounted = render(<AskComposer {...input} />);
    const field = screen.getByRole('textbox');
    expect(fireEvent.keyDown(field, { key: 'Enter', shiftKey: true })).toBe(true);
    expect(input.onSubmit).not.toHaveBeenCalled();
    for (const modifiers of [{}, { metaKey: true }, { ctrlKey: true }]) {
      expect(fireEvent.keyDown(field, { key: 'Enter', ...modifiers })).toBe(false);
    }
    expect(input.onSubmit).toHaveBeenCalledTimes(3);
    mounted.rerender(<AskComposer {...input} canSubmit={false} />);
    fireEvent.keyDown(field, { key: 'Enter' });
    fireEvent.submit(field.closest('form')!);
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
    expect(input.onSubmit).toHaveBeenCalledTimes(3);
  });

  it.each(['', '   \n '])('refuses empty words even when the caller enables submission: %j', text => {
    const input = props({ text, canSubmit: true });
    render(<AskComposer {...input} />);
    const field = screen.getByRole('textbox');
    fireEvent.keyDown(field, { key: 'Enter' });
    fireEvent.submit(field.closest('form')!);
    expect((screen.getByRole('button', { name: ASK_COPY.submit }) as HTMLButtonElement).disabled).toBe(true);
    expect(input.onSubmit).not.toHaveBeenCalled();
  });

  it('uses button availability while work is pending and keeps typing available', () => {
    const input = props({ text: 'warmer', canSubmit: false });
    const mounted = render(<AskComposer {...input} />);
    const field = screen.getByRole('textbox') as HTMLTextAreaElement;
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(input.onSubmit).not.toHaveBeenCalled();
    expect(field.disabled || field.readOnly).toBe(false);
    mounted.rerender(<AskComposer {...input} canSubmit />);
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(input.onSubmit).toHaveBeenCalledOnce();
  });

  it('sends words pressed while the photo is re-read after Undo once sending is available again', () => {
    const input = props({ text: 'Recolor the blue locker forest green', canSubmit: false, disabledReason: ASK_COPY.sourceChanged, holdSendWhileReloading: true });
    const mounted = render(<AskComposer {...input} />);
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
    expect(input.onSubmit).not.toHaveBeenCalled();
    mounted.rerender(<AskComposer {...input} canSubmit disabledReason={null} holdSendWhileReloading={false} />);
    expect(input.onSubmit).toHaveBeenCalledOnce();
    mounted.rerender(<AskComposer {...input} canSubmit={false} />);
    mounted.rerender(<AskComposer {...input} canSubmit disabledReason={null} />);
    expect(input.onSubmit).toHaveBeenCalledOnce();
  });

  it('drops a held send when the words change or the wait runs long', () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1000);
    try {
      const input = props({ text: 'warmer', canSubmit: false, holdSendWhileReloading: true });
      const mounted = render(<AskComposer {...input} />);
      fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
      mounted.rerender(<AskComposer {...input} text="warmer still" />);
      mounted.rerender(<AskComposer {...input} text="warmer still" canSubmit />);
      expect(input.onSubmit).not.toHaveBeenCalled();
      mounted.rerender(<AskComposer {...input} />);
      fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
      now.mockReturnValue(1000 + ASK_HELD_SEND_MS + 1);
      mounted.rerender(<AskComposer {...input} canSubmit />);
      expect(input.onSubmit).not.toHaveBeenCalled();
    } finally { now.mockRestore(); }
  });

  it('recalls only from an empty box; Escape clears words first and leaves the box only once it is empty', () => {
    const bubble = vi.fn();
    const submit = vi.fn();
    function Harness() {
      const [text, setText] = useState('warmer');
      const [requestHistory, setRequestHistory] = useState<readonly string[]>([]);
      return <div onKeyDown={bubble}><AskComposer {...props({ text, canSubmit: true, requestHistory,
        onChange: setText, onSubmit: () => { submit(); setRequestHistory(history => [...history, text]); setText(''); } })} /></div>;
    }
    render(<Harness />);
    const field = screen.getByRole('textbox') as HTMLTextAreaElement;
    fireEvent.keyDown(field, { key: 'ArrowUp' });
    expect(field.value).toBe('warmer');
    fireEvent.keyDown(field, { key: 'Enter' });
    fireEvent.keyDown(field, { key: 'ArrowUp', shiftKey: true });
    expect(field.value).toBe('');
    fireEvent.keyDown(field, { key: 'ArrowUp' });
    expect(field.value).toBe('warmer');
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    expect(field.value).toBe('');
    fireEvent.keyDown(field, { key: 'ArrowUp' });
    fireEvent.change(field, { target: { value: 'cooler' } });
    fireEvent.keyDown(field, { key: 'ArrowUp' });
    expect(field.value).toBe('cooler');
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    expect(field.value).toBe('cooler');
    fireEvent.change(field, { target: { value: 'warmer' } });
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    expect(field.value).toBe('warmer');
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(field.value).toBe('');
    expect(bubble).not.toHaveBeenCalled();
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(bubble).toHaveBeenCalledOnce();
    fireEvent.keyDown(field, { key: 'ArrowUp' });
    expect(field.value).toBe('warmer');
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(field.value).toBe('');
    expect(bubble).toHaveBeenCalledOnce();
    fireEvent.keyDown(field, { key: 'ArrowUp' });
    expect(field.value).toBe('warmer');
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    expect(field.value).toBe('');
    expect(submit).toHaveBeenCalledOnce();
  });

  it('walks all session requests in both directions and leaves edited words alone', () => {
    function Harness() {
      const [text, setText] = useState('');
      return <AskComposer {...props({ text, onChange: setText,
        requestHistory: ['typed request', 'starting point', 'follow-up', 'follow-up'] })} />;
    }
    render(<Harness />);
    const field = screen.getByRole('textbox') as HTMLTextAreaElement;
    for (const expected of ['follow-up', 'follow-up', 'starting point', 'typed request', 'typed request']) {
      fireEvent.keyDown(field, { key: 'ArrowUp' });
      expect(field.value).toBe(expected);
    }
    for (const expected of ['starting point', 'follow-up', 'follow-up', '', '']) {
      fireEvent.keyDown(field, { key: 'ArrowDown' });
      expect(field.value).toBe(expected);
    }
    fireEvent.keyDown(field, { key: 'ArrowUp' });
    fireEvent.change(field, { target: { value: 'my unsent words' } });
    for (const key of ['ArrowUp', 'ArrowDown']) {
      fireEvent.keyDown(field, { key });
      expect(field.value).toBe('my unsent words');
    }
  });

  it('resets recall for a new request or session and ignores modified arrows and IME', () => {
    const onChange = vi.fn();
    const input = props({ requestHistory: ['earlier', 'latest'], onChange });
    const mounted = render(<AskComposer {...input} />);
    const field = screen.getByRole('textbox');
    for (const modifiers of [{ shiftKey: true }, { ctrlKey: true }, { metaKey: true }, { altKey: true }, { isComposing: true }]) {
      fireEvent.keyDown(field, { key: 'ArrowUp', ...modifiers });
    }
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.keyDown(field, { key: 'ArrowUp' });
    expect(onChange).toHaveBeenLastCalledWith('latest');
    mounted.rerender(<AskComposer {...input} requestHistory={['earlier', 'latest', 'new request']} />);
    fireEvent.keyDown(field, { key: 'ArrowUp' });
    expect(onChange).toHaveBeenLastCalledWith('new request');
    mounted.rerender(<AskComposer {...input} text="new request" requestSessionId="another-session" requestHistory={['earlier', 'latest', 'new request']} />);
    onChange.mockClear();
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    expect(onChange).not.toHaveBeenCalled();
    mounted.rerender(<AskComposer {...input} requestSessionId="another-session" requestHistory={[]} />);
    onChange.mockClear();
    fireEvent.keyDown(field, { key: 'ArrowUp' });
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('does not recall before a send or alter text while composing', () => {
    const input = props({ text: '', canSubmit: true });
    const mounted = render(<AskComposer {...input} />);
    const field = screen.getByRole('textbox');
    fireEvent.keyDown(field, { key: 'ArrowUp' });
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    expect(input.onChange).not.toHaveBeenCalled();
    mounted.rerender(<AskComposer {...input} text="warmer" composing />);
    fireEvent.keyDown(field, { key: 'Escape' });
    fireEvent.keyDown(field, { key: 'Enter' });
    fireEvent.submit(field.closest('form')!);
    expect(input.onChange).not.toHaveBeenCalled();
    expect(input.onSubmit).not.toHaveBeenCalled();
  });

  it('keeps ordinary editing and shortcut keys inside the dock', () => {
    const bubble = vi.fn();
    render(<div onKeyDown={bubble}><AskComposer {...props()} /></div>);
    const field = screen.getByRole('textbox');
    for (const key of ['b', 'z', 'Enter', 'ArrowDown']) {
      fireEvent.keyDown(field, { key });
    }
    fireEvent.keyDown(field, { key: 'Escape', metaKey: true });
    fireEvent.keyDown(field, { key: 'Escape', isComposing: true });
    expect(bubble).not.toHaveBeenCalled();
  });

  it('clears only unsent words from its explicit control and refuses it during IME', () => {
    const input = props({ text: 'Keep natural light', canSubmit: true });
    const mounted = render(<AskComposer {...input} />);
    const clear = screen.getByRole('button', { name: ASK_COPY.clearUnsentWords });
    fireEvent.click(clear);
    expect(input.onClear).toHaveBeenCalledExactlyOnceWith(clear);
    expect(input.onSubmit).not.toHaveBeenCalled();
    expect(input.onChange).not.toHaveBeenCalled();
    fireEvent.compositionStart(screen.getByRole('textbox'));
    fireEvent.click(clear);
    expect(input.onClear).toHaveBeenCalledOnce();
    mounted.rerender(<AskComposer {...input} composing />);
    expect((clear as HTMLButtonElement).disabled).toBe(true);
    fireEvent.compositionEnd(screen.getByRole('textbox'));
    mounted.rerender(<AskComposer {...input} text="" composing={false} />);
    expect(screen.queryByRole('button', { name: ASK_COPY.clearUnsentWords })).toBeNull();
    expect(input.onClear).toHaveBeenCalledOnce();
  });

  it('does not submit from IME keyboard or submit events, then resumes normally', () => {
    const input = props({ text: '自然な光', canSubmit: true });
    render(<AskComposer {...input} />);
    const field = screen.getByRole('textbox');
    fireEvent.compositionStart(field);
    fireEvent.keyDown(field, { key: 'Enter', ctrlKey: true });
    fireEvent.submit(field.closest('form')!);
    fireEvent.compositionEnd(field);
    fireEvent.keyDown(field, { key: 'Enter', metaKey: true, isComposing: true });
    fireEvent.keyDown(field, { key: 'Enter', ctrlKey: true, keyCode: 229 });
    expect(input.onSubmit).not.toHaveBeenCalled();
    fireEvent.keyDown(field, { key: 'Enter', ctrlKey: true });
    expect(input.onSubmit).toHaveBeenCalledTimes(1);
  });
});

describe('AskComposer compact presentation', () => {
  it('starts at one row and grows to six lines without a resize handle', () => {
    const mounted = render(<AskComposer {...props()} />);
    const field = screen.getByRole('textbox') as HTMLTextAreaElement;
    expect(field.rows).toBe(1);
    expect(field.className).toContain('resize-none');
    expect(field.className).toContain('min-h-[34px]');
    Object.defineProperty(field, 'scrollHeight', { configurable: true, value: 82 });
    mounted.rerender(<AskComposer {...props({ text: 'one\ntwo\nthree' })} />);
    expect(field.style.height).toBe('82px');
    Object.defineProperty(field, 'scrollHeight', { configurable: true, value: 180 });
    mounted.rerender(<AskComposer {...props({ text: 'one\ntwo\nthree\nfour\nfive\nsix' })} />);
    expect(field.style.height).toBe('134px');
    Object.defineProperty(field, 'scrollHeight', { configurable: true, value: 42 });
    mounted.rerender(<AskComposer {...props({ text: '' })} />);
    expect(field.style.height).toBe('42px');
  });

  it('keeps send in the surface tools row and reserves that row with and without words', () => {
    const mounted = render(<AskComposer {...props()} />);
    const field = screen.getByRole('textbox');
    const send = screen.getByRole('button', { name: ASK_COPY.submit });
    const surface = field.closest('[data-ask-composer-surface]')!;
    const tools = surface.querySelector('[data-ask-composer-tools]')!;
    expect(send.parentElement?.parentElement).toBe(tools);
    expect(tools.lastElementChild).toBe(send.parentElement);
    // One tooltip (the wrapper's), never a native title as well.
    expect(send.getAttribute('title')).toBeNull();
    expect(send.parentElement?.tabIndex).toBe(0);
    expect(send.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(tools.className).toContain('h-9');
    mounted.rerender(<AskComposer {...props({ text: 'warmer', canSubmit: true })} />);
    expect(screen.getByRole('button', { name: ASK_COPY.submit })).toBe(send);
    expect(screen.getByRole('button', { name: ASK_COPY.clearUnsentWords }).parentElement).toBe(tools);
    // Its word is drawn, not another × beside the area's and the image's.
    expect(screen.getByRole('button', { name: ASK_COPY.clearUnsentWords }).textContent).toBe('Clear');
    mounted.rerender(<AskComposer {...props()} />);
    expect(screen.queryByRole('button', { name: ASK_COPY.clearUnsentWords })).toBeNull();
    expect(tools.className).toContain('h-9');
  });

  it('shows the count only for the last 200 characters', () => {
    const mounted = render(<AskComposer {...props({ text: 'a'.repeat(1799) })} />);
    expect(document.querySelector('.numeric')).toBeNull();
    mounted.rerender(<AskComposer {...props({ text: 'a'.repeat(1800) })} />);
    expect(document.querySelector('.numeric')).not.toBeNull();
    mounted.rerender(<AskComposer {...props({ text: '' })} />);
    expect(document.querySelector('.numeric')).toBeNull();
  });

  it('associates the hint until a real send, then removes it for the session', () => {
    const input = props({ text: 'warmer', canSubmit: false });
    const mounted = render(<AskComposer {...input} />);
    const field = screen.getByRole('textbox');
    const hintId = field.getAttribute('aria-describedby')!;
    const hint = document.getElementById(hintId)!;
    expect(hint.textContent).toBe(ASK_COPY.shortcut);
    // The hint lives in the send tooltip now; the field keeps it as a description for assistive technology.
    expect(hint.className).toContain('sr-only');
    expect(hint.getAttribute('aria-hidden')).toBeNull();
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(screen.getByText(ASK_COPY.shortcut)).toBeTruthy();
    mounted.rerender(<AskComposer {...input} canSubmit />);
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(screen.queryByText(ASK_COPY.shortcut)).toBeNull();
    expect(field.getAttribute('aria-describedby')).toBeNull();
    expect(hint.isConnected).toBe(true);
    expect(hint.textContent).toBe('');
    expect(hint.getAttribute('aria-hidden')).toBe('true');
    mounted.rerender(<AskComposer {...input} text="" />);
    expect(screen.queryByText(ASK_COPY.shortcut)).toBeNull();
  });

  it('hides the first-send hint when continuing an existing request', () => {
    render(<AskComposer {...props({ continuation: true })} />);
    expect(screen.queryByText(ASK_COPY.shortcut)).toBeNull();
  });


});

/**
 * G12 — the composer may never be the anonymous control.
 *
 * The visible `<label for>` is the primary name, but it is a label on a
 * TEXTAREA and it loses its visible line on a short viewport, so the field
 * carries the same sentence as its own `aria-label`. One constant
 * (`askComposerLabel`), two readers: these assertions fail if either reader
 * stops rendering it, or if the two ever say different things.
 */
describe('AskComposer accessible name', () => {
  it('names the field from one constant in both request modes, label or no label', () => {
    for (const continuation of [false, true]) {
      cleanup();
      render(<AskComposer {...props({ continuation })} />);
      const name = askComposerLabel(continuation);
      const field = screen.getByRole('textbox', { name }) as HTMLTextAreaElement;
      // Reader one: the visible label, pointing at this field.
      const label = screen.getByText(name);
      expect(label.tagName).toBe('LABEL');
      expect(label.getAttribute('for')).toBe(field.id);
      // Reader two: the field's own name, which survives the label leaving the tree.
      expect(field.getAttribute('aria-label')).toBe(name);
      label.remove();
      expect(screen.getByRole('textbox', { name })).toBe(field);
    }
  });
});

 it('exposes the existing disabled reason to hover and keyboard focus without repeating its paragraph', () => {
  const input = props({ text: 'warmer', disabledReason: ASK_COPY.noSource, reasonId: 'photo-needed' });
  const mounted = render(<><p id="photo-needed">{ASK_COPY.noSource}</p><AskComposer {...input} /></>);
  const send = screen.getByRole('button', { name: ASK_COPY.submit });
  expect(send.getAttribute('title')).toBeNull();
  expect(send.getAttribute('aria-describedby')).toBe('photo-needed');
  expect(send.parentElement?.tabIndex).toBe(0);
  expect(screen.getAllByText(ASK_COPY.noSource)).toHaveLength(1);
  fireEvent.click(send);
  expect(input.onSubmit).not.toHaveBeenCalled();
  mounted.rerender(<AskComposer {...input} canSubmit disabledReason={null} reasonId={undefined} />);
  const ready = screen.getByRole('button', { name: ASK_COPY.submit });
  expect(ready.parentElement?.tabIndex).toBe(-1);
  expect(ready.getAttribute('title')).toBeNull();
});

it('keeps the request composer focused on words and send', () => {
  render(<AskComposer {...props()} />);
  expect(screen.getAllByRole('button')).toHaveLength(1);
});

describe('AskComposer reference image attachment', () => {
  const pngHeader = (width: number, height: number): BlobPart => {
    const bytes = new Uint8Array(24);
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    new DataView(bytes.buffer).setUint32(16, width);
    new DataView(bytes.buffer).setUint32(20, height);
    return bytes;
  };
  const png = (name: string, width = 640, height = 320) => new File([pngHeader(width, height)], name, { type: 'image/png' });
  const pill = () => document.querySelector<HTMLElement>('[data-ask-reference-pill="true"]');
  const pills = () => document.querySelectorAll('[data-ask-reference-pill="true"]').length;
  const unusedLine = () => document.querySelector<HTMLElement>('[data-ask-reference-unused="true"]');
  const unreadableLine = () => document.querySelector<HTMLElement>('[data-ask-reference-unreadable="true"]');
  const fileInput = () => document.querySelector<HTMLInputElement>('input[type="file"][accept="image/*"]')!;
  const pick = (file: File) => {
    const input = fileInput();
    Object.defineProperty(input, 'files', { configurable: true, value: [file] });
    fireEvent.change(input);
  };
  const remove = () => fireEvent.click(screen.getByRole('button', { name: ASK_REFERENCE_ATTACHMENT_COPY.remove(pill()!.querySelector('[title]')!.getAttribute('title')!) }));
  function dropEvent(target: Element, dataTransfer: Partial<DataTransfer>) {
    const event = createEvent.drop(target, { dataTransfer });
    fireEvent(target, event);
    return event;
  }

  afterEach(() => {
    act(() => useEditorStore.setState({ document: null }));
    resetAskReferenceAttachmentState();
    vi.unstubAllGlobals();
  });

  it('offers a focusable attach button and stages exactly one image from pick, paste or drop, refusing link drops without fetching', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    render(<AskComposer {...props({ documentId: 'doc-1' })} />);
    const button = screen.getByRole('button', { name: ASK_COMPOSER_COPY.addImage });
    expect(button.tabIndex).toBeGreaterThanOrEqual(0);
    button.focus();
    expect(document.activeElement).toBe(button);
    expect(button.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');

    pick(png('northwind-badge.png'));
    await waitFor(() => expect(pill()).not.toBeNull());
    // The attachment shows as a thumbnail named by its file, with its name and pixel size beside it.
    expect(pill()!.querySelector('[data-ask-reference-thumbnail]')!.getAttribute('title')).toBe('northwind-badge.png');
    expect(pill()!.textContent).toContain('northwind-badge.png');
    expect(pill()!.textContent).toContain(dimensionText(640, 320, ''));
    expect(pills()).toBe(1);
    remove();
    expect(pill()).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('textbox'));

    const field = screen.getByRole('textbox');
    const textPaste = createEvent.paste(field, { clipboardData: { files: [], items: [], types: ['text/plain'], getData: () => 'warmer' } });
    fireEvent(field, textPaste);
    expect(textPaste.defaultPrevented).toBe(false);
    const imagePaste = createEvent.paste(field, { clipboardData: { files: [png('pasted.png')], items: [], types: ['Files'], getData: () => '' } });
    fireEvent(field, imagePaste);
    expect(imagePaste.defaultPrevented).toBe(true);
    await waitFor(() => expect(pill()?.textContent).toContain('pasted.png'));
    expect(pills()).toBe(1);
    remove();

    const form = field.closest('form')!;
    const drop = dropEvent(form, { files: [png('dropped.png'), png('second.png')] as unknown as FileList, items: [] as unknown as DataTransferItemList, types: ['Files'], getData: () => '' });
    expect(drop.defaultPrevented).toBe(true);
    await waitFor(() => expect(pill()?.textContent).toContain('dropped.png'));
    expect(pills()).toBe(1);
    remove();

    const getData = vi.fn(() => 'https://example.com/logo.png');
    const linkDrop = dropEvent(form, { files: [] as unknown as FileList, items: [] as unknown as DataTransferItemList, types: ['text/uri-list'], getData });
    expect(linkDrop.defaultPrevented).toBe(true);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(pills()).toBe(0);
    expect(getData).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('clears the pill once the engine takes the image for the sent words, with no unused line', async () => {
    const onSubmit = vi.fn();
    render(<AskComposer {...props({ documentId: 'doc-1', text: 'Place our logo', canSubmit: true, onSubmit })} />);
    pick(png('northwind-badge.png'));
    await waitFor(() => expect(pill()).not.toBeNull());
    vi.useFakeTimers();
    try {
      fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
      expect(onSubmit).toHaveBeenCalledTimes(1);
      // Until something takes it, the image stays where the person can see and remove it.
      expect(pill()).not.toBeNull();
      act(() => { expect(takeAskReference('doc-1', 'Place our logo')?.name).toBe('northwind-badge.png'); });
      expect(pill()).toBeNull();
      act(() => { vi.advanceTimersByTime(ASK_REFERENCE_UNUSED_AFTER_MS + 10); });
      expect(unusedLine()).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it('keeps the pill and says the image is used only by the engine when a send is answered without it', async () => {
    const onSubmit = vi.fn();
    const mounted = render(<AskComposer {...props({ documentId: 'doc-1', text: 'Place our logo', canSubmit: true, onSubmit })} />);
    pick(png('northwind-badge.png'));
    await waitFor(() => expect(pill()).not.toBeNull());
    vi.useFakeTimers();
    try {
      fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
      expect(unusedLine()).toBeNull();
      // Answered on the device: nothing takes the image.
      act(() => { vi.advanceTimersByTime(ASK_REFERENCE_UNUSED_AFTER_MS + 10); });
      expect(pill()?.querySelector('[title]')?.getAttribute('title')).toBe('northwind-badge.png');
      expect(unusedLine()?.textContent).toBe(ASK_REFERENCE_ATTACHMENT_COPY.unused);
      // The next send carries the kept image for its own words, and the line waits again.
      mounted.rerender(<AskComposer {...props({ documentId: 'doc-1', text: 'Put our logo on the bag', canSubmit: true, onSubmit })} />);
      fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
      expect(unusedLine()).toBeNull();
      expect(peekAskReference('doc-1', 'Place our logo')).toBeNull();
      expect(peekAskReference('doc-1', 'Put our logo on the bag')?.name).toBe('northwind-badge.png');
      remove();
      expect(peekAskReference('doc-1', 'Put our logo on the bag')).toBeNull();
      act(() => { vi.advanceTimersByTime(ASK_REFERENCE_UNUSED_AFTER_MS + 10); });
      expect(pill()).toBeNull();
      expect(unusedLine()).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it('names a file it cannot read as an image in one line instead of dropping it silently', async () => {
    render(<AskComposer {...props({ documentId: 'doc-1' })} />);
    pick(new File([], 'broken-logo.png', { type: 'image/png' }));
    await waitFor(() => expect(unreadableLine()).not.toBeNull());
    expect(unreadableLine()!.textContent).toBe(ASK_REFERENCE_ATTACHMENT_COPY.unreadable('broken-logo.png'));
    expect(pill()).toBeNull();
    pick(png('northwind-badge.png'));
    await waitFor(() => expect(pill()).not.toBeNull());
    expect(unreadableLine()).toBeNull();
  });

  it('drops the attachment when the open photo changes', async () => {
    const mounted = render(<AskComposer {...props({ documentId: 'doc-1' })} />);
    pick(png('logo.png'));
    await waitFor(() => expect(pill()).not.toBeNull());
    mounted.rerender(<AskComposer {...props({ documentId: 'doc-2' })} />);
    expect(pill()).toBeNull();
    mounted.rerender(<AskComposer {...props({ documentId: 'doc-1' })} />);
    expect(pill()).toBeNull();
    mounted.unmount();

    const one = createBlankDocument(8, 8, 'One');
    act(() => useEditorStore.setState({ document: one }));
    render(<AskComposer {...props()} />);
    pick(png('logo.png'));
    await waitFor(() => expect(pill()).not.toBeNull());
    act(() => useEditorStore.setState({ document: createBlankDocument(8, 8, 'Two') }));
    expect(pill()).toBeNull();
    act(() => useEditorStore.setState({ document: one }));
    expect(pill()).toBeNull();
  });
});

describe('AskComposer reference thumbnail and drop light', () => {
  const png = (name: string) => new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 8, 0, 0, 0, 4])], name, { type: 'image/png' });
  const pick = (file: File) => {
    const input = document.querySelector<HTMLInputElement>('input[type="file"][accept="image/*"]')!;
    Object.defineProperty(input, 'files', { configurable: true, value: [file] });
    fireEvent.change(input);
  };
  const thumbnail = () => document.querySelector<HTMLImageElement>('[data-ask-reference-thumbnail] img');
  const surface = () => document.querySelector<HTMLElement>('[data-ask-composer-surface]')!;
  const transfer = (items: Array<{ kind: string; type: string }>) => ({ items, files: [], types: items.map(item => item.kind === 'file' ? 'Files' : item.type) }) as unknown as DataTransfer;

  afterEach(() => {
    resetAskReferenceAttachmentState();
    Reflect.deleteProperty(URL, 'createObjectURL');
    Reflect.deleteProperty(URL, 'revokeObjectURL');
  });

  it('shows the staged file as a 28 px thumbnail from an object URL and revokes it on remove and unmount', async () => {
    let made = 0;
    const create = vi.fn((_file: Blob) => `blob:ask-reference-${++made}`);
    const revoke = vi.fn((_url: string) => undefined);
    // The test DOM has no object URLs; these stand in for the browser's.
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke });
    const mounted = render(<AskComposer {...props({ documentId: 'doc-1' })} />);
    const logo = png('northwind-badge.png');
    pick(logo);
    await waitFor(() => expect(thumbnail()).not.toBeNull());
    expect(create).toHaveBeenCalledWith(logo);
    expect(thumbnail()!.getAttribute('src')).toBe('blob:ask-reference-1');
    expect(thumbnail()!.alt).toBe('northwind-badge.png');
    expect(thumbnail()!.parentElement!.className).toContain('h-9 w-9');
    // Inner radius (8px token) nests inside the 10px pill with its 2px padding.
    expect(thumbnail()!.parentElement!.className.split(/\s+/u)).toContain('rounded');
    expect(thumbnail()!.parentElement!.getAttribute('title')).toBe('northwind-badge.png');
    expect(document.querySelector('[data-ask-reference-remove]')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: ASK_REFERENCE_ATTACHMENT_COPY.remove('northwind-badge.png') }));
    expect(revoke).toHaveBeenCalledWith('blob:ask-reference-1');
    expect(thumbnail()).toBeNull();

    pick(png('second.png'));
    await waitFor(() => expect(thumbnail()?.getAttribute('src')).toBe('blob:ask-reference-2'));
    mounted.unmount();
    expect(revoke).toHaveBeenCalledWith('blob:ask-reference-2');
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('lights the surface, with its own drop look, only while an image file is dragged over the composer', () => {
    render(<AskComposer {...props({ documentId: 'doc-1' })} />);
    const form = screen.getByRole('textbox').closest('form')!;
    fireEvent.dragOver(form, { dataTransfer: transfer([{ kind: 'string', type: 'text/uri-list' }]) });
    expect(surface().hasAttribute('data-ask-composer-drop')).toBe(false);
    fireEvent.dragOver(form, { dataTransfer: transfer([{ kind: 'file', type: 'application/pdf' }]) });
    expect(surface().hasAttribute('data-ask-composer-drop')).toBe(false);
    const image = transfer([{ kind: 'file', type: 'image/png' }]);
    fireEvent.dragEnter(form, { dataTransfer: image });
    expect(surface().getAttribute('data-ask-composer-drop')).toBe('true');
    // The drop has its own look (dashed edge and a line), distinct from the focus glow the field usually has.
    // The dashed edge is always drawn, transparent; the drop attribute colours it so it fades in over swap.
    expect(surface().className).toContain('outline-dashed');
    expect(surface().className).toContain('data-[ask-composer-drop=true]:outline-ask');
    expect(surface().className).not.toMatch(/(^|\s)shadow-\[0_0_0_1px_var\(--ask\)/);
    expect(document.querySelector('[data-ask-composer-drop-label]')?.textContent).toBe(ASK_REFERENCE_ATTACHMENT_COPY.dropHere);
    // Moving onto the field inside the form keeps the light; leaving the form clears it.
    fireEvent.dragEnter(screen.getByRole('textbox'), { dataTransfer: image });
    fireEvent.dragLeave(form, { dataTransfer: image });
    expect(surface().getAttribute('data-ask-composer-drop')).toBe('true');
    fireEvent.dragLeave(screen.getByRole('textbox'), { dataTransfer: image });
    expect(surface().hasAttribute('data-ask-composer-drop')).toBe(false);
    fireEvent.dragOver(form, { dataTransfer: transfer([{ kind: 'file', type: 'image/jpeg' }]) });
    expect(surface().getAttribute('data-ask-composer-drop')).toBe('true');
    fireEvent.drop(form, { dataTransfer: { ...transfer([]), files: [] } });
    expect(surface().hasAttribute('data-ask-composer-drop')).toBe(false);
    expect(surface().className).toContain('outline-transparent');
    expect(document.querySelector('[data-ask-composer-drop-label]')).toBeNull();
  });

  it('shows no key caps in or beside the box, empty or with words', () => {
    const view = render(<AskComposer {...props({ documentId: 'doc-1', requestHistory: ['warmer'] })} />);
    const caps = () => document.querySelectorAll('[data-ask-composer-surface] kbd').length;
    expect(caps()).toBe(0);
    view.rerender(<AskComposer {...props({ documentId: 'doc-1', requestHistory: ['warmer'], text: 'make the mug warmer' })} />);
    expect(caps()).toBe(0);
  });
});

describe('AskComposer keys', () => {
  const field = () => document.querySelector<HTMLTextAreaElement>('textarea[data-ask-composer]')!;
  // As Ask mounts them: Brush is the one mode button; there is no Point button to arm.
  const tools = <div data-ask-area-tools="true"><button type="button" data-ask-area-tool="brush">Brush</button></div>;

  // The test DOM lays nothing out; the composer only acts on a field that is on screen.
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue({ length: 1 } as unknown as DOMRectList);
    act(() => useEditorStore.setState({ hubOpen: false }));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetAskAreaState();
    resetAskComposerOpenFocus();
    publishCanvasDraftPresence(false);
    act(() => useEditorStore.setState({ document: null, hubOpen: false }));
    document.body.innerHTML = '';
  });

  it("puts the caret in the field on '/' only from a target that takes no typing", () => {
    render(<><button type="button">Canvas</button><input aria-label="Name" /><AskComposer {...props()} /></>);
    const plain = screen.getByRole('button', { name: 'Canvas' });
    plain.focus();
    expect(fireEvent.keyDown(plain, { key: '/' })).toBe(false);
    expect(document.activeElement).toBe(field());

    const other = screen.getByRole('textbox', { name: 'Name' });
    other.focus();
    expect(fireEvent.keyDown(other, { key: '/' })).toBe(true);
    expect(document.activeElement).toBe(other);

    plain.focus();
    for (const modifier of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }]) {
      fireEvent.keyDown(plain, { key: '/', ...modifier });
      expect(document.activeElement, JSON.stringify(modifier)).toBe(plain);
    }
    fireEvent.keyDown(plain, { key: '/', keyCode: 229 });
    expect(document.activeElement).toBe(plain);
  });

  it("leaves '/' alone while a dialog or menu is open, or the hub is showing", () => {
    render(<><button type="button">Canvas</button><AskComposer {...props()} /></>);
    const plain = screen.getByRole('button', { name: 'Canvas' });
    const menu = document.createElement('div');
    menu.setAttribute('role', 'menu');
    document.body.appendChild(menu);
    plain.focus();
    fireEvent.keyDown(plain, { key: '/' });
    expect(document.activeElement).toBe(plain);
    menu.remove();
    act(() => useEditorStore.setState({ hubOpen: true }));
    fireEvent.keyDown(plain, { key: '/' });
    expect(document.activeElement).toBe(plain);
    act(() => useEditorStore.setState({ hubOpen: false }));
    fireEvent.keyDown(plain, { key: '/' });
    expect(document.activeElement).toBe(field());
  });

  it("prefers a live '#general-image-direction' field on '/', and falls back when disabled or hidden", () => {
    const rendered = render(<><button type="button">Canvas</button><input id="general-image-direction" aria-label="Engine direction" /><AskComposer {...props()} /></>);
    const plain = screen.getByRole('button', { name: 'Canvas' });
    const direction = screen.getByLabelText('Engine direction') as HTMLInputElement;
    plain.focus();
    expect(fireEvent.keyDown(plain, { key: '/' })).toBe(false);
    expect(document.activeElement).toBe(direction);

    // Disabled or hidden direction inputs fall back to Ask's composer.
    direction.disabled = true;
    plain.focus();
    fireEvent.keyDown(plain, { key: '/' });
    expect(document.activeElement).toBe(field());

    direction.disabled = false;
    direction.hidden = true;
    plain.focus();
    fireEvent.keyDown(plain, { key: '/' });
    expect(document.activeElement).toBe(field());

    rendered.rerender(<><button type="button">Canvas</button><AskComposer {...props()} /></>);
    plain.focus();
    fireEvent.keyDown(plain, { key: '/' });
    expect(document.activeElement).toBe(field());
  });

  it('toggles the hover outlines and Brush by chord from inside the field without touching the words', () => {
    const input = props({ text: 'make it warmer', areaTools: tools });
    render(<AskComposer {...input} />);
    field().focus();
    expect(getAskAreaRawState().liveHoverOutlines).toBe(true);
    // The Point chord shows or hides the outline under the pointer (the shortcuts sheet's promise); it arms no mode.
    expect(fireEvent.keyDown(field(), { key: 'O', code: 'KeyO', metaKey: true, shiftKey: true })).toBe(false);
    expect(getAskAreaRawState()).toMatchObject({ liveHoverOutlines: false, toolMode: 'idle' });
    fireEvent.keyDown(field(), { key: 'O', code: 'KeyO', metaKey: true, shiftKey: true });
    expect(getAskAreaRawState().liveHoverOutlines).toBe(true);
    fireEvent.keyDown(field(), { key: 'B', code: 'KeyB', ctrlKey: true, shiftKey: true });
    expect(getAskAreaRawState().toolMode).toBe('brush');
    fireEvent.keyDown(field(), { key: 'O', code: 'KeyO', ctrlKey: true, shiftKey: true });
    expect(getAskAreaRawState()).toMatchObject({ liveHoverOutlines: false, toolMode: 'brush' });
    // The Project Hub chord and Alt chords are not the area tools.
    fireEvent.keyDown(field(), { key: 'P', code: 'KeyP', metaKey: true, shiftKey: true });
    fireEvent.keyDown(field(), { key: 'B', code: 'KeyB', metaKey: true, shiftKey: true, altKey: true });
    expect(getAskAreaRawState().toolMode).toBe('brush');
    expect(input.onChange).not.toHaveBeenCalled();
    expect(input.onSubmit).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(field());
  });

  it('toggles by chord from elsewhere in the Ask panel, and never when the tools are absent or disabled', () => {
    const mounted = render(<section data-ask-experience="true"><button type="button">Chip</button><AskComposer {...props({ areaTools: tools })} /></section>);
    const chip = screen.getByRole('button', { name: 'Chip' });
    fireEvent.keyDown(chip, { key: 'B', code: 'KeyB', metaKey: true, shiftKey: true });
    expect(getAskAreaRawState().toolMode).toBe('brush');
    // Outside the panel the chord is not Ask's.
    const outside = document.createElement('button');
    document.body.appendChild(outside);
    fireEvent.keyDown(outside, { key: 'B', code: 'KeyB', metaKey: true, shiftKey: true });
    expect(getAskAreaRawState().toolMode).toBe('brush');
    fireEvent.keyDown(chip, { key: 'B', code: 'KeyB', metaKey: true, shiftKey: true });
    expect(getAskAreaRawState().toolMode).toBe('idle');
    mounted.rerender(<section data-ask-experience="true"><AskComposer {...props({ areaTools: <button type="button" data-ask-area-tool="brush" disabled>Brush</button> })} /></section>);
    fireEvent.keyDown(field(), { key: 'B', code: 'KeyB', metaKey: true, shiftKey: true });
    expect(getAskAreaRawState().toolMode).toBe('idle');
    // The real tools are aria-disabled (so their tooltip can say why), never native disabled.
    mounted.rerender(<section data-ask-experience="true"><AskComposer {...props({ areaTools: <button type="button" data-ask-area-tool="brush" aria-disabled="true">Brush</button> })} /></section>);
    fireEvent.keyDown(field(), { key: 'B', code: 'KeyB', metaKey: true, shiftKey: true });
    expect(getAskAreaRawState().toolMode).toBe('idle');
    // With no photo (no area tools) the outlines chord does nothing either.
    mounted.rerender(<section data-ask-experience="true"><AskComposer {...props()} /></section>);
    fireEvent.keyDown(field(), { key: 'O', code: 'KeyO', metaKey: true, shiftKey: true });
    expect(getAskAreaRawState().liveHoverOutlines).toBe(true);
  });

  it('puts the caret in the field once when a photo opens from nothing', async () => {
    resetAskComposerOpenFocus();
    render(<AskComposer {...props()} />);
    expect(document.activeElement).toBe(document.body);
    // The focus is marked as opening navigation, so Ask does not treat it as the person asking to prepare pixels.
    const marked: boolean[] = [];
    field().addEventListener('focus', () => marked.push(field().hasAttribute('data-workspace-opening-focus')));
    act(() => useEditorStore.setState({ document: createBlankDocument(8, 8, 'Opened') }));
    await waitFor(() => expect(document.activeElement).toBe(field()));
    expect(marked).toEqual([true]);
    expect(field().hasAttribute('data-workspace-opening-focus')).toBe(false);
    field().blur();
    // Switching to another open photo is not an opening.
    act(() => useEditorStore.setState({ document: createBlankDocument(8, 8, 'Second') }));
    await act(async () => { await new Promise(resolve => requestAnimationFrame(resolve)); });
    expect(document.activeElement).toBe(document.body);
  });

  it('counts a photo that brought the composer in as just opened, once', async () => {
    resetAskComposerOpenFocus();
    act(() => useEditorStore.setState({ document: createBlankDocument(8, 8, 'Opened') }));
    const mounted = render(<AskComposer {...props()} />);
    await waitFor(() => expect(document.activeElement).toBe(field()));
    field().blur();
    mounted.unmount();
    render(<AskComposer {...props()} />);
    await act(async () => { await new Promise(resolve => requestAnimationFrame(resolve)); });
    expect(document.activeElement).toBe(document.body);
  });

  it('never takes focus on open from something the person focused, during a draft, under the hub or late', async () => {
    const frame = () => act(async () => { await new Promise(resolve => requestAnimationFrame(resolve)); });
    render(<><button type="button">Chosen</button><AskComposer {...props()} /></>);
    screen.getByRole('button', { name: 'Chosen' }).focus();
    act(() => useEditorStore.setState({ document: createBlankDocument(8, 8, 'One') }));
    await frame();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Chosen' }));

    (document.activeElement as HTMLElement).blur();
    act(() => useEditorStore.setState({ document: null }));
    publishCanvasDraftPresence(true);
    act(() => useEditorStore.setState({ document: createBlankDocument(8, 8, 'Two') }));
    await frame();
    expect(document.activeElement).toBe(document.body);
    publishCanvasDraftPresence(false);

    act(() => useEditorStore.setState({ document: null }));
    act(() => useEditorStore.setState({ document: createBlankDocument(8, 8, 'Three'), hubOpen: true }));
    await frame();
    expect(document.activeElement).toBe(document.body);
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + ASK_OPEN_FOCUS_MS + 1);
    act(() => useEditorStore.setState({ hubOpen: false }));
    await frame();
    expect(document.activeElement).toBe(document.body);
    vi.restoreAllMocks();
  });
});

/** E1-1: one raised surface; coral only when there is something to send. */
describe('AskComposer surface', () => {
  it('Ideas with its list open and Add image with an image added wear Brush’s on-look', () => {
    onTestFinished(() => resetAskReferenceAttachmentState());
    const lit = ASK_TOOL_ON_CLASS;
    const seen = () => ['[data-ask-composer-ideas]', '[data-ask-attach-reference]'].map(name => document.querySelector(name)!.className.includes(lit));
    const mounted = render(<AskComposer {...props({ documentId: 'doc-1', onIdeas: vi.fn() })} />);
    expect(seen()).toEqual([false, false]);
    mounted.rerender(<AskComposer {...props({ documentId: 'doc-1', onIdeas: vi.fn(), listOpen: true })} />);
    expect(seen()).toEqual([true, false]);
    act(() => stageAskReference('doc-1', { file: new File(['x'], 'logo.png', { type: 'image/png' }), name: 'logo.png', width: 4, height: 4 }));
    mounted.rerender(<AskComposer {...props({ documentId: 'doc-1', onIdeas: vi.fn() })} />);
    expect(seen()).toEqual([false, true]);
  });

  const sendButton = () => screen.getByRole('button', { name: ASK_COPY.submit }) as HTMLButtonElement;

  it('asks its question in the field and keeps the label for assistive technology only', () => {
    for (const continuation of [false, true]) {
      cleanup();
      render(<AskComposer {...props({ continuation })} />);
      const name = askComposerLabel(continuation);
      expect((screen.getByRole('textbox') as HTMLTextAreaElement).placeholder).toBe(ASK_COMPOSER_COPY.placeholder);
      expect(screen.getByText(name).className).toContain('sr-only');
    }
  });

  it('draws the send button as a quiet ghost while the field is empty', () => {
    render(<AskComposer {...props({ canSubmit: true })} />);
    const send = sendButton();
    expect(send.className).not.toContain('bg-ask-action');
    expect(send.className).toContain('rounded-full');
    expect(send.className).toContain('h-7');
    expect(send.closest('[data-ask-composer-surface]')).not.toBeNull();
  });

  it('lights exactly one coral control once there are words to send', () => {
    render(<AskComposer {...props({ text: 'warmer', canSubmit: true })} />);
    const surface = document.querySelector('[data-ask-composer-surface]')!;
    expect(sendButton().className).toContain('bg-ask-action');
    expect(surface.querySelectorAll('[class*="bg-ask-action"]').length).toBe(1);
  });

  it('keeps the send button neutral beside another primary action', () => {
    render(<AskComposer {...props({ text: 'warmer', canSubmit: true, primary: false })} />);
    expect(sendButton().className).not.toContain('bg-ask-action');
  });

  it('puts the attach control inside the surface with the field', () => {
    act(() => useEditorStore.setState({ document: createBlankDocument(8, 8, 'Surface') }));
    render(<AskComposer {...props()} />);
    const surface = document.querySelector('[data-ask-composer-surface]')!;
    expect(surface.contains(screen.getByRole('textbox'))).toBe(true);
    expect(surface.querySelector('[data-ask-attach-reference]')).not.toBeNull();
  });

  it('moves the new-line hint into the send tooltip', () => {
    expect(askSendTooltip('Send (Cmd+Enter)')).toContain(`${shortcutGlyphLabel('Shift+Enter')} for a new line`);
  });

  it('sizes Ask controls for a fine pointer and keeps the 44 px floor for touch', () => {
    for (const cls of [ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS]) {
      expect(cls).toContain('min-h-7');
      expect(cls).toContain('[@media(pointer:coarse)]:min-h-11');
      expect(cls.split(/\s+/)).not.toContain('min-h-11');
    }
  });
});

describe('AskComposer alive controls', () => {
  const realAnimate = (SVGElement.prototype as { animate?: unknown }).animate;
  const realMatchMedia = window.matchMedia;
  afterEach(() => {
    (SVGElement.prototype as { animate?: unknown }).animate = realAnimate;
    window.matchMedia = realMatchMedia;
  });
  const reduced = (on: boolean) => { window.matchMedia = ((query: string) => ({ matches: on && query.includes('reduce'), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as unknown as typeof window.matchMedia; };

  it('draws the Send glyph as a decorative spark-tipped arrow', () => {
    render(<AskComposer {...props({ text: 'warmer', canSubmit: true })} />);
    const glyph = document.querySelector('[data-ask-send-glyph]')!;
    expect(glyph.getAttribute('aria-hidden')).toBe('true');
    expect(glyph.getAttribute('stroke-width')).toBe('1.5');
    expect(glyph.querySelectorAll('path')).toHaveLength(3);
    expect(glyph.querySelector('path[data-ask-send-spark]')!.getAttribute('stroke-width')).toBe('0.75');
    expect(screen.getByTestId('drive-ask-send').className).toContain('enabled:hover:-translate-y-px');
    expect(screen.getByTestId('drive-ask-send').className).toContain('motion-reduce:enabled:hover:translate-y-0');
  });

  it('launches the arrow for 200ms on send, and holds still under reduced motion', () => {
    const animate = vi.fn();
    (SVGElement.prototype as { animate?: unknown }).animate = animate;
    reduced(false);
    const input = props({ text: 'warmer', canSubmit: true });
    render(<AskComposer {...input} />);
    fireEvent.click(screen.getByTestId('drive-ask-send'));
    expect(input.onSubmit).toHaveBeenCalledTimes(1);
    expect(animate).toHaveBeenCalledTimes(1);
    expect(animate.mock.calls[0]![1]).toMatchObject({ duration: 200 });
    cleanup();
    animate.mockClear();
    reduced(true);
    const still = props({ text: 'warmer', canSubmit: true });
    render(<AskComposer {...still} />);
    fireEvent.click(screen.getByTestId('drive-ask-send'));
    expect(still.onSubmit).toHaveBeenCalledTimes(1);
    expect(animate).not.toHaveBeenCalled();
  });

  it('lights the surface focus ring in the Ask hue, and the energy edge only while a request runs', () => {
    render(<AskComposer {...props()} />);
    const surface = document.querySelector('[data-ask-composer-surface]')!;
    expect(surface.className).toContain('shadow-[0_0_0_1px_color-mix(in_srgb,var(--ask)_60%,transparent),0_0_0_4px_color-mix(in_srgb,var(--ask)_18%,transparent)]');
    expect(surface.querySelector('.energy-edge')).toBeNull();
    cleanup();
    render(<><EnergyMark view={energyView('working')} /><AskComposer {...props()} /></>);
    const live = document.querySelector('[data-ask-composer-surface]')!;
    const edge = live.querySelector('.energy-edge')!;
    expect(live.getAttribute('data-ask-composer-energy')).toBe('working');
    expect(edge.getAttribute('data-energy')).toBe('working');
    expect(edge.getAttribute('data-energy-shape')).toBe('frame');
    expect(edge.getAttribute('data-energy-size')).toBe('small');
  });
});

describe('AskComposer quiet box', () => {
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue({ length: 1 } as unknown as DOMRectList);
    act(() => useEditorStore.setState({ hubOpen: false }));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    resetAskComposerOpenFocus();
    publishCanvasDraftPresence(false);
    act(() => useEditorStore.setState({ document: null, hubOpen: false }));
    document.body.innerHTML = '';
  });

  function Harness(overrides: Partial<AskComposerProps> & { readonly initial?: string } = {}) {
    const [text, setText] = useState(overrides.initial ?? '');
    return <div data-ask-experience="true"><AskComposer {...props({ canSubmit: true, ...overrides, text, onChange: value => { overrides.onChange?.(value); setText(value); } })} /></div>;
  }
  const field = () => document.querySelector<HTMLTextAreaElement>('textarea[data-ask-composer]')!;

  it('puts a letter typed on the photo into the box, caret after it, and keeps it from the editor tool keys', () => {
    const toolKeys = vi.fn();
    window.addEventListener('keydown', toolKeys);
    try {
      render(<><div id="canvas-workspace" tabIndex={0} /><div id="layers"><button type="button">Layer</button></div><Harness /></>);
      const photo = document.getElementById('canvas-workspace')!;
      photo.focus();
      fireEvent.keyDown(photo, { key: 'w' });
      expect(field().value).toBe('w');
      expect(document.activeElement).toBe(field());
      expect(field().selectionStart).toBe(1);
      expect(toolKeys).not.toHaveBeenCalled();
      // Elsewhere in the editor a letter keeps its own meaning.
      fireEvent.keyDown(screen.getByRole('button', { name: 'Layer' }), { key: 'b' });
      expect(field().value).toBe('w');
      expect(toolKeys).toHaveBeenCalledOnce();
    } finally { window.removeEventListener('keydown', toolKeys); }
  });

  it('leaves the review keys to the draft while one is showing', () => {
    render(<><div id="canvas-workspace" tabIndex={0} /><Harness /></>);
    const photo = document.getElementById('canvas-workspace')!;
    act(() => publishCanvasDraftPresence(true));
    fireEvent.keyDown(photo, { key: 'k' });
    fireEvent.keyDown(photo, { key: ']' });
    expect(field().value).toBe('');
    fireEvent.keyDown(photo, { key: 'a' });
    expect(field().value).toBe('a');
  });

  it('keeps the draft on Enter in the empty box, and never sends an empty request', () => {
    const onKeepDraft = vi.fn(), onSubmit = vi.fn();
    render(<Harness onKeepDraft={onKeepDraft} onSubmit={onSubmit} draftArrivedAt={Date.now() - 1000} />);
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(onKeepDraft).toHaveBeenCalledOnce();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('refuses Enter-keeps with words, while composing, on repeat, while checking, with Before shown, and inside the arrival guard', () => {
    const cases: ReadonlyArray<readonly [string, Partial<AskComposerProps> & { readonly initial?: string }, Record<string, unknown>?]> = [
      ['words', { initial: 'warmer' }],
      ['repeat', {}, { repeat: true }],
      ['checking', { keepChecking: true }],
      ['before', { beforeShown: true }],
      ['guard', { draftArrivedAt: Date.now() }],
      ['composing keyCode', {}, { keyCode: 229 }],
    ];
    for (const [name, overrides, init] of cases) {
      cleanup();
      const onKeepDraft = vi.fn(), onSubmit = vi.fn();
      render(<Harness onKeepDraft={onKeepDraft} onSubmit={onSubmit} draftArrivedAt={Date.now() - 1000} {...overrides} />);
      fireEvent.keyDown(field(), { key: 'Enter', ...init });
      expect(onKeepDraft, name).not.toHaveBeenCalled();
      expect(onSubmit, name).toHaveBeenCalledTimes(name === 'words' ? 1 : 0);
    }
    cleanup();
    const onKeepDraft = vi.fn();
    render(<Harness onKeepDraft={onKeepDraft} draftArrivedAt={Date.now() - 1000} />);
    fireEvent.compositionStart(field());
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(onKeepDraft, 'composing').not.toHaveBeenCalled();
  });

  it('takes back a Keep that Enter just made with Cmd/Ctrl+Z in the still-empty box, once', () => {
    const onUndoKeep = vi.fn(), onKeepDraft = vi.fn();
    const view = render(<Harness onKeepDraft={onKeepDraft} onUndoKeep={onUndoKeep} draftArrivedAt={Date.now() - 1000} />);
    fireEvent.keyDown(field(), { key: 'z', metaKey: true });
    expect(onUndoKeep).not.toHaveBeenCalled();
    fireEvent.keyDown(field(), { key: 'Enter' });
    view.rerender(<Harness onKeepDraft={onKeepDraft} onUndoKeep={onUndoKeep} draftArrivedAt={null} />);
    fireEvent.keyDown(field(), { key: 'z', ctrlKey: true });
    expect(onUndoKeep).toHaveBeenCalledOnce();
    fireEvent.keyDown(field(), { key: 'z', ctrlKey: true });
    expect(onUndoKeep).toHaveBeenCalledOnce();
  });

  it('takes the empty box\'s placeholder from its caller, and keeps the draft placeholders once a draft is shown', () => {
    const view = render(<Harness placeholder="Describe a change for all 46 photos" />);
    expect(field().placeholder).toBe('Describe a change for all 46 photos');
    view.rerender(<Harness placeholder="Describe a change for all 46 photos" onKeepDraft={vi.fn()} draftArrivedAt={Date.now() - 1000} keepChecking />);
    expect(field().placeholder).toBe(ASK_COMPOSER_COPY.placeholderDraft);
  });

  it('opens the list on Down Arrow in the empty box and closes it on the first Escape', () => {
    const onListKey = vi.fn(), bubble = vi.fn();
    const view = render(<div onKeyDown={bubble}><Harness onListKey={onListKey} /></div>);
    fireEvent.keyDown(field(), { key: 'ArrowDown' });
    expect(onListKey).toHaveBeenCalledWith('down');
    view.rerender(<div onKeyDown={bubble}><Harness onListKey={onListKey} listOpen initial="whi" /></div>);
    fireEvent.keyDown(field(), { key: 'Escape' });
    expect(onListKey).toHaveBeenLastCalledWith('escape');
    expect(bubble).not.toHaveBeenCalled();
  });

  it('says Enter keeps only while it would, and reports the same to the Keep button once the arrival guard ends', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const onEnterKeepsChange = vi.fn();
    const view = render(<Harness onKeepDraft={vi.fn()} draftArrivedAt={Date.now()} onEnterKeepsChange={onEnterKeepsChange} />);
    expect(field().placeholder).toBe(ASK_COMPOSER_COPY.placeholderKeepable);
    fireEvent.focus(field());
    expect(onEnterKeepsChange).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(400); });
    expect(onEnterKeepsChange).toHaveBeenLastCalledWith(true);
    view.rerender(<Harness onKeepDraft={vi.fn()} draftArrivedAt={Date.now() - 1000} keepChecking onEnterKeepsChange={onEnterKeepsChange} />);
    expect(field().placeholder).toBe(ASK_COMPOSER_COPY.placeholderDraft);
    expect(onEnterKeepsChange).toHaveBeenLastCalledWith(false);
  });

  it('puts Ideas first in the tool row and calls it', () => {
    const onIdeas = vi.fn();
    render(<Harness onIdeas={onIdeas} documentId="doc-1" areaTools={<button type="button">Brush</button>} />);
    const row = document.querySelector('[data-ask-composer-tools]')!;
    expect([...row.querySelectorAll('button')].map(button => button.getAttribute('aria-label') ?? button.textContent)).toEqual([ASK_COMPOSER_COPY.ideas, ASK_COMPOSER_COPY.addImage, 'Brush', ASK_COPY.submit]);
    fireEvent.click(screen.getByRole('button', { name: ASK_COMPOSER_COPY.ideas }));
    expect(onIdeas).toHaveBeenCalledOnce();
  });
});
