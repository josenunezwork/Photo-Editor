import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { pointerPressure } from './useCanvasInteraction';

const source = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), 'useCanvasInteraction.ts'),
  'utf8',
);

type PressureEvent = Parameters<typeof pointerPressure>[0];

function pressureEvent(pointerType: PressureEvent['pointerType'], pressure: number): PressureEvent {
  return { pointerType, pressure };
}

describe('canvas pointer-pressure normalization', () => {
  it('gives mouse and non-pressure touch input a full-pressure sample', () => {
    expect(pointerPressure(pressureEvent('mouse', 0.5))).toBe(1);
    expect(pointerPressure(pressureEvent('mouse', 0.9))).toBe(1);
    expect(pointerPressure(pressureEvent('touch', 0.5))).toBe(1);
    expect(pointerPressure(pressureEvent('touch', 0))).toBe(1);
  });

  it('preserves real pen pressure and pressure-capable touch input', () => {
    expect(pointerPressure(pressureEvent('pen', 0.5))).toBe(0.5);
    expect(pointerPressure(pressureEvent('pen', 0.27))).toBe(0.27);
    expect(pointerPressure(pressureEvent('touch', 0.31))).toBe(0.31);
  });

  it('routes every event-backed BrushSample through the shared rule', () => {
    expect(source.match(/event\.pressure\s*\|\|\s*1/g) ?? []).toHaveLength(0);
    expect(source.match(/pressure:\s*pointerPressure\(event\)/g) ?? []).toHaveLength(9);
  });
});
