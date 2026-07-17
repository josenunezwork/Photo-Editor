import { describe, expect, it } from 'vitest';
import {
  BLEND_F,
  BLEND_MODES,
  BLEND_MODE_GROUPS,
  BLEND_MODE_GROUP_LABELS,
  LEGACY_BLEND_MODE_GROUPS,
  getBlendModeDefinition,
} from './blendModes';

const VALID_GROUPS = new Set<string>(Object.keys(BLEND_MODE_GROUP_LABELS));
const VALID_F_INDICES = new Set<number>(Object.values(BLEND_F));

describe('BLEND_MODES table integrity', () => {
  it('has unique ids', () => {
    const ids = BLEND_MODES.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('every definition is internally well-formed', () => {
    for (const mode of BLEND_MODES) {
      expect(mode.label, `${mode.id} label`).toBeTruthy();
      expect(['default', 'legacy']).toContain(mode.family);
      expect(VALID_GROUPS.has(mode.group), `${mode.id} group ${mode.group}`).toBe(true);
      expect([0, 1, 2]).toContain(mode.blendSpace);
      expect(typeof mode.compositeAtop).toBe('boolean');
      expect(typeof mode.clampBlend).toBe('boolean');
      expect(VALID_F_INDICES.has(mode.fIndex), `${mode.id} fIndex ${mode.fIndex}`).toBe(true);
    }
  });

  it('includes both a default and a legacy normal mode', () => {
    expect(BLEND_MODES.some((m) => m.id === 'normal' && m.family === 'default')).toBe(true);
    expect(BLEND_MODES.some((m) => m.id === 'legacy-normal' && m.family === 'legacy')).toBe(true);
  });
});

describe('getBlendModeDefinition', () => {
  it('resolves every defined mode to itself', () => {
    for (const mode of BLEND_MODES) {
      expect(getBlendModeDefinition(mode.id).id).toBe(mode.id);
    }
  });

  it('falls back to normal for an unknown id', () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(getBlendModeDefinition('does-not-exist' as any).id).toBe('normal');
  });
});

describe('Erase structural blend mode', () => {
  it('is registered once as a family-independent default mode (no legacy twin)', () => {
    const erasers = BLEND_MODES.filter((m) => m.id === 'erase');
    expect(erasers).toHaveLength(1);
    expect(erasers[0]!.family).toBe('default');
    expect(BLEND_MODES.some((m) => (m.id as string) === 'legacy-erase')).toBe(false);
  });

  it('carries the ERASE f-index and sits in the Normal (structural) group', () => {
    const erase = getBlendModeDefinition('erase');
    expect(erase.id).toBe('erase');
    expect(erase.fIndex).toBe(BLEND_F.ERASE);
    expect(erase.group).toBe('normal');
  });

  it('surfaces in the default Normal dropdown group', () => {
    const normalGroup = BLEND_MODE_GROUPS.find((g) => g.group === 'normal');
    expect(normalGroup?.modes.some((m) => m.id === 'erase')).toBe(true);
  });
});

describe('blend-mode UI groups are complete (no mode hidden from the dropdown)', () => {
  it('default + legacy groups reference every BLEND_MODES id exactly once', () => {
    const grouped = [
      ...BLEND_MODE_GROUPS.flatMap((g) => g.modes),
      ...LEGACY_BLEND_MODE_GROUPS.flatMap((g) => g.modes),
    ].map((m) => m.id);

    expect(new Set(grouped).size).toBe(grouped.length); // no duplicates across groups
    expect(grouped.slice().sort()).toEqual(BLEND_MODES.map((m) => m.id).sort());
  });

  it('default groups contain only default-family modes and legacy groups only legacy', () => {
    for (const group of BLEND_MODE_GROUPS) {
      expect(group.modes.every((m) => m.family === 'default')).toBe(true);
    }
    for (const group of LEGACY_BLEND_MODE_GROUPS) {
      expect(group.modes.every((m) => m.family === 'legacy')).toBe(true);
    }
  });
});
