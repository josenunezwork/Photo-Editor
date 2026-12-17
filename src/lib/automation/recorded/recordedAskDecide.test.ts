import { expect, it } from 'vitest';
import { describeRecordedBindingV1 } from './recordedAutomationCopy';
import type { RecordedStepV1 } from './recordedAutomationTypes';
import { generalizeRecordedV1, generalizeSelectionV1 } from './recordedGeneralize';
import type { RecordedStepContextV1 } from './recordedStepContext';

it('a role-layer step with no context stays decided as recorded, never a 0-candidate needs-decision', () => {
  const step: RecordedStepV1 = {
    id: 's1',
    say: 'Exposure on the whole photo',
    from: { historyIndex: 1, producer: 'operator-add-adjustment' },
    kind: 'role-layer',
    literal: { id: 's1', kind: 'adjust', intent: 'Recorded exposure', where: { role: 'full-frame' }, node: { type: 'exposure', params: { exposure: 0.5 } } },
    binding: { kind: 'role', where: { role: 'full-frame' } },
    status: 'decided',
  };
  const out = generalizeRecordedV1([step], new Map())[0]!;
  expect(out.status).toBe('decided');
  expect(out.binding).toEqual({ kind: 'literal' });
  expect(out.candidates ?? []).toEqual([]);
});

it('one-of-several and every-instance placements read differently', () => {
  const context: RecordedStepContextV1 = {
    size: { width: 1000, height: 1000 },
    layers: [],
    moreLayers: 0,
    selection: { bbox: { x0: 0.1, y0: 0.1, x1: 0.9, y1: 0.9 }, area: 0.6, iou: { subject: 0.95 }, inverseIou: {}, instanceIou: { subject: 0.55 } },
    roles: [{ role: 'subject', instances: 2, bbox: { x0: 0.1, y0: 0.1, x1: 0.9, y1: 0.9 }, area: 0.6, confidence: 1 }],
    backdrop: 'separable',
    person: false,
    brandMarkCorners: [],
  };
  const labels = generalizeSelectionV1(context.selection, context).candidates.map(describeRecordedBindingV1);
  expect(new Set(labels).size).toBe(labels.length);
  expect(labels).toContain('On every photo: one product (hold if more than one)');
  expect(labels).toContain('On every photo: the product');
});
