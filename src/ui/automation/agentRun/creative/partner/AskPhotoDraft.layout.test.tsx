// @vitest-environment jsdom
import { act, cleanup, render, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AskDraftBar, askDraftBarLayout, askDraftBarNameSqueezed, askDraftBarReply, type AskDraftBarProps } from './AskPhotoDraft';
import { AskStrengthControlView } from './AskStrength';
import { ASK_COPY } from './askCopy';
import { ASK_DRAFT_BAR_COPY } from './askDraftBarCopy';

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); document.body.replaceChildren(); });

describe('bar width steps', () => {
  it.each([
    ['stacked', 440, true, false],
    ['slider', 600, 88, 112],
  ] as const)('%s changes at %s in both directions', (field, edge, below, above) => {
    expect(askDraftBarLayout(edge)[field]).toBe(above);
    expect(askDraftBarLayout(edge - 1)[field]).toBe(below);
    expect(askDraftBarLayout(edge)[field]).toBe(above);
  });

  it('stacks only a bar too narrow for one row and gives the full 640 px bar every control', () => {
    expect(askDraftBarLayout(400)).toEqual({ stacked: true, lookBeside: false, slider: 88 });
    expect(askDraftBarLayout(640)).toEqual({ stacked: false, lookBeside: true, slider: 112 });
  });
});

function mountBar(width = 640) {
  const host = document.createElement('div'); host.id = 'canvas-workspace'; document.body.append(host);
  let currentWidth = width;
  const rect = HTMLElement.prototype.getBoundingClientRect;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return this.dataset.askDraftBar ? { width: currentWidth, top: 0 } as DOMRect : rect.call(this);
  });
  const observers: ResizeObserverCallback[] = [];
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: ResizeObserverCallback) { observers.push(callback); }
    observe() {} unobserve() {} disconnect() {}
  });
  const props: AskDraftBarProps = {
    name: 'A long name that must stay available in full', keepLabel: ASK_COPY.keep,
    keep: { canKeep: true, checking: false, pending: false, samePhoto: false, reason: null, failure: null, keep: vi.fn() },
    onDiscard: vi.fn(), discardDisabled: false, holding: false, onHoldChange: vi.fn(), beforeAvailable: true,
    strength: <AskStrengthControlView control={{ value: 100, pending: false, enabled: true, set: vi.fn() }} />,
  };
  const rendered = render(<AskDraftBar {...props} />);
  const bar = host.querySelector<HTMLElement>('[data-ask-draft-bar]')!;
  return { host, bar, rendered, props, resize(next: number) {
    act(() => { currentWidth = next; observers.forEach(callback => callback([], {} as ResizeObserver)); });
  } };
}

it('shows which look the strength scales beside the slider, and nothing when it scales the draft the bar names', () => {
  const { bar, rendered, props, resize } = mountBar();
  const look = () => bar.querySelector('[data-ask-strength-look]')?.textContent ?? null;
  expect(look()).toBeNull();
  rendered.rerender(<AskDraftBar {...props} name="Straightened" strengthLook="Brighter, +20 %." />);
  expect(look()).toBe('Brighter');
  // Too narrow for it beside the slider: it joins the draft's name on the row above.
  resize(400);
  expect(look()).toBe('Strength: Brighter');
  // It takes only the room the draft's own name leaves.
  expect(bar.querySelector('[data-ask-strength-look]')!.className).toContain('flex-1');
  expect(bar.querySelector('[data-ask-draft-name]')!.className).not.toContain('flex-1');
});

