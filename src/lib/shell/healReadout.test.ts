import { describe, expect, it } from 'vitest';

import { SPOT_HEAL_AUTOMATIC_MAX_RADIUS, SPOT_HEAL_MAX_RADIUS } from '@/tools/paint/spotHeal';

import {
  HEAL_AUTOMATIC_MAX_DIAMETER,
  HEAL_AUTOMATIC_MAX_RADIUS,
  HEAL_HARDNESS_MAX,
  HEAL_HARDNESS_MIN_AUTOMATIC,
  HEAL_MAX_DIAMETER,
  HEAL_MAX_RADIUS,
  healEffectiveDiameter,
  healEffectiveHardness,
  healMaxDiameter,
} from './healReadout';

// The whole point of this module is that two pure chrome modules can state
// heal's limits without importing the tool that enforces them. That is only
// safe while the copies agree, which is what these two assertions buy.
describe('healReadout', () => {
  it('mirrors the painted limits the heal tool enforces', () => {
    expect(HEAL_MAX_RADIUS).toBe(SPOT_HEAL_MAX_RADIUS);
    expect(HEAL_AUTOMATIC_MAX_RADIUS).toBe(SPOT_HEAL_AUTOMATIC_MAX_RADIUS);
  });

  it('derives the stated diameters from those radii', () => {
    expect(HEAL_MAX_DIAMETER).toBe(SPOT_HEAL_MAX_RADIUS * 2);
    expect(HEAL_AUTOMATIC_MAX_DIAMETER).toBe(SPOT_HEAL_AUTOMATIC_MAX_RADIUS * 2);
  });

  it('clamps the repaired diameter to the painted cap', () => {
    expect(healEffectiveDiameter(48)).toBe(48);
    expect(healEffectiveDiameter(512, true)).toBe(96);
    expect(healEffectiveDiameter(HEAL_MAX_DIAMETER)).toBe(HEAL_MAX_DIAMETER);
    expect(healEffectiveDiameter(256)).toBe(HEAL_MAX_DIAMETER);
    expect(healEffectiveDiameter(0)).toBe(1);
  });

  it('names the cap for each mode', () => {
    expect(healMaxDiameter()).toBe(HEAL_MAX_DIAMETER);
    expect(healMaxDiameter(true)).toBe(HEAL_AUTOMATIC_MAX_DIAMETER);
  });

  it('states the hardness a healing dab actually uses', () => {
    expect(HEAL_HARDNESS_MIN_AUTOMATIC).toBe(80);
    expect(HEAL_HARDNESS_MAX).toBe(95);
    const table: Array<[number, boolean, number]> = [
      [20, true, 80], [20, false, 20], [80, true, 80], [90, true, 90],
      [100, true, 95], [100, false, 95], [0, false, 0], [95, false, 95],
    ];
    for (const [hardness, automatic, expected] of table) {
      expect(healEffectiveHardness(hardness, automatic)).toBe(expected);
    }
    expect(healEffectiveHardness(50)).toBe(50);
  });
});
