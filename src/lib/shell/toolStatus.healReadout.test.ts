import { describe, expect, it } from 'vitest';

import type { ToolOptionsState } from '@/model/EditorValueTypes';
import { cloneAlignmentToggleItems, cloneSampleSourceToggleItems, healToolGuideText, paintToolStatusText, toolSliderMeta } from './toolStatus';

const heal: Pick<
  ToolOptionsState,
  'brushFlow' | 'brushHardness' | 'brushOpacity' | 'brushSize' | 'brushSpacing' | 'cloneAligned' | 'cloneSampleMerged' | 'healAutomatic' | 'healHardness' | 'paintBlendMode'
> = {
  brushFlow: 35,
  brushHardness: 50,
  brushOpacity: 100,
  brushSize: 48,
  brushSpacing: 10,
  cloneAligned: false,
  cloneSampleMerged: false,
  healAutomatic: true,
  healHardness: 30,
  paintBlendMode: 'normal',
};

// The slider and the dab both clamp heal hardness; the chip and the pill used to
// state the stored number instead of the one the stroke paints with.
describe('heal hardness readouts', () => {
  it('state the 80 automatic healing uses, not the stored 30', () => {
    expect(paintToolStatusText('heal', heal)).toContain('Hardness 80%');
    expect(paintToolStatusText('heal', heal)).not.toContain('Hardness 30%');
    // The pill no longer repeats the slider values; it names only what the controls do not.
    expect(healToolGuideText(heal)).not.toMatch(/Hardness|Opacity| px/u);
  });

  it('cap a sampled-source heal at 95 and leave lower values alone', () => {
    const sampled = { ...heal, healAutomatic: false };
    expect(paintToolStatusText('heal', { ...sampled, healHardness: 100 })).toContain('Hardness 95%');
    expect(paintToolStatusText('heal', sampled)).toContain('Hardness 30%');
  });

  it('leave the brush chip on its own raw hardness', () => {
    expect(paintToolStatusText('brush', heal)).toContain('Hardness 50%');
  });
});

describe('healing source alignment', () => {
  it('is stated for Sampled healing, which follows it, and not for Spot Healing', () => {
    expect(paintToolStatusText('heal', { ...heal, healAutomatic: false })).toContain('Same spot');
    expect(paintToolStatusText('heal', { ...heal, healAutomatic: false, cloneAligned: true })).toContain('Aligned');
    expect(paintToolStatusText('heal', { ...heal, cloneAligned: true })).not.toContain('Aligned');
    for (const item of cloneAlignmentToggleItems('heal')) expect(item.ariaLabel + ' ' + item.tooltip).not.toMatch(/clone/i);
  });
});

describe('sample-source toggle copy', () => {
  it('speaks of healing when rendered for Heal', () => {
    const items = cloneSampleSourceToggleItems('heal');
    expect(items.map((item) => item.ariaLabel)).toEqual(['Heal from the merged visible image', 'Heal from the active layer']);
    expect(items.map((item) => item.value)).toEqual(['merged', 'layer']);
    for (const item of items) {
      expect(item.ariaLabel + ' ' + item.tooltip).not.toMatch(/clone/i);
    }
  });

  it('keeps the Clone copy by default', () => {
    expect(cloneSampleSourceToggleItems().map((item) => item.ariaLabel)).toEqual(['Clone from the merged visible image', 'Clone from the active layer']);
    expect(cloneSampleSourceToggleItems('clone')).toEqual(cloneSampleSourceToggleItems());
  });
});

describe('opacity tooltip', () => {
  it('says opacity caps how opaque a stroke gets', () => {
    expect(toolSliderMeta('brush-opacity').tooltip).toBe('Caps how opaque each stroke can get');
  });
});
