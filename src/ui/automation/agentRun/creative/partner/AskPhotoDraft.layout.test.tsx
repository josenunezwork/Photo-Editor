// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AskDraftBar, askDraftBarLayout, type AskDraftBarProps } from './AskPhotoDraft';
import { AskStrengthControlView } from './AskStrength';
import { ASK_COPY } from './askCopy';

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); document.body.replaceChildren(); });

describe('canvas width steps', () => {
  it.each([
    ['secondary', 1000, false, true],
    ['truncateName', 960, true, false],
    ['shortBefore', 800, true, false],
    ['percent', 740, false, true],
    ['slider', 700, 96, 128],
    ['fitted', 640, false, true],
  ] as const)('%s changes at %s in both directions', (field, edge, below, above) => {
    expect(askDraftBarLayout(edge)[field]).toBe(above);
    expect(askDraftBarLayout(edge - 1)[field]).toBe(below);
    expect(askDraftBarLayout(edge)[field]).toBe(above);
  });

  it('retains the original narrow layout and the full wide layout', () => {
    expect(askDraftBarLayout(639)).toEqual({ fitted: false, secondary: true, truncateName: false, shortBefore: false, percent: true, slider: 96 });
    expect(askDraftBarLayout(1100)).toEqual({ fitted: true, secondary: true, truncateName: false, shortBefore: false, percent: true, slider: 128 });
  });
});

function mountBar(width = 640) {
  const host = document.createElement('div'); host.id = 'canvas-workspace'; document.body.append(host);
  let currentWidth = width;
  vi.spyOn(host, 'getBoundingClientRect').mockImplementation(() => ({ width: currentWidth, top: 0 } as DOMRect));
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

it('measures the portal container, restores labels as it grows, and retains accessible values', () => {
  const { bar, resize } = mountBar();
  expect(bar.style.width).toBe('calc(100% - 32px)');
  expect(bar.style.getPropertyValue('--ask-strength-slider-width')).toBe('96px');
  expect(bar.style.getPropertyValue('--ask-strength-value-display')).toBe('none');
  const before = within(bar).getByRole('button', { name: ASK_COPY.holdBefore });
  expect(before.textContent).toBe(ASK_COPY.before);
  expect(within(bar).getByRole('slider').getAttribute('aria-valuetext')).toBe(ASK_COPY.strengthValue(100));
  expect(bar.querySelector('[data-ask-draft-name]')?.getAttribute('title')).toBe('A long name that must stay available in full');
  expect(bar.querySelector('[data-ask-draft-status]')?.className).toBe('sr-only');
  expect(bar.querySelector('[data-ask-name-truncated]')?.className).toContain('min-w-0');
  const keep = within(bar).getByRole('button', { name: ASK_COPY.keep });
  const discard = within(bar).getByRole('button', { name: ASK_COPY.discard });
  for (const button of [keep, discard]) {
    expect(button.className).toContain('shrink-0'); expect(button.className).toContain('whitespace-nowrap');
  }
  resize(1100);
  expect(before.textContent).toBe(ASK_COPY.holdBefore);
  expect(bar.querySelector('[data-ask-draft-name]')?.parentElement?.className).toContain('min-w-[13rem]');
  expect(bar.style.getPropertyValue('--ask-strength-value-display')).toBe('block');
  expect(bar.style.getPropertyValue('--ask-strength-slider-width')).toBe('128px');
  expect(bar.querySelector('[data-ask-draft-status]')?.className).not.toBe('sr-only');
  expect(within(bar).getByRole('button', { name: ASK_COPY.keep })).toBe(keep);
  resize(639);
  expect(bar.style.width).toBe('');
  expect(before.className).not.toContain('whitespace-nowrap');
  expect(keep.className).not.toContain('shrink-0');
  expect(discard.className).not.toContain('shrink-0');
  expect(before.textContent).toBe(ASK_COPY.holdBefore);
  resize(640);
  expect(before.textContent).toBe(ASK_COPY.before);
});

function addToast(host: HTMLElement, bottom = 102) {
  const stack = document.createElement('div'); stack.dataset.canvasToastStack = 'true';
  vi.spyOn(stack, 'getBoundingClientRect').mockReturnValue({ bottom, height: 90 } as DOMRect);
  host.append(stack);
  return stack;
}

it('translates below toasts and returns with a reduced-motion-aware 150 ms transition', async () => {
  const { host, bar } = mountBar();
  expect(bar.className).toContain('transition-transform');
  expect(bar.className).toContain('duration-150');
  expect(bar.className).toContain('motion-reduce:transition-none');
  expect(bar.style.top).toBe('');
  let toast!: HTMLElement;
  await act(async () => { toast = addToast(host); });
  expect(bar.style.transform).toBe('translate(-50%, 62px)');
  await act(async () => { toast.remove(); });
  expect(bar.style.transform).toBe('translate(-50%, 0px)');
  await act(async () => { addToast(host, 20); });
  expect(bar.style.transform).toBe('translate(-50%, 0px)');
});

it('does not move under the pointer, and catches up when the pointer leaves', async () => {
  const { host, bar } = mountBar();
  fireEvent.pointerEnter(bar);
  let toast!: HTMLElement;
  await act(async () => { toast = addToast(host); });
  expect(bar.style.transform).toBe('translate(-50%, 0px)');
  fireEvent.pointerLeave(bar);
  expect(bar.style.transform).toBe('translate(-50%, 62px)');
  fireEvent.pointerEnter(bar);
  await act(async () => { toast.remove(); });
  expect(bar.style.transform).toBe('translate(-50%, 62px)');
  fireEvent.pointerLeave(bar);
  expect(bar.style.transform).toBe('translate(-50%, 0px)');
});

it.each(['pointerUp', 'pointerCancel'] as const)('waits for %s after a strength drag leaves the bar', async event => {
  const { host, bar } = mountBar();
  fireEvent.pointerEnter(bar);
  fireEvent.pointerDown(within(bar).getByRole('button', { name: ASK_COPY.strengthDown }));
  fireEvent.pointerLeave(bar);
  await act(async () => { addToast(host); });
  expect(bar.style.transform).toBe('translate(-50%, 0px)');
  fireEvent[event](window);
  expect(bar.style.transform).toBe('translate(-50%, 62px)');
});

it('retains checking, before and no-change explanations when the draft subtitle is compacted', () => {
  const { bar, rendered, props } = mountBar();
  for (const change of [{ keep: { ...props.keep, checking: true } }, { holding: true }, { keep: { ...props.keep, samePhoto: true } }, { keep: { ...props.keep, pending: true } }]) {
    rendered.rerender(<AskDraftBar {...props} {...change} />);
    expect(bar.querySelector('[data-ask-draft-status]')?.className).not.toBe('sr-only');
  }
  rendered.rerender(<AskDraftBar {...props} />);
  expect(bar.querySelector('[data-ask-draft-status]')?.className).toBe('sr-only');
});

it('a non-strength press does not leave a drag hold behind', async () => {
  const { host, bar } = mountBar();
  fireEvent.pointerEnter(bar);
  fireEvent.pointerDown(within(bar).getByRole('button', { name: ASK_COPY.discard }));
  fireEvent.pointerLeave(bar);
  await act(async () => { addToast(host); });
  expect(bar.style.transform).toBe('translate(-50%, 62px)');
});
