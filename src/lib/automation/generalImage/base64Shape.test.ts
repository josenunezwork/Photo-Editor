import { describe, expect, it } from 'vitest';
import { generalImageBase64Alphabet, generalImagePngDataUrl } from './base64Shape';

describe('bounded image alphabet validation', () => {
  it('preserves the previous shape guards including padding placement and PNG prefixes', () => {
    const old = /^[A-Za-z0-9+/]*={0,2}$/;
    for (const value of ['', '=', '==', '===', 'A', 'AQ==', 'AQ=', 'A=Q=', 'AA==AA', 'AA===', 'A Q=', 'AA\n=', '-_==', 'AQIDBA==', 'AQIDBB==', 'A'.repeat(65536), `${'A'.repeat(65536)}!`]) {
      expect(generalImageBase64Alphabet(value)).toBe(old.test(value));
      const url = `data:image/png;base64,${value}`;
      expect(generalImagePngDataUrl(url)).toBe(/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(url));
    }
    expect(generalImagePngDataUrl('data:image/jpeg;base64,AQ==')).toBe(false);
  });
});
