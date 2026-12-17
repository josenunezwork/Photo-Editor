// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { render } from '@testing-library/react';
import { useRef } from 'react';

import { leaveGhost, MOTION_MS, pauseSvgLoopsWhenHidden, playLoop, playMotion, usePresence, useSvgLoopsPauseWhenHidden, watchMotionVisibility } from './motion';

type Listener = () => void;
const fakeAnimation = () => {
  const listeners: Record<string, Listener[]> = {};
  const animation = {
    playState: 'running' as AnimationPlayState,
    pause: vi.fn(() => { animation.playState = 'paused'; }),
    play: vi.fn(() => { animation.playState = 'running'; }),
    addEventListener: (type: string, listener: Listener) => { (listeners[type] ??= []).push(listener); },
    fire: (type: string) => { for (const listener of listeners[type] ?? []) listener(); },
  };
  return animation;
};
const setVisibility = (state: DocumentVisibilityState) => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  document.dispatchEvent(new Event('visibilitychange'));
};

const stillMedia = (still: boolean) => vi.fn((query: string) => ({ matches: still && query.includes('reduce'), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }));

describe('playMotion', () => {
  const realAnimate = HTMLElement.prototype.animate;
  const realMatchMedia = window.matchMedia;
  afterEach(() => {
    HTMLElement.prototype.animate = realAnimate;
    window.matchMedia = realMatchMedia;
  });

  it('plays nothing under reduced motion, so the end state is the still form', () => {
    const animate = vi.fn();
    HTMLElement.prototype.animate = animate as unknown as typeof HTMLElement.prototype.animate;
    window.matchMedia = stillMedia(true) as unknown as typeof window.matchMedia;
    expect(playMotion(document.createElement('div'), 'reveal')).toBeNull();
    expect(animate).not.toHaveBeenCalled();
  });

  it('returns null without Web Animations', () => {
    HTMLElement.prototype.animate = undefined as unknown as typeof HTMLElement.prototype.animate;
    expect(playMotion(document.createElement('div'), 'confirm')).toBeNull();
  });

  it('reveals on the arrive token and staggers at most five steps', () => {
    const animate = vi.fn(() => fakeAnimation());
    HTMLElement.prototype.animate = animate as unknown as typeof HTMLElement.prototype.animate;
    window.matchMedia = stillMedia(false) as unknown as typeof window.matchMedia;
    playMotion(document.createElement('div'), 'reveal', { index: 9 });
    expect(animate).toHaveBeenCalledWith(expect.any(Array), expect.objectContaining({ duration: MOTION_MS.arrive, delay: 5 * MOTION_MS.stagger }));
  });

  it('fills only the delay of a reveal, so no transform is held after it and a press can still scale the node', () => {
    const animate = vi.fn(() => fakeAnimation());
    HTMLElement.prototype.animate = animate as unknown as typeof HTMLElement.prototype.animate;
    window.matchMedia = stillMedia(false) as unknown as typeof window.matchMedia;
    for (const motion of ['reveal', 'confirm', 'nudge'] as const) playMotion(document.createElement('div'), motion);
    playMotion(document.createElement('div'), 'dismiss');
    const fills = animate.mock.calls.map(call => (call as unknown as [Keyframe[], KeyframeAnimationOptions])[1].fill);
    expect(fills).toEqual(['backwards', 'backwards', 'backwards', 'forwards']);
  });
});

