import type { Layer } from 'ag-psd';
import { describe, expect, it } from 'vitest';

import { defaultLevelsMap } from '@/engine/ops/registry';
import { importPhotoshopLevels } from './photoshopAdjustmentImport';

const identity = { shadowInput: 0, highlightInput: 255, shadowOutput: 0, highlightOutput: 255, midtoneInput: 1 };
function levelsLayer(): Layer {
  return { adjustment: { type: 'levels', rgb: { ...identity, highlightInput: 214, midtoneInput: 1.23 }, red: identity, green: identity, blue: identity } };
}

describe('Photoshop editable Levels admission', () => {
  it('maps composite values in perceptual space with identity channels', () => {
    const result = importPhotoshopLevels(levelsLayer(), 3, 8);
    expect(result.node?.params).toEqual({ space: 'perceptual', levels: { ...defaultLevelsMap(), value: { ...defaultLevelsMap().value, highInput: 214 / 255, gamma: 1.23 } } });
  });

  it('refuses clipped Levels with an explicit compatibility reason', () => {
    expect(importPhotoshopLevels({ ...levelsLayer(), clipping: true }, 3, 8)).toEqual({
      reason: 'clipped Levels require additional compatibility support',
    });
  });

  it.each([
    ['mode', {}, 1, 8], ['depth', {}, 3, 16],
    ['blend', { blendMode: 'multiply' }, 3, 8], ['opacity', { opacity: NaN }, 3, 8],
    ['fill', { fillOpacity: 0.5 }, 3, 8], ['effects', { effects: {} }, 3, 8],
    ['real mask', { realMask: {} }, 3, 8], ['vector mask', { vectorMask: {} }, 3, 8],
    ['mask pixels', { mask: { defaultColor: 255, top: 0, left: 0, bottom: 0, right: 0, imageData: {} } }, 3, 8],
    ['density', { mask: { defaultColor: 255, top: 0, left: 0, bottom: 0, right: 0, userMaskDensity: 255 } }, 3, 8],
    ['feather', { mask: { defaultColor: 255, top: 0, left: 0, bottom: 0, right: 0, userMaskFeather: 0 } }, 3, 8],
    ['advanced', { knockout: true }, 3, 8],
  ])('refuses %s', (_label, extra, mode, depth) => {
    expect(importPhotoshopLevels({ ...levelsLayer(), ...extra } as Layer, mode, depth).reason).toBeTruthy();
  });

  it('accepts only a demonstrably white zero-bound mask', () => {
    expect(importPhotoshopLevels({ ...levelsLayer(), mask: { defaultColor: 255, top: 0, left: 0, bottom: 0, right: 0 } }, 3, 8).node).toBeDefined();
    expect(importPhotoshopLevels({ ...levelsLayer(), mask: { defaultColor: 0, top: 0, left: 0, bottom: 0, right: 0 } }, 3, 8).reason).toBeTruthy();
  });

  it.each([
    { ...identity, midtoneInput: NaN }, { ...identity, midtoneInput: 0.09 },
    { ...identity, shadowInput: 255 }, { ...identity, highlightOutput: 256 },
  ])('refuses malformed or unsupported composite values', (rgb) => {
    const source = levelsLayer();
    source.adjustment = { type: 'levels', rgb, red: identity, green: identity, blue: identity };
    expect(importPhotoshopLevels(source, 3, 8).reason).toBeTruthy();
  });

  it('refuses nonidentity individual channels', () => {
    const source = levelsLayer();
    source.adjustment = { type: 'levels', rgb: identity, red: { ...identity, midtoneInput: 2 }, green: identity, blue: identity };
    expect(importPhotoshopLevels(source, 3, 8).reason).toBeTruthy();
  });
});
