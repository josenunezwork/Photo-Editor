// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MOTION_MS } from '@/ui/primitives/motion';
import { MOTION_EASE } from '@/ui/primitives/motion';
import { ASK_DRAFT_BAR_KEPT_EXIT_MS, ASK_DRAFT_BAR_KEPT_HOLD_MS, askDraftBarKept, askDraftBarSettle, leaveAskDraftBar, playAskDraftBarSettle, playAskDraftStatusSwap } from './askDraftBarMotion';

type Listener = () => void;
function fakeAnimation() {
  const listeners: Record<string, Listener[]> = {};
  return {
    cancel: vi.fn(),
    addEventListener: (type: string, listener: Listener) => { (listeners[type] ??= []).push(listener); },
    fire: (type: string) => { for (const listener of listeners[type] ?? []) listener(); },
  };
}

const realAnimate = HTMLElement.prototype.animate;
const realMatchMedia = window.matchMedia;
let animate: ReturnType<typeof vi.fn>;
let animations: ReturnType<typeof fakeAnimation>[];
let host: HTMLDivElement;

function mountBar(): HTMLElement {
  host = document.createElement('div'); host.id = 'canvas-workspace'; document.body.append(host);
  const section = document.createElement('section');
  section.setAttribute('data-ask-draft-bar', 'true');
  section.setAttribute('data-automation-workspace-host', 'true');
  section.setAttribute('aria-label', 'Draft');
  section.tabIndex = -1;
  section.className = 'absolute -translate-x-1/2';
  section.innerHTML = '<p id="status" data-ask-draft-status="draft">Draft</p><button type="button" data-ask-keep="bar">Keep</button>';
  host.append(section);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this === section) return { left: 100, top: 300, width: 480, height: 40 } as DOMRect;
    if (this.dataset.askKeep) return { left: 500, top: 306, width: 64, height: 28 } as DOMRect;
    return { left: 0, top: 0, width: 800, height: 600 } as DOMRect;
  });
  return section;
}

