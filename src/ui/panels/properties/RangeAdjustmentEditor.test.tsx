// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getOpDefinition, HUE_RANGE_LABELS } from '@/engine/ops/registry';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { chooseSelectOption } from '@/ui/automation/agentRun/chooseSelectOption';
import { TooltipProvider } from '@/ui/primitives';
import { RANGE_ADJUSTMENT_COPY as COPY } from './rangeAdjustmentCopy';
import { RangeAdjustmentEditor, rangeAdjustmentLayout, rangeSelectorOptions } from './RangeAdjustmentEditor';

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function hueSaturationNode(edit?: (params: Record<string, unknown>) => void): AdjustmentNode {
  const params: Record<string, unknown> = {};
  for (const spec of getOpDefinition('hue-saturation').params) {
    params[spec.name] = Array.isArray(spec.defaultValue) ? [...spec.defaultValue] : spec.defaultValue;
  }
  edit?.(params);
  return { id: 'node-1', type: 'hue-saturation', enabled: true, params } as unknown as AdjustmentNode;
}

function layoutFor(node: AdjustmentNode) {
  const layout = rangeAdjustmentLayout(node, getOpDefinition(node.type));
  if (!layout) throw new Error('expected a range layout');
  return layout;
}

describe('rangeSelectorOptions', () => {

  it('marks nothing on an untouched adjustment and keeps index values', () => {
    const options = rangeSelectorOptions(layoutFor(hueSaturationNode()));
    expect(options.some(option => option.label.includes('edited'))).toBe(false);
    expect(options.map(option => option.value)).toEqual(options.map((_option, index) => String(index)));
  });
});

describe('Hue/Saturation readouts', () => {
  function renderHue(edit: (params: Record<string, unknown>) => void) {
    const node = hueSaturationNode(edit);
    const setParam = vi.fn();
    render(<TooltipProvider><RangeAdjustmentEditor admit={() => true} createGesture={() => () => null} histogram={null}
      isComposing={() => false} layout={layoutFor(node)} node={node} setParam={setParam} /></TooltipProvider>);
    return setParam;
  }
  const readout = (label: string) => screen.getByRole('slider', { name: label }).getAttribute('aria-valuetext');

  it('shows hue in degrees and stores the typed value back in the op range', () => {
    const setParam = renderHue(params => { (params.hue as number[])[0] = 0.25; });
    const label = HUE_RANGE_LABELS[0]!;
    expect(readout('Hue ranges ' + label)).toBe('45°');
    expect(screen.getByRole('slider', { name: 'Hue ranges ' + label }).getAttribute('aria-valuetext')).toBe('45°');
    // One figure per row: the number is not printed a second time beside the field.
    expect(document.querySelector('[data-scrub-readout]')).toBeNull();
    expect(within(screen.getByRole('group', { name: label })).getAllByRole('spinbutton')).toHaveLength(3);
    const field = screen.getByRole('spinbutton', { name: 'Hue ranges ' + label + ' value' }) as HTMLInputElement;
    expect(field.value).toBe('45');
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: '90' } });
    fireEvent.blur(field);
    expect(setParam).toHaveBeenCalledTimes(1);
    expect(setParam.mock.calls[0]![0]).toBe('hue');
    expect((setParam.mock.calls[0]![1] as number[])[0]).toBe(0.5);
    expect((setParam.mock.calls[0]![1] as number[]).slice(1)).toEqual([0, 0, 0, 0, 0, 0]);
  });
});

describe('Hue ring and Color range select stay in sync', () => {
  function renderSynced(admit = () => true) {
    const node = hueSaturationNode();
    const setParam = vi.fn();
    render(<TooltipProvider><RangeAdjustmentEditor admit={admit} createGesture={() => () => null} histogram={null}
      isComposing={() => false} layout={layoutFor(node)} node={node} setParam={setParam} /></TooltipProvider>);
    return setParam;
  }
  const ringNode = (name: string) => screen.getByRole('slider', { name: 'Hue ring ' + name });
  const selector = () => screen.getByRole('combobox', { name: COPY.colorRange });
  const selectedNodes = () => [...document.querySelectorAll('[data-hue-node][data-selected="true"]')].map(el => el.getAttribute('aria-label'));

  it('starts on All colors in both places', () => {
    renderSynced();
    expect(selectedNodes()).toEqual(['Hue ring ' + HUE_RANGE_LABELS[0]]);
    expect(screen.getByRole('group', { name: HUE_RANGE_LABELS[0] })).toBeTruthy();
  });

  it('picking a ring node retargets the select and the rows below', () => {
    const setParam = renderSynced();
    fireEvent.focus(ringNode('Greens'));
    expect(selector().textContent).toContain('Greens');
    expect(screen.getByRole('group', { name: 'Greens' })).toBeTruthy();
    expect(selectedNodes()).toEqual(['Hue ring Greens']);
    expect(setParam).not.toHaveBeenCalled();
  });

  it('changing the select highlights that node, and picking All colors goes back', () => {
    renderSynced();
    chooseSelectOption(selector(), 'Blues');
    expect(selectedNodes()).toEqual(['Hue ring Blues']);
    expect(screen.getByRole('group', { name: 'Blues' })).toBeTruthy();
    fireEvent.focus(ringNode(HUE_RANGE_LABELS[0]!));
    expect(selector().textContent).toContain(HUE_RANGE_LABELS[0]);
    expect(selectedNodes()).toEqual(['Hue ring ' + HUE_RANGE_LABELS[0]]);
  });

  it('keeps the ring and the select together when the change is not admitted', () => {
    renderSynced(() => false);
    fireEvent.focus(ringNode('Greens'));
    expect(selector().textContent).not.toContain('Greens');
    expect(selectedNodes()).toEqual(['Hue ring ' + HUE_RANGE_LABELS[0]]);
  });
});
