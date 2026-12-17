// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { askComposerFadeStyle, launchAskComposerWords } from './askComposerMotion';

type Listener = () => void;
const prototype = HTMLElement.prototype as { animate?: unknown };
const listeners: Record<string, Listener[]> = {};
const animate = vi.fn(() => ({
  addEventListener: (type: string, listener: Listener) => { (listeners[type] ??= []).push(listener); },
}));

function setReduced(reduced: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: reduced && query.includes('reduce'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
}

function field(): HTMLTextAreaElement {
  const row = document.createElement('div');
  const area = document.createElement('textarea');
  row.appendChild(area);
  document.body.appendChild(row);
  return area;
}

const ghost = () => document.querySelector<HTMLElement>('[data-ask-composer-words-ghost]');

beforeEach(() => {
  for (const key of Object.keys(listeners)) Reflect.deleteProperty(listeners, key);
  animate.mockClear();
  prototype.animate = animate;
  setReduced(false);
});
afterEach(() => {
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  Reflect.deleteProperty(prototype, 'animate');
});

describe('launchAskComposerWords', () => {
  it('leaves a one-line, hidden, unfocusable copy of the words that launches upward and is removed on finish', () => {
    const copy = launchAskComposerWords(field(), 'make the mug\n  warmer ');
    expect(copy).toBe(ghost());
    expect(copy?.textContent).toBe('make the mug warmer');
    expect(copy?.getAttribute('aria-hidden')).toBe('true');
    expect(copy?.hasAttribute('inert')).toBe(true);
    expect(copy?.hasAttribute('tabindex')).toBe(false);
    expect(copy?.style.pointerEvents).toBe('none');
    expect(copy?.style.whiteSpace).toBe('nowrap');
    const [frames, options] = animate.mock.calls[0] as unknown as [Keyframe[], KeyframeAnimationOptions];
    expect(frames.at(-1)).toMatchObject({ opacity: 0, transform: 'translateY(-8px)' });
    expect(options).toMatchObject({ duration: 240 });
    for (const listener of listeners.finish ?? []) listener();
    expect(ghost()).toBeNull();
  });

  it('is removed on cancel too', () => {
    launchAskComposerWords(field(), 'warmer');
    for (const listener of listeners.cancel ?? []) listener();
    expect(ghost()).toBeNull();
  });

  it('adds nothing under reduced motion, without words, or without a field', () => {
    setReduced(true);
    expect(launchAskComposerWords(field(), 'warmer')).toBeNull();
    setReduced(false);
    expect(launchAskComposerWords(field(), '   ')).toBeNull();
    expect(launchAskComposerWords(null, 'warmer')).toBeNull();
    expect(ghost()).toBeNull();
    expect(animate).not.toHaveBeenCalled();
  });
});

describe('launchAskComposerWords failure', () => {
  it('never throws, and leaves nothing behind, when the animation API misbehaves', () => {
    prototype.animate = () => ({});
    expect(() => launchAskComposerWords(field(), 'warmer')).not.toThrow();
    expect(ghost()).toBeNull();
  });
});

describe('askComposerFadeStyle', () => {
  it('hides by opacity and visibility over the exit token, easing in on the way out', () => {
    expect(askComposerFadeStyle(true)).toMatchObject({ opacity: 1, visibility: 'visible' });
    const hidden = askComposerFadeStyle(false);
    expect(hidden).toMatchObject({ opacity: 0, visibility: 'hidden' });
    expect(String(hidden.transition)).toContain('opacity var(--mo-exit) var(--ease-in)');
    expect(String(hidden.transition)).toContain('transform var(--mo-press)');
  });
});
