import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { useEditorStore } from '@/state/editorStore';
import { brushStampOptions } from '@/ui/canvas/pixelOps/strokeSamples';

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

  it('reads a pen that reports no pressure as the lightest touch, never a full one', () => {
    expect(pointerPressure(pressureEvent('pen', 0))).toBe(0.05);
  });

  it.each(['brush', 'pencil', 'eraser'] as const)('hands the Pen pressure option to %s', (tool) => {
    const options = { ...useEditorStore.getState().toolOptions, brushTipId: null, eraserTipId: null };
    expect(brushStampOptions(tool, { ...options, brushPressure: 'off' }).pressureMode).toBe('off');
    expect(brushStampOptions(tool, { ...options, brushPressure: undefined }).pressureMode).toBeUndefined();
  });

  it('leaves Dodge and Sponge, which show no Pen pressure option, on their own default', () => {
    const options = { ...useEditorStore.getState().toolOptions, brushPressure: 'off' as const };
    expect(brushStampOptions('dodgeBurn', options).pressureMode).toBeUndefined();
    expect(brushStampOptions('sponge', options).pressureMode).toBeUndefined();
  });

  it('routes every event-backed BrushSample through the shared rule', () => {
    expect(source.match(/event\.pressure\s*\|\|\s*1/g) ?? []).toHaveLength(0);
    expect(source.match(/pressure:\s*pointerPressure\(event\)/g) ?? []).toHaveLength(9);
  });
});