it('floats in the bottom-centre seat as one 36 px row with Keep the only filled control', () => {
  const { bar, resize } = mountBar();
  expect(bar.style.bottom).toBe('var(--canvas-draft-bottom, 12px)');
  expect(bar.style.left).toBe('var(--canvas-draft-x, 50%)');
  expect(bar.style.width).toBe('var(--canvas-draft-width, calc(100% - 24px))');
  expect(bar.style.maxWidth).toBe('640px');
  expect(bar.style.top).toBe('');
  for (const token of ['floating-material', 'rounded-floating', 'min-h-9', 'py-[3px]', 'shadow-black/20', 'grid-cols-[minmax(0,1fr)_auto]']) expect(bar.className).toContain(token);
  expect(bar.className).not.toContain('shadow-black/30');
  expect(bar.style.getPropertyValue('--ask-strength-slider-width')).toBe('112px');
  // The separate per-cent readout is gone, and with it the switch that hid it on a narrow bar.
  expect(bar.style.getPropertyValue('--ask-strength-value-display')).toBe('');
  expect(bar.querySelector('[data-ask-strength-value]')).toBeNull();
  // Before is named by the word it shows, at every width.
  const before = within(bar).getByRole('button', { name: ASK_COPY.before });
  expect(before.textContent).toBe(ASK_COPY.before);
  expect(within(bar).getByRole('slider').getAttribute('aria-valuetext')).toBe(ASK_COPY.strengthValue(100));
  expect(bar.querySelector('[data-ask-draft-name]')?.getAttribute('title')).toBe('A long name that must stay available in full');
  expect(bar.querySelector('[data-ask-draft-name]')?.className).toContain('truncate');
  expect(bar.querySelector('[data-ask-draft-name]')?.querySelector('.sr-only')).toBeNull();
  // A draft at rest is named and nothing else: no "Draft" word, no dot.
  expect(bar.querySelector('[data-ask-draft-status]')).toBeNull();
  expect(bar.querySelector('[data-ask-draft-live-dot]')).toBeNull();
  expect(bar.textContent).not.toContain('Draft');
  const keep = within(bar).getByRole('button', { name: ASK_COPY.keep });
  const discard = within(bar).getByRole('button', { name: ASK_COPY.discard });
  const filled = [...bar.querySelectorAll('button')].filter(button => /(?:^|\s)bg-(?!accent-surface)/.test(button.className.replace(/(?:hover|aria-pressed|aria-disabled:hover):bg-\S+/g, '')));
  expect(filled).toEqual([keep]);
  expect(keep.className).toContain('bg-ask-action');
  for (const button of [before, discard, keep]) {
    expect(button.className).toContain('h-7'); expect(button.className).toContain('shrink-0'); expect(button.className).toContain('whitespace-nowrap');
    expect(button.className).toContain('[@media(pointer:coarse)]:min-h-11');
  }
  resize(400);
  expect(bar.className).toContain('grid-cols-1');
  expect(bar.style.getPropertyValue('--ask-strength-slider-width')).toBe('88px');
  expect(within(bar).getByRole('button', { name: ASK_COPY.keep })).toBe(keep);
  expect(before.textContent).toBe(ASK_COPY.before);
});

function addToast(host: HTMLElement, bottom = 102) {
  const stack = document.createElement('div'); stack.dataset.canvasToastStack = 'true';
  vi.spyOn(stack, 'getBoundingClientRect').mockReturnValue({ bottom, height: 90 } as DOMRect);
  host.append(stack);
  return stack;
}

it('keeps its shared seat when toasts arrive and leave', async () => {
  const { host, bar } = mountBar();
  expect(bar.style.bottom).toBe('var(--canvas-draft-bottom, 12px)');
  let toast!: HTMLElement;
  await act(async () => { toast = addToast(host); });
  expect(bar.style.bottom).toBe('var(--canvas-draft-bottom, 12px)');
  expect(bar.style.transform).toBe('');
  await act(async () => { toast.remove(); });
  expect(bar.style.bottom).toBe('var(--canvas-draft-bottom, 12px)');
});

it('retains checking, before and no-change explanations when the draft subtitle is compacted', () => {
  const { bar, rendered, props } = mountBar();
  for (const change of [{ keep: { ...props.keep, checking: true } }, { holding: true }, { keep: { ...props.keep, samePhoto: true } }, { keep: { ...props.keep, pending: true } }]) {
    rendered.rerender(<AskDraftBar {...props} {...change} />);
    expect(bar.querySelector('[data-ask-draft-status]')?.className).not.toBe('sr-only');
    expect(bar.querySelector('[data-ask-draft-status]')?.textContent).toBeTruthy();
  }
  // The words replace the name's trailing room only while true.
  rendered.rerender(<AskDraftBar {...props} />);
  expect(bar.querySelector('[data-ask-draft-status]')).toBeNull();
});

it('says a short Keeping beside the name while a Keep settles, so the name keeps its room', () => {
  const { bar, rendered, props } = mountBar();
  rendered.rerender(<AskDraftBar {...props} keep={{ ...props.keep, pending: true }} />);
  const status = bar.querySelector<HTMLElement>('[data-ask-draft-status]')!;
  expect(status.dataset.askDraftStatus).toBe('keeping');
  expect(status.textContent).toBe(ASK_DRAFT_BAR_COPY.keeping);
  expect(ASK_DRAFT_BAR_COPY.keeping.length).toBeLessThanOrEqual(ASK_COPY.checking.length);
});

it('shortens only overflowing multi-clause replies, at a clause boundary', () => {
  const clauses = ['Balanced the light: brighter +1 EV', 'warmer +6 %', 'more contrast +20 %'];
  const full = clauses.join(', ');
  expect(askDraftBarReply(full, false)).toBe(full);
  expect(askDraftBarReply(full, true)).toBe(`${clauses[0]} ${ASK_COPY.draftMoreParts(2)}`);
  expect(askDraftBarReply(clauses[0]!, true)).toBe(clauses[0]);
});

