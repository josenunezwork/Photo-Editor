// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { MOTION_MS } from '@/ui/primitives/motion';
import { AskConversation } from './AskConversation';

/** The thread's motion: the working line hands off in place, new chips arrive in turn, and Undo lights History once. */
const view = creativeAssignmentViewFixtureV1();
const messages = [{ id: 'm1', role: 'user' as const, text: 'Make it warmer', requestOrdinal: 1 }];
type Animated = { animate?: unknown };

function reduce(matches: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: matches && query.includes('reduce'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
}

function spyAnimate() {
  const animate = vi.fn(function animate(this: Element) {
    return { cancel: () => undefined, addEventListener: () => undefined, onfinish: null } as unknown as Animation;
  });
  (Element.prototype as Animated).animate = animate;
  return animate;
}

function chips(ids: readonly string[]) {
  return <div data-ask-follow-ups="true">{ids.map(id => <button key={id} type="button" data-ask-follow-up={id}>{id}</button>)}</div>;
}

const revealed = (animate: ReturnType<typeof spyAnimate>) => animate.mock.contexts.flatMap((context, index) => {
  const frames = (animate.mock.calls[index] as unknown as [Keyframe[]])[0];
  return frames[0]?.transform === 'translateY(6px)' && frames[0]?.opacity === 0 ? [(context as Element).getAttribute('data-ask-follow-up')] : [];
});

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete (Element.prototype as Animated).animate;
  for (const light of document.querySelectorAll('.energy-landing, [data-ask-panel-rail-button]')) light.remove();
});

describe('the working line hands off to the reply in place', () => {
  it('keeps one inert working row over the reply for the swap, then none', () => {
    reduce(false);
    const animate = spyAnimate();
    const shown = render(<AskConversation view={view} messages={messages} working={{ line: 'Drafting the change', action: null }} />);
    expect(document.querySelectorAll('[data-ask-working]')).toHaveLength(1);
    expect(document.querySelector('[data-ask-working][inert]')).toBeNull();
    shown.rerender(<AskConversation view={view} messages={messages} reply="Warmer, +38 %." />);
    const leaving = document.querySelectorAll('[data-ask-working]');
    expect(leaving).toHaveLength(1);
    expect(leaving[0]!.hasAttribute('inert')).toBe(true);
    expect(leaving[0]!.getAttribute('aria-hidden')).toBe('true');
    expect(leaving[0]!.className).toContain('absolute');
    expect(document.querySelector('[data-ask-reply="true"]')?.textContent).toBe('Warmer, +38 %.');
    expect(animate.mock.contexts).toContain(leaving[0]);
    act(() => { vi.advanceTimersByTime(MOTION_MS.swap); });
    expect(document.querySelector('[data-ask-working]')).toBeNull();
    expect(document.querySelector('[data-ask-reply="true"]')?.textContent).toBe('Warmer, +38 %.');
  });

  it('gives the row back, live and unfaded, when work starts again inside the swap', () => {
    reduce(false);
    const cancel = vi.fn();
    (Element.prototype as Animated).animate = vi.fn(() => ({ cancel, addEventListener: () => undefined, onfinish: null }) as unknown as Animation);
    const shown = render(<AskConversation view={view} messages={messages} working={{ line: 'Drafting the change', action: null }} />);
    shown.rerender(<AskConversation view={view} messages={messages} reply="Warmer." />);
    shown.rerender(<AskConversation view={view} messages={messages} working={{ line: 'Making it again…', action: null }} />);
    const rows = document.querySelectorAll('[data-ask-working]');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.hasAttribute('inert')).toBe(false);
    expect(rows[0]!.getAttribute('aria-hidden')).toBeNull();
    expect(cancel).toHaveBeenCalled();
  });

  it('is still under reduced motion: the reply replaces the working row at once, and nothing animates', () => {
    reduce(true);
    const animate = spyAnimate();
    const shown = render(<AskConversation view={view} messages={messages} working={{ line: 'Drafting the change', action: null }} />);
    shown.rerender(<AskConversation view={view} messages={messages} reply="Warmer, +38 %." />);
    expect(document.querySelector('[data-ask-working]')).toBeNull();
    expect(document.querySelector('[data-ask-reply="true"]')?.textContent).toBe('Warmer, +38 %.');
    expect(animate).not.toHaveBeenCalled();
  });
});

