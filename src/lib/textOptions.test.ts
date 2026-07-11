import { describe, expect, it } from 'vitest';

import { DEFAULT_TEXT_FONT_FAMILY, textLayerSetupSummary } from './textOptions';

describe('textLayerSetupSummary', () => {
  it('summarizes the default text layer setup', () => {
    expect(textLayerSetupSummary({
      align: 'left',
      bold: true,
      color: '#f2f2f4',
      content: 'New text',
      fontFamily: DEFAULT_TEXT_FONT_FAMILY,
      fontSize: 48,
      italic: false,
      letterSpacing: 0,
      lineHeight: 1.25,
      name: 'Text 1',
    })).toBe('Text 1 · Text layer · Sans (Inter) · 48 px Bold · Left · Line 1.25 · Track 0 · #F2F2F4 · "New text"');
  });

  it('uses automatic-name and no-text fallbacks while preserving custom font labels', () => {
    expect(textLayerSetupSummary({
      align: 'right',
      bold: false,
      color: '#abc',
      content: '   ',
      fontFamily: '"Custom Face", sans-serif',
      fontSize: 12.6,
      italic: true,
      letterSpacing: 1.25,
      lineHeight: 0.5,
      name: '   ',
    })).toBe('Automatic name · Text layer · Custom Face · 13 px Italic · Right · Line 0.5 · Track 1.3 · #AABBCC · No text yet');
  });

  it('compacts and truncates long multi-line text previews', () => {
    expect(textLayerSetupSummary({
      align: 'center',
      bold: true,
      color: 'currentcolor',
      content: 'Studio headline\nwith careful spacing and extra words',
      fontFamily: 'Georgia, "Times New Roman", serif',
      fontSize: Number.NaN,
      italic: true,
      letterSpacing: Number.NaN,
      lineHeight: Number.NaN,
      name: 'Hero copy',
    })).toBe('Hero copy · Text layer · Serif · 24 px Bold italic · Center · Line 1.25 · Track 0 · CURRENTCOLOR · "Studio headline with careful spac..."');
  });
});
