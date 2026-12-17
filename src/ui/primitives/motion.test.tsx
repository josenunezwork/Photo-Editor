// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { leaveGhost, MOTION_MS, playMotion, usePresence, watchMotionVisibility } from './motion';

type Listener = () => void;
const fakeAnimation = () => {
  const listeners: Record<string, Listener[]> = {};
  return {
    addEventListener: (type: string, listener: Listener) => { (listeners[type] ??= []).push(listener); },
    fire: (type: string) => { for (const listener of listeners[type] ?? []) listener(); },
  };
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
    el.textContent = 'Stop';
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
    expect(ghost.style.position).toBe('absolute');
    expect(ghost.style.pointerEvents).toBe('none');
    el.remove();
    animation.fire('finish');
    expect(parent.childElementCount).toBe(0);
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
  const setVisibility = (state: DocumentVisibilityState) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
    document.dispatchEvent(new Event('visibilitychange'));
  };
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
