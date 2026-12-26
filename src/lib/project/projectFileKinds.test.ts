import { describe, expect, it } from 'vitest';
import { isGimpshopProjectFile, isProjectArchiveFile, openRasterDownloadName, projectFileNamePreview, sanitizeFileName } from './projectFileKinds';

describe('sanitizeFileName', () => {
  it('keeps Unicode letters and ordinary punctuation', () => {
    expect(sanitizeFileName('Café crème')).toBe('Café crème');
    expect(sanitizeFileName('商品')).toBe('商品');
    expect(sanitizeFileName('Ürün 1')).toBe('Ürün 1');
    expect(sanitizeFileName('Product (1)')).toBe('Product (1)');
    expect(sanitizeFileName("Tom's #1 & co, v2+final")).toBe("Tom's #1 & co, v2+final");
  });

  it('replaces only what a file system cannot hold', () => {
    expect(sanitizeFileName('a/b:c')).toBe('a_b_c');
    expect(sanitizeFileName('a\\b*c?d"e<f>g|h')).toBe('a_b_c_d_e_f_g_h');
    expect(sanitizeFileName('a\u0000b\u001fc\u007fd')).toBe('a_b_c_d');
    expect(sanitizeFileName('a\tb')).toBe('a_b');
  });

  it('collapses whitespace, trims and falls back to Untitled', () => {
    expect(sanitizeFileName('  a   b  ')).toBe('a b');
    expect(sanitizeFileName('   ')).toBe('Untitled');
    expect(sanitizeFileName('')).toBe('Untitled');
    expect(sanitizeFileName('///:::???***')).toBe('Untitled');
    expect(sanitizeFileName('  ///  ')).toBe('Untitled');
    expect(sanitizeFileName('alpine: "lake"/test <1>?*|\\ café')).toBe('alpine_lake_test_1_café');
    expect(sanitizeFileName('_draft_1')).toBe('_draft_1');
    expect(sanitizeFileName('_draft:1')).toBe('_draft_1');
    expect(sanitizeFileName('photo__v2/final')).toBe('photo__v2_final');
    expect(sanitizeFileName('_///')).toBe('_');
  });
});

describe('download names keep Unicode', () => {
  it('project and OpenRaster names', () => {
    expect(projectFileNamePreview('Café').downloadName).toBe('Café.gates');
    expect(openRasterDownloadName({ name: 'Café crème.ora' })).toBe('Café crème.ora');
  });
});

it('knows our files by the ending of today, the one from before the rename and their type, and never takes one kind for the other', () => {
  const kinds = (name: string, type = '') => [isGimpshopProjectFile({ name, type }), isProjectArchiveFile({ name, type })];
  for (const name of ['photo.gates', 'photo.gimpshop', 'PHOTO.GIMPSHOP']) expect(kinds(name)).toEqual([true, false]);
  for (const name of ['trip.gatesproject', 'trip.gimpshoproj', 'TRIP.GIMPSHOPROJ']) expect(kinds(name)).toEqual([false, true]);
  expect(kinds('x', 'application/x-gimpshop')).toEqual([true, false]);
  expect(kinds('x', 'application/x-gimpshop-project')).toEqual([false, true]);
  expect(kinds('photo.png')).toEqual([false, false]);
});
