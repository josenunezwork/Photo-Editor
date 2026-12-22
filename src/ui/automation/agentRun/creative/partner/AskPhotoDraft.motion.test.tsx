// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AskDraftBar, type AskDraftBarProps } from './AskPhotoDraft';
import { ASK_COPY } from './askCopy';

const realAnimate = HTMLElement.prototype.animate;
const realMatchMedia = window.matchMedia;
let host: HTMLDivElement;
let animate: ReturnType<typeof vi.fn>;

function media(reduced: boolean) {
  window.matchMedia = vi.fn((query: string) => ({ matches: reduced && query.includes('reduce'), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia;
}

function props(overrides: Partial<AskDraftBarProps> = {}): AskDraftBarProps {
  return {
    name: 'Warmer', keepLabel: ASK_COPY.keep, onDiscard: vi.fn(), discardDisabled: false, holding: false, onHoldChange: vi.fn(), beforeAvailable: true,
    keep: { canKeep: true, checking: false, pending: false, samePhoto: false, reason: null, failure: null, keep: vi.fn() },
    ...overrides,
  };
}

const bar = () => host.querySelector<HTMLElement>('[data-ask-draft-bar="true"]');
const ghost = () => host.querySelector<HTMLElement>('[data-ask-draft-bar-ghost]');

beforeEach(() => {
  host = document.createElement('div'); host.id = 'canvas-workspace'; document.body.append(host);
  animate = vi.fn(() => ({ cancel: vi.fn(), addEventListener: vi.fn() }));
  HTMLElement.prototype.animate = animate as unknown as typeof HTMLElement.prototype.animate;
  media(false);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 600, height: 40 } as DOMRect);
});
afterEach(() => {
  cleanup();
  HTMLElement.prototype.animate = realAnimate;
  window.matchMedia = realMatchMedia;
  vi.restoreAllMocks();
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('the draft bar leaves the way it came', () => {
  it('calls Keep synchronously on the click, before any motion, and Keep is still the bar’s own', () => {
    const input = props();
    render(<AskDraftBar {...input} />);
    animate.mockClear();
    fireEvent.click(within(bar()!).getByRole('button', { name: ASK_COPY.keep }));
    expect(input.keep.keep).toHaveBeenCalledTimes(1);
    expect(animate).not.toHaveBeenCalled();
  });

  it('a discarded bar drops away', async () => {
    const input = props();
    const rendered = render(<AskDraftBar {...input} />);
    fireEvent.click(within(bar()!).getByRole('button', { name: ASK_COPY.discard }));
    expect(input.onDiscard).toHaveBeenCalledTimes(1);
    rendered.unmount();
    await act(async () => { await Promise.resolve(); });
    expect(bar()).toBeNull();
    expect(ghost()?.getAttribute('data-ask-draft-bar-ghost')).toBe('discarded');
    expect(ghost()?.querySelector('.mo-tick')).toBeNull();
  });

  it('plays no exit when the bar leaves for any reason but Keep or Discard', async () => {
    const rendered = render(<AskDraftBar {...props()} />);
    rendered.unmount();
    await act(async () => { await Promise.resolve(); });
    expect(ghost()).toBeNull();
    expect(bar()).toBeNull();
  });

  it('makes no copy under reduced motion', async () => {
    media(true);
    const rendered = render(<AskDraftBar {...props()} />);
    fireEvent.click(within(bar()!).getByRole('button', { name: ASK_COPY.discard }));
    rendered.unmount();
    await act(async () => { await Promise.resolve(); });
    expect(ghost()).toBeNull();
    expect(bar()).toBeNull();
  });
});

describe('the 1:1 loupe eases', () => {
  it('pops in, pops out, and is `hidden` once fully closed', () => {
    vi.useFakeTimers();
    const capture = vi.fn(() => new Promise<null>(() => undefined));
    render(<AskDraftBar {...props({ spotlight: { frameId: 'f', capture } })} />);
    const loupe = () => host.querySelector<HTMLElement>('[data-ask-seam-loupe="true"]')!;
    const toggle = within(bar()!).getByRole('button', { name: ASK_COPY.seamLoupe });
    expect(loupe().hidden).toBe(true);
    expect(loupe().className).toContain('hidden');
    fireEvent.click(toggle);
    expect(loupe().hidden).toBe(false);
    expect(loupe().className).toContain('animate-pop-in');
    expect(loupe().className).toContain('origin-bottom-left');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    expect(loupe().className).toContain('animate-pop-out');
    expect(loupe().getAttribute('aria-hidden')).toBe('true');
    act(() => { vi.advanceTimersByTime(200); });
    expect(loupe().hidden).toBe(true);
    expect(loupe().className).toContain('hidden');
    expect(loupe().className).not.toContain('animate-pop-out');
  });
});
