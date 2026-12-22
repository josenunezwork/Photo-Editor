// @vitest-environment jsdom
import * as React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_FOLLOWUP_COPY as COPY } from '@/automationRuntime/generalImage/generalImageFollowupCopy';
import { askSparkPath } from '@/ui/primitives/askSpark';
import { GeneralImageStepRail, generalImageStepRailHidden, STEP_RAIL_FADE_PX, stepRailMask, stepRailOverflow } from './GeneralImageStepRail';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('selects a step through the same handler and marks the selected one pressed', () => {
  const onSelect = vi.fn();
  render(<GeneralImageStepRail count={2} selected={2} busy={false} onSelect={onSelect} />);
  const group = screen.getByRole('group', { name: COPY.steps });
  const buttons = within(group).getAllByRole('button');
  expect(buttons.map(button => button.textContent)).toEqual([COPY.original, COPY.step(1), COPY.step(2)]);
  expect(buttons.map(button => button.getAttribute('aria-pressed'))).toEqual(['false', 'false', 'true']);
  fireEvent.click(within(group).getByRole('button', { name: COPY.original }));
  expect(onSelect).toHaveBeenCalledExactlyOnceWith(0);
});

it('glides Ask\u2019s own spark along the rail', () => {
  const { container } = render(<GeneralImageStepRail count={2} selected={1} busy={false} onSelect={vi.fn()} />);
  expect(container.querySelector('[data-step-rail-mark] path')?.getAttribute('d')).toBe(askSparkPath(8, 8, 5.75));
});

it('glides a long rail to the selected step, and jumps under reduced motion', () => {
  const { container } = render(<GeneralImageStepRail count={8} selected={8} busy={false} onSelect={vi.fn()} />);
  const rail = container.querySelector<HTMLElement>('[data-general-image-step-rail]')!;
  expect(rail.className).toContain('scroll-smooth');
  expect(rail.className).toContain('motion-reduce:scroll-auto');
});

it('disables every step while the session is busy', () => {
  render(<GeneralImageStepRail count={2} selected={1} busy onSelect={vi.fn()} />);
  for (const button of within(screen.getByRole('group', { name: COPY.steps })).getAllByRole('button')) expect((button as HTMLButtonElement).disabled).toBe(true);
});

it('moves focus with the arrow keys and Home/End, keeps one tab stop, and selects only on Enter or Space', () => {
  const onSelect = vi.fn();
  render(<GeneralImageStepRail count={3} selected={1} busy={false} onSelect={onSelect} />);
  const group = screen.getByRole('group', { name: COPY.steps });
  const [original, one, two, three] = within(group).getAllByRole('button');
  expect([original, one, two, three].map(button => button!.tabIndex)).toEqual([-1, 0, -1, -1]);
  act(() => one!.focus());
  const right = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true });
  act(() => { one!.dispatchEvent(right); });
  expect(right.defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(two);
  expect([original, one, two, three].map(button => button!.tabIndex)).toEqual([-1, -1, 0, -1]);
  fireEvent.keyDown(two!, { key: 'End' });
  expect(document.activeElement).toBe(three);
  fireEvent.keyDown(three!, { key: 'ArrowRight' });
  expect(document.activeElement).toBe(three);
  fireEvent.keyDown(three!, { key: 'Home' });
  expect(document.activeElement).toBe(original);
  fireEvent.keyDown(original!, { key: 'ArrowLeft' });
  expect(document.activeElement).toBe(original);
  expect(onSelect).not.toHaveBeenCalled();
  // A native button turns Enter and Space into a click; the click is what selects.
  fireEvent.click(original!);
  expect(onSelect).toHaveBeenCalledExactlyOnceWith(0);
});

it('hides on a lone first step and shows once the person has stepped back', () => {
  expect(generalImageStepRailHidden(1, 1)).toBe(true);
  expect(generalImageStepRailHidden(1, 0)).toBe(false);
  expect(generalImageStepRailHidden(2, 2)).toBe(false);
  const rendered = render(<GeneralImageStepRail count={1} selected={1} busy={false} onSelect={vi.fn()} />);
  expect(screen.queryByRole('group', { name: COPY.steps })).toBeNull();
  rendered.rerender(<GeneralImageStepRail count={1} selected={0} busy={false} onSelect={vi.fn()} />);
  expect(within(screen.getByRole('group', { name: COPY.steps })).getAllByRole('button')).toHaveLength(2);
});

it('draws the selected step as the Ask spark on one mark, outside the buttons', () => {
  const { container } = render(<GeneralImageStepRail count={2} selected={1} busy={false} onSelect={vi.fn()} />);
  const marks = container.querySelectorAll('[data-step-rail-mark="true"]');
  expect(marks).toHaveLength(1);
  expect(marks[0]!.closest('button')).toBeNull();
  expect(marks[0]!.getAttribute('aria-hidden')).toBe('true');
  expect(marks[0]!.querySelector('svg[data-ask-glyph="spark"] path')?.getAttribute('fill')).toBe('var(--ask)');
  expect(marks[0]!.className).toContain('pointer-events-none');
});

