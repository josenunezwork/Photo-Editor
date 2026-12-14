// @vitest-environment jsdom
import { useState } from 'react';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { defaultCurveMap, defaultLevelsMap } from '@/engine/ops/registry';
import { TooltipProvider } from '@/ui/primitives';
import { CurvesWidget, LevelsWidget } from './ToneWidgets';
import type { EffectGestureFactory } from './useEffectDraftGesture';
import { CURVE_EDIT_COPY, LEVELS_INLINE_COPY } from './toneWidgetsCopy';

type Curves = ReturnType<typeof defaultCurveMap>;
type Levels = ReturnType<typeof defaultLevelsMap>;

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { disconnect() {} observe() {} unobserve() {} });
  Object.defineProperties(HTMLElement.prototype, {
    scrollIntoView: { configurable: true, value: vi.fn() },
    setPointerCapture: { configurable: true, value: vi.fn() },
    hasPointerCapture: { configurable: true, value: vi.fn(() => false) },
    releasePointerCapture: { configurable: true, value: vi.fn() },
  });
});

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

// A gesture that applies every preview to the widget's own props, the way the store does.
function applying<T>(set: (value: T) => void): EffectGestureFactory<T> {
  return () => ({ preview: (value: T) => { set(value); return true; }, commit: () => true, cancel: () => true });
}

function renderCurves(initial: Curves) {
  let latest = initial;
  function Harness() {
    const [curves, setCurves] = useState(initial);
    latest = curves;
    return <CurvesWidget createGesture={applying<Curves>(setCurves)} curves={curves} histogram={null} />;
  }
  render(<TooltipProvider><Harness /></TooltipProvider>);
  return { points: () => latest.value };
}

function fivePoints(): Curves {
  const curves = defaultCurveMap();
  curves.value = [
    { id: 'p0', x: 0, y: 0 },
    { id: 'p1', x: 0.25, y: 0.25 },
    { id: 'p2', x: 0.5, y: 0.5 },
    { id: 'p3', x: 0.75, y: 0.75 },
    { id: 'p4', x: 1, y: 1 },
  ];
  return curves;
}

const circle = (id: string) => document.querySelector<SVGCircleElement>(`[data-curve-point-id="${id}"]`);
const focusedPointId = () => (document.activeElement as Element | null)?.getAttribute('data-curve-point-id') ?? null;

describe('Levels reset keeps focus', () => {
  it('Reset Input stays focused and becomes aria-disabled once the pair is default', async () => {
    const start = defaultLevelsMap();
    start.value = { ...start.value, lowInput: 0.2, highInput: 0.8 };
    let latest = start;
    function Harness() {
      const [levels, setLevels] = useState(start);
      latest = levels;
      return <LevelsWidget createGesture={applying<Levels>(setLevels)} histogram={null} levels={levels} onSet={setLevels} />;
    }
    render(<TooltipProvider><Harness /></TooltipProvider>);
    const reset = screen.getByRole('button', { name: LEVELS_INLINE_COPY.resetInput });
    expect(reset.getAttribute('aria-disabled')).not.toBe('true');
    reset.focus();
    await userEvent.setup().keyboard('{Enter}');
    expect(latest.value.lowInput).toBe(0);
    expect(latest.value.highInput).toBe(1);
    expect(document.activeElement).toBe(reset);
    expect(reset.hasAttribute('disabled')).toBe(false);
    expect(reset.getAttribute('aria-disabled')).toBe('true');
    // Pressing it again at default changes nothing.
    await userEvent.setup().keyboard('{Enter}');
    expect(latest.value.lowInput).toBe(0);
    expect(screen.getByRole('button', { name: LEVELS_INLINE_COPY.resetOutput }).getAttribute('aria-disabled')).toBe('true');
  });
});

describe('Curves delete moves focus to a neighbour', () => {
  it('Delete button on a selected middle point focuses a neighbouring point', async () => {
    const view = renderCurves(fivePoints());
    fireEvent.click(circle('p2')!);
    const remove = screen.getByRole('button', { name: /^Delete/ });
    remove.focus();
    await userEvent.setup().keyboard('{Enter}');
    expect(view.points().map(point => point.id)).toEqual(['p0', 'p1', 'p3', 'p4']);
    expect(['p1', 'p3']).toContain(focusedPointId());
  });

  it('Delete key on a focused point focuses a neighbouring point', () => {
    const view = renderCurves(fivePoints());
    const target = circle('p2')!;
    target.focus();
    fireEvent.keyDown(target, { key: 'Delete' });
    expect(view.points().map(point => point.id)).toEqual(['p0', 'p1', 'p3', 'p4']);
    expect(['p1', 'p3']).toContain(focusedPointId());
  });

  it('Backspace on the last interior point still lands on a point', () => {
    const curves = defaultCurveMap();
    curves.value = [{ id: 'a', x: 0, y: 0 }, { id: 'mid', x: 0.5, y: 0.4 }, { id: 'z', x: 1, y: 1 }];
    const view = renderCurves(curves);
    const target = circle('mid')!;
    target.focus();
    fireEvent.keyDown(target, { key: 'Backspace' });
    expect(view.points().map(point => point.id)).toEqual(['a', 'z']);
    expect(['a', 'z']).toContain(focusedPointId());
  });

  it('double-click on a point focuses a neighbouring point', () => {
    const view = renderCurves(fivePoints());
    circle('p3')!.focus();
    fireEvent.doubleClick(circle('p3')!);
    expect(view.points().map(point => point.id)).toEqual(['p0', 'p1', 'p2', 'p4']);
    expect(['p2', 'p4']).toContain(focusedPointId());
  });

  it('Delete key on an endpoint removes nothing and keeps focus there', () => {
    const view = renderCurves(fivePoints());
    const target = circle('p0')!;
    target.focus();
    fireEvent.keyDown(target, { key: 'Delete' });
    expect(view.points()).toHaveLength(5);
    expect(focusedPointId()).toBe('p0');
  });
});

describe('Curves Add point keeps focus at the limit', () => {
  it('the press that reaches 64 points keeps focus on the same Add button, now aria-disabled', async () => {
    const curves = defaultCurveMap();
    curves.value = Array.from({ length: 63 }, (_, index) => ({ id: `q${index.toString()}`, x: index / 62, y: index / 62 }));
    const view = renderCurves(curves);
    const add = screen.getByRole('button', { name: CURVE_EDIT_COPY.add });
    expect(add.getAttribute('aria-disabled')).not.toBe('true');
    add.focus();
    const user = userEvent.setup();
    await user.keyboard('{Enter}');
    expect(view.points()).toHaveLength(64);
    expect(document.activeElement).toBe(add);
    expect(add.getAttribute('aria-disabled')).toBe('true');
    expect(add.getAttribute('aria-label')).toBe(`${CURVE_EDIT_COPY.add} · ${CURVE_EDIT_COPY.addLimit}`);
    await user.keyboard('{Enter}');
    expect(view.points()).toHaveLength(64);
  });
});
