import { describe, expect, it } from 'vitest';

import { textLayerNameAfterEdit, textLayerNameFromContent } from './textLayerName';

describe('textLayerName', () => {
  it('takes the words on one line and cuts a long one at a word', () => {
    expect(textLayerNameFromContent('  Summer\n sale ')).toBe('Summer sale');
    expect(textLayerNameFromContent('A longer paragraph that has to wrap inside the box')).toBe('A longer paragraph that has to wrap…');
    expect(textLayerNameFromContent('x'.repeat(60))).toBe('x'.repeat(39) + '…');
    expect(textLayerNameFromContent(' \n')).toBe('');
  });

  it('follows the words until the person names the layer', () => {
    expect(textLayerNameAfterEdit('Summer sale', 'Summer sale', 'Winter sale')).toBe('Winter sale');
    expect(textLayerNameAfterEdit('Headline', 'Summer sale', 'Winter sale')).toBe('Headline');
    expect(textLayerNameAfterEdit('Text 1', 'Summer sale', 'Winter sale')).toBe('Text 1');
    expect(textLayerNameAfterEdit('Summer sale', 'Summer sale', ' ')).toBe('Summer sale');
  });
});
