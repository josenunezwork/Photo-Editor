import { describe, expect, it } from 'vitest';

import { fontWeightChoices, fontWeightName } from './fontWeights';

const faces = (family: string, ...styles: string[]) => styles.map(style => ({ family, style }));

describe('fontWeightChoices', () => {
  it('reads the weights of an installed family from its faces, once each and lightest first', () => {
    const installed = [
      ...faces('Brand Sans', 'Bold', 'Light Italic', 'Regular', 'Italic', 'SemiBold', 'Extra Light', 'Ultra Bold', 'Black'),
      ...faces('Other', 'Thin'),
    ];
    expect(fontWeightChoices('"Brand Sans", sans-serif', installed)).toEqual([200, 300, 400, 600, 700, 800, 900]);
  });

  it('offers nothing where Bold already covers the font', () => {
    expect(fontWeightChoices('Georgia, serif', [])).toEqual([]);
    expect(fontWeightChoices('"Two Face", serif', faces('Two Face', 'Regular', 'Bold', 'Italic', 'Bold Italic'))).toEqual([]);
  });

  it('knows the built-in families until the installed faces are shared', () => {
    expect(fontWeightChoices('Inter, system-ui, sans-serif', [])).toHaveLength(9);
    expect(fontWeightChoices('Inter, system-ui, sans-serif', faces('Inter', 'Regular', 'Medium', 'Bold'))).toEqual([400, 500, 700]);
    expect([600, 350].map(fontWeightName)).toEqual(['Semibold', '350']);
  });
});
