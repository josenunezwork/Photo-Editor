// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { START_HELD_AFTER_STOP_MS } from '@/ui/primitives/startHeldAfterStop';
import { AskKeptPill, ASK_KEPT_PILL_MS } from './AskKeptPill';
import { ASK_KEPT_PILL_COPY } from './askKeptPillCopy';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

const pill = () => document.querySelector<HTMLElement>('[data-ask-kept-pill]');
const pass = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
/** The pill arrives, and swaps, under the pointer: a deliberate press comes after the hold. */
const passHold = () => pass(START_HELD_AFTER_STOP_MS);

describe('AskKeptPill', () => {
  it('is 36 px tall and shadowed like the bar row beside it, so Keep does not shrink the bar', () => {
    render(<AskKeptPill kind="kept" onUndo={vi.fn()} />);
    expect(pill()?.className).toContain('h-9');
    expect(pill()?.className).not.toContain('h-8');
    expect(pill()?.className).toContain('shadow-black/20');
    expect(pill()?.className).not.toContain('shadow-black/30');
  });

  it('kept: says Kept once, in the bar’s seat, and Undo calls onUndo once', () => {
    const onUndo = vi.fn();
    render(<AskKeptPill kind="kept" onUndo={onUndo} />);
    expect(pill()?.dataset.askKeptPill).toBe('kept');
    expect(pill()?.parentElement?.dataset.askKeptPillSeat).toBe('true');
    expect(screen.getByRole('status').textContent).toBe(ASK_KEPT_PILL_COPY.kept);
    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(pill()?.querySelector('[data-ask-draft-bar-glyph="keep"]')).not.toBeNull();
    passHold();
    fireEvent.click(screen.getByRole('button', { name: ASK_KEPT_PILL_COPY.undo }));
    expect(onUndo).toHaveBeenCalledTimes(1);
  });

  it('after Undo it reads Undone with Redo, which calls onRedo once and reads Kept again', () => {
    const onUndo = vi.fn(); const onRedo = vi.fn();
    render(<AskKeptPill kind="kept" onUndo={onUndo} onRedo={onRedo} />);
    passHold();
    fireEvent.click(screen.getByRole('button', { name: ASK_KEPT_PILL_COPY.undo }));
    expect(pill()?.dataset.askKeptPill).toBe('undone');
    expect(screen.getByRole('status').textContent).toBe(ASK_KEPT_PILL_COPY.undone);
    expect(screen.queryByRole('button', { name: ASK_KEPT_PILL_COPY.undo })).toBeNull();
    passHold();
    fireEvent.click(screen.getByRole('button', { name: 'Redo' }));
    expect(onRedo).toHaveBeenCalledTimes(1);
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(pill()?.dataset.askKeptPill).toBe('kept');
  });

  it('a pill mounted on a Keep already undone elsewhere reads Undone with Redo', () => {
    const onRedo = vi.fn();
    const rendered = render(<AskKeptPill kind="kept" undone onUndo={vi.fn()} onRedo={onRedo} />);
    expect(pill()?.dataset.askKeptPill).toBe('undone');
    passHold();
    fireEvent.click(screen.getByRole('button', { name: 'Redo' }));
    expect(onRedo).toHaveBeenCalledTimes(1);
    rendered.rerender(<AskKeptPill kind="kept" undone={false} onUndo={vi.fn()} onRedo={onRedo} />);
    expect(pill()?.dataset.askKeptPill).toBe('kept');
    rendered.rerender(<AskKeptPill kind="kept" undone onUndo={vi.fn()} onRedo={onRedo} />);
    expect(pill()?.dataset.askKeptPill).toBe('undone');
  });

  it('takes the seat from a leaving bar copy, so the bar and the pill are never drawn there together', () => {
    const ghost = document.createElement('div');
    ghost.setAttribute('data-ask-draft-bar-ghost', 'discarded');
    document.body.append(ghost);
    render(<AskKeptPill kind="discarded" onBringBack={vi.fn()} />);
    expect(ghost.isConnected).toBe(false);
  });

  it('leaves after 6 s and tells the mount once', () => {
    const onLeave = vi.fn();
    render(<AskKeptPill kind="kept" onLeave={onLeave} />);
    pass(ASK_KEPT_PILL_MS.kept - 1);
    expect(pill()).not.toBeNull();
    expect(onLeave).not.toHaveBeenCalled();
    pass(1);
    expect(pill()).toBeNull();
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('Undone gets its own 6 s from the press', () => {
    render(<AskKeptPill kind="kept" />);
    pass(5000);
    passHold();
    fireEvent.click(screen.getByRole('button', { name: ASK_KEPT_PILL_COPY.undo }));
    pass(5999);
    expect(pill()?.dataset.askKeptPill).toBe('undone');
    pass(1);
    expect(pill()).toBeNull();
  });

  it('stays while hovered, then leaves once the pointer has gone', () => {
    const onLeave = vi.fn();
    render(<AskKeptPill kind="kept" onLeave={onLeave} />);
    pass(5000);
    fireEvent.mouseEnter(pill()!);
    pass(60_000);
    expect(pill()).not.toBeNull();
    fireEvent.mouseLeave(pill()!);
    // One second was left; the pill still gives a departing hand a moment.
    pass(1499);
    expect(pill()).not.toBeNull();
    pass(1);
    expect(pill()).toBeNull();
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('stays while it holds keyboard focus', () => {
    render(<AskKeptPill kind="kept" />);
    const undo = screen.getByRole('button', { name: ASK_KEPT_PILL_COPY.undo });
    act(() => { undo.focus(); });
    pass(60_000);
    expect(pill()).not.toBeNull();
    act(() => { undo.blur(); });
    pass(ASK_KEPT_PILL_MS.kept);
    expect(pill()).toBeNull();
  });

  it('discarded: leaves after 8 s, not 6', () => {
    const onLeave = vi.fn();
    render(<AskKeptPill kind="discarded" onLeave={onLeave} />);
    expect(screen.getByRole('status').textContent).toBe(ASK_KEPT_PILL_COPY.discarded);
    expect(pill()?.querySelector('svg')).toBeNull();
    pass(ASK_KEPT_PILL_MS.discarded - 1);
    expect(pill()).not.toBeNull();
    pass(1);
    expect(pill()).toBeNull();
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('discarded: Bring back calls once and the pill goes at once', () => {
    const onBringBack = vi.fn(); const onLeave = vi.fn();
    render(<AskKeptPill kind="discarded" onBringBack={onBringBack} onLeave={onLeave} />);
    passHold();
    fireEvent.click(screen.getByRole('button', { name: 'Bring Back' }));
    expect(onBringBack).toHaveBeenCalledTimes(1);
    expect(pill()).toBeNull();
    pass(ASK_KEPT_PILL_MS.discarded);
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('clears its timer when the mount drops it', () => {
    const onLeave = vi.fn();
    const view = render(<AskKeptPill kind="kept" onLeave={onLeave} />);
    view.unmount();
    pass(ASK_KEPT_PILL_MS.kept);
    expect(onLeave).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('inline placement leaves placing to the mount', () => {
    render(<AskKeptPill kind="kept" placement="inline" />);
    expect(document.querySelector('[data-ask-kept-pill-seat]')).toBeNull();
    expect(pill()).not.toBeNull();
  });

  it('inline, as the bar mounts it, the bar still closes into the pill, with or without a measured box', () => {
    const real = HTMLElement.prototype.animate;
    const animate = vi.fn((_frames: Keyframe[]) => ({ cancel: vi.fn(), addEventListener: vi.fn() }));
    HTMLElement.prototype.animate = animate as unknown as typeof HTMLElement.prototype.animate;
    const box = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function rect(this: HTMLElement) { return { width: this.hasAttribute('data-ask-kept-pill') ? 120 : 600, height: 36 } as DOMRect; });
    const widths = () => animate.mock.calls.map(([frames]) => frames.map(frame => frame.width)).filter(pair => pair[0] !== undefined);
    try {
      render(<AskKeptPill kind="kept" placement="inline" from={{ width: 480, height: 36 }} />);
      expect(widths()).toEqual([['480px', '120px']]);
      cleanup(); animate.mockClear();
      render(<AskKeptPill kind="discarded" placement="inline" />);
      expect(widths()).toEqual([['600px', '120px']]);
      // Undo or Redo remounts a pill the bar already closed into: it fades in and no bar is drawn again.
      cleanup(); animate.mockClear();
      render(<AskKeptPill kind="kept" placement="inline" from={{ width: 480, height: 36 }} returning />);
      expect(widths()).toEqual([]);
      expect(animate).toHaveBeenCalledTimes(1);
    } finally { box.mockRestore(); HTMLElement.prototype.animate = real; }
  });
});

it('names the pill\'s second press Redo, as the Edit menu and History do, and says Undo takes a Keep back', async () => {
  const { ASK_ANNOUNCEMENT_COPY } = await import('./askCopy');
  expect(ASK_KEPT_PILL_COPY.keepAgain).toBe('Redo');
  expect(ASK_ANNOUNCEMENT_COPY.committed).toBe('The edit was kept. Undo takes it back.');
});
