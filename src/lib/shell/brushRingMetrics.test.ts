import { describe, expect, it } from 'vitest';

import { brushInHand, brushRingMark, changedBrushValue } from './brushRingMetrics';

const modes = { blurSharpenMode: 'blur', dodgeBurnMode: 'dodge', liquifyMode: 'grow', quickSelectMode: 'add', spongeMode: 'saturate' } as const;
const input = (altKey = false, strokeReversed: boolean | null = null, hasSelection = true) => ({ keys: { altKey, shiftKey: false }, strokeReversed, hasSelection });

describe('brushRingMark', () => {
  it('signs each half of a paired tool, and Alt turns it over', () => {
    expect(brushRingMark('dodgeBurn', modes, input())).toBe('plus');
    expect(brushRingMark('dodgeBurn', { ...modes, dodgeBurnMode: 'burn' }, input())).toBe('minus');
    expect(brushRingMark('sponge', modes, input(true))).toBe('minus');
    expect(brushRingMark('blurSharpen', modes, input())).toBe('minus');
    expect(brushRingMark('blurSharpen', modes, input(true))).toBe('plus');
    expect(brushRingMark('liquify', modes, input(true))).toBe('in');
    expect(brushRingMark('brush', modes, input(true))).toBe('none');
  });

  it('keeps the direction a stroke began with, whatever Alt does since', () => {
    expect(brushRingMark('dodgeBurn', modes, input(true, false))).toBe('plus');
    expect(brushRingMark('dodgeBurn', modes, input(false, true))).toBe('minus');
  });

  it('never promises to subtract from no selection', () => {
    expect(brushRingMark('quickSelect', modes, input(true))).toBe('minus');
    expect(brushRingMark('quickSelect', { ...modes, quickSelectMode: 'subtract' }, input(false, null, false))).toBe('plus');
  });
});

describe('changedBrushValue', () => {
  const options = { brushSize: 64, brushHardness: 0, healAutomatic: true, healHardness: 80, liquifySize: 100, quickSelectSize: 40 };

  it('sees a new size or hardness, but not another tool', () => {
    const brush = brushInHand('brush', options);
    expect(changedBrushValue(brush, brushInHand('brush', { ...options, brushSize: 65 }))).toBe('size');
    // Both ends draw no core, so the ring's own radii would miss this one.
    expect(changedBrushValue(brush, brushInHand('brush', { ...options, brushHardness: 100 }))).toBe('hardness');
    expect(changedBrushValue(brush, brushInHand('liquify', options))).toBeNull();
    expect(changedBrushValue(null, brush)).toBeNull();
    expect(changedBrushValue(brushInHand('pencil', options), brushInHand('pencil', { ...options, brushHardness: 50 }))).toBeNull();
  });
});
