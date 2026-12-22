// @vitest-environment jsdom
import { useState, type ReactNode } from 'react';
import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { ASK_COPY, ASK_REFUSAL_COPY } from './askCopy';
import { AskDraftBar, type AskDraftBarProps } from './AskPhotoDraft';
import { ASK_RESULT_BEFORE_HOLD_MS, AskResultBar, type AskResultBarProps } from './AskResultBar';
import { ASK_RESULT_BAR_COPY } from './askResultBarCopy';
import { AskStrengthControlView } from './AskStrength';

let workspace: HTMLDivElement;
beforeEach(() => { workspace = document.createElement('div'); workspace.id = 'canvas-workspace'; document.body.append(workspace); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); document.body.replaceChildren(); });

const slider = <AskStrengthControlView control={{ value: 100, pending: false, enabled: true, set: vi.fn() }} />;

/** An on-device draft, through the adapter the Ask panel mounts. */
function deviceProps(overrides: Partial<AskDraftBarProps> = {}): AskDraftBarProps {
  return {
    name: 'Warmer', keepLabel: ASK_COPY.keep, onDiscard: vi.fn(), discardDisabled: false, holding: false, onHoldChange: vi.fn(), beforeAvailable: true,
    keep: { canKeep: true, checking: false, pending: false, samePhoto: false, reason: null, failure: null, keep: vi.fn() },
    ...overrides,
  };
}

/** An image-engine result, as its surface will hand it to the same bar: a name, one thing to check, no amount. */
function engineProps(overrides: Partial<AskResultBarProps> = {}): AskResultBarProps {
  return {
    label: 'Result on your photo', name: 'White background, shadow added',
    before: { showing: false, available: true, onChange: vi.fn() },
    discard: { onDiscard: vi.fn() },
    keep: { onKeep: vi.fn(), canKeep: true },
    checkLine: { text: 'Done: white background. Not done: the reflection.', end: <span data-test-spend="true">$0.13 · 1 try</span> },
    ...overrides,
  };
}

const order = (root: Element) => [...root.querySelectorAll('[data-ask-result-part]')].map(part => part.getAttribute('data-ask-result-part'));
/** Buttons with a fill of their own at rest; hover, pressed and disabled tints are states, not fills. */
const filled = (root: Element) => [...root.querySelectorAll('button')].filter(button => button.className.split(/\s+/u).some(token => /^bg-(?!transparent)/u.test(token)));
const bar = (root: Element = document.body) => root.querySelector<HTMLElement>('[data-ask-result-bar]')!;

describe('a bar that has just come back where its pill was', () => {
  it('neither keeps nor discards until the hold ends, and keeps focus', () => {
    const spies = { onKeep: vi.fn(), onDiscard: vi.fn() };
    const shown = (seatHeld: 'held' | false) => <AskResultBar {...engineProps({ discard: { onDiscard: spies.onDiscard }, keep: { onKeep: spies.onKeep, canKeep: true, seatHeld } })} />;
    const view = render(shown('held'));
    const keep = view.container.querySelector<HTMLButtonElement>('[data-ask-result-part="keep"]')!;
    const discard = view.container.querySelector<HTMLButtonElement>('[data-ask-result-part="discard"]')!;
    keep.focus();
    for (const button of [keep, discard]) { expect(button.getAttribute('aria-disabled')).toBe('true'); expect(button.disabled).toBe(false); fireEvent.click(button); }
    expect([spies.onKeep.mock.calls.length, spies.onDiscard.mock.calls.length]).toEqual([0, 0]);
    view.rerender(shown(false));
    expect(document.activeElement).toBe(keep);
    for (const button of [keep, discard]) { expect(button.getAttribute('aria-disabled')).toBeNull(); fireEvent.click(button); }
    expect([spies.onKeep.mock.calls.length, spies.onDiscard.mock.calls.length]).toEqual([1, 1]);
  });
});

