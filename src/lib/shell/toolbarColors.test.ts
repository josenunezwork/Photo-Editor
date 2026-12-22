import { describe, expect, it } from 'vitest';

import {
  colorChannelInputMeta,
  colorHexInputMeta,
  colorSwatchActionLabel,
  colorSwatchSelectMeta,
  toolbarColorAriaLabel,
  toolbarColorTargetAriaLabel,
  toolbarColorTargetTooltip,
  toolbarColorTooltip,
  toolbarResetColorsTooltip,
  toolbarSwapColorsTooltip,
} from './toolbarColors';

describe('toolbar color labels', () => {
  it('normalizes compact foreground and background colors for labels', () => {
    expect(toolbarColorAriaLabel('foreground', '#abc')).toBe('Foreground color #AABBCC');
    expect(toolbarColorAriaLabel('background', '123456')).toBe('Background color #123456');
  });

  it('keeps invalid color labels safe and generic', () => {
    expect(toolbarColorAriaLabel('foreground', 'not-a-color')).toBe('Foreground color');
    expect(toolbarColorTooltip('background', 'not-a-color')).toBe('Background color. Click to change.');
  });

  it('includes the normalized color in edit tooltips', () => {
    expect(toolbarColorTooltip('foreground', '#f2f2f4')).toBe('Foreground #F2F2F4. Click to change.');
    expect(toolbarColorTooltip('background', '#ffffff')).toBe('Background #FFFFFF. Click to change.');
  });

  it('explains whether a color target button is active', () => {
    expect(toolbarColorTargetTooltip('foreground', '#f2f2f4', true)).toBe('Foreground #F2F2F4 is the active edit target');
    expect(toolbarColorTargetTooltip('background', '#111', false)).toBe('Select background #111111 as the active edit target');
  });

  it('keeps invalid color target copy safe', () => {
    expect(toolbarColorTargetAriaLabel('foreground', 'not-a-color')).toBe('Select foreground color target');
    expect(toolbarColorTargetTooltip('background', 'not-a-color', false)).toBe('Select background invalid color as the active edit target');
  });

  it('normalizes swatch action labels around HEX colors', () => {
    expect(colorSwatchActionLabel('Use recent color', '#abc')).toBe('Use recent color #AABBCC');
    expect(colorSwatchActionLabel('Use Complement color', '123456')).toBe('Use Complement color #123456');
    expect(colorSwatchActionLabel('Remove saved color', 'not-a-color')).toBe('Remove saved color');
  });

  it('builds target-aware swatch selection metadata', () => {
    expect(colorSwatchSelectMeta('palette color', '#abc', 'foreground')).toEqual({
      label: 'Use palette color #AABBCC for foreground',
      tooltip: 'Apply palette color #AABBCC to foreground',
    });
    expect(colorSwatchSelectMeta('Complement color', '123456', 'background')).toEqual({
      label: 'Use Complement color #123456 for background',
      tooltip: 'Apply Complement color #123456 to background',
    });
  });

  it('keeps target-aware swatch selection metadata safe for invalid colors', () => {
    expect(colorSwatchSelectMeta('saved color', 'not-a-color', 'foreground')).toEqual({
      label: 'Use saved color invalid color for foreground',
      tooltip: 'Apply saved color invalid color to foreground',
    });
  });

  it('builds full HSV channel input metadata with unit ranges', () => {
    expect(colorChannelInputMeta('foreground', 'h')).toEqual({
      ariaLabel: 'Foreground hue angle',
      label: 'H',
      tooltip: 'Foreground hue angle (0-360 degrees)',
    });
    expect(colorChannelInputMeta('background', 's')).toEqual({
      ariaLabel: 'Background saturation',
      label: 'S',
      tooltip: 'Background saturation (0-100%)',
    });
    expect(colorChannelInputMeta('foreground', 'v')).toEqual({
      ariaLabel: 'Foreground value',
      label: 'V',
      tooltip: 'Foreground value (0-100%)',
    });
  });

  it('builds target-aware HEX input metadata with format guidance', () => {
    expect(colorHexInputMeta('foreground', '#abc')).toEqual({
      ariaLabel: 'Foreground HEX color #AABBCC',
      error: 'Invalid foreground HEX. Use #RGB or #RRGGBB.',
      label: 'HEX',
      tooltip: 'Foreground HEX #AABBCC - accepts #RGB or #RRGGBB. Enter applies; Esc reverts.',
    });
    expect(colorHexInputMeta('background', 'not-a-color')).toEqual({
      ariaLabel: 'Background HEX color',
      error: 'Invalid background HEX. Use #RGB or #RRGGBB.',
      label: 'HEX',
      tooltip: 'Background HEX color - accepts #RGB or #RRGGBB. Enter applies; Esc reverts.',
    });
  });

  it('summarizes swap and reset shortcuts with current HEX context', () => {
    expect(toolbarSwapColorsTooltip('X')).toBe('Swap colors (X)');
    expect(toolbarResetColorsTooltip('D')).toBe('Reset to black and white (D)');
  });
});