it('reads one edit named with its amount as one edit, never as "…and 1 more"', () => {
  // Short of room, a word after the amount's unit goes first; the number and the unit stay.
  expect(askDraftBarReply('Pixelated, 45 px blocks.', true)).toBe('Pixelated, 45 px');
  expect(askDraftBarReply('Pixelated, 45 px blocks.', false)).toBe('Pixelated, 45 px blocks');
  for (const one of ['Blurred, 24 px', 'Straightened, +2.1°', 'Less yellow, 12 %', 'Warmer, +6 %', 'Brighter, −0.5 EV']) {
    expect(askDraftBarReply(`${one}.`, true)).toBe(one);
  }
  expect(askDraftBarReply('Pixelated, 45 px blocks; Warmer, +6 %', true)).toBe(`Pixelated, 45 px blocks ${ASK_COPY.draftMoreParts(1)}`);
  expect(askDraftBarReply('Adjusted all blues in this area: richer, +20 %; Warm highlights and cool shadows, 30 %', true))
    .toBe(`Adjusted all blues in this area: richer, +20 % ${ASK_COPY.draftMoreParts(1)}`);
});

it('remeasures the full reply on one line and keeps it available when the visible summary fits', () => {
  const { bar, props, rendered, resize } = mountBar(572);
  const name = ['Balanced the light: brighter +1 EV', 'warmer +6%', 'more contrast +20%'].join(', ');
  const visible = bar.querySelector<HTMLElement>('[data-ask-draft-name]')!;
  Object.defineProperty(visible, 'clientWidth', { configurable: true, value: 180 });
  rendered.rerender(<AskDraftBar {...props} name={name} />);
  const full = bar.querySelector<HTMLElement>('[data-ask-full-draft-name]')!;
  Object.defineProperty(full, 'scrollWidth', { configurable: true, value: 360 });
  resize(600);
  expect(visible.querySelector(':scope > span:not([data-ask-full-draft-name]):not(.sr-only)')?.textContent).toBe(askDraftBarReply(name, true));
  expect(visible.parentElement?.getAttribute('data-ask-name-truncated')).toBe('true');
  expect(visible.title).toBe(name);
  expect(visible.querySelector('.sr-only')?.textContent).toBe(name);
  expect(full.getAttribute('aria-hidden')).toBe('true');
  expect(full.className).toContain('whitespace-nowrap');
  Object.defineProperty(full, 'scrollWidth', { configurable: true, value: 170 });
  resize(572);
  expect(visible.querySelector('.sr-only')).toBeNull();
  expect(visible.parentElement?.hasAttribute('data-ask-name-truncated')).toBe(false);
  expect(visible.title).toBe(name);
});

describe('a long Keep label', () => {
  it('counts the name squeezed only when one row leaves it under about ten characters', () => {
    // 640 px bar, ordinary controls, the Draft label beside the name: plenty of room.
    expect(askDraftBarNameSqueezed(640, 411, 38)).toBe(false);
    // The same bar with "Keep Supported Changes" and the 1:1 loupe: the name had 34 px and read "M".
    expect(askDraftBarNameSqueezed(640, 502, 76)).toBe(true);
    // Nothing measured yet (no layout): leave the width steps alone.
    expect(askDraftBarNameSqueezed(0, 0, 0)).toBe(false);
  });

  it('keeps a 30-character reply whole: it takes its own row rather than clipping beside the controls', () => {
    // A 640 px bar (the cap at 1440 and 1280): 640 - 441 controls - 28 chrome leaves 171 px; the reply needs 190.
    expect(askDraftBarNameSqueezed(640, 411, 46, 190)).toBe(true);
    expect(askDraftBarNameSqueezed(640, 411, 46, 150)).toBe(false);
    // A long reply asks for no more than the short-reply room, so it stacks too instead of clipping at 155 px.
    expect(askDraftBarNameSqueezed(640, 411, 46, 600)).toBe(true);
    const reply = 'Made the background whiter now';
    expect(reply).toHaveLength(30);
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.dataset.askDraftControls ? 441 : 0;
    });
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.dataset.askFullDraftName ? 190 : 0;
    });
    const { bar, rendered, props } = mountBar();
    rendered.rerender(<AskDraftBar {...props} name={reply} />);
    expect(bar.className).toContain('grid-cols-1');
    const name = bar.querySelector<HTMLElement>('[data-ask-draft-name]')!;
    expect(name.title).toBe(reply);
    expect(bar.querySelector('[data-ask-name-truncated]')).toBeNull();
  });

  it('gives the name its own row when the controls crowd it out, and one row again when they fit', () => {
    const widths = { controls: 560 };
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.dataset.askDraftControls ? widths.controls : this.dataset.askDraftStatus ? 30 : 0;
    });
    const { bar, rendered, props } = mountBar();
    rendered.rerender(<AskDraftBar {...props} name="Warmer and brighter" />);
    expect(bar.className).toContain('grid-cols-1');
    expect(bar.querySelector('[data-ask-draft-controls]')?.className).toContain('justify-end');
    widths.controls = 411;
    rendered.rerender(<AskDraftBar {...props} name="Warmer" />);
    expect(bar.className).toContain('grid-cols-[minmax(0,1fr)_auto]');
  });

  it('always says Keep, whatever label the panel uses for a partial result', () => {
    const { bar, rendered, props } = mountBar();
    rendered.rerender(<AskDraftBar {...props} keepLabel={ASK_COPY.keepPartial} />);
    expect(bar.querySelector('[data-ask-keep="bar"]')?.textContent).toBe(ASK_COPY.keep);
  });
});
