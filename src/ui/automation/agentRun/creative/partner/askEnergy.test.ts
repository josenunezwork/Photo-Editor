import { describe, expect, it } from 'vitest';

import { ASK_ENERGY_AREA_VEIL, askEnergyForKeep, askEnergyForPanelStage, askEnergyForPhotoStep, askEnergyReveal, askEnergyTints } from './askEnergy';

describe('Ask states as energy', () => {
  it('follows the step the engine reports and is at rest when it reports none', () => {
    expect(askEnergyForPhotoStep(null).state).toBe('rest');
    expect((['reading', 'planning', 'painting', 'checking'] as const).map(step => askEnergyForPhotoStep(step).state)).toEqual(['reading', 'planning', 'working', 'proving']);
    const levels = (['reading', 'planning', 'painting', 'checking'] as const).map(step => askEnergyForPhotoStep(step).level);
    expect(levels).toEqual([...levels].sort((a, b) => a - b));
    expect((['reading', 'planning', 'painting', 'checking'] as const).every(step => askEnergyForPhotoStep(step).progress === null)).toBe(true);
  });

  it('shows Keep as unknown until a fraction is reported, then as that fraction, and as nothing when not keeping', () => {
    expect(askEnergyForKeep(false, 0.5)).toMatchObject({ state: 'rest', level: 0 });
    expect(askEnergyForKeep(true, null)).toMatchObject({ state: 'keeping', progress: null });
    expect(askEnergyForKeep(true, 0.68)).toMatchObject({ state: 'keeping', progress: 0.68, level: 1 });
  });

  it('drains a paused request instead of leaving light over nothing', () => {
    expect(askEnergyForPanelStage('paused')).toMatchObject({ state: 'drained', level: 0 });
    expect(askEnergyForPanelStage('editing').state).toBe('working');
    expect(askEnergyForPanelStage(null).state).toBe('rest');
  });

  it('judges a whole photo against the dark surround and an area against itself under the track', () => {
    const yellow = { width: 3, height: 1, rgbaBase64: btoa(String.fromCharCode(...Array.from({ length: 12 }, (_, i) => [250, 235, 120, 255][i % 4]!))) };
    expect(askEnergyTints(null, false)).toBeNull();
    expect(askEnergyTints(yellow, false)).toMatchObject({ source: 'photo', key: 'transparent' });
    const area = askEnergyTints(yellow, true)!;
    expect(area.source).toBe('photo');
    expect(ASK_ENERGY_AREA_VEIL).toBe(0.4);
    expect(area.contrast).toBeLessThan(askEnergyTints(yellow, false)!.contrast);
  });

  it('opens a reveal from the middle of what changed and only as far as its corners', () => {
    expect(askEnergyReveal(null, { width: 1200, height: 800 })).toEqual({ origin: '50% 50%', radius: '75%' });
    const area = askEnergyReveal({ left: '52%', top: '22%', width: '30%', height: '42%' }, { width: 1200, height: 800 });
    expect(area.origin).toBe('67% 43%');
    // Half the area's diagonal over the frame's diagonal/√2, plus two points of cover.
    expect(Number.parseFloat(area.radius)).toBeCloseTo(Math.hypot(360, 336) / 2 / (Math.hypot(1200, 800) / Math.SQRT2) * 100 + 2, 1);
    expect(askEnergyReveal({ left: 'x', top: '0%', width: '1%', height: '1%' }, { width: 10, height: 10 }).origin).toBe('50% 50%');
    expect(askEnergyReveal({ left: '0%', top: '0%', width: '10%', height: '10%' }, { width: 0, height: 0 }).radius).toBe('75%');
  });
});