describe('one bar for every result', () => {
  it('draws a device draft and an engine result in the same order, with Keep last and the only filled control', () => {
    render(<AskDraftBar {...deviceProps()} />);
    const device = bar(workspace);
    const engine = bar(render(<AskResultBar {...engineProps()} />).container);
    expect(order(device)).toEqual(['name', 'before', 'discard', 'keep']);
    expect(order(engine)).toEqual(order(device));
    for (const root of [device, engine]) {
      expect(filled(root)).toEqual([root.querySelector('[data-ask-keep="bar"]')]);
      expect(root.querySelector('[data-ask-keep="bar"]')!.textContent).toBe(ASK_COPY.keep);
      expect([...root.querySelectorAll('[data-ask-result-part] button, button[data-ask-result-part]')].map(button => button.textContent))
        .toEqual([ASK_COPY.before, ASK_COPY.discard, ASK_COPY.keep]);
    }
  });

  it('puts the amount between the name and Before on both, only when the result can be scaled', () => {
    render(<AskDraftBar {...deviceProps({ strength: slider })} />);
    const engine = bar(render(<AskResultBar {...engineProps({ amount: slider })} />).container);
    expect(order(bar(workspace))).toEqual(['name', 'amount', 'before', 'discard', 'keep']);
    expect(order(engine)).toEqual(['name', 'amount', 'before', 'discard', 'keep']);
    // The amount is one slider: no − / + buttons and no second per-cent.
    for (const root of [bar(workspace), engine]) {
      const seat = root.querySelector<HTMLElement>('[data-ask-result-part="amount"]')!;
      expect(within(seat).getAllByRole('slider')).toHaveLength(1);
      expect(within(seat).queryAllByRole('button')).toEqual([]);
      expect(filled(root)).toHaveLength(1);
    }
  });

  it('says the amount once: the named value rides the slider thumb and the name is the change alone', () => {
    const graph = { regions: [], operations: [{ kind: 'temperature', scope: { kind: 'whole-photo' }, temperaturePermille: 230 }] } as unknown as CreativeAssignmentGraphV1;
    const rendered = render(<AskDraftBar {...deviceProps({ name: 'A little warmer', graph, strength: slider })} />);
    const name = () => workspace.querySelector('[data-ask-draft-name]')!.getAttribute('title');
    expect(name()).toBe('Warmer');
    expect(workspace.querySelector('[data-ask-dose-label]')!.textContent).toBe('+23%');
    expect(within(workspace).getByRole('slider').getAttribute('aria-valuetext')).toBe('+23%');
    expect(bar(workspace).textContent!.match(/%/gu)).toHaveLength(1);
    // With nothing to scale, the name carries its own value.
    rendered.rerender(<AskDraftBar {...deviceProps({ name: 'A little warmer', graph })} />);
    expect(name()).toBe('Warmer +23%');
    // A slider that scales an earlier look is not this name's amount.
    rendered.rerender(<AskDraftBar {...deviceProps({ name: 'A little warmer', graph, strength: slider, strengthLook: 'Brighter, +20%.' })} />);
    expect(name()).toBe('Warmer +23%');
    expect(workspace.querySelector('[data-ask-dose-label]')).toBeNull();
  });
});