describe('follow-up chips arrive in turn', () => {
  it('reveals only the chips that were not there before, staggered, and leaves the first ones still', () => {
    reduce(false);
    const animate = spyAnimate();
    const shown = render(<AskConversation view={view} messages={messages} reply="Warmer." followUps={chips(['more'])} />);
    expect(revealed(animate)).toEqual([]);
    shown.rerender(<AskConversation view={view} messages={messages} reply="Warmer." followUps={chips(['more', 'less', 'undo'])} />);
    expect(revealed(animate)).toEqual(['less', 'undo']);
    const delays = animate.mock.calls.flatMap(call => {
      const [frames, options] = call as unknown as [Keyframe[], KeyframeAnimationOptions];
      return frames[0]?.transform === 'translateY(6px)' ? [options.delay] : [];
    });
    expect(delays).toEqual([0, MOTION_MS.stagger]);
    shown.rerender(<AskConversation view={view} messages={messages} reply="Warmer." followUps={chips(['more', 'less', 'undo'])} />);
    expect(revealed(animate)).toEqual(['less', 'undo']);
  });

  it('shows new chips at once under reduced motion', () => {
    reduce(true);
    const animate = spyAnimate();
    const shown = render(<AskConversation view={view} messages={messages} reply="Warmer." followUps={chips(['more'])} />);
    shown.rerender(<AskConversation view={view} messages={messages} reply="Warmer." followUps={chips(['more', 'less'])} />);
    expect(document.querySelector('[data-ask-follow-up="less"]')).not.toBeNull();
    expect(animate).not.toHaveBeenCalled();
  });
});

describe('Undo lights History once', () => {
  function historyButton() {
    const button = document.createElement('button');
    button.setAttribute('data-ask-panel-rail-button', 'history');
    button.getBoundingClientRect = () => ({ left: 10, top: 20, width: 32, height: 32, right: 42, bottom: 52, x: 10, y: 20, toJSON: () => ({}) });
    document.body.append(button);
  }

  it('creates one landing light on the History button when Undo happens while Ask is open, and no flight', () => {
    reduce(false);
    historyButton();
    const shown = render(<AskConversation view={view} messages={messages} reply="Kept." replyKind="kept" />);
    expect(document.querySelectorAll('.energy-landing')).toHaveLength(0);
    shown.rerender(<AskConversation view={view} messages={messages} reply="Undone." replyKind="undone" />);
    const lights = document.querySelectorAll<HTMLElement>('.energy-landing');
    expect(lights).toHaveLength(1);
    expect(lights[0]!.style.left).toBe('10px');
    expect(lights[0]!.style.width).toBe('32px');
    expect(document.querySelector('.energy-drain')).toBeNull();
    shown.rerender(<AskConversation view={view} messages={messages} reply="Undone." replyKind="undone" />);
    expect(document.querySelectorAll('.energy-landing')).toHaveLength(1);
    act(() => { vi.advanceTimersByTime(4000); });
    expect(document.querySelectorAll('.energy-landing')).toHaveLength(0);
  });

  it('does not light History for an undone receipt already there when Ask opens', () => {
    reduce(false);
    historyButton();
    render(<AskConversation view={view} messages={messages} reply="Undone." replyKind="undone" />);
    expect(document.querySelectorAll('.energy-landing')).toHaveLength(0);
  });
});

