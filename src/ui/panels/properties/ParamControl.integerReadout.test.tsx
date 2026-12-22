// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { SliderParamSpec } from '@/engine/ops/registry';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { TooltipProvider } from '@/ui/primitives';

import { ParamControl } from './ParamControl';
import { formatNumber } from './ParameterSliderControls';

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderParam(spec: SliderParamSpec, value: number | number[]) {
  const node: AdjustmentNode = {
    id: 'fx-1',
    type: 'color-balance',
    params: { [spec.name]: value },
    enabled: true,
  };
  return render(
    <TooltipProvider>
      <ParamControl
        createGesture={() => () => null}
        histogram={null}
        node={node}
        setParam={() => {}}
        spec={spec}
      />
    </TooltipProvider>,
  );
}

/** The row's one figure and what the slider announces for it. */
function readout(range: string) {
  return [
    screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Amount ' + range + ' value' }).value,
    screen.getByRole('slider', { name: 'Amount ' + range }).getAttribute('aria-valuetext'),
  ];
}

describe('ParamControl integer-step readout', () => {
  it('omits trailing .0 on a vector row figure when step is a whole number', () => {
    const spec: SliderParamSpec = {
      name: 'amount',
      label: 'Amount',
      kind: 'slider',
      min: -100,
      max: 100,
      step: 1,
      defaultValue: [0, 0, 0],
    };
    renderParam(spec, [25, -40, 0]);

    expect(readout('Shadows')).toEqual(['25', '25']);
    expect(readout('Midtones')).toEqual(['-40', '-40']);
    expect(readout('Highlights')).toEqual(['0', '0']);
  });

  it('keeps the decimal place on a vector row figure when step is fractional', () => {
    const spec: SliderParamSpec = {
      name: 'amount',
      label: 'Amount',
      kind: 'slider',
      min: -100,
      max: 100,
      step: 0.1,
      defaultValue: [0, 0, 0],
    };
    renderParam(spec, [12.5, 0, 0]);

    expect(readout('Shadows')).toEqual(['12.5', '12.5']);
  });

  it('omits trailing .0 in scalar slider aria-valuetext for integer steps and keeps it for fractional steps', () => {
    const integerSpec: SliderParamSpec = {
      name: 'radius',
      label: 'Radius',
      kind: 'slider',
      min: 0,
      max: 100,
      step: 1,
      suffix: ' px',
      defaultValue: 0,
    };
    renderParam(integerSpec, 25);
    expect(screen.getByRole('slider', { name: 'Radius' }).getAttribute('aria-valuetext')).toBe('25 px');

    cleanup();

    const fractionalSpec: SliderParamSpec = {
      name: 'radius',
      label: 'Radius',
      kind: 'slider',
      min: 0,
      max: 100,
      step: 0.1,
      suffix: ' px',
      defaultValue: 0,
    };
    renderParam(fractionalSpec, 12.5);
    expect(screen.getByRole('slider', { name: 'Radius' }).getAttribute('aria-valuetext')).toBe('12.5 px');
  });
});

describe('formatNumber', () => {
  it('formats whole-number steps as whole numbers with no float noise or -0', () => {
    expect(formatNumber(25, 1)).toBe('25');
    expect(formatNumber(-25, 1)).toBe('-25');
    expect(formatNumber(0, 1)).toBe('0');
    expect(formatNumber(-0, 1)).toBe('0');
    expect(formatNumber(25, 5)).toBe('25');
    expect(formatNumber(24.999999999999996, 1)).toBe('25');
    expect(formatNumber(Number.NaN, 1)).toBe('—');
  });

  it('keeps existing output when step is omitted, fractional, or non-positive/non-finite', () => {
    expect(formatNumber(25)).toBe('25.0');
    expect(formatNumber(-10)).toBe('-10.0');
    expect(formatNumber(1.5)).toBe('1.5');
    expect(formatNumber(0)).toBe('0');

    expect(formatNumber(12.5, 0.1)).toBe('12.5');
    expect(formatNumber(25, 0.5)).toBe('25');
    // The same digits as the number field: a 0.05 step above 10 keeps its second decimal.
    expect(formatNumber(12.35, 0.05)).toBe('12.35');
    expect(formatNumber(-0.0001, 0.05)).toBe('0');
    expect(formatNumber(1.25, 0.05)).toBe('1.25');

    expect(formatNumber(25, 0)).toBe('25.0');
    expect(formatNumber(25, -1)).toBe('25.0');
    expect(formatNumber(25, Number.NaN)).toBe('25.0');
    expect(formatNumber(25, Number.POSITIVE_INFINITY)).toBe('25.0');
  });
});