describe('leaveGhost', () => {
  const realAnimate = HTMLElement.prototype.animate;
  let animation: ReturnType<typeof fakeAnimation>;
  beforeEach(() => {
    animation = fakeAnimation();
    HTMLElement.prototype.animate = vi.fn(() => animation) as unknown as typeof HTMLElement.prototype.animate;
  });
  afterEach(() => {
    HTMLElement.prototype.animate = realAnimate;
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  const mount = () => {
    const parent = document.createElement('div');
    const el = document.createElement('button');
    el.id = 'stop';
    el.dataset.askDraftBar = 'true';
    el.innerHTML = '<span id="inner" data-ask-keep="true">Stop</span>';
    parent.append(el);
    document.body.append(parent);
    Object.defineProperty(el, 'offsetParent', { configurable: true, get: () => parent });
    return { parent, el };
  };

  it('leaves an inert, hidden copy where the node stood and removes it when the dismiss finishes', () => {
    const { parent, el } = mount();
    const ghost = leaveGhost(el)!;
    expect(ghost.parentElement).toBe(parent);
    expect(ghost.hasAttribute('inert')).toBe(true);
    expect(ghost.getAttribute('aria-hidden')).toBe('true');
    expect(ghost.id).toBe('');
    expect(ghost.querySelector('[id], [data-ask-keep]')).toBeNull();
    expect(ghost.getAttributeNames().some(name => name.startsWith('data-'))).toBe(false);
    expect(ghost.textContent).toBe('Stop');
    expect(ghost.style.position).toBe('absolute');
    expect(ghost.style.pointerEvents).toBe('none');
    el.remove();
    animation.fire('finish');
    expect(parent.childElementCount).toBe(0);
  });

  it('stands on the layout box and starts from the computed transform, so a translate class does not shift it twice', () => {
    const { el } = mount();
    el.style.transform = 'translateX(-50%)';
    for (const [key, value] of Object.entries({ offsetLeft: 100, offsetTop: 30, offsetWidth: 200, offsetHeight: 40 })) {
      Object.defineProperty(el, key, { configurable: true, get: () => value });
    }
    el.getBoundingClientRect = () => ({ left: 0, top: 30, width: 200, height: 40, right: 200, bottom: 70, x: 0, y: 30, toJSON: () => ({}) });
    const ghost = leaveGhost(el)!;
    expect([ghost.style.left, ghost.style.top, ghost.style.width, ghost.style.height]).toEqual(['100px', '30px', '200px', '40px']);
    expect(ghost.style.transform).toBe('translateX(-50%)');
    const [frames] = (HTMLElement.prototype.animate as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [Keyframe[]];
    expect(frames[0]!.transform).toBe('translateX(-50%)');
    expect(frames[1]!.transform).toBe('translateY(4px) translateX(-50%)');
  });

  it('removes the copy after one second even if the animation never ends', () => {
    vi.useFakeTimers();
    const { parent, el } = mount();
    leaveGhost(el);
    expect(parent.childElementCount).toBe(2);
    vi.advanceTimersByTime(1000);
    expect(parent.childElementCount).toBe(1);
  });
});

describe('usePresence', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('holds leaving for the given time, then unmounts', () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ shown }) => usePresence(shown, 120), { initialProps: { shown: true } });
    expect(result.current).toEqual({ mounted: true, leaving: false });
    rerender({ shown: false });
    expect(result.current).toEqual({ mounted: true, leaving: true });
    act(() => { vi.advanceTimersByTime(119); });
    expect(result.current.leaving).toBe(true);
    act(() => { vi.advanceTimersByTime(1); });
    expect(result.current).toEqual({ mounted: false, leaving: false });
    rerender({ shown: true });
    expect(result.current).toEqual({ mounted: true, leaving: false });
  });
});

describe('watchMotionVisibility', () => {
  afterEach(() => { setVisibility('visible'); });

  it('pauses loops while hidden and clears the mark when the last watcher releases', () => {
    const root = document.documentElement;
    const first = watchMotionVisibility();
    const second = watchMotionVisibility();
    setVisibility('hidden');
    expect(root.hasAttribute('data-mo-paused')).toBe(true);
    setVisibility('visible');
    expect(root.hasAttribute('data-mo-paused')).toBe(false);
    setVisibility('hidden');
    first();
    first();
    expect(root.hasAttribute('data-mo-paused')).toBe(true);
    second();
    expect(root.hasAttribute('data-mo-paused')).toBe(false);
    setVisibility('hidden');
    expect(root.hasAttribute('data-mo-paused')).toBe(false);
  });
});

