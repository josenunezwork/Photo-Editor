// @vitest-environment jsdom
import { TooltipProvider } from '@/ui/primitives';
import { act, cleanup, fireEvent, render as renderUnwrapped, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { START_HELD_AFTER_STOP_MS } from '@/ui/primitives/startHeldAfterStop';
import { ASK_COPY } from './askCopy';
import { ASK_LIVE_LINE_COPY } from './askLiveLineCopy';
import { ASK_OFFER_COPY } from './askOfferCopy';
import { ASK_SEND_COPY } from './askSendCopy';
import { AskComposer, type AskComposerProps } from './AskComposer';
import { AskSendButton, type AskSendButtonProps } from './AskSendButton';

type AnimateCall = [Keyframe[], KeyframeAnimationOptions];
const animate = vi.fn((..._call: AnimateCall) => ({ cancel() {} }));
const realAnimate = (Element.prototype as { animate?: unknown }).animate;
const realMatchMedia = window.matchMedia;
const onSubmit = vi.fn();

function reducedMotion(on: boolean) {
  window.matchMedia = ((query: string) => ({ matches: on && query.includes('reduce'), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as unknown as typeof window.matchMedia;
}

function props(overrides: Partial<AskSendButtonProps> = {}): AskSendButtonProps {
  return { label: ASK_COPY.submit, sendable: false, composing: false, primary: true, empty: true, held: null, nudge: 0, glyphRef: { current: null },
    tooltip: 'Send', reason: null, describedBy: null, ...overrides };
}

function tree(input: AskSendButtonProps): ReactElement {
  return <form onSubmit={event => { event.preventDefault(); onSubmit(); }}><AskSendButton {...input} /></form>;
}
function render(input: AskSendButtonProps) { return renderUnwrapped(tree(input), { wrapper: TooltipProvider }); }

const send = () => screen.getByTestId('drive-ask-send') as HTMLButtonElement;
const ring = () => document.querySelector('[data-ask-send-held-ring]');
/** Animations whose first keyframe moves along the named axis. */
const moves = (axis: 'translateX' | 'translateY') => animate.mock.calls.filter(call => String(call[0][0]?.transform ?? '').startsWith(axis) && call[0][0]?.opacity === undefined);

beforeEach(() => {
  (Element.prototype as { animate?: unknown }).animate = animate;
  reducedMotion(false);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  animate.mockClear();
  onSubmit.mockClear();
  (Element.prototype as { animate?: unknown }).animate = realAnimate;
  window.matchMedia = realMatchMedia;
});

describe('AskSendButton glyphs', () => {
  it('draws one glyph per kind of send, decorative and on the family grid', () => {
    const kinds = [[ASK_COPY.submit, 'show', 'show'], [ASK_COPY.submitEngine, 'engine', 'show'], [ASK_COPY.submit, 'steer', 'steer'],
      [ASK_COPY.submit, 'reply', 'reply'], ['Unknown', 'show', 'show']] as const;
    const drawings = new Set<string>();
    for (const [label, kind, wordsKind] of kinds) {
      cleanup();
      render(props({ label, wordsKind }));
      const glyph = document.querySelector('[data-ask-send-glyph]')!;
      expect(glyph.getAttribute('data-ask-glyph')).toBe(`send-${kind}`);
      expect(send().getAttribute('data-ask-send-kind')).toBe(kind);
      expect(send().getAttribute('aria-label')).toBe(label);
      expect(glyph.getAttribute('viewBox')).toBe('0 0 16 16');
      expect(glyph.getAttribute('stroke')).toBe('currentColor');
      expect(glyph.getAttribute('stroke-width')).toBe('1.5');
      expect(glyph.getAttribute('aria-hidden')).toBe('true');
      expect(glyph.querySelectorAll('[data-ask-send-spark]').length).toBeLessThanOrEqual(1);
      expect(glyph.querySelector('[transform]')).toBeNull();
      if (label !== 'Unknown') drawings.add(Array.from(glyph.querySelectorAll('path')).map(path => path.getAttribute('d')).join('|'));
    }
    expect(drawings.size).toBe(4);
  });

  it('shows the engine pill text left of the glyph only for the image engine send, leaving the other kinds as discs', () => {
    for (const [label, wordsKind] of [[ASK_COPY.submit, 'show'], [ASK_COPY.submit, 'steer'], [ASK_COPY.submit, 'reply'], ['Unknown', 'show']] as const) {
      cleanup();
      render(props({ label, wordsKind }));
      const button = send();
      expect(button.className.split(' ')).toEqual(expect.arrayContaining(['h-7', 'w-7', 'rounded-full']));
      expect(button.parentElement!.className.split(' ')).toContain('w-7');
      expect(button.textContent).toBe('');
      expect(button.getAttribute('aria-label')).toBe(label);
    }
    cleanup();
    render(props({ label: ASK_COPY.submitEngine, empty: false, sendable: true }));
    const button = send();
    expect(button.className.split(' ')).toEqual(expect.arrayContaining(['h-7', 'w-auto', 'rounded-full', 'text-[12px]', 'font-medium', 'whitespace-nowrap']));
    expect(button.parentElement!.className.split(' ')).toContain('w-auto');
    expect(button.textContent).toBe(ASK_COPY.submitEngine);
    expect(button.getAttribute('aria-label')).toBe(ASK_COPY.submitEngine);
    expect(button.getAttribute('data-ask-send-face')).toBe('engine');
    const labelSpan = button.querySelector('span[aria-hidden="true"]')!;
    const glyph = button.querySelector('[data-ask-send-glyph]')!;
    expect(labelSpan.textContent).toBe(ASK_COPY.submitEngine);
    expect(labelSpan.compareDocumentPosition(glyph) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('keeps the engine pill and its words whatever kind of on-device send is passed beside it', () => {
    for (const wordsKind of ['show', 'steer', 'reply'] as const) {
      cleanup();
      render(props({ label: ASK_COPY.submitEngine, wordsKind, empty: false, sendable: true }));
      expect(send().getAttribute('data-ask-send-kind')).toBe('engine');
      expect(send().textContent).toBe(ASK_COPY.submitEngine);
      expect(send().getAttribute('aria-label')).toBe(ASK_COPY.submitEngine);
    }
  });

  it('shows the engine press\'s own name in the pill when the press opens the Send card or setup', () => {
    for (const label of [ASK_OFFER_COPY.reviewInEngine, ASK_COPY.openInEngine]) {
      cleanup();
      render(props({ label, empty: false, sendable: true }));
      const button = send();
      expect(button.getAttribute('data-ask-send-face')).toBe('engine');
      expect(button.textContent).toBe(label);
      expect(button.textContent).not.toContain(ASK_COPY.submitEngine);
      expect(button.getAttribute('aria-label')).toBe(label);
    }
  });

  it('draws a pill held ring when the engine send waits on the photo', () => {
    vi.useFakeTimers();
    render(props({ label: ASK_COPY.submitEngine, empty: false, held: { sinceMs: Date.now() - 500, forMs: 4000 } }));
    expect(ring()!.getAttribute('data-ask-send-held-ring')).toBe('draining');
    expect(ring()!.querySelectorAll('rect')).toHaveLength(2);
    expect(ring()!.querySelectorAll('circle')).toHaveLength(0);
    expect(send().getAttribute('aria-label')).toBe(`${ASK_COPY.submitEngine}. ${ASK_SEND_COPY.held}`);
  });

  it('crossfades the old glyph out when the kind changes, and only for the swap', () => {
    vi.useFakeTimers();
    const view = render(props({ label: ASK_COPY.submit }));
    expect(document.querySelector('[data-ask-send-glyph-leaving]')).toBeNull();
    view.rerender(tree(props({ label: ASK_COPY.submitEngine })));
    expect(document.querySelector('[data-ask-send-glyph]')!.getAttribute('data-ask-glyph')).toBe('send-engine');
    expect(document.querySelector('[data-ask-send-glyph-leaving]')!.getAttribute('data-ask-send-glyph-leaving')).toBe('show');
    expect(document.querySelectorAll('[data-ask-send-glyph]')).toHaveLength(1);
    expect(animate.mock.calls.filter(call => call[0][0]?.opacity !== undefined)).toHaveLength(2);
    act(() => { vi.advanceTimersByTime(160); });
    expect(document.querySelector('[data-ask-send-glyph-leaving]')).toBeNull();
  });
});

describe('AskSendButton readiness', () => {
  it('plays once per empty-to-sendable edge, never per keystroke', () => {
    vi.useFakeTimers();
    const view = render(props());
    expect(send().className).not.toContain('before:bg-ask-action');
    expect(send().className).toContain('before:scale-[0.6]');
    view.rerender(tree(props({ empty: false, sendable: true })));
    expect(send().className).toContain('before:bg-ask-action');
    expect(send().className).toContain('before:scale-100');
    expect(send().getAttribute('data-mo-ready')).toBe('true');
    expect(moves('translateY')).toHaveLength(1);
    act(() => { vi.advanceTimersByTime(160); });
    expect(send().hasAttribute('data-mo-ready')).toBe(false);
    // More words, then a busy moment and back: the fill returns without the grow or the lift.
    view.rerender(tree(props({ empty: false, sendable: true, tooltip: 'again' })));
    view.rerender(tree(props({ empty: false, sendable: false })));
    expect(send().className).not.toContain('before:scale-[0.6]');
    view.rerender(tree(props({ empty: false, sendable: true })));
    expect(send().hasAttribute('data-mo-ready')).toBe(false);
    expect(moves('translateY')).toHaveLength(1);
    // Emptied and typed again: a new edge.
    view.rerender(tree(props()));
    view.rerender(tree(props({ empty: false, sendable: true })));
    expect(send().getAttribute('data-mo-ready')).toBe('true');
    expect(moves('translateY')).toHaveLength(2);
  });

  it('does not play for a button that mounts already sendable, or while composing', () => {
    render(props({ empty: false, sendable: true }));
    expect(send().hasAttribute('data-mo-ready')).toBe(false);
    cleanup();
    render(props({ empty: false, sendable: true, composing: true }));
    expect(send().disabled).toBe(true);
    expect(send().className).not.toContain('before:bg-ask-action');
    expect(animate).not.toHaveBeenCalled();
  });

  it('keeps the fill neutral beside another primary action', () => {
    render(props({ empty: false, sendable: true, primary: false }));
    expect(send().className).not.toContain('bg-ask-action');
    expect(send().className).toContain('before:bg-active');
  });
});

describe('AskSendButton refusal nudge', () => {
  it('nudges sideways once when the counter changes and sends nothing', () => {
    vi.useFakeTimers();
    const view = render(props({ empty: false, reason: 'Busy' }));
    expect(send().hasAttribute('data-mo-nudge')).toBe(false);
    expect(animate).not.toHaveBeenCalled();
    view.rerender(tree(props({ empty: false, reason: 'Busy', nudge: 1 })));
    expect(send().getAttribute('data-mo-nudge')).toBe('moving');
    expect(moves('translateX')).toHaveLength(1);
    expect(moves('translateX')[0]![1]).toMatchObject({ duration: 160 });
    act(() => { vi.advanceTimersByTime(160); });
    expect(send().hasAttribute('data-mo-nudge')).toBe(false);
    view.rerender(tree(props({ empty: false, reason: 'Busy', nudge: 1, tooltip: 'same counter' })));
    expect(moves('translateX')).toHaveLength(1);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('nudges for a press on the disabled button when there are words, and not on an empty box', () => {
    render(props({ empty: false, reason: 'Busy' }));
    fireEvent.pointerDown(send());
    expect(send().getAttribute('data-mo-nudge')).toBe('moving');
    expect(onSubmit).not.toHaveBeenCalled();
    cleanup();
    animate.mockClear();
    render(props({ empty: true, reason: 'Write a request' }));
    fireEvent.pointerDown(send());
    expect(send().hasAttribute('data-mo-nudge')).toBe(false);
    expect(animate).not.toHaveBeenCalled();
  });
});

describe('AskSendButton held send', () => {
  it('shows a draining ring and says why while a send is held, then drops both', () => {
    vi.useFakeTimers();
    const view = render(props({ empty: false }));
    expect(ring()).toBeNull();
    view.rerender(tree(props({ empty: false, held: { sinceMs: Date.now() - 1000, forMs: 5000 } })));
    expect(ring()!.getAttribute('data-ask-send-held-ring')).toBe('draining');
    expect(ring()!.getAttribute('aria-hidden')).toBe('true');
    expect(ring()!.querySelectorAll('circle')).toHaveLength(2);
    const drain = animate.mock.calls.find(call => 'strokeDashoffset' in (call[0][0] ?? {}))!;
    expect(drain[0][0]!.strokeDashoffset).toBeCloseTo(0.2);
    expect(drain[1]).toMatchObject({ duration: 4000, easing: 'linear' });
    expect(send().getAttribute('aria-label')).toBe(`${ASK_COPY.submit}. ${ASK_SEND_COPY.held}`);
    expect(document.querySelector('[data-ask-send-held-words]')!.textContent).toBe(ASK_SEND_COPY.held);
    view.rerender(tree(props({ empty: false, held: null })));
    expect(ring()).toBeNull();
    expect(send().getAttribute('aria-label')).toBe(ASK_COPY.submit);
    expect(document.querySelector('[data-ask-send-held-words]')!.textContent).toBe('');
  });

  it('names the image when the hold waits for an attached image, and lets the ring lapse with the hold', () => {
    vi.useFakeTimers();
    render(props({ empty: false, sendable: true, held: { sinceMs: Date.now(), forMs: 5000, forImage: true } }));
    expect(ring()).not.toBeNull();
    expect(send().getAttribute('aria-label')).toBe(`${ASK_COPY.submit}. ${ASK_SEND_COPY.heldForImage}`);
    act(() => { vi.advanceTimersByTime(4999); });
    expect(ring()).not.toBeNull();
    act(() => { vi.advanceTimersByTime(1); });
    expect(ring()).toBeNull();
    expect(send().getAttribute('aria-label')).toBe(ASK_COPY.submit);
  });
});

describe('AskSendButton under reduced motion', () => {
  it('shows every state in its still form and animates nothing', () => {
    reducedMotion(true);
    const view = render(props());
    view.rerender(tree(props({ empty: false, sendable: true })));
    expect(send().className).toContain('before:bg-ask-action');
    expect(send().hasAttribute('data-mo-ready')).toBe(false);
    view.rerender(tree(props({ empty: false, sendable: true, wordsKind: 'steer' })));
    expect(document.querySelector('[data-ask-send-glyph]')!.getAttribute('data-ask-glyph')).toBe('send-steer');
    expect(document.querySelector('[data-ask-send-glyph-leaving]')).toBeNull();
    view.rerender(tree(props({ empty: false, wordsKind: 'steer', nudge: 1 })));
    expect(send().getAttribute('data-mo-nudge')).toBe('still');
    view.rerender(tree(props({ empty: false, wordsKind: 'steer', nudge: 1, held: { sinceMs: Date.now(), forMs: 5000 } })));
    expect(ring()!.getAttribute('data-ask-send-held-ring')).toBe('still');
    expect(ring()!.querySelectorAll('circle')[1]!.getAttribute('stroke-dashoffset')).toBe('0');
    expect(document.querySelector('animate, animateTransform, animateMotion')).toBeNull();
    expect(animate).not.toHaveBeenCalled();
  });
});

describe('AskSendButton mounted in the composer', () => {
  function composer(overrides: Partial<AskComposerProps> = {}): AskComposerProps {
    return { text: '', continuation: false, requestHistory: [], requestSessionId: 'session', submitLabel: ASK_COPY.submit, canSubmit: true,
      disabledReason: null, onChange: vi.fn(), onSubmit: vi.fn(), onClear: vi.fn(), composing: false, onCompositionChange: vi.fn(), documentId: null, ...overrides };
  }
  const enter = () => fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });

  it('nudges Send when Enter cannot send words, and stays still on an empty box', () => {
    const busy = composer({ text: 'warmer', canSubmit: false });
    renderUnwrapped(<AskComposer {...busy} />, { wrapper: TooltipProvider });
    expect(send().hasAttribute('data-mo-nudge')).toBe(false);
    enter();
    expect(send().getAttribute('data-mo-nudge')).toBe('moving');
    expect(ring()).toBeNull();
    expect(busy.onSubmit).not.toHaveBeenCalled();
    cleanup();
    const empty = composer();
    renderUnwrapped(<AskComposer {...empty} />, { wrapper: TooltipProvider });
    enter();
    expect(send().hasAttribute('data-mo-nudge')).toBe(false);
    expect(empty.onSubmit).not.toHaveBeenCalled();
  });

  it('rings Send while a send is held for the photo, without a nudge, and drops the ring when it goes', () => {
    const input = composer({ text: 'warmer', canSubmit: false, holdSendWhileReloading: true });
    const view = renderUnwrapped(<AskComposer {...input} />, { wrapper: TooltipProvider });
    enter();
    expect(ring()).not.toBeNull();
    expect(send().hasAttribute('data-mo-nudge')).toBe(false);
    expect(send().getAttribute('aria-label')).toBe(`${ASK_COPY.submit}. ${ASK_SEND_COPY.held}`);
    expect(input.onSubmit).not.toHaveBeenCalled();
    view.rerender(<AskComposer {...input} canSubmit />);
    expect(input.onSubmit).toHaveBeenCalledTimes(1);
    expect(ring()).toBeNull();
    expect(send().getAttribute('aria-label')).toBe(ASK_COPY.submit);
  });

  it('drops the ring when the held words change', () => {
    const input = composer({ text: 'warmer', canSubmit: false, holdSendWhileReloading: true });
    const view = renderUnwrapped(<AskComposer {...input} />, { wrapper: TooltipProvider });
    enter();
    expect(ring()).not.toBeNull();
    view.rerender(<AskComposer {...input} text="warmer still" />);
    expect(ring()).toBeNull();
  });

  it('draws the glyph for the send the label names, and holds the route line in a row that opens', () => {
    renderUnwrapped(<AskComposer {...composer({ text: 'a new sky', submitLabel: ASK_COPY.submitEngine, estimate: <p data-route="true">Route</p> })} />, { wrapper: TooltipProvider });
    expect(document.querySelector('[data-ask-send-glyph]')!.getAttribute('data-ask-glyph')).toBe('send-engine');
    const slide = document.querySelector('[data-ask-route-slide]')!;
    expect(slide.className).toContain('grid-rows-[0fr]');
    expect(slide.className).toContain('[&:has([data-ask-route-slide-line]:not(:empty))]:grid-rows-[1fr]');
    expect(slide.querySelector('[data-ask-route-slide-line] [data-route]')).not.toBeNull();
    cleanup();
    renderUnwrapped(<AskComposer {...composer({ text: 'warmer' })} />, { wrapper: TooltipProvider });
    expect(document.querySelector('[data-ask-route-slide-line]')!.childNodes).toHaveLength(0);
  });
});

describe('AskSendButton as Stop while an engine turn runs', () => {
  const stopButton = () => screen.getByRole('button', { name: ASK_LIVE_LINE_COPY.stopThisRequest }) as HTMLButtonElement;

  it('names what it stops, with Esc, in its accessible name: this request on the device, the image engine’s request in an engine turn', () => {
    const onStop = vi.fn();
    const shown = render(props({ label: ASK_COPY.submitEngine, empty: false, sendable: true, onStop }));
    expect(stopButton().getAttribute('aria-label')).toBe('Stop this request (Esc)');
    shown.rerender(tree(props({ label: ASK_COPY.submitEngine, empty: false, sendable: true, onStop, stopsEngine: true })));
    expect(screen.getByRole('button', { name: 'Stop the image engine’s request (Esc)' }).getAttribute('aria-keyshortcuts')).toBe('Escape');
    expect(screen.queryByRole('button', { name: ASK_LIVE_LINE_COPY.stop })).toBeNull();
  });


  it('is named Stop, sits in Send’s place, and a click stops instead of sending', () => {
    const onStop = vi.fn();
    render(props({ label: ASK_COPY.submitEngine, empty: false, sendable: true, onStop }));
    expect(screen.queryByTestId('drive-ask-send')).toBeNull();
    const button = stopButton();
    expect(button.getAttribute('type')).toBe('button');
    expect(button.getAttribute('aria-keyshortcuts')).toBe('Escape');
    expect(button.disabled).toBe(false);
    expect(button.textContent).toBe('');
    expect(button.getAttribute('data-ask-send-face')).toBe('stop');
    expect(document.querySelector('[data-ask-glyph]')!.getAttribute('data-ask-glyph')).toBe('send-stop');
    // The same 28px seat as Send, with the disc kept but not in the action colour.
    expect(button.className).toContain('h-7 w-7');
    expect(button.className).toContain('before:opacity-100');
    expect(button.className).not.toContain('before:bg-ask-action');
    fireEvent.click(button);
    expect(onStop).toHaveBeenCalledTimes(1);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('stops once: after the press it says Stopping and ignores further presses', () => {
    const onStop = vi.fn();
    render(props({ onStop }));
    const button = stopButton();
    fireEvent.click(button);
    fireEvent.click(button);
    expect(onStop).toHaveBeenCalledTimes(1);
    expect(button.getAttribute('aria-label')).toBe(ASK_LIVE_LINE_COPY.stopping);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(document.querySelector('[data-ask-send-stop-square]')!.getAttribute('data-ask-send-stop-square')).toBe('pressed');
  });

  it('is Stop even with an empty box, and never shows the held ring or a refusal reason', () => {
    render(props({ onStop: vi.fn(), held: { sinceMs: Date.now(), forMs: 4000 }, reason: 'Wait for the photo' }));
    expect(stopButton().disabled).toBe(false);
    expect(ring()).toBeNull();
    expect(screen.queryByRole('group', { name: 'Wait for the photo' })).toBeNull();
  });

  it('morphs Send into Stop and back by scale, with literal easings, and is Send again for the next turn', () => {
    vi.useFakeTimers();
    const onStop = vi.fn();
    const view = render(props({ empty: false, sendable: true }));
    animate.mockClear();
    view.rerender(tree(props({ empty: false, sendable: true, onStop })));
    expect(document.querySelector('[data-ask-send-glyph-leaving]')!.getAttribute('data-ask-send-glyph-leaving')).toBe('show');
    const morphs = animate.mock.calls.filter(call => String(call[0][0]?.transform ?? '').startsWith('scale') || String(call[0][1]?.transform ?? '').startsWith('scale'));
    expect(morphs).toHaveLength(2);
    for (const [, options] of animate.mock.calls) expect(String(options.easing)).toMatch(/^(?:linear|cubic-bezier\()/u);
    act(() => { vi.advanceTimersByTime(160); });
    expect(document.querySelector('[data-ask-send-glyph-leaving]')).toBeNull();
    act(() => { vi.advanceTimersByTime(START_HELD_AFTER_STOP_MS); });
    fireEvent.click(stopButton());
    view.rerender(tree(props({ empty: false, sendable: true })));
    expect(send().getAttribute('aria-label')).toBe(ASK_COPY.submit);
    expect(send().getAttribute('type')).toBe('submit');
    // The next turn's Stop is not still locked by the last one.
    view.rerender(tree(props({ empty: false, sendable: true, onStop })));
    act(() => { vi.advanceTimersByTime(START_HELD_AFTER_STOP_MS); });
    expect(stopButton().getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(stopButton());
    expect(onStop).toHaveBeenCalledTimes(2);
  });

  it('changes face without movement under reduced motion', () => {
    reducedMotion(true);
    const view = render(props({ empty: false, sendable: true }));
    animate.mockClear();
    view.rerender(tree(props({ empty: false, sendable: true, onStop: vi.fn() })));
    expect(animate).not.toHaveBeenCalled();
    expect(document.querySelector('[data-ask-send-glyph-leaving]')).toBeNull();
    expect(document.querySelector('[data-ask-glyph]')!.getAttribute('data-ask-glyph')).toBe('send-stop');
    fireEvent.click(stopButton());
    expect(document.querySelector<SVGRectElement>('[data-ask-send-stop-square]')!.style.transition).toBe('');
  });
});