describe('Before', () => {
  function Harness({ onKeep = vi.fn() }: { onKeep?: () => void }): ReactNode {
    const [showing, setShowing] = useState(false);
    return <AskResultBar {...engineProps({ before: { showing, available: true, onChange: setShowing }, keep: { onKeep, canKeep: true } })} />;
  }
  const before = (root: Element) => within(root as HTMLElement).getByRole('button', { name: ASK_COPY.before });

  it('a click shows Before and it stays after pointer-up; the next click puts the result back', () => {
    vi.useFakeTimers();
    const onKeep = vi.fn();
    const { container } = render(<Harness onKeep={onKeep} />);
    const button = before(container);
    expect(button.getAttribute('aria-pressed')).toBe('false');
    fireEvent.pointerDown(button, { button: 0, pointerId: 1 });
    expect(button.getAttribute('aria-pressed')).toBe('true');
    act(() => { vi.advanceTimersByTime(120); });
    fireEvent.pointerUp(button, { button: 0, pointerId: 1 });
    fireEvent.lostPointerCapture(button, { pointerId: 1 });
    expect(button.getAttribute('aria-pressed')).toBe('true');
    // The bar says so, and Keep waits: nobody keeps a result they are not looking at.
    expect(container.querySelector('[data-ask-draft-status]')!.textContent).toBe(ASK_RESULT_BAR_COPY.showingBefore);
    const keep = container.querySelector<HTMLElement>('[data-ask-keep="bar"]')!;
    expect(keep.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(keep);
    expect(onKeep).not.toHaveBeenCalled();
    fireEvent.pointerDown(button, { button: 0, pointerId: 2 });
    fireEvent.pointerUp(button, { button: 0, pointerId: 2 });
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(keep.getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(keep);
    expect(onKeep).toHaveBeenCalledOnce();
  });

  it('a press held for 300 ms is a peek: releasing it puts the result back', () => {
    vi.useFakeTimers();
    const { container } = render(<Harness />);
    const button = before(container);
    fireEvent.pointerDown(button, { button: 0, pointerId: 1 });
    expect(button.getAttribute('aria-pressed')).toBe('true');
    act(() => { vi.advanceTimersByTime(ASK_RESULT_BEFORE_HOLD_MS); });
    expect(button.getAttribute('aria-pressed')).toBe('true');
    fireEvent.pointerUp(button, { button: 0, pointerId: 1 });
    expect(button.getAttribute('aria-pressed')).toBe('false');
    // The keyboard is the same control: a tap stays, a hold peeks.
    fireEvent.keyDown(button, { key: ' ' });
    fireEvent.keyUp(button, { key: ' ' });
    expect(button.getAttribute('aria-pressed')).toBe('true');
    fireEvent.keyDown(button, { key: 'Enter' });
    fireEvent.keyUp(button, { key: 'Enter' });
    expect(button.getAttribute('aria-pressed')).toBe('false');
    fireEvent.keyDown(button, { key: ' ' });
    act(() => { vi.advanceTimersByTime(ASK_RESULT_BEFORE_HOLD_MS + 50); });
    fireEvent.keyUp(button, { key: ' ' });
    expect(button.getAttribute('aria-pressed')).toBe('false');
  });

  it('toggles for an activation with no pointer or key behind it, and waits while there is no picture or a Keep settles', () => {
    const { container } = render(<Harness />);
    fireEvent.click(before(container));
    expect(before(container).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(before(container));
    expect(before(container).getAttribute('aria-pressed')).toBe('false');
    cleanup();
    const onChange = vi.fn();
    const waiting = render(<AskResultBar {...engineProps({ before: { showing: false, available: false, onChange } })} />);
    expect(before(waiting.container).getAttribute('aria-disabled')).toBe('true');
    fireEvent.pointerDown(before(waiting.container), { button: 0, pointerId: 1 });
    fireEvent.click(before(waiting.container));
    waiting.rerender(<AskResultBar {...engineProps({ before: { showing: false, available: true, onChange }, keep: { onKeep: vi.fn(), canKeep: false, pending: true } })} />);
    fireEvent.keyDown(before(waiting.container), { key: ' ' });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('never outlives the bar', () => {
    const onChange = vi.fn();
    const rendered = render(<AskResultBar {...engineProps({ before: { showing: true, available: true, onChange } })} />);
    rendered.unmount();
    expect(onChange).toHaveBeenCalledExactlyOnceWith(false);
  });
});

describe('status, slots and refusals', () => {
  it('says a status only while true, beside the name, and the device draft says "Showing before"', () => {
    const rendered = render(<AskDraftBar {...deviceProps()} />);
    expect(workspace.querySelector('[data-ask-draft-status]')).toBeNull();
    rendered.rerender(<AskDraftBar {...deviceProps({ holding: true })} />);
    const status = workspace.querySelector<HTMLElement>('[data-ask-draft-status]')!;
    expect(status.textContent).toBe(ASK_RESULT_BAR_COPY.showingBefore);
    expect(status.parentElement).toBe(workspace.querySelector('[data-ask-result-part="name"]'));
    expect(workspace.querySelector('[data-ask-keep="bar"]')!.getAttribute('aria-describedby')).toBe(status.id);
  });

  it('draws at most one check line, with spend at its right end, outside the bar\'s own rows', () => {
    const { container } = render(<AskResultBar {...engineProps()} />);
    const lines = container.querySelectorAll('[data-ask-result-check]');
    expect(lines).toHaveLength(1);
    expect(lines[0]!.querySelector('[data-ask-result-check-text]')!.textContent).toBe('Done: white background. Not done: the reflection.');
    expect(lines[0]!.querySelector('[data-ask-result-check-text]')!.className).not.toMatch(/truncate|line-clamp/u);
    const end = lines[0]!.querySelector('[data-ask-result-check-end]')!;
    expect(end.textContent).toBe('$0.13 · 1 try');
    expect(end.className).toContain('ml-auto');
    // It floats beside the bar, so the bar keeps its height and the photo its fit.
    const stack = container.querySelector<HTMLElement>('[data-ask-result-stack]')!;
    expect(stack.className).toContain('absolute');
    expect(stack.className).toContain('bottom-full');
    cleanup();
    expect(render(<AskResultBar {...engineProps({ checkLine: null })} />).container.querySelector('[data-ask-result-stack]')).toBeNull();
    cleanup();
    expect(render(<AskResultBar {...engineProps({ checkLine: { text: '' } })} />).container.querySelector('[data-ask-result-check]')).toBeNull();
  });

  it('stacks `above` over the check line, and under a bar pinned to the top of the photo the stack hangs below', () => {
    const { container } = render(<AskResultBar {...engineProps({ above: <div data-test-versions="true">versions</div> })} />);
    const stack = container.querySelector<HTMLElement>('[data-ask-result-stack]')!;
    expect([...stack.children].map(child => child.hasAttribute('data-ask-result-above') ? 'above' : 'check')).toEqual(['above', 'check']);
    expect(stack.querySelector('[data-test-versions]')).not.toBeNull();
    cleanup();
    const below = render(<AskResultBar {...engineProps({ stackSide: 'below' })} />).container.querySelector<HTMLElement>('[data-ask-result-stack]')!;
    expect(below.className).toContain('top-full');
    expect(below.className).toContain('flex-col-reverse');
  });

  it('gives its seat to the settled pill in place of the bar', () => {
    const { container } = render(<AskResultBar {...engineProps({ settled: <p data-test-kept="true">Kept · Undo</p>, className: 'absolute z-[9]', style: { left: 12 },
      rootProps: { 'data-ask-draft-bar': 'true' } })} />);
    const seat = bar(container);
    expect(seat.getAttribute('data-ask-result-bar')).toBe('settled');
    expect(seat.textContent).toBe('Kept · Undo');
    expect(seat.querySelector('button')).toBeNull();
    expect(order(seat)).toEqual([]);
    // The same seat: the surface's hook and placement stay on it.
    expect(seat.getAttribute('data-ask-draft-bar')).toBe('true');
    expect(seat.style.left).toBe('12px');
    expect(seat.className).toContain('absolute');
  });

  it('names Enter in Keep\'s keys (no ↵ cap) while Enter keeps, and names several unkept changes on the one line', () => {
    const rendered = render(<AskResultBar {...engineProps()} />);
    const keep = () => rendered.container.querySelector<HTMLElement>('[data-ask-keep="bar"]')!;
    expect(keep().querySelector('[data-ask-result-enter-cap]')).toBeNull();
    expect(keep().getAttribute('aria-keyshortcuts')).toBe('K');
    rendered.rerender(<AskResultBar {...engineProps({ enterKeeps: true, parts: [{ key: 'a', name: 'Warmer' }, { key: 'b', name: 'Blurred background' }] })} />);
    expect(keep().querySelector('[data-ask-result-enter-cap]')).toBeNull();
    expect(keep().textContent).not.toContain('↵');
    expect(keep().getAttribute('aria-keyshortcuts')).toBe('K Enter');
    expect(rendered.container.querySelector('[data-ask-draft-name]')!.getAttribute('title')).toBe('Warmer · Blurred background');
    rendered.rerender(<AskResultBar {...engineProps({ parts: [{ key: 'a', name: 'Warmer' }] })} />);
    expect(rendered.container.querySelector('[data-ask-draft-name]')!.getAttribute('title')).toBe('White background, shadow added');
  });

  it('refuses with aria-disabled, so a busy or refused control keeps focus and does nothing', () => {
    const onDiscard = vi.fn(), onKeep = vi.fn();
    const { container } = render(<AskResultBar {...engineProps({ discard: { onDiscard, disabled: true }, keep: { onKeep, canKeep: false, checking: true } })} />);
    const buttons = [...container.querySelectorAll<HTMLButtonElement>('[data-ask-result-bar] button')];
    expect(buttons.every(button => !button.disabled)).toBe(true);
    const discard = within(container).getByRole('button', { name: ASK_COPY.discard });
    const keep = within(container).getByRole('button', { name: ASK_COPY.keep });
    expect(discard.getAttribute('aria-disabled')).toBe('true');
    expect(keep.getAttribute('aria-disabled')).toBe('true');
    keep.focus();
    fireEvent.click(keep); fireEvent.click(discard);
    expect(document.activeElement).toBe(keep);
    expect(onKeep).not.toHaveBeenCalled();
    expect(onDiscard).not.toHaveBeenCalled();
  });
});

describe('the bar\'s rows follow its controls', () => {
  it('stacks only while the controls leave the name no room, measured again once Before or a Keep stops holding the rows', () => {
    // A 600 px bar whose controls are wide (a "Finding edges…" label) and then narrow again.
    let controlsWide = true;
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.hasAttribute('data-ask-draft-controls') ? (controlsWide ? 560 : 120) : 0;
    });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return { width: this.hasAttribute('data-ask-result-bar') ? 600 : 0, height: 40, top: 0, left: 0, right: 0, bottom: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    });
    const stacked = () => bar().className.includes(' grid-cols-1 ');
    const props = (showing: boolean) => engineProps({ checkLine: null, before: { showing, available: true, onChange: vi.fn() } });
    const rendered = render(<AskResultBar {...props(false)} />);
    expect(stacked()).toBe(true);
    // Before is held while the controls narrow: the bar keeps the rows it had, as it must while the photo is compared.
    controlsWide = false;
    rendered.rerender(<AskResultBar {...props(true)} />);
    expect(stacked()).toBe(true);
    // Before let go: the bar measures again and the name has its row back.
    rendered.rerender(<AskResultBar {...props(false)} />);
    expect(stacked()).toBe(false);
  });
});


describe('the newest part × hands focus to the request box', () => {
  it('withdraws once and moves focus to the request box; a refused × does neither', () => {
    const box = document.createElement('textarea');
    box.setAttribute('data-ask-composer', 'true');
    document.body.append(box);
    const onRemove = vi.fn();
    const parts = [{ key: 'a', name: 'Warmer' }, { key: 'b', name: 'Blurred background', onRemove }];
    const rendered = render(<AskResultBar {...engineProps({ parts })} />);
    const remove = () => rendered.container.querySelector<HTMLButtonElement>('[data-ask-result-part-remove="b"]')!;
    remove().focus();
    fireEvent.click(remove());
    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(box);

    rendered.rerender(<AskResultBar {...engineProps({ parts, discard: { onDiscard: vi.fn(), disabled: true } })} />);
    remove().focus();
    fireEvent.click(remove());
    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(remove());
    box.remove();
  });
});

describe('a Keep that is off says why', () => {
  const tip = async (keep: Partial<AskDraftBarProps['keep']>) => {
    render(<AskDraftBar {...deviceProps({ keep: { ...deviceProps().keep, ...keep } })} />);
    const button = bar(workspace).querySelector<HTMLElement>('[data-ask-keep="bar"]')!;
    await act(async () => { button.focus(); });
    return document.querySelector('[role="tooltip"]')?.textContent ?? '';
  };

  it('gives the check’s own reason while it runs, and the keys once Keep is ready', async () => {
    expect(await tip({ canKeep: false, checking: true, reason: ASK_REFUSAL_COPY['proof-unavailable'] })).toBe(ASK_REFUSAL_COPY['proof-unavailable']);
    cleanup();
    expect(await tip({})).toContain(ASK_COPY.keep);
  });
});