describe('loops', () => {
  const realAnimate = HTMLElement.prototype.animate;
  afterEach(() => {
    HTMLElement.prototype.animate = realAnimate;
    setVisibility('visible');
  });

  it('plays a loop on the tempo, pauses it while the tab is hidden and lets it go when cancelled', () => {
    const animation = fakeAnimation();
    const animate = vi.fn(() => animation);
    HTMLElement.prototype.animate = animate as unknown as typeof HTMLElement.prototype.animate;
    playLoop(document.createElement('div'), [{ opacity: 0.5 }, { opacity: 1 }]);
    expect(animate).toHaveBeenCalledWith(expect.any(Array), expect.objectContaining({ duration: MOTION_MS.tempo, iterations: Infinity }));
    setVisibility('hidden');
    expect(animation.pause).toHaveBeenCalledTimes(1);
    setVisibility('visible');
    expect(animation.play).toHaveBeenCalledTimes(1);
    animation.fire('cancel');
    setVisibility('hidden');
    expect(animation.pause).toHaveBeenCalledTimes(1);
    expect(document.documentElement.hasAttribute('data-mo-paused')).toBe(false);
  });

  it('starts a loop paused in a hidden tab, and plays none under reduced motion', () => {
    const animation = fakeAnimation();
    HTMLElement.prototype.animate = vi.fn(() => animation) as unknown as typeof HTMLElement.prototype.animate;
    setVisibility('hidden');
    playLoop(document.createElement('div'), [{ opacity: 1 }]);
    expect(animation.playState).toBe('paused');
    animation.fire('cancel');
    const realMatchMedia = window.matchMedia;
    window.matchMedia = stillMedia(true) as unknown as typeof window.matchMedia;
    expect(playLoop(document.createElement('div'), [{ opacity: 1 }])).toBeNull();
    window.matchMedia = realMatchMedia;
  });

  const fakeSvg = () => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const paused = { value: false };
    Object.assign(svg, { pauseAnimations: vi.fn(() => { paused.value = true; }), unpauseAnimations: vi.fn(() => { paused.value = false; }) });
    return { svg, paused };
  };

  it('pauses an SVG timeline while hidden until its last holder lets go', () => {
    const { svg, paused } = fakeSvg();
    const first = pauseSvgLoopsWhenHidden(svg);
    const second = pauseSvgLoopsWhenHidden(svg);
    setVisibility('hidden');
    expect(paused.value).toBe(true);
    first();
    first();
    setVisibility('visible');
    setVisibility('hidden');
    expect(paused.value).toBe(true);
    second();
    expect(paused.value).toBe(false);
  });

  it('holds the SVG around a ref only while the loop runs', () => {
    const { svg, paused } = fakeSvg();
    function Probe({ running }: Readonly<{ running: boolean }>) {
      const ref = useRef<HTMLSpanElement>(null);
      useSvgLoopsPauseWhenHidden(ref, running);
      return <span ref={ref} />;
    }
    const view = render(<Probe running />);
    view.container.querySelector('span')!.append(svg);
    view.rerender(<Probe running={false} />);
    view.rerender(<Probe running />);
    setVisibility('hidden');
    expect(paused.value).toBe(true);
    view.rerender(<Probe running={false} />);
    expect(paused.value).toBe(false);
  });

  it('holds an SVG that replaces the first while the loop keeps running', () => {
    const first = fakeSvg(), second = fakeSvg();
    function Probe() {
      const ref = useRef<HTMLSpanElement>(null);
      useSvgLoopsPauseWhenHidden(ref, true);
      return <span ref={ref} />;
    }
    const view = render(<Probe />);
    const span = view.container.querySelector('span')!;
    span.append(first.svg);
    view.rerender(<Probe />);
    setVisibility('hidden');
    expect(first.paused.value).toBe(true);
    span.replaceChildren(second.svg);
    view.rerender(<Probe />);
    expect(second.paused.value).toBe(true);
    expect(first.paused.value).toBe(false);
    view.unmount();
    expect(second.paused.value).toBe(false);
  });
});
