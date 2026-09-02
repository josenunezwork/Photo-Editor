// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { defaultCurveMap } from '@/engine/ops/registry';
import type { HistogramData } from '@/model/Histogram';
import { TooltipProvider } from '@/ui/primitives';
import { CurvesWidget, HistogramStrip } from './ToneWidgets';

afterEach(cleanup);

describe('HistogramStrip theme-aware channel marks', () => {
  it('draws every RGB overlay with an opaque semantic stroke', () => {
    const histogram: HistogramData = {
      bins: 3,
      luminance: new Uint32Array([1, 2, 3]),
      red: new Uint32Array([3, 1, 2]),
      green: new Uint32Array([2, 3, 1]),
      blue: new Uint32Array([1, 3, 2]),
      max: 3,
      sampleCount: 6,
    };
    const { container } = render(
      <TooltipProvider>
        <HistogramStrip histogram={histogram} />
      </TooltipProvider>,
    );

    const paths = [...container.querySelectorAll('path')];
    const fillIndices: number[] = [];
    const strokeIndices: number[] = [];
    for (const color of ['red', 'green', 'blue']) {
      const fillIndex = paths.findIndex((path) => path.getAttribute('fill')?.includes(`var(--graph-${color})`));
      const strokeIndex = paths.findIndex((path) => (
        path.getAttribute('stroke') === `var(--graph-${color})`
        && path.getAttribute('stroke-width') === '1'
      ));
      expect(fillIndex).toBeGreaterThanOrEqual(0);
      expect(strokeIndex).toBeGreaterThanOrEqual(0);
      expect(paths[strokeIndex]?.getAttribute('fill')).toBe('none');
      fillIndices.push(fillIndex);
      strokeIndices.push(strokeIndex);
    }
    expect(Math.max(...fillIndices)).toBeLessThan(Math.min(...strokeIndices));
  });
});

