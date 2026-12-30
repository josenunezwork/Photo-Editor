import { expect, it } from 'vitest';

import { breaksOf } from './lettering/type';
import { piecesOf } from './lineBreaks';
import { familyOf } from './redraw';

it('breaks words without spaces between words, and never before a closing sign or a small letter', () => {
  expect(breaksOf('手作りの陶器マグカップです。')[1]).toEqual(['手作りの陶器', 'マグカップです。']);
  expect(breaksOf('Hand made  clay mug')[1]).toEqual(['Hand made', 'clay mug']);
  for (const text of ['「春の新作」1,980円（税込）', 'カップ、ティーポット。', 'แก้วเซรามิกทำมือ', ' two  spaces ']) for (const isByLetter of [false, true]) {
    const pieces = piecesOf(text, isByLetter);
    expect(pieces.join('')).toBe(text);
    expect(pieces.slice(1).some((one) => /^[。、」）ッョーィ]/u.test(one)) || pieces.slice(0, -1).some((one) => /[「（]$/u.test(one))).toBe(false);
  }
});

it('knows the Japanese fonts of a Mac by the names in a file', () => {
  expect(['HiraginoSans-W6', 'HiraMinProN-W3'].map(familyOf)).toEqual([{ family: 'Hiragino Sans', weight: 600, italic: false }, { family: 'Hiragino Mincho ProN', weight: 300, italic: false }]);
});
