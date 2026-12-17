// @vitest-environment jsdom
import { TooltipProvider } from '@/ui/primitives';
import { type ReactElement } from 'react';
import { act, cleanup, fireEvent, render as renderUnwrapped } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AskComposer, resetAskComposerOpenFocus, type AskComposerProps } from './AskComposer';
import { ASK_COMPOSER_REST_EXAMPLE_MS, ASK_COMPOSER_REST_LABEL_MS, resetAskComposerRest } from './AskComposerRest';
import { ASK_COPY, askComposerLabel } from './askCopy';
import { ASK_COMPOSER_REST_COPY } from './askComposerRestCopy';

function render(element: ReactElement) { return renderUnwrapped(element, { wrapper: TooltipProvider }); }

function props(overrides: Partial<AskComposerProps> = {}): AskComposerProps {
  return { text: '', continuation: false, requestHistory: [], requestSessionId: 'session', submitLabel: ASK_COPY.submit, canSubmit: true,
    disabledReason: null, onChange: vi.fn(), onSubmit: vi.fn(), onClear: vi.fn(),
    composing: false, onCompositionChange: vi.fn(), documentId: null, ...overrides };
}

const field = () => document.querySelector<HTMLTextAreaElement>('textarea[data-ask-composer]')!;
const shown = () => document.querySelector('[data-ask-composer-rest-line]')?.getAttribute('data-ask-composer-rest-line') ?? null;
const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

function mockReducedMotion(reduce: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: reduce && query.includes('reduce'), media: query,
    addEventListener: () => undefined, removeEventListener: () => undefined }));
}

beforeEach(() => { vi.useFakeTimers(); resetAskComposerRest(); });
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  resetAskComposerOpenFocus();
});

describe('AskComposerRest', () => {
  it('runs one pass of examples, then rests on the label', () => {
    render(<AskComposer {...props()} />);
    const label = askComposerLabel(false);
    expect(shown()).toBe(label);
    expect(document.querySelector('[data-ask-composer-rest]')?.getAttribute('aria-hidden')).toBe('true');
    expect(field().placeholder).toBe(label);
    expect(field().className).toContain('placeholder:text-transparent');
    advance(ASK_COMPOSER_REST_LABEL_MS);
    expect(shown()).toBe(ASK_COMPOSER_REST_COPY.tryExample('Make it warmer'));
    advance(ASK_COMPOSER_REST_EXAMPLE_MS);
    expect(shown()).toBe(ASK_COMPOSER_REST_COPY.tryExample('Increase contrast'));
    advance(ASK_COMPOSER_REST_EXAMPLE_MS);
    expect(shown()).toBe(ASK_COMPOSER_REST_COPY.tryExample('golden hour'));
    advance(ASK_COMPOSER_REST_EXAMPLE_MS);
    expect(shown()).toBe(label);
    advance(ASK_COMPOSER_REST_LABEL_MS * 4);
    expect(shown()).toBe(label);
  });

  it('starts again after a send', () => {
    const view = render(<AskComposer {...props()} />);
    advance(ASK_COMPOSER_REST_LABEL_MS);
    for (let step = 0; step < 3; step += 1) advance(ASK_COMPOSER_REST_EXAMPLE_MS);
    expect(shown()).toBe(askComposerLabel(false));
    view.rerender(<AskComposer {...props({ requestHistory: ['warmer'], continuation: true })} />);
    advance(ASK_COMPOSER_REST_LABEL_MS);
    expect(shown()).toBe(ASK_COMPOSER_REST_COPY.tryExample('Make it warmer'));
  });

  it('shows only the label under reduced motion', () => {
    mockReducedMotion(true);
    render(<AskComposer {...props()} />);
    advance(ASK_COMPOSER_REST_LABEL_MS + ASK_COMPOSER_REST_EXAMPLE_MS);
    expect(shown()).toBe(askComposerLabel(false));
    fireEvent.keyDown(field(), { key: 'ArrowRight' });
    expect(document.querySelector('[data-ask-composer-rest-key]')).toBeNull();
  });

  it('pauses while the page is hidden', () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    render(<AskComposer {...props()} />);
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    advance(ASK_COMPOSER_REST_LABEL_MS * 2);
    expect(shown()).toBe(askComposerLabel(false));
    visibility.mockReturnValue('visible');
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    advance(ASK_COMPOSER_REST_LABEL_MS);
    expect(shown()).toBe(ASK_COMPOSER_REST_COPY.tryExample('Make it warmer'));
    visibility.mockRestore();
  });

  it('is gone while the box has words', () => {
    render(<AskComposer {...props({ text: 'warmer' })} />);
    expect(document.querySelector('[data-ask-composer-rest]')).toBeNull();
    expect(field().className).not.toContain('placeholder:text-transparent');
  });

  it('writes the showing example on Right Arrow and does not send it', () => {
    const input = props();
    render(<AskComposer {...input} />);
    field().focus();
    fireEvent.keyDown(field(), { key: 'ArrowRight' });
    expect(input.onChange).not.toHaveBeenCalled();
    advance(ASK_COMPOSER_REST_LABEL_MS);
    expect(document.querySelector('[data-ask-composer-rest-key]')).not.toBeNull();
    expect(fireEvent.keyDown(field(), { key: 'ArrowRight' })).toBe(false);
    expect(input.onChange).toHaveBeenCalledWith('Make it warmer');
    expect(input.onSubmit).not.toHaveBeenCalled();
    fireEvent.keyDown(field(), { key: 'ArrowRight', shiftKey: true });
    expect(input.onChange).toHaveBeenCalledTimes(1);
  });

  it('shows the recall key while focused and the recalled request’s place', () => {
    const history = ['warmer', 'more contrast'];
    const view = render(<AskComposer {...props({ requestHistory: history })} />);
    const hint = document.querySelector('[data-ask-composer-recall-hint]')!;
    expect(hint.getAttribute('title')).toBe(ASK_COMPOSER_REST_COPY.recall);
    expect(hint.className).toContain('peer-focus:visible');
    const onChange = vi.fn();
    view.rerender(<AskComposer {...props({ requestHistory: history, onChange })} />);
    fireEvent.keyDown(field(), { key: 'ArrowUp' });
    expect(onChange).toHaveBeenLastCalledWith('more contrast');
    view.rerender(<AskComposer {...props({ requestHistory: history, onChange, text: 'more contrast' })} />);
    expect(document.querySelector('[data-ask-composer-recall-position]')?.textContent).toBe('2 / 2');
    expect(document.querySelector<HTMLElement>('[data-ask-composer-recall-hint]')?.style.visibility).toBe('hidden');
    fireEvent.keyDown(field(), { key: 'ArrowUp' });
    view.rerender(<AskComposer {...props({ requestHistory: history, onChange, text: 'warmer' })} />);
    expect(document.querySelector('[data-ask-composer-recall-position]')?.textContent).toBe('1 / 2');
    fireEvent.change(field(), { target: { value: 'warmer still' } });
    view.rerender(<AskComposer {...props({ requestHistory: history, onChange, text: 'warmer still' })} />);
    expect(document.querySelector('[data-ask-composer-recall-position]')).toBeNull();
  });
});
