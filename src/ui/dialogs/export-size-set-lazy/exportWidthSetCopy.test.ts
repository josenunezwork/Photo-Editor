import { describe, expect, it } from 'vitest';
import { EXPORT_WIDTH_SET_COPY, exportWidthSetApplied, exportWidthSetUnattainable } from './exportWidthSetCopy';
import { EXPORT_WIDTH_SET_OWNER_COPY } from '@/ui/dialogs/exportWidthSetOwnerCopy';

const JARGON = /native|gesture|commit|retire|receipt|comparison|unattainable|queue|displaced|precision/i;

describe('width set copy', () => {
  it('uses plain words', () => {
    const all = [...Object.values(EXPORT_WIDTH_SET_COPY), ...Object.values(EXPORT_WIDTH_SET_OWNER_COPY),
      exportWidthSetUnattainable(640, 480), exportWidthSetApplied(3)];
    for (const text of all) expect(text).not.toMatch(JARGON);
  });
  it('keeps the agreed lines', () => {
    expect(EXPORT_WIDTH_SET_COPY.limits).toBe('Up to 8 widths.');
    expect(EXPORT_WIDTH_SET_COPY.cancel).toBe('Cancel');
    expect(EXPORT_WIDTH_SET_COPY.result).toBe('Actual size');
    expect(exportWidthSetUnattainable(640, 480)).toContain('can\'t be hit exactly');
  });
});
