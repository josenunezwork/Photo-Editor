import { describe, expect, it } from 'vitest';

import { createAdjustmentNode } from '@/engine/ops/registry';
import { createGroupLayer, createLayerStyle, createRasterLayer } from '@/model/Layer';

import { passThroughGroupEligibility, passThroughGroupIsolationReasons } from './groupCompositing';

describe('passThroughGroupEligibility', () => {
  it('allows plain pass-through groups to blend children against the outer backdrop', () => {
    const group = createGroupLayer({ name: 'Group', width: 10, height: 10, blendMode: 'pass-through' });

    expect(passThroughGroupEligibility(group)).toEqual({ eligible: true, reason: 'pass-through' });
  });

  it('rejects non-groups and non-pass-through groups', () => {
    expect(passThroughGroupEligibility(createRasterLayer({ name: 'Layer', width: 10, height: 10 })).reason).toBe('not-group');
    expect(passThroughGroupEligibility(createGroupLayer({
      name: 'Group',
      width: 10,
      height: 10,
      blendMode: 'normal',
    })).reason).toBe('not-pass-through');
  });

  it('keeps aggregate group modifiers on the isolated compositing path', () => {
    expect(passThroughGroupEligibility(createGroupLayer({
      name: 'Opacity',
      width: 10,
      height: 10,
      blendMode: 'pass-through',
      opacity: 0.5,
    })).reason).toBe('has-opacity');

    expect(passThroughGroupEligibility(createGroupLayer({
      name: 'Mask',
      width: 10,
      height: 10,
      blendMode: 'pass-through',
      hasMask: true,
      maskEnabled: true,
    })).reason).toBe('has-mask');

    const effectGroup = createGroupLayer({ name: 'Effect', width: 10, height: 10, blendMode: 'pass-through' });
    effectGroup.effects = [createAdjustmentNode('brightness-contrast')];
    expect(passThroughGroupEligibility(effectGroup).reason).toBe('has-effects');

    const styleGroup = createGroupLayer({ name: 'Style', width: 10, height: 10, blendMode: 'pass-through' });
    styleGroup.styles = [createLayerStyle('drop-shadow')];
    expect(passThroughGroupEligibility(styleGroup).reason).toBe('has-styles');
  });

  it('keeps transformed pass-through groups on the isolated path', () => {
    expect(passThroughGroupEligibility(createGroupLayer({
      name: 'Rotated',
      width: 10,
      height: 10,
      blendMode: 'pass-through',
      rotation: 0.5,
    })).reason).toBe('has-transform');
  });

  it('reports every aggregate modifier that isolates pass-through output', () => {
    const group = createGroupLayer({
      name: 'Modified',
      width: 10,
      height: 10,
      blendMode: 'pass-through',
      hasMask: true,
      maskEnabled: true,
      opacity: 0.75,
    });
    group.effects = [createAdjustmentNode('brightness-contrast')];
    group.styles = [createLayerStyle('drop-shadow')];
    group.offset = { x: 2, y: 0 };

    expect(passThroughGroupIsolationReasons(group)).toEqual([
      'has-opacity',
      'has-mask',
      'has-effects',
      'has-styles',
      'has-transform',
    ]);
  });

  it('does not report isolation reasons for disabled masks or non-pass-through stacks', () => {
    expect(passThroughGroupIsolationReasons(createGroupLayer({
      name: 'Mask off',
      width: 10,
      height: 10,
      blendMode: 'pass-through',
      hasMask: true,
      maskEnabled: false,
    }))).toEqual([]);
    expect(passThroughGroupIsolationReasons(createGroupLayer({
      name: 'Normal',
      width: 10,
      height: 10,
      blendMode: 'normal',
    }))).toEqual([]);
    expect(passThroughGroupIsolationReasons(createRasterLayer({
      name: 'Pixels',
      width: 10,
      height: 10,
    }))).toEqual([]);
  });
});
