import { describe, expect, it } from 'vitest';
import { srgb8ToLab } from '@/lib/automation/agent/agentColorDifference';
import { requestedRecolorTarget, resolveTargetColor } from './targetColorResolver';

describe('deterministic recolour swatches', () => {
  it.each([
    ['navy blue', [32, 48, 86], 'preserve'],
    ['navy', [32, 48, 86], 'preserve'],
    ['gold', [195, 154, 72], 'preserve'],
    ['RAL 7015', [81, 86, 92], 'preserve'],
    ['RAL 3000 flame red', [175, 43, 30], 'preserve'],
    ['RAL-7015 (Slate Gray)', [81, 86, 92], 'preserve'],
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
    ['Make the locker body dark green', [0, 100, 0]],
    ['Recolour the locker to RAL 7015', [81, 86, 92]],
    ['Paint the mailbox RAL 7016', [56, 62, 66]],
    ['Make the locker navy', [32, 48, 86]],
    ['Make the locker navy blue', [32, 48, 86]],
    ['Recolour the mailbox to gold', [195, 154, 72]],
    ['Change the locker colour from blue to green', [0, 128, 0]],
    ['Make the locker red instead of blue', [255, 0, 0]],
    ['Change the locker from red to blue, keep the label red', [0, 0, 255]],
    ['Turn the locker green. Keep the handles chrome.', [0, 128, 0]],
    ['Recolour the locker red but not the door', [255, 0, 0]],
    ['Recolour the cabinet to light blue, but leave the drawer red', [173, 216, 230]],
    ['Change the mailbox to RAL 3000 flame red', [175, 43, 30]],
    ['Recolour the cabinet to forest green, replace background with white, and center square.', [34, 139, 34]],
    ['Paint it rgb(32, 48, 86), and preserve the silver handle.', [32, 48, 86]],
  ] as const)('resolves the destination in %s', (input, rgb) => {
    expect(requestedRecolorTarget(input)?.rgb).toEqual(rgb);
  });

  it('applies shades to the same navy swatch regardless of spelling', () => {
    const navy = resolveTargetColor('navy blue')!;
    const light = resolveTargetColor('light navy blue');
    const dark = resolveTargetColor('dark navy blue');
    expect(requestedRecolorTarget('Make the locker light navy blue')).toEqual(light);
    expect(light).toEqual(resolveTargetColor('light navy'));
    expect(dark).toEqual(resolveTargetColor('dark navy'));
    expect(light?.lab.l).toBeGreaterThan(navy.lab.l);
    expect(dark?.lab.l).toBeLessThan(navy.lab.l);
  });

  it('can shade a multiword base colour', () => {
    expect(requestedRecolorTarget('Make it dark sky blue')).toEqual(resolveTargetColor('dark skyblue'));
    expect(requestedRecolorTarget('Make it dark sky blue')?.lab.l).toBeLessThan(resolveTargetColor('sky blue')!.lab.l);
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
    'Make the locker red, and the mailbox blue',
    'Paint the locker black, and the door gold',
    'Make the top door red, and the bottom door blue',
    'Paint the locker red and the mailbox blue',
    'Paint the locker red; and the mailbox to blue',
    'Make the locker grey to match the wall',
    'Make the locker a bit darker',
    'Paint the locker grey like the wall in the photo to blend',
    'Make the locker brand red',
    'Paint it transparent',
    'Paint the locker in blue to match',
    'Paint it to RAL 9999 flame red.',
    'Paint it to RAL 3000 grass green.',
    'Do not paint the door red, and make the drawer blue.',
  ])('keeps the proposed swatch when the destination is unsupported or ambiguous: %s', input => {
    expect(requestedRecolorTarget(input)).toBeNull();
  });
});