beforeEach(() => {
  animations = [];
  animate = vi.fn(() => { const animation = fakeAnimation(); animations.push(animation); return animation; });
  HTMLElement.prototype.animate = animate as unknown as typeof HTMLElement.prototype.animate;
  window.matchMedia = vi.fn((query: string) => ({ matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  HTMLElement.prototype.animate = realAnimate;
  window.matchMedia = realMatchMedia;
  vi.restoreAllMocks();
  vi.useRealTimers();
  document.body.replaceChildren();
});

const ghost = () => host.querySelector<HTMLElement>('[data-ask-draft-bar-ghost]');

describe('askDraftBarKept', () => {
  const keep = (pending: boolean, canKeep = false, failure: unknown = null) => ({ pending, canKeep, failure });
  it('is true from the moment a Keep is in flight until it fails or Keep is offered again', () => {
    expect(askDraftBarKept(false, keep(false, true))).toBe(false);
    expect(askDraftBarKept(false, keep(true))).toBe(true);
    // The Keep settled and the bar renders once more before it leaves: still kept.
    expect(askDraftBarKept(true, keep(false))).toBe(true);
    expect(askDraftBarKept(true, keep(false, false, { message: 'failed' }))).toBe(false);
    expect(askDraftBarKept(true, keep(false, true))).toBe(false);
  });
});

describe('leaveAskDraftBar', () => {
  it('stays inside the 400 ms the kept exit has', () => {
    expect(ASK_DRAFT_BAR_KEPT_HOLD_MS).toBeGreaterThanOrEqual(MOTION_MS.tick);
    expect(ASK_DRAFT_BAR_KEPT_HOLD_MS + MOTION_MS.exit).toBe(ASK_DRAFT_BAR_KEPT_EXIT_MS);
    expect(ASK_DRAFT_BAR_KEPT_EXIT_MS).toBeLessThan(MOTION_MS.handoff);
  });

  it('discarded: an inert copy with no hooks drops away, and is removed when it finishes', async () => {
    const section = mountBar();
    leaveAskDraftBar(section, 'discarded');
    section.remove();
    expect(ghost()).toBeNull();
    await Promise.resolve();
    const copy = ghost()!;
    expect(copy.getAttribute('data-ask-draft-bar-ghost')).toBe('discarded');
    expect(copy.hasAttribute('inert')).toBe(true);
    expect(copy.getAttribute('aria-hidden')).toBe('true');
    expect(copy.hasAttribute('tabindex')).toBe(false);
    // The `:has([data-ask-draft-bar])` rules, the canvas fit and the bar's own queries do not see it.
    expect(host.querySelector('[data-ask-draft-bar], [data-automation-workspace-host], [data-ask-keep], [data-ask-draft-status], [id]')).toBeNull();
    expect(copy.style.position).toBe('absolute');
    expect(copy.style.left).toBe('100px');
    expect(copy.style.top).toBe('300px');
    expect(copy.style.transform).toBe('none');
    expect(copy.style.pointerEvents).toBe('none');
    expect(copy.textContent).toContain('Keep');
    expect(animate).toHaveBeenCalledTimes(1);
    expect(animate.mock.calls[0]![1]).toMatchObject({ duration: MOTION_MS.exit });
    animations[0]!.fire('finish');
    expect(ghost()).toBeNull();
  });

  it('kept: Keep shows the drawn tick at its own width, then the copy lifts away after the hold', async () => {
    const section = mountBar();
    leaveAskDraftBar(section, 'kept');
    section.remove();
    await Promise.resolve();
    const copy = ghost()!;
    expect(copy.getAttribute('data-ask-draft-bar-ghost')).toBe('kept');
    const button = copy.querySelector('button')!;
    expect(button.textContent).toBe('');
    expect(button.style.width).toBe('64px');
    expect(button.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(button.querySelector('path')?.getAttribute('class')).toBe('mo-tick');
    const [frames, options] = animate.mock.calls[0]! as [Keyframe[], KeyframeAnimationOptions];
    expect(frames.at(-1)).toMatchObject({ opacity: 0, transform: 'translateY(-4px)' });
    expect(options).toMatchObject({ duration: MOTION_MS.exit, delay: ASK_DRAFT_BAR_KEPT_HOLD_MS });
    animations[0]!.fire('cancel');
    expect(ghost()).toBeNull();
  });

  it('leaves nothing when the bar is still in the document (a cleanup that did not remove it)', async () => {
    const section = mountBar();
    leaveAskDraftBar(section, 'kept');
    await Promise.resolve();
    expect(ghost()).toBeNull();
    expect(animate).not.toHaveBeenCalled();
  });

  it('removes the copy after a second even if its animation never ends', async () => {
    vi.useFakeTimers();
    const section = mountBar();
    leaveAskDraftBar(section, 'discarded');
    section.remove();
    await Promise.resolve();
    expect(ghost()).not.toBeNull();
    vi.advanceTimersByTime(1000);
    expect(ghost()).toBeNull();
  });

  it('makes no copy under reduced motion', async () => {
    window.matchMedia = vi.fn((query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia;
    const section = mountBar();
    leaveAskDraftBar(section, 'kept');
    section.remove();
    await Promise.resolve();
    expect(ghost()).toBeNull();
    expect(animate).not.toHaveBeenCalled();
  });
});

describe('playAskDraftStatusSwap', () => {
  it('fades the word in over the swap token, and not under reduced motion', () => {
    const word = document.createElement('span');
    playAskDraftStatusSwap(word);
    expect(animate.mock.calls[0]![1]).toMatchObject({ duration: MOTION_MS.swap });
    window.matchMedia = vi.fn((query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia;
    expect(playAskDraftStatusSwap(word)).toBeNull();
    expect(animate).toHaveBeenCalledTimes(1);
  });
});

describe('the settle from bar to pill', () => {
  const bar = { width: 480, height: 40 };
  const rest = { width: 132, height: 32 };
  const reduce = () => {
    window.matchMedia = vi.fn((query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia;
  };
  function mountPill(): HTMLElement {
    const pill = document.createElement('div');
    pill.innerHTML = '<span>Kept</span><button type="button">Undo</button>';
    document.body.append(pill);
    vi.spyOn(pill, 'getBoundingClientRect').mockReturnValue(rest as DOMRect);
    return pill;
  }

  it('shrinks one shell from the bar’s box to the pill’s, on a literal easing', () => {
    const settle = askDraftBarSettle(bar, rest, false);
    expect(settle.frames).toEqual([{ width: '480px', height: '40px' }, { width: '132px', height: '32px' }]);
    expect(settle.duration).toBe(MOTION_MS.arrive);
    expect(settle.easing).toBe(MOTION_EASE.settle);
    expect(settle.easing).toMatch(/^cubic-bezier\(/);
  });

  it('reduced motion returns the final state, with no time to play', () => {
    expect(askDraftBarSettle(bar, rest, true)).toMatchObject({ frames: [{ width: '132px', height: '32px' }], duration: 0 });
  });

  it('a bar no wider than the pill has nothing to shrink', () => {
    expect(askDraftBarSettle({ width: 120, height: 40 }, rest, false).duration).toBe(0);
  });

  it('plays on the pill, brings its words in, and leaves no style behind', () => {
    const pill = mountPill();
    expect(playAskDraftBarSettle(pill, bar)).not.toBeNull();
    expect(pill.style.overflow).toBe('hidden');
    const [frames, options] = animate.mock.calls[0]! as [Keyframe[], KeyframeAnimationOptions];
    expect(frames[0]).toEqual({ width: '480px', height: '40px' });
    expect(options).toEqual({ duration: MOTION_MS.arrive, easing: MOTION_EASE.settle });
    // The shell, then each of its two children.
    expect(animate).toHaveBeenCalledTimes(3);
    animations[0]!.fire('finish');
    expect(pill.style.overflow).toBe('');
  });

  it('plays nothing under reduced motion: the pill is simply at rest', () => {
    reduce();
    const pill = mountPill();
    expect(playAskDraftBarSettle(pill, bar)).toBeNull();
    expect(animate).not.toHaveBeenCalled();
    expect(pill.style.overflow).toBe('');
  });
});