describe('the thread glide never draws an opening row over the rows under it', () => {
  it('clips a row that grew while it glides, and only that row', () => {
    reduce(false);
    const animate = spyAnimate();
    const boxes = new Map<string, { top: number; height: number }>([['s1', { top: 0, height: 24 }], ['s2', { top: 24, height: 24 }], ['now', { top: 60, height: 40 }]]);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const box = boxes.get(this.dataset.askRowId ?? '') ?? { top: 0, height: 0 };
      return { top: box.top, height: box.height, bottom: box.top + box.height, left: 0, right: 100, width: 100, x: 0, y: box.top, toJSON: () => ({}) } as DOMRect;
    });
    const thread = [
      { id: 's1', role: 'user' as const, text: 'crop it', requestOrdinal: 1, reply: 'Cropped.' },
      { id: 's2', role: 'user' as const, text: 'blur it', requestOrdinal: 2, reply: 'Blurred.' },
      { id: 'now', role: 'user' as const, text: 'warmer', requestOrdinal: 3 },
    ];
    const shown = render(<AskConversation view={view} messages={thread} />);
    animate.mockClear();
    // s1 opens to 108 px; the bottom-anchored list lifts it and everything above, while the rows under it stay.
    boxes.set('s1', { top: -84, height: 108 });
    shown.rerender(<AskConversation view={view} messages={[...thread]} />);
    const clips = animate.mock.calls.flatMap((call, index) => {
      const frames = (call as unknown as [Keyframe[]])[0];
      return frames[0]?.clipPath ? [[(animate.mock.contexts[index] as HTMLElement).dataset.askRowId, frames[0].clipPath]] : [];
    });
    expect(clips).toEqual([['s1', 'inset(0 0 84.0px 0)']]);
  });
});

describe('what Ask needs from the person arrives like its replies', () => {
  const answers = <div data-ask-clarification-actions="true"><button type="button" data-ask-follow-up="warmer">Warmer</button><button type="button" data-ask-follow-up="cooler">Cooler</button></div>;
  const waiting = { sentence: 'Click the part to change.', onCancel: () => undefined };
  const animated = (animate: ReturnType<typeof spyAnimate>, selector: string) => animate.mock.contexts.filter(context => (context as Element).matches(selector)).length;

  it('says a new question and brings its answers in turn', () => {
    reduce(false);
    const animate = spyAnimate();
    const shown = render(<AskConversation view={view} messages={messages} />);
    shown.rerender(<AskConversation view={view} messages={messages} question="Warmer or cooler?" questionActions={answers} />);
    expect(animated(animate, '[data-ask-question] > p')).toBe(1);
    expect(revealed(animate)).toEqual(['warmer', 'cooler']);
    shown.rerender(<AskConversation view={view} messages={messages} question="Warmer or cooler?" questionActions={answers} />);
    expect(animated(animate, '[data-ask-question] > p')).toBe(1);
  });

  it('brings a new pointing prompt in and beats its pointer once', () => {
    reduce(false);
    const animate = spyAnimate();
    const shown = render(<AskConversation view={view} messages={messages} />);
    shown.rerender(<AskConversation view={view} messages={messages} waiting={waiting} />);
    shown.rerender(<AskConversation view={view} messages={messages} waiting={{ ...waiting }} />);
    expect(animated(animate, '[data-ask-waiting="true"]')).toBe(1);
    expect(animated(animate, '[data-ask-waiting-mark]')).toBe(1);
  });

  it('leaves a question or prompt that was there when the thread opened still, and everything still under reduced motion', () => {
    reduce(false);
    const animate = spyAnimate();
    render(<AskConversation view={view} messages={messages} question="Warmer or cooler?" questionActions={answers} />);
    cleanup();
    render(<AskConversation view={view} messages={messages} waiting={waiting} />);
    expect(animate).not.toHaveBeenCalled();
    cleanup();
    reduce(true);
    const shown = render(<AskConversation view={view} messages={messages} />);
    shown.rerender(<AskConversation view={view} messages={messages} waiting={waiting} />);
    shown.rerender(<AskConversation view={view} messages={messages} question="Warmer or cooler?" questionActions={answers} />);
    expect(animate).not.toHaveBeenCalled();
  });
});