describe('CurvesWidget point interaction', () => {
  it('creates and announces a selected control point from the keyboard', async () => {
    const curves = defaultCurveMap();
    const onSet = vi.fn();
    const user = userEvent.setup();
    const view = render(<CurvesWidget begin={vi.fn()} commit={vi.fn()} curves={curves} histogram={null} onPreview={vi.fn()} onSet={onSet} />);

    const addPoint = screen.getByRole('button', { name: 'Add point' });
    addPoint.focus();
    await user.keyboard('{Enter}');

    expect(onSet).toHaveBeenCalledTimes(1);
    const nextCurves = onSet.mock.calls[0]?.[0] as ReturnType<typeof defaultCurveMap>;
    expect(nextCurves.value).toHaveLength(3);
    expect(nextCurves.value[1]).toMatchObject({ x: 0.5, y: 0.5 });

    view.rerender(<CurvesWidget begin={vi.fn()} commit={vi.fn()} curves={nextCurves} histogram={null} onPreview={vi.fn()} onSet={onSet} />);
    expect(screen.getByRole('status').textContent).toBe('3 points');
    expect((screen.getByLabelText('Curve point input') as HTMLInputElement).value).toBe('0.500');
  });

  it('retains a stable selected point through keyboard edits after sorting', () => {
    const curves = defaultCurveMap();
    curves.value = [
      { id: 'low', x: 0, y: 0 },
      { id: 'selected', x: 0.45, y: 0.5 },
      { id: 'other', x: 0.48, y: 0.5 },
      { id: 'high', x: 1, y: 1 },
    ];
    const onPreview = vi.fn();
    render(<CurvesWidget begin={vi.fn()} commit={vi.fn()} curves={curves} histogram={null} onPreview={onPreview} onSet={vi.fn()} />);
    const selected = screen.getByLabelText(/Curve point 2,/);
    fireEvent.focus(selected);
    // Cross the neighbouring point: selection is keyed by id, so the next
    // edit still targets “selected” after normalization reorders the array.
    fireEvent.keyDown(selected, { key: 'ArrowRight', shiftKey: true });
    const keyboardResult = onPreview.mock.calls[onPreview.mock.calls.length - 1]?.[0];
    expect(keyboardResult.value.find((point: { id?: string }) => point.id === 'selected')?.x).toBeCloseTo(0.5);
    // A 2D point intentionally exposes a button, not a misleading scalar slider.
    expect(selected.getAttribute('role')).toBe('button');
    expect(selected.hasAttribute('aria-valuenow')).toBe(false);
  });

  it('keeps both ids and keyboard focus when a point reaches equality before crossing', () => {
    const curves = defaultCurveMap();
    curves.value = [
      { id: 'low', x: 0, y: 0 },
      { id: 'selected', x: 0.45, y: 0.5 },
      { id: 'neighbour', x: 0.5, y: 0.5 },
      { id: 'high', x: 1, y: 1 },
    ];
    const onPreview = vi.fn();
    const view = render(<CurvesWidget begin={vi.fn()} commit={vi.fn()} curves={curves} histogram={null} onPreview={onPreview} onSet={vi.fn()} />);
    const selected = screen.getByLabelText(/Curve point 2,/);
    selected.focus();
    fireEvent.focus(selected);
    fireEvent.keyDown(selected, { key: 'ArrowRight', shiftKey: true });
    const atEquality = onPreview.mock.calls[onPreview.mock.calls.length - 1]?.[0].value as Array<{ id: string; x: number; y: number }>;
    expect(atEquality.map((point) => point.id)).toEqual(['low', 'selected', 'neighbour', 'high']);
    expect(atEquality[1]!.x).toBeLessThan(atEquality[2]!.x);
    view.rerender(<CurvesWidget begin={vi.fn()} commit={vi.fn()} curves={{ ...curves, value: atEquality }} histogram={null} onPreview={onPreview} onSet={vi.fn()} />);
    expect(document.activeElement?.getAttribute('role')).toBe('button');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    const crossed = onPreview.mock.calls[onPreview.mock.calls.length - 1]?.[0].value as Array<{ id: string; x: number; y: number }>;
    expect(crossed.map((point) => point.id)).toEqual(['low', 'neighbour', 'selected', 'high']);
    expect(crossed.find((point) => point.id === 'selected')!.x).toBeGreaterThan(crossed.find((point) => point.id === 'neighbour')!.x);
  });

  it('keeps focus on a selected point that begins at an x=0 collision and crosses', () => {
    const curves = defaultCurveMap();
    curves.value = [
      { id: 'low', x: 0, y: 0 },
      { id: 'selected', x: 0, y: 0.5 },
      { id: 'neighbour', x: 0.01, y: 0.5 },
      { id: 'high', x: 1, y: 1 },
    ];
    const onPreview = vi.fn();
    const view = render(<CurvesWidget begin={vi.fn()} commit={vi.fn()} curves={curves} histogram={null} onPreview={onPreview} onSet={vi.fn()} />);
    const selected = screen.getByLabelText(/Curve point 2,/);
    selected.focus();
    fireEvent.focus(selected);
    fireEvent.keyDown(selected, { key: 'ArrowRight', shiftKey: true });
    const crossed = onPreview.mock.calls[onPreview.mock.calls.length - 1]?.[0].value as Array<{ id: string; x: number; y: number }>;
    expect(crossed.map((point) => point.id)).toEqual(['low', 'neighbour', 'selected', 'high']);
    view.rerender(<CurvesWidget begin={vi.fn()} commit={vi.fn()} curves={{ ...curves, value: crossed }} histogram={null} onPreview={onPreview} onSet={vi.fn()} />);
    expect(document.activeElement?.getAttribute('role')).toBe('button');
    expect(document.activeElement?.getAttribute('aria-label')).toContain('Curve point 3');
  });

  it('restores the numeric draft on Escape without committing it', () => {
    const curves = defaultCurveMap();
    curves.value = [{ id: 'low', x: 0, y: 0 }, { id: 'mid', x: 0.5, y: 0.5 }, { id: 'high', x: 1, y: 1 }];
    const onPreview = vi.fn();
    const onCancel = vi.fn();
    const { container } = render(<CurvesWidget begin={vi.fn()} commit={vi.fn()} curves={curves} histogram={null} onPreview={onPreview} onSet={vi.fn()} onCancel={onCancel} />);
    const mid = screen.getByLabelText(/Curve point 2,/);
    fireEvent.focus(mid);
    const input = screen.getByLabelText('Curve point input');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '0.7' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onPreview.mock.calls[onPreview.mock.calls.length - 1]?.[0]).toBe(curves);
    expect(container.querySelectorAll('[role="slider"]')).toHaveLength(0);
  });
});
