import { describe, expect, it } from 'vitest';
import { createRasterLayer, createTextContent } from '@/model/Layer';
import { planPointTextSourceV1 } from '@/lib/text/pointTextSourcePlan';
import { textMetricSuccessorMatches } from './textMetricEntryModel';

describe('point-text metric successor', () => {
  it('admits only the exact anchor-preserving growth relation', () => {
    const before = createRasterLayer({ id: 'text', name: 'Text', width: 20, height: 10, offset: { x: 10, y: 10 } });
    before.text = { ...createTextContent(20, 10), content: 'Long', x: 2, y: 2 };
    const requested = { ...before.text, fontSize: 30 };
    const plan = planPointTextSourceV1(before, requested, { left: -3, top: -2, right: 40, bottom: 12 }, false);
    expect(plan.kind).toBe('grow');
    if (plan.kind !== 'grow') return;
    expect(textMetricSuccessorMatches(plan.layer, plan.layer)).toBe(true);
    const oversized = { ...plan.layer, size: { ...plan.layer.size, w: plan.layer.size.w + 100 }, sourceSize: { ...plan.layer.sourceSize, w: plan.layer.sourceSize.w + 100 } };
    expect(textMetricSuccessorMatches(oversized, plan.layer)).toBe(false);
    const translated = { ...plan.layer, offset: { ...plan.layer.offset, x: plan.layer.offset.x - 5 }, text: { ...plan.layer.text!, x: plan.layer.text!.x + 5 } };
    expect(textMetricSuccessorMatches(translated, plan.layer)).toBe(false);
    const fitting = planPointTextSourceV1(before, requested, { left: 1, top: 1, right: 8, bottom: 8 }, false);
    expect(fitting.kind).toBe('fit');
    if (fitting.kind === 'fit') expect(textMetricSuccessorMatches(plan.layer, fitting.layer)).toBe(false);

    expect(textMetricSuccessorMatches({ ...plan.layer, offset: { ...plan.layer.offset, x: plan.layer.offset.x + 1 } }, plan.layer)).toBe(false);
    expect(textMetricSuccessorMatches({ ...plan.layer, size: { w: 1, h: 1 } }, plan.layer)).toBe(false);
    expect(textMetricSuccessorMatches({ ...plan.layer, text: { ...plan.layer.text!, content: 'wrong' } }, plan.layer)).toBe(false);
  });
});
