// @vitest-environment jsdom
import { act, cleanup, render, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { AskDraftBar, askDraftBarLayout, askDraftBarReply, type AskDraftBarProps } from './AskPhotoDraft';
import { AskStrengthControlView } from './AskStrength';
import { ASK_COPY } from './askCopy';

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); document.body.replaceChildren(); act(() => useEditorStore.setState({ document: null, showRulers: true })); });

describe('canvas width steps', () => {
  it.each([
    ['stacked', 760, true, false],
    ['shortBefore', 800, true, false],
    ['percent', 740, false, true],
    ['slider', 700, 96, 128],
  ] as const)('%s changes at %s in both directions', (field, edge, below, above) => {
    expect(askDraftBarLayout(edge)[field]).toBe(above);
    expect(askDraftBarLayout(edge - 1)[field]).toBe(below);
    expect(askDraftBarLayout(edge)[field]).toBe(above);
  });

  it('gives narrow canvases a full reply row and keeps wide controls beside it', () => {
    expect(askDraftBarLayout(639)).toEqual({ stacked: true, shortBefore: true, percent: false, slider: 96 });
    expect(askDraftBarLayout(1100)).toEqual({ stacked: false, shortBefore: false, percent: true, slider: 128 });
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
  expect(bar.querySelector('[data-ask-draft-status]')?.className).toContain('border-ask');
  expect(bar.querySelector('[data-ask-draft-name]')?.className).toContain('line-clamp-2');
  expect(bar.querySelector('[data-ask-draft-name]')?.querySelector('.sr-only')).toBeNull();
  const keep = within(bar).getByRole('button', { name: ASK_COPY.keep });
  const discard = within(bar).getByRole('button', { name: ASK_COPY.discard });
  for (const button of [keep, discard]) {
    expect(button.className).toContain('shrink-0'); expect(button.className).toContain('whitespace-nowrap');
  }
  resize(1100);
  expect(before.textContent).toBe(ASK_COPY.holdBefore);
  expect(bar.className).toContain('grid-cols-[minmax(0,1fr)_auto]');
  expect(bar.style.getPropertyValue('--ask-strength-value-display')).toBe('block');
  expect(bar.style.getPropertyValue('--ask-strength-slider-width')).toBe('128px');
  expect(bar.querySelector('[data-ask-draft-status]')?.className).not.toBe('sr-only');
  expect(within(bar).getByRole('button', { name: ASK_COPY.keep })).toBe(keep);
  resize(639);
  expect(bar.style.width).toBe('calc(100% - 32px)');
  expect(bar.className).toContain('grid-cols-1');
  expect(before.className).toContain('whitespace-nowrap');
  expect(keep.className).toContain('shrink-0');
  expect(discard.className).toContain('shrink-0');
  expect(before.textContent).toBe(ASK_COPY.before);
  resize(640);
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
  expect(bar.style.top).toBe('var(--canvas-draft-top, 48px)');
  let toast!: HTMLElement;
  await act(async () => { toast = addToast(host); });
  expect(bar.style.top).toBe('var(--canvas-draft-top, 48px)');
  expect(bar.style.transform).toBe('');
  await act(async () => { toast.remove(); });
  expect(bar.style.top).toBe('var(--canvas-draft-top, 48px)');
});

it('retains checking, before and no-change explanations when the draft subtitle is compacted', () => {
  const { bar, rendered, props } = mountBar();
  for (const change of [{ keep: { ...props.keep, checking: true } }, { holding: true }, { keep: { ...props.keep, samePhoto: true } }, { keep: { ...props.keep, pending: true } }]) {
    rendered.rerender(<AskDraftBar {...props} {...change} />);
    expect(bar.querySelector('[data-ask-draft-status]')?.className).not.toBe('sr-only');
  }
  rendered.rerender(<AskDraftBar {...props} />);
  expect(bar.querySelector('[data-ask-draft-status]')?.className).toContain('border-ask');
});

it('shortens only overflowing multi-clause replies, at a clause boundary', () => {
  const clauses = ['Balanced the light: brighter +1 EV', 'warmer +6 %', 'more contrast +20 %'];
  const full = clauses.join(', ');
  expect(askDraftBarReply(full, false)).toBe(full);
  expect(askDraftBarReply(full, true)).toBe(`${clauses[0]} ${ASK_COPY.draftMoreParts(2)}`);
  expect(askDraftBarReply(clauses[0]!, true)).toBe(clauses[0]);
});

it('remeasures the full reply and keeps it available when the visible summary fits', () => {
  const { bar, props, rendered, resize } = mountBar(572);
  const name = ['Balanced the light: brighter +1 EV', 'warmer +6 %', 'more contrast +20 %'].join(', ');
  rendered.rerender(<AskDraftBar {...props} name={name} />);
  const full = bar.querySelector<HTMLElement>('[data-ask-full-draft-name]')!;
  const visible = bar.querySelector<HTMLElement>('[data-ask-draft-name]')!;
  Object.defineProperty(full, 'scrollHeight', { configurable: true, value: 48 });
  resize(764);
  expect(visible.firstElementChild?.textContent).toBe(askDraftBarReply(name, true));
  expect(visible.firstElementChild?.getAttribute('aria-hidden')).toBe('true');
  expect(visible.parentElement?.getAttribute('data-ask-name-truncated')).toBe('true');
  expect(visible.title).toBe(name);
  expect(visible.querySelector('.sr-only')?.textContent).toBe(name);
  expect(full.getAttribute('aria-hidden')).toBe('true');
  Object.defineProperty(full, 'scrollHeight', { configurable: true, value: 32 });
  resize(572);
  expect(visible.textContent).toBe(name);
  expect(visible.querySelector('.sr-only')).toBeNull();
  expect(visible.firstElementChild?.hasAttribute('aria-hidden')).toBe(false);
  expect(visible.parentElement?.hasAttribute('data-ask-name-truncated')).toBe(false);
  expect(visible.title).toBe(name);
});

it('insets and centers the draft bar clear of the 28px vertical ruler at both desktop viewport widths', () => {
  act(() => useEditorStore.setState({ document: createBlankDocument(120, 80, 'Photo'), showRulers: true }));
  const { bar, resize } = mountBar(1016);
  expect(bar.style.left).toBe('calc(50% + 14px)');
  expect(bar.style.width).toBe('calc(100% - 60px)');
  resize(856);
  expect(bar.style.left).toBe('calc(50% + 14px)');
  expect(bar.style.width).toBe('calc(100% - 60px)');
});
