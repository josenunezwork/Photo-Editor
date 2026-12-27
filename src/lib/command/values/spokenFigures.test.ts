import { expect, it } from 'vitest';
import { amountsInFigures, withPartsInFigures } from './spokenFigures';

it.each([
  ['a border of one and a half cm', 'a border of 1.5 cm'],
  ['a border of 2 and a half cm', 'a border of 2.5 cm'],
  ['a border of a quarter inch', 'a border of 0.25 inch'],
  ['make it two thirds of the size', 'make it 67% of the size'],
  ['make the photo one and a half times bigger', 'make the photo 150% as big'],
  ['blur the top third by forty pixels', 'blur the top third by 40 pixels'],
])('%s', (said, figures) => expect(amountsInFigures(said)).toBe(figures));

it('leaves words without a part, and words in quotes, as they were typed', () => {
  expect(withPartsInFigures('Make it Forty Percent darker')).toBe('Make it Forty Percent darker');
  expect(withPartsInFigures('write "Half Price" at the top')).toBe('write "Half Price" at the top');
});