it('holds the mark still under reduced motion', () => {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener: () => {}, removeEventListener: () => {} }));
  const animate = vi.fn();
  const original = HTMLElement.prototype.animate;
  HTMLElement.prototype.animate = animate as unknown as typeof HTMLElement.prototype.animate;
  try {
    const rendered = render(<GeneralImageStepRail count={2} selected={2} busy={false} onSelect={vi.fn()} />);
    const mark = rendered.container.querySelector('[data-step-rail-mark="true"]')!;
    expect(mark.getAttribute('data-motion')).toBe('still');
    expect(mark.className).toContain('transition-none');
    expect(mark.className).not.toContain('transition-transform');
    rendered.rerender(<GeneralImageStepRail count={3} selected={3} busy={false} onSelect={vi.fn()} />);
    expect(animate).not.toHaveBeenCalled();
    expect(rendered.container.querySelector('animate, animateTransform, animateMotion')).toBeNull();
  } finally {
    HTMLElement.prototype.animate = original;
  }
});

it('grows a step added while the rail is on screen', () => {
  const animate = vi.fn();
  const original = HTMLElement.prototype.animate;
  HTMLElement.prototype.animate = animate as unknown as typeof HTMLElement.prototype.animate;
  try {
    const rendered = render(<GeneralImageStepRail count={2} selected={1} busy={false} onSelect={vi.fn()} />);
    expect(animate).not.toHaveBeenCalled();
    rendered.rerender(<GeneralImageStepRail count={3} selected={1} busy={false} onSelect={vi.fn()} />);
    expect(animate).toHaveBeenCalledTimes(1);
    expect(animate.mock.contexts[0]).toBe(rendered.container.querySelector('[data-step-rail-dot="3"]'));
  } finally {
    HTMLElement.prototype.animate = original;
  }
});

it('fades only the rail edges that have steps past them', () => {
  expect(stepRailOverflow(0, 300, 300)).toEqual({ before: false, after: false });
  expect(stepRailOverflow(0, 432, 300)).toEqual({ before: false, after: true });
  expect(stepRailOverflow(60, 432, 300)).toEqual({ before: true, after: true });
  expect(stepRailOverflow(132, 432, 300)).toEqual({ before: true, after: false });
  expect(stepRailMask({ before: false, after: false })).toBeUndefined();
  expect(stepRailMask({ before: false, after: true })).toBe('linear-gradient(to right, #000 0, #000 calc(100% - 20px), transparent 100%)');
  expect(stepRailMask({ before: true, after: false })).toBe('linear-gradient(to right, transparent 0, #000 20px, #000 100%)');
});

it('flags the scrolling edges from the rail\u2019s own scroll position and hides the native scrollbar', () => {
  const sizes = { scrollWidth: 432, clientWidth: 300 };
  const spies = (['scrollWidth', 'clientWidth'] as const).map(key => vi.spyOn(HTMLElement.prototype, key, 'get').mockImplementation(function (this: HTMLElement) {
    return this.hasAttribute('data-general-image-step-rail') ? sizes[key] : 0;
  }));
  try {
    const { container } = render(<GeneralImageStepRail count={8} selected={0} busy={false} onSelect={vi.fn()} />);
    const rail = container.querySelector<HTMLElement>('[data-general-image-step-rail]')!;
    expect(rail.className).toContain('[scrollbar-width:none]');
    expect(rail.getAttribute('data-step-rail-more-before')).toBeNull();
    expect(rail.getAttribute('data-step-rail-more-after')).toBe('true');
    rail.scrollLeft = 132;
    fireEvent.scroll(rail);
    expect(rail.getAttribute('data-step-rail-more-before')).toBe('true');
    expect(rail.getAttribute('data-step-rail-more-after')).toBeNull();
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
});

it('brings the selected step into view clear of the faded edge', () => {
  const spies = [
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) { return this.hasAttribute('data-general-image-step-rail') ? 432 : 0; }),
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) { return this.hasAttribute('data-general-image-step-rail') ? 300 : 0; }),
    vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function (this: HTMLElement) { return Number(this.getAttribute('data-glide-target') ?? 0) * 48; }),
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) { return this.hasAttribute('data-glide-target') ? 48 : 0; }),
  ];
  try {
    const { container } = render(<GeneralImageStepRail count={8} selected={6} busy={false} onSelect={vi.fn()} />);
    const rail = container.querySelector<HTMLElement>('[data-general-image-step-rail]')!;
    // Step 6 ends at 336 px; the rail shows 300, so it scrolls past the step by the fade's width.
    expect(rail.scrollLeft).toBe(336 + STEP_RAIL_FADE_PX - 300);
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
});
