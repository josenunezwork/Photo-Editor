import { describe, expect, it } from 'vitest';
import { srgb8ToLab } from '@/lib/automation/agent/agentColorDifference';
import { requestedRecolorTarget, resolveTargetColor } from './targetColorResolver';

describe('deterministic recolour swatches', () => {
  it.each([
    ['navy blue', [32, 48, 86], 'preserve'],
    ['forest green', [34, 139, 34], 'preserve'],
    ['matte black', [0, 0, 0], 'matte'],
    ['satin RAL-7016', [56, 62, 66], 'satin'],
    ['glossy #4fa', [68, 255, 170], 'gloss'],
    ['rgb(30%, 16%, 0%)', [77, 41, 0], 'preserve'],
    ['lab(0 0 0)', [0, 0, 0], 'preserve'],
    ['lch(100% 0 0)', [255, 255, 255], 'preserve'],
  ] as const)('resolves %s into an sRGB paint swatch and D65 Lab', (input, rgb, finish) => {
    expect(resolveTargetColor(input)).toEqual({ rgb, lab: srgb8ToLab(rgb[0], rgb[1], rgb[2]), finish });
  });

  it('binds the destination despite the different original colour and protected details', () => {
    expect(requestedRecolorTarget('Recolour the blue lockers from navy to warm tan while keeping the brass handles.')?.rgb)
      .toEqual([210, 180, 140]);
    expect(requestedRecolorTarget('Paint it satin RAL 6005 and leave its silver handle untouched.')?.rgb)
      .toEqual([47, 69, 56]);
    expect(requestedRecolorTarget('Make this cabinet dark blue. Keep the hinges unchanged.')?.rgb)
      .toEqual([0, 0, 139]);
  });

  it.each([
    'Pick between RAL 6005 and RAL 7016.',
    'Recolor the two handles to blue and white respectively.',
    'Recolor the locker to midnight swim blue.',
    'Paint the locker midnight swim blue.',
    'Do not paint the locker blue.',
    'Make the door look less faded.',
    'Paint it to RAL 9009.',
    'Paint it to rgb(999, 20, 10).',
  ])('keeps the proposed swatch when the destination is unsupported or ambiguous: %s', input => {
    expect(requestedRecolorTarget(input)).toBeNull();
  });
});
