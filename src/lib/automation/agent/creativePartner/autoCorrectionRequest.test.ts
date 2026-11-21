import { describe, expect, it } from 'vitest';
import { autoCorrectionKind } from './autoCorrectionRequest';

describe('autoCorrectionKind shop lighting and colour-cast phrasing', () => {
  it.each([
    'fix the colour cast',
    'fix the color cast',
    'correct the color cast',
    'clear any cast',
    'neutralize the colour cast',
    'get rid of the color cast',
    'fix fluorescent cast',
    'remove the tungsten cast',
    'fix the colour balance',
    'balance the color balance',
    'even out the colours',
    'auto white balance',
    'white balance',
    'true-to-life colours',
    'true to life colors',
    'make the colours look true to life',
  ])('classifies "%s" as colour correction', words => {
    expect(autoCorrectionKind(words)).toBe('colour');
  });

  it.each([
    'fix the lighting',
    'correct the lighting',
    'balance the lighting',
    'even out the lighting',
    'correct the exposure',
  ])('classifies "%s" as light correction', words => {
    expect(autoCorrectionKind(words)).toBe('light');
  });

  it.each([
    'remove the blue cast',
    'fix the yellow cast',
    'enhance the sky',
    'fix the colour cast and crop',
    'auto crop',
  ])('leaves "%s" outside whole-photo auto-correction', words => {
    expect(autoCorrectionKind(words)).toBeNull();
  });
});
