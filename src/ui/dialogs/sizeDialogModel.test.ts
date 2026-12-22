import { describe, expect, it } from 'vitest';

import { anchorAfterKey, pixelsPerUnit, readSizeEntry, resampleSentence, scaleText, sizeWithSide, type SizeUnit } from './sizeDialogModel';

describe('sizeWithSide', () => {
  const size = { height: 1000, width: 4000 };

  it('sets one side alone, or carries the other by the ratio', () => {
    expect(sizeWithSide(size, 'width', 2000.4, null, 16_384)).toEqual({ held: false, size: { height: 1000, width: 2000 } });
    expect(sizeWithSide(size, 'width', 2000, 4, 16_384)).toEqual({ held: false, size: { height: 500, width: 2000 } });
    expect(sizeWithSide(size, 'height', 1, 4, 16_384)).toEqual({ held: false, size: { height: 1, width: 4 } });
  });

  it('stops where the other side meets the maximum, and never goes under one pixel', () => {
    expect(sizeWithSide(size, 'height', 5000, 4, 16_384)).toEqual({ held: true, size: { height: 4096, width: 16_384 } });
    expect(sizeWithSide(size, 'width', 1, 4, 16_384).size).toEqual({ height: 1, width: 1 });
  });
});

it('gives one percent for an even scale and two for an uneven one', () => {
  const source = { height: 1000, width: 2000 };
  expect(scaleText(source, { height: 500, width: 1000 })).toBe('50%');
  expect(scaleText(source, { height: 1000, width: 1000 })).toBe('50% × 100%');
  expect(scaleText(source, { height: 4, width: 8 })).toBe('0.4%');
});

describe('readSizeEntry', () => {
  const perUnit = (unit: SizeUnit) => pixelsPerUnit(unit, 1600, 200);

  it('converts a named unit into the unit the field shows', () => {
    expect(readSizeEntry('50%', 1600, 'px', perUnit)).toBe(800);
    expect(readSizeEntry('800 px', 100, '%', perUnit)).toBe(50);
    expect(readSizeEntry('4in', 1600, 'px', perUnit)).toBe(800);
    expect(readSizeEntry('1600/2', 1600, 'px', perUnit)).toBe(800);
  });

  it('refuses what is not a size', () => {
    for (const bad of ['', '%', 'px', 'wide', '1,2', '12 cm']) expect(readSizeEntry(bad, 1600, 'px', perUnit), bad).toBeNull();
  });
});

it('moves the anchor by arrow key and stops at the edges', () => {
  expect(anchorAfterKey('center', 'ArrowUp')).toBe('top');
  expect(anchorAfterKey('top-left', 'ArrowLeft')).toBe('top-left');
  expect(anchorAfterKey('bottom', 'ArrowRight')).toBe('bottom-right');
  expect(anchorAfterKey('center', 'Enter')).toBeNull();
});

it('warns about detail when either side grows', () => {
  const source = { height: 100, width: 100 };
  expect(resampleSentence(source, source)).toBeNull();
  expect(resampleSentence(source, { height: 50, width: 200 })).toMatch(/^Enlarging/u);
  expect(resampleSentence(source, { height: 50, width: 100 })).toMatch(/^Every pixel/u);
});
