import { describe, expect, it } from 'vitest';
import {
  EXPORT_WIDTH_SET_COPY, exportWidthSetApplied, exportWidthSetBadEntry, exportWidthSetChangesSummary, exportWidthSetTooMany, exportWidthSetUnattainable, exportWidthSetUpscale,
} from './exportWidthSetCopy';
import { reviewExportWidthSet } from './exportWidthSetModel';
import type { ExportWidthSetContext } from '@/ui/dialogs/ExportWidthSetOwner';
import { seedExportQueue } from '@/ui/dialogs/exportWorkspaceModel';
import { EXPORT_WIDTH_SET_OWNER_COPY } from '@/ui/dialogs/exportWidthSetOwnerCopy';

const JARGON = /native|gesture|commit|retire|receipt|comparison|unattainable|queue|displaced|precision/i;

describe('width set copy', () => {
  it('uses plain words', () => {
    const all = [...Object.values(EXPORT_WIDTH_SET_COPY), ...Object.values(EXPORT_WIDTH_SET_OWNER_COPY),
      exportWidthSetUnattainable(640, 480), exportWidthSetApplied(3), exportWidthSetChangesSummary(1, 3)];
    for (const text of all) expect(text).not.toMatch(JARGON);
  });
  it('keeps the agreed lines', () => {
    expect(EXPORT_WIDTH_SET_COPY.limits).toBe('Up to 8 widths.');
    expect(EXPORT_WIDTH_SET_COPY.cancel).toBe('Cancel');
    expect(EXPORT_WIDTH_SET_COPY.result).toBe('Actual size');
    expect(exportWidthSetUnattainable(640, 480)).toContain('can\'t be hit exactly');
  });
});

describe('width set review names problems and enlargements', () => {
  const context = (width = 1152): ExportWidthSetContext => ({
    visit: { active: true }, review: null, queue: seedExportQueue(), scope: 'document',
    width, height: 864, fileName: 'bottle', format: 'png', maxScale: 8, unavailableReason: null, isLive: () => true,
  });

  it('names the entry it cannot read', () => {
    const plan = reviewExportWidthSet('320, abc, 640', context());
    expect(plan.error).toBe(exportWidthSetBadEntry('abc'));
    expect(plan.error).toContain('“abc”');
    expect(plan.rows).toHaveLength(0);
    expect(reviewExportWidthSet('320,, 640', context()).error).toContain('One entry is empty');
    expect(reviewExportWidthSet('   ', context()).error).toBe(EXPORT_WIDTH_SET_COPY.parse);
    expect(reviewExportWidthSet('1,2,3,4,5,6,7,8,9', context()).error).toBe(exportWidthSetTooMany(9));
  });

  it('notes a width past the photo without blocking the replacement', () => {
    const plan = reviewExportWidthSet('640, 1600', context());
    expect(plan.error).toBeNull();
    expect(plan.rows.map((row) => row.note)).toEqual([null, exportWidthSetUpscale(1152, 139)]);
    expect(plan.rows[1]!.error).toBeNull();
  });

  it('keeps the note words plain', () => {
    for (const text of [exportWidthSetBadEntry('abc'), exportWidthSetTooMany(9), exportWidthSetUpscale(1152, 139)]) {
      expect(text).not.toMatch(JARGON);
    }
  });
});
