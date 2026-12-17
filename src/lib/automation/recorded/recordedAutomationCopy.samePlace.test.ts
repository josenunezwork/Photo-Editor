import { describe, expect, it } from 'vitest';
import { describeRecordedBindingV1 } from './recordedAutomationCopy';
import { sayRoleLayerV1 } from './recordedGeneralize';

describe('same-spot wording', () => {
  it('renders the new wording for fixed and part-relative boxes', () => {
    const canvas = { kind: 'relative-box', of: 'canvas' } as never;
    expect(describeRecordedBindingV1(canvas)).toBe('Same spot on every photo');
    const layer = { kind: 'fill' } as never;
    expect(sayRoleLayerV1(layer, canvas)).toBe('Fill on the same spot on every photo');
  });
});
